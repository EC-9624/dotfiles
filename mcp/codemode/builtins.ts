import { readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

const DEFAULT_READ_LIMIT = 2000;
const MAX_READ_BYTES = 128 * 1024;
const DEFAULT_BASH_TIMEOUT_MS = 30_000;
const MAX_BASH_TIMEOUT_MS = 120_000;
const MAX_BASH_BYTES = 64 * 1024;
const MAX_FETCH_BYTES = 256 * 1024;
const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const MAX_GREP_LIMIT = 500;
const MAX_GLOB_LIMIT = 1000;

export const RG_BIN = Bun.which("rg") ?? "/opt/homebrew/bin/rg";

export type BuiltinContext = {
  getRoot: () => string;
  getSignal: () => AbortSignal | undefined;
};

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function sliceUtf8Start(buf: Buffer, maxBytes: number): string {
  let end = Math.min(maxBytes, buf.length);
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return utf8Decoder.decode(buf.subarray(0, end));
}

function sliceUtf8End(buf: Buffer, maxBytes: number): string {
  let start = Math.max(0, buf.length - maxBytes);
  while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start++;
  return utf8Decoder.decode(buf.subarray(start));
}

/** UTF-8-boundary-safe head+tail truncation so both error headers and trailing summaries survive. */
export function truncateMiddle(
  text: string,
  maxBytes: number,
  marker = (omittedBytes: number) => `\n... [${omittedBytes} bytes omitted] ...\n`,
): { content: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { content: text, truncated: false };
  const headBytes = Math.floor(maxBytes * 0.6);
  const tailBytes = Math.max(0, maxBytes - headBytes);
  const head = sliceUtf8Start(buf, headBytes);
  const tail = tailBytes > 0 ? sliceUtf8End(buf, tailBytes) : "";
  const omitted = Math.max(0, buf.length - Buffer.byteLength(head, "utf8") - Buffer.byteLength(tail, "utf8"));
  return { content: `${head}${marker(omitted)}${tail}`, truncated: true };
}

async function spawnWithAbort(
  cmd: string[],
  opts: { cwd: string; env?: Record<string, string | undefined>; timeoutMs?: number; signal?: AbortSignal },
): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
  const proc = Bun.spawn(cmd, { cwd: opts.cwd, env: opts.env, stdout: "pipe", stderr: "pipe" });
  let timedOut = false;

  const killProc = () => {
    try {
      proc.kill("SIGTERM");
    } catch {}
    setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
    }, 300).unref();
  };

  const timer = opts.timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        killProc();
      }, opts.timeoutMs)
    : undefined;

  opts.signal?.addEventListener("abort", killProc, { once: true });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode, timedOut };
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener("abort", killProc);
  }
}

function resolvePath(root: string, rawPath: string): string {
  if (!rawPath || typeof rawPath !== "string") throw new Error("path must be a non-empty string");
  return isAbsolute(rawPath) ? resolve(rawPath) : resolve(root, rawPath);
}

function displayPath(root: string, absPath: string): string {
  const rel = relative(root, absPath);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : absPath;
}

