import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host, Runtime } from "psychoscript";
import { createBuiltins, hostFetch, truncateMiddle } from "./builtins.ts";
import type { SearchResponse } from "./upstreams.ts";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_OUTPUT_CHARS = 30_000;
const MAX_OUTPUT_CHARS_CAP = 120_000;

export type UpstreamResolver = {
  getServerNames(): string[];
  callTool(server: string, tool: string, args: Record<string, unknown>): Promise<unknown>;
  search(input?: string | { query?: string; server?: string; limit?: number; offset?: number }): Promise<SearchResponse>;
  describe(ref: string): Record<string, unknown> | null;
};

export type ExecuteOptions = {
  cwd?: string;
  workAllowed?: boolean;
  inPluginRoot?: boolean;
  signal?: AbortSignal;
};

export type ExecuteResult = {
  ok: boolean;
  text: string;
  spilledPath?: string;
};

const PLUGIN_CWD_HINT =
  'Code Mode server is running in its plugin directory; pass cwd: "<your active workspace absolute path>" to execute() so local tools and workspace-scoped work MCPs use your active repo.';

function parseDirectiveOptions(code: string): { timeoutMs: number; maxOutputChars: number } {
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let maxOutputChars = DEFAULT_MAX_OUTPUT_CHARS;
  for (const line of code.split(/\r?\n/, 4)) {
    const m = line.match(/^\s*\/\/\s*@options:\s*(.+)$/);
    if (!m?.[1]) continue;
    try {
      const opts = JSON.parse(m[1]) as Record<string, unknown>;
      if (typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs)) {
        timeoutMs = Math.max(1_000, Math.min(MAX_TIMEOUT_MS, Math.floor(opts.timeoutMs)));
      }
      if (typeof opts.maxOutputChars === "number" && Number.isFinite(opts.maxOutputChars)) {
        maxOutputChars = Math.max(1_000, Math.min(MAX_OUTPUT_CHARS_CAP, Math.floor(opts.maxOutputChars)));
      }
    } catch {}
  }
  return { timeoutMs, maxOutputChars };
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const joinArgs = (args: ReadonlyArray<unknown>) =>
  args.map((v) => (typeof v === "string" ? v : formatValue(v))).join(" ");

export class CodeModeRuntime {
  private readonly kv = new Map<string, unknown>();
  private readonly builtins: Record<string, (a: any) => Promise<unknown>>;
  private spillDir?: string;
  private session?: ReturnType<ReturnType<typeof Runtime.make>["experimental"]["session"]>;
  private execChain: Promise<unknown> = Promise.resolve();
  private currentRoot?: string;
  private currentWorkAllowed = false;
  private currentInPluginRoot = false;
  private currentSignal?: AbortSignal;
  private activeLogs: string[] = [];
  private activeTextParts: string[] = [];
  private spillCount = 0;

  constructor(
    private readonly defaultRoot: () => string,
    private readonly upstream?: UpstreamResolver,
  ) {
    this.builtins = createBuiltins({
      getRoot: () => this.currentRoot ?? this.defaultRoot(),
      getSignal: () => this.currentSignal,
    });
  }

  cleanup(): void {
    if (this.spillDir) rmSync(this.spillDir, { recursive: true, force: true });
    this.spillDir = undefined;
  }

