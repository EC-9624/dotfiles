import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  RootsListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { isSameOrInside } from "./catalog.ts";
import { CodeModeRuntime, type UpstreamResolver } from "./runtime.ts";

export type ServerConfig = {
  initialRoot?: string;
  pluginRoot?: string;
  isWorkDir?: (dir: string) => boolean;
  onWorkWorkspace?: () => void;
  onClose?: () => void | Promise<void>;
  upstreamResolver?: UpstreamResolver;
  getWorkNamespaces?: () => Array<{ name: string; description?: string }>;
};

function parseRootUri(uri: string): string | undefined {
  if (!uri) return undefined;
  if (!uri.startsWith("file://")) return resolve(uri);
  try {
    return resolve(fileURLToPath(uri));
  } catch {
    return undefined;
  }
}

function buildExecuteDescription(
  namespaces: Array<{ name: string; description?: string }>,
  mode: "active" | "pass-cwd" | "inactive",
): string {
  const lines = [
    "Run JavaScript/TypeScript in a persistent Psychoscript REPL to batch local read/search/shell/HTTP work and workspace-scoped MCP calls in one turn.",
    "Use Promise.all / Promise.allSettled and filter large JSON or log payloads in JS before returning. Top-level variables survive across calls; store(k, v) / load(k) / keys() also persist.",
    "Pass `cwd` (your active workspace absolute path) whenever the MCP server is shared across workspaces (e.g. Antigravity Desktop App).",
    "For file edits, prefer Antigravity's native edit_file / write_file tools so inline diffs and /rewind keep working.",
    "",
    "Built-in tools (always ready):",
    "- tools.read({ path, offset?, limit?, lineNumbers? }) -> { path, totalLines, offset, linesRead, truncated, content }",
    "- tools.grep({ pattern, path?, glob?, caseSensitive?, literal?, limit? }) -> { matches: [{ file, line, text }], count, truncated }",
    "- tools.glob({ pattern, path?, hidden?, limit? }) -> { files: string[], count, truncated }",
    "- tools.bash({ command, cwd?, timeoutMs? }) -> { output, exitCode, truncated, wallTimeSeconds }",
    "- fetch(url, init?) -> Promise<{ ok, status, statusText, url, headers, text(), json() }>",
    "- store(key, value), load(key), keys(), text(...values), console.log(...)",
    "- await search(query | { query?, server?, limit?, offset? }) / describe('server.tool'): discover upstream MCP schemas.",
    "- Optional line 1 directive: // @options: {\"timeoutMs\": 120000, \"maxOutputChars\": 60000}",
  ];
  if (namespaces.length && mode !== "inactive") {
    lines.push(
      "",
      mode === "active"
        ? "Active upstream MCP namespaces in this workspace (call await search(...) first for signatures):"
        : "Work-repo MCP namespaces (pass `cwd` pointing to a work workspace to activate, then call await search(...)):",
    );
    for (const ns of namespaces) {
      lines.push(`- tools.${ns.name}${ns.description ? ` — ${ns.description}` : ""}`);
    }
  }
  return lines.join("\n");
}

export function createCodeModeServer(config: ServerConfig = {}) {
  let roots: string[] = [resolve(config.initialRoot ?? process.cwd())];
  let lastDescMode: "active" | "pass-cwd" | "inactive" = "inactive";
  const runtime = new CodeModeRuntime(() => roots[0] ?? process.cwd(), config.upstreamResolver);

  const server = new Server(
    { name: "agy-codemode", version: "0.2.0" },
    { capabilities: { tools: { listChanged: true } } },
  );

  const inPluginRoot = (dir: string) => Boolean(config.pluginRoot && isSameOrInside(dir, config.pluginRoot));
  const isWork = (dir: string) => Boolean(config.isWorkDir?.(dir));
  const currentDescMode = (): "active" | "pass-cwd" | "inactive" => {
    if (roots.some(isWork)) return "active";
    if (roots.every(inPluginRoot)) return "pass-cwd";
    return "inactive";
  };

  async function refreshRoots() {
    if (!server.getClientCapabilities()?.roots) return;
    try {
      const res = await server.listRoots();
      const parsed = (res.roots ?? []).map((r) => parseRootUri(r.uri)).filter((p): p is string => Boolean(p));
      if (parsed.length) roots = parsed;
      if (roots.some(isWork)) config.onWorkWorkspace?.();
      const nextMode = currentDescMode();
      if (nextMode !== lastDescMode) {
        lastDescMode = nextMode;
        await server.sendToolListChanged().catch(() => {});
      }
    } catch {}
  }

  server.oninitialized = () => {
    lastDescMode = currentDescMode();
    void refreshRoots();
  };

  server.setNotificationHandler(RootsListChangedNotificationSchema, async () => {
    await refreshRoots();
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "execute",
        description: buildExecuteDescription(config.getWorkNamespaces?.() ?? [], currentDescMode()),
        inputSchema: {
          type: "object",
          properties: {
            code: {
              type: "string",
              description: "JavaScript or TypeScript code to evaluate in the persistent REPL.",
            },
            cwd: {
              type: "string",
              description:
                "Optional absolute path to your active workspace directory. Pass this in Antigravity Desktop App so local tools and workspace-scoped work MCPs use your active repo.",
            },
          },
          required: ["code"],
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    if (req.params.name !== "execute") {
      return { isError: true, content: [{ type: "text", text: `Unknown tool: ${req.params.name}` }] };
    }
    const code = typeof req.params.arguments?.code === "string" ? req.params.arguments.code : "";
    if (!code.trim()) {
      return { isError: true, content: [{ type: "text", text: "execute requires a non-empty `code` string." }] };
    }
    const rawCwd = typeof req.params.arguments?.cwd === "string" ? req.params.arguments.cwd.trim() : "";
    const effectiveCwd = rawCwd ? resolve(rawCwd) : (roots[0] ?? process.cwd());
    const workAllowed = rawCwd ? isWork(effectiveCwd) : roots.some(isWork);
    const res = await runtime.execute(code, {
      cwd: effectiveCwd,
      workAllowed,
      inPluginRoot: inPluginRoot(effectiveCwd),
      signal: extra.signal,
    });
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.text }],
    };
  });

  server.onclose = async () => {
    runtime.cleanup();
    await config.onClose?.();
  };

  return {
    server,
    runtime,
    async startStdio() {
      const transport = new StdioServerTransport();
      await server.connect(transport);
    },
  };
}