export function createBuiltins(ctx: BuiltinContext) {
  return {
    async read(input: { path: string; offset?: number; limit?: number; lineNumbers?: boolean }) {
      const root = ctx.getRoot();
      const absPath = resolvePath(root, input?.path);
      const stat = statSync(absPath, { throwIfNoEntry: false });
      if (!stat) throw new Error(`File not found: ${input?.path}`);
      if (stat.isDirectory()) throw new Error(`Path is a directory (use tools.glob): ${input?.path}`);

      const raw = readFileSync(absPath);
      if (raw.subarray(0, 8192).includes(0)) {
        throw new Error(`Refusing to read binary file (${raw.length} bytes): ${displayPath(root, absPath)}`);
      }
      const lines = raw.toString("utf8").split(/\r?\n/);
      const offset = Math.max(1, Math.floor(input.offset ?? 1));
      const limit = Math.max(1, Math.min(DEFAULT_READ_LIMIT, Math.floor(input.limit ?? DEFAULT_READ_LIMIT)));
      const slice = lines.slice(offset - 1, offset - 1 + limit);
      const joined = input.lineNumbers ? slice.map((l, i) => `${offset + i}: ${l}`).join("\n") : slice.join("\n");
      const { content, truncated: byteTruncated } = truncateMiddle(joined, MAX_READ_BYTES);
      return {
        path: displayPath(root, absPath),
        totalLines: lines.length,
        offset,
        linesRead: slice.length,
        truncated: byteTruncated || offset - 1 + slice.length < lines.length,
        content,
      };
    },

    async bash(input: { command: string; cwd?: string; timeoutMs?: number }) {
      if (!input?.command || typeof input.command !== "string") throw new Error("bash requires a command string");
      const root = ctx.getRoot();
      const cwd = input.cwd ? resolvePath(root, input.cwd) : root;
      const timeoutMs = Math.max(1_000, Math.min(MAX_BASH_TIMEOUT_MS, Math.floor(input.timeoutMs ?? DEFAULT_BASH_TIMEOUT_MS)));
      const started = Date.now();
      const res = await spawnWithAbort(["/bin/zsh", "-c", input.command], {
        cwd,
        env: { ...process.env, PAGER: "cat", GIT_PAGER: "cat" },
        timeoutMs,
        signal: ctx.getSignal(),
      });

      const combined = res.stdout && res.stderr ? `${res.stdout}${res.stdout.endsWith("\n") ? "" : "\n"}${res.stderr}` : res.stdout || res.stderr;
      const { content: output, truncated } = truncateMiddle(combined, MAX_BASH_BYTES);
      return {
        output: res.timedOut ? `${output}\n[timed out after ${timeoutMs}ms]` : output,
        exitCode: res.timedOut ? 124 : res.exitCode,
        truncated,
        wallTimeSeconds: Number(((Date.now() - started) / 1000).toFixed(2)),
      };
    },

    async grep(input: { pattern: string; path?: string; glob?: string; caseSensitive?: boolean; literal?: boolean; limit?: number }) {
      if (!input?.pattern || typeof input.pattern !== "string") throw new Error("grep requires a pattern string");
      const root = ctx.getRoot();
      const target = input.path ? resolvePath(root, input.path) : root;
      const limit = Math.max(1, Math.min(MAX_GREP_LIMIT, Math.floor(input.limit ?? 100)));
      const args = [RG_BIN, "--json", "--no-heading", "--color=never"];
      if (input.caseSensitive === false) args.push("-i");
      if (input.literal) args.push("-F");
      if (input.glob) args.push("-g", input.glob);
      args.push("--", input.pattern, target);

      const res = await spawnWithAbort(args, { cwd: root, timeoutMs: 20_000, signal: ctx.getSignal() });
      if (res.timedOut) throw new Error("grep timed out after 20000ms");
      if (res.exitCode > 1) throw new Error(res.stderr.trim() || `rg exited with code ${res.exitCode}`);

      const matches: Array<{ file: string; line: number; text: string }> = [];
      let truncated = false;
      for (const line of res.stdout.split("\n")) {
        if (!line) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.type !== "match") continue;
          if (matches.length >= limit) {
            truncated = true;
            break;
          }
          const rawFile = ev.data?.path?.text ?? "";
          matches.push({
            file: rawFile ? displayPath(root, resolve(root, rawFile)) : "",
            line: Number(ev.data?.line_number ?? 0),
            text: String(ev.data?.lines?.text ?? "").replace(/\r?\n$/, ""),
          });
        } catch {}
      }
      return { matches, count: matches.length, truncated };
    },

    async glob(input: { pattern: string; path?: string; hidden?: boolean; limit?: number }) {
      if (!input?.pattern || typeof input.pattern !== "string") throw new Error("glob requires a pattern string");
      const root = ctx.getRoot();
      const target = input.path ? resolvePath(root, input.path) : root;
      const limit = Math.max(1, Math.min(MAX_GLOB_LIMIT, Math.floor(input.limit ?? 200)));
      const args = [RG_BIN, "--files", "--color=never", "-g", input.pattern];
      if (input.hidden) args.push("--hidden");
      args.push(target);

      const res = await spawnWithAbort(args, { cwd: root, timeoutMs: 20_000, signal: ctx.getSignal() });
      if (res.timedOut) throw new Error("glob timed out after 20000ms");
      if (res.exitCode > 1) throw new Error(res.stderr.trim() || `rg --files exited with code ${res.exitCode}`);

      const all = res.stdout
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((p) => displayPath(root, resolve(root, p)))
        .sort();
      return { files: all.slice(0, limit), count: Math.min(all.length, limit), truncated: all.length > limit };
    },
  };
}

export async function hostFetch(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
  signal?: AbortSignal,
) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  const timeoutMs = Math.max(1_000, Math.min(60_000, Math.floor(init?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS)));
  const signals = [AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])];
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    headers: init?.headers,
    body: init?.body,
    signal: AbortSignal.any(signals),
  });
  const bodyText = truncateMiddle(Buffer.from(await res.arrayBuffer()).toString("utf8"), MAX_FETCH_BYTES).content;
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    url: res.url,
    headers: Object.fromEntries(res.headers.entries()),
    text: () => bodyText,
    json: () => JSON.parse(bodyText),
  };
}