  private getSession() {
    if (this.session) return this.session;

    const builtinNames = Object.keys(this.builtins);
    const toolsNs = Host.namespace({
      keys: (path) =>
        path.length === 0
          ? [...builtinNames, ...(this.currentWorkAllowed ? (this.upstream?.getServerNames() ?? []) : [])]
          : [],
      resolve: (path) => {
        if (path.length === 1) {
          const fn = this.builtins[path[0]!];
          return fn
            ? Host.fn((args) => fn(args[0]), { type: "async" })
            : Host.missing(`Unknown tool "tools.${path[0]}". Built-ins: ${builtinNames.join(", ")}. For upstream MCP tools call tools.<server>.<tool>(args).`);
        }
        if (path.length === 2) {
          const [server, tool] = path;
          return Host.fn(
            (args) => {
              if (!this.upstream) throw new Error("No upstream MCP servers configured.");
              if (!this.currentWorkAllowed) {
                throw new Error(
                  this.currentInPluginRoot
                    ? `Work MCP server "${server}" is inactive in the plugin directory. ${PLUGIN_CWD_HINT}`
                    : `Work MCP server "${server}" is inactive outside work workspaces.`,
                );
              }
              return this.upstream.callTool(server!, tool!, (args[0] ?? {}) as Record<string, unknown>);
            },
            { type: "async" },
          );
        }
        return Host.missing(`Invalid tool path: tools.${path.join(".")}`);
      },
    });

    const rt = Runtime.make({
      typescript: true,
      globals: () => ({
        tools: toolsNs,
        fetch: Host.fn((args) => hostFetch(String(args[0] ?? ""), args[1] as any, this.currentSignal), { type: "async" }),
        search: Host.fn(
          async (args) => {
            if (!this.upstream) return { items: [], total: 0, remaining: 0, next: null, servers: [] };
            if (!this.currentWorkAllowed) {
              return {
                items: [],
                total: 0,
                remaining: 0,
                next: null,
                servers: [],
                ...(this.currentInPluginRoot ? { hint: PLUGIN_CWD_HINT } : {}),
              };
            }
            return await this.upstream.search(args[0] as any);
          },
          { type: "async" },
        ),
        describe: Host.fn((args) => (this.currentWorkAllowed ? (this.upstream?.describe(String(args[0] ?? "")) ?? null) : null)),
        store: Host.fn((args) => {
          const key = String(args[0] ?? "");
          if (!key) throw new Error("store(key, value) requires a non-empty key");
          this.kv.set(key, args[1]);
          return true;
        }),
        load: Host.fn((args) => this.kv.get(String(args[0] ?? ""))),
        keys: Host.fn(() => [...this.kv.keys()]),
        text: Host.fn((args) => {
          const s = joinArgs(args);
          this.activeTextParts.push(s);
          return s;
        }),
        console: {
          log: Host.fn((args) => {
            this.activeLogs.push(joinArgs(args));
          }),
          warn: Host.fn((args) => {
            this.activeLogs.push(`[warn] ${joinArgs(args)}`);
          }),
          error: Host.fn((args) => {
            this.activeLogs.push(`[error] ${joinArgs(args)}`);
          }),
        },
      }),
    });

    this.session = rt.experimental.session();
    return this.session;
  }

  execute(code: string, options: ExecuteOptions = {}): Promise<ExecuteResult> {
    const run = this.execChain.then(() => this.runOnce(code, options));
    this.execChain = run.catch(() => {});
    return run;
  }

  private async runOnce(code: string, options: ExecuteOptions): Promise<ExecuteResult> {
    const { timeoutMs, maxOutputChars } = parseDirectiveOptions(code);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Execution timed out after ${timeoutMs}ms`)), timeoutMs);
    const onExternalAbort = () => controller.abort(options.signal?.reason ?? new Error("Aborted"));
    options.signal?.addEventListener("abort", onExternalAbort, { once: true });

    this.currentRoot = options.cwd;
    this.currentWorkAllowed = Boolean(options.workAllowed);
    this.currentInPluginRoot = Boolean(options.inPluginRoot);
    this.currentSignal = controller.signal;
    this.activeLogs = [];
    this.activeTextParts = [];

    try {
      const result = await this.getSession().eval(code, { signal: controller.signal });
      if (!result.ok) {
        const diag = result.error;
        const loc = diag.location ? ` (${diag.location.line}:${diag.location.column})` : "";
        const prefix = this.activeLogs.length ? `${this.activeLogs.join("\n")}\n\n` : "";
        return { ok: false, text: `${prefix}${diag.kind}: ${diag.message}${loc}` };
      }

      const valStr = formatValue(result.value);
      const parts = [
        ...(this.activeLogs.length ? [this.activeLogs.join("\n")] : []),
        ...(this.activeTextParts.length ? [this.activeTextParts.join("\n")] : []),
        ...(valStr ? [valStr] : []),
      ];
      const rawOutput = parts.join("\n\n") || "(ok)";

      if (rawOutput.length <= maxOutputChars) return { ok: true, text: rawOutput };

      this.spillDir ??= mkdtempSync(join(tmpdir(), "agy-codemode-"));
      const spilledPath = join(this.spillDir, `output-${++this.spillCount}.txt`);
      writeFileSync(spilledPath, rawOutput, { mode: 0o600 });
      const truncated = truncateMiddle(
        rawOutput,
        maxOutputChars,
        (omitted) => `\n... [${omitted} bytes omitted — full output saved to ${spilledPath}] ...\n`,
      );
      return { ok: true, text: truncated.content, spilledPath };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const prefix = this.activeLogs.length ? `${this.activeLogs.join("\n")}\n\n` : "";
      return { ok: false, text: `${prefix}Execution error: ${msg}` };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onExternalAbort);
      this.currentRoot = undefined;
      this.currentWorkAllowed = false;
      this.currentInPluginRoot = false;
      this.currentSignal = undefined;
    }
  }
}
