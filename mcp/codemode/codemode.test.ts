import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createAuthFetch, getAuthStatus, NeedsAuthError, readAgyToken } from "./auth.ts";
import { truncateMiddle } from "./builtins.ts";
import { isWorkWorkspace, loadWorkCatalog } from "./catalog.ts";
import { CodeModeRuntime } from "./runtime.ts";
import { UpstreamPool } from "./upstreams.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "cm-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("builtins & REPL runtime", () => {
  test("persists top-level vars and store()/load() across calls and supports read/grep/glob/bash/fetch", async () => {
    const dir = makeTempDir("cm-rt-");
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "alpha.txt"), "hello world\nneedle line\nbye\n");
    writeFileSync(join(dir, "sub", "beta.ts"), "export const answer = 42;\n");

    const httpSrv = Bun.serve({
      port: 0,
      fetch: () => new Response(JSON.stringify({ ok: true, from: "mock-http" }), { headers: { "content-type": "application/json" } }),
    });

    const rt = new CodeModeRuntime(() => dir);
    try {
      const r1 = await rt.execute(`
        const base = 40;
        store("tag", "v1");
        const [rd, gr, gl, sh, ht] = await Promise.all([
          tools.read({ path: "alpha.txt", lineNumbers: true }),
          tools.grep({ pattern: "needle" }),
          tools.glob({ pattern: "*.ts" }),
          tools.bash({ command: "printf 'hi-shell'" }),
          fetch("${httpSrv.url}").then((r) => r.json()),
        ]);
        ({ rd: rd.content, gr: gr.matches[0]?.file, gl: gl.files, sh: sh.output, ht })
      `);
      expect(r1.ok, r1.text).toBe(true);
      const parsed = JSON.parse(r1.text);
      expect(parsed.rd).toContain("2: needle line");
      expect(parsed.gr).toBe("alpha.txt");
      expect(parsed.gl).toEqual(["sub/beta.ts"]);
      expect(parsed.sh).toBe("hi-shell");
      expect(parsed.ht).toEqual({ ok: true, from: "mock-http" });

      const r2 = await rt.execute(`({ sum: base + 2, tag: load("tag"), allKeys: keys() })`);
      expect(r2.ok, r2.text).toBe(true);
      expect(JSON.parse(r2.text)).toEqual({ sum: 42, tag: "v1", allKeys: ["tag"] });
    } finally {
      rt.cleanup();
      httpSrv.stop(true);
    }
  });

  test("does not expose edit or write builtins and rejects unknown tool paths cleanly", async () => {
    const dir = makeTempDir("cm-ro-");
    const rt = new CodeModeRuntime(() => dir);
    try {
      const res = await rt.execute(`await tools.edit({ path: "a.txt", oldText: "a", newText: "b" })`);
      expect(res.ok).toBe(false);
      expect(res.text).toContain("Unknown tool");
    } finally {
      rt.cleanup();
    }
  });

  test("spills oversized output to temp file and preserves UTF-8 boundaries in truncateMiddle", async () => {
    const emoji = "🚀".repeat(50);
    const t = truncateMiddle(`START_${emoji}_END`, 40);
    expect(t.truncated).toBe(true);
    expect(t.content.startsWith("START_")).toBe(true);
    expect(t.content.endsWith("_END")).toBe(true);
    expect(t.content).not.toContain("\uFFFD");

    const dir = makeTempDir("cm-spill-");
    const rt = new CodeModeRuntime(() => dir);
    try {
      const r = await rt.execute(`// @options: {"maxOutputChars": 1200}\n"X".repeat(3000)`);
      expect(r.ok).toBe(true);
      expect(r.spilledPath).toBeTruthy();
      expect(readFileSync(r.spilledPath!, "utf8").length).toBe(3000);
    } finally {
      rt.cleanup();
    }
  });
});

describe("catalog & read-only Antigravity OAuth token store", () => {
  test("matches work workspaces including subdirectories", () => {
    const home = makeTempDir("cm-home-");
    const workDir = join(home, "Code", "patrol");
    const subDir = join(workDir, "src");
    const otherDir = join(home, "Code", "dotfiles");
    mkdirSync(subDir, { recursive: true });
    mkdirSync(otherDir, { recursive: true });

    const catPath = join(home, "work.json");
    writeFileSync(
      catPath,
      JSON.stringify({
        projects: ["Code/patrol"],
        servers: { demo: { url: "https://demo.example.com/mcp", description: "Demo" } },
      }),
    );

    const cat = loadWorkCatalog(catPath, home);
    expect(isWorkWorkspace([workDir], cat)).toBe(true);
    expect(isWorkWorkspace([subDir], cat)).toBe(true);
    expect(isWorkWorkspace([otherDir], cat)).toBe(false);
  });

  test("picks freshest non-expired token across AGY App & CLI stores and reports expired tokens cleanly", () => {
    const dir = makeTempDir("cm-agy-");
    const cliDir = join(dir, "antigravity-cli");
    const appDir = join(dir, "antigravity");
    mkdirSync(cliDir, { recursive: true });
    mkdirSync(appDir, { recursive: true });

    const cliStore = join(cliDir, "mcp_oauth_tokens.json");
    const appStore = join(appDir, "mcp_oauth_tokens.json");
    const futureSoon = new Date(Date.now() + 60 * 60_000).toISOString();
    const futureLater = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    const past = new Date(Date.now() - 60_000).toISOString();

    writeFileSync(
      cliStore,
      JSON.stringify({
        "https://mcp.notion.com/mcp": { token: { access_token: "cli-soon", token_type: "bearer", expiry: futureSoon } },
        "https://metabase.example.com/mcp": { token: { access_token: "cli-expired", token_type: "Bearer", expiry: past } },
      }),
      { mode: 0o600 },
    );
    writeFileSync(
      appStore,
      JSON.stringify({
        "https://mcp.notion.com/mcp": { token: { access_token: "app-later", token_type: "bearer", expiry: futureLater } },
        "https://mcp.figma.com/mcp": { token: { access_token: "figma-app-tok", token_type: "bearer", expiry: futureLater } },
      }),
      { mode: 0o600 },
    );

    const notion = readAgyToken("https://mcp.notion.com/mcp", [cliStore, appStore]);
    expect(notion.status).toBe("ready");
    if (notion.status === "ready") {
      expect(notion.accessToken).toBe("app-later");
      expect(notion.tokenType).toBe("Bearer");
      expect(notion.source).toBe("agy-app");
    }

    const figma = readAgyToken("https://mcp.figma.com/mcp", [cliStore, appStore]);
    expect(figma.status).toBe("ready");

    const mb = readAgyToken("https://metabase.example.com/mcp", [cliStore, appStore]);
    expect(mb.status).toBe("expired");

    const st = getAuthStatus("metabase", { url: "https://metabase.example.com/mcp" }, [cliStore, appStore]);
    expect(st.status).toBe("expired");
    expect(st.detail).toContain("refresh via native AGY");
  });

  test("re-reads AGY store once on HTTP 401 when AGY refreshes concurrently", async () => {
    const dir = makeTempDir("cm-refresh-");
    const storePath = join(dir, "mcp_oauth_tokens.json");
    const future = new Date(Date.now() + 3600_000).toISOString();
    writeFileSync(
      storePath,
      JSON.stringify({ "http://127.0.0.1/mcp": { token: { access_token: "stale-tok", token_type: "Bearer", expiry: future } } }),
      { mode: 0o600 },
    );

    let hits = 0;
    const srv = Bun.serve({
      port: 0,
      fetch(req) {
        hits++;
        const auth = req.headers.get("authorization");
        if (auth === "Bearer stale-tok") {
          // Simulate AGY refreshing the token file concurrently
          writeFileSync(
            storePath,
            JSON.stringify({ [srv.url.href]: { token: { access_token: "fresh-tok", token_type: "Bearer", expiry: future } } }),
            { mode: 0o600 },
          );
          return new Response("unauthorized", { status: 401 });
        }
        return new Response(JSON.stringify({ auth }), { headers: { "content-type": "application/json" } });
      },
    });

    try {
      // Seed with actual server URL
      writeFileSync(
        storePath,
        JSON.stringify({ [srv.url.href]: { token: { access_token: "stale-tok", token_type: "Bearer", expiry: future } } }),
        { mode: 0o600 },
      );
      const authFetch = createAuthFetch("demo", { url: srv.url.href }, [storePath]);
      const res = await authFetch(srv.url.href);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ auth: "Bearer fresh-tok" });
      expect(hits).toBe(2);

      // If token is unchanged on 401, throws NeedsAuthError
      const failSrv = Bun.serve({ port: 0, fetch: () => new Response("nope", { status: 401 }) });
      try {
        writeFileSync(
          storePath,
          JSON.stringify({ [failSrv.url.href]: { token: { access_token: "bad-tok", token_type: "Bearer", expiry: future } } }),
          { mode: 0o600 },
        );
        const failFetch = createAuthFetch("bad", { url: failSrv.url.href }, [storePath]);
        await expect(failFetch(failSrv.url.href)).rejects.toBeInstanceOf(NeedsAuthError);
      } finally {
        failSrv.stop(true);
      }
    } finally {
      srv.stop(true);
    }
  });
});

describe("upstream Streamable HTTP pool & BM25 search", () => {
  test("discovers and invokes upstream MCP tools via AGY OAuth token store", async () => {
    const dir = makeTempDir("cm-up-");
    const storePath = join(dir, "mcp_oauth_tokens.json");
    const future = new Date(Date.now() + 3600_000).toISOString();

    const httpSrv = Bun.serve({
      port: 0,
      async fetch(req) {
        if (req.headers.get("authorization") !== "Bearer agy-valid-token") {
          return new Response("unauthorized", { status: 401 });
        }
        const mcp = new Server({ name: "mock-up", version: "1.0.0" }, { capabilities: { tools: {} } });
        mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            {
              name: "list_accounts",
              description: "List available New Relic accounts",
              inputSchema: { type: "object", properties: { limit: { type: "number" } } },
            },
            {
              name: "run_query",
              description: "Run an NRQL telemetry query",
              inputSchema: { type: "object", properties: { nrql: { type: "string" } }, required: ["nrql"] },
            },
          ],
        }));
        mcp.setRequestHandler(CallToolRequestSchema, async (call) => ({
          content: [{ type: "text", text: JSON.stringify({ called: call.params.name, args: call.params.arguments }) }],
        }));
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await mcp.connect(transport);
        return transport.handleRequest(req);
      },
    });

    const url = `${httpSrv.url.origin}/mcp`;
    writeFileSync(
      storePath,
      JSON.stringify({ [url]: { token: { access_token: "agy-valid-token", token_type: "bearer", expiry: future } } }),
      { mode: 0o600 },
    );

    const pool = new UpstreamPool({ mock: { url, description: "Mock MCP" } }, [storePath]);
    const rt = new CodeModeRuntime(() => dir, pool);

    try {
      // Inactive when workAllowed is false
      const inactive = await rt.execute(`await search("accounts")`, { workAllowed: false, inPluginRoot: true });
      expect(inactive.ok).toBe(true);
      const inactiveParsed = JSON.parse(inactive.text);
      expect(inactiveParsed.items).toEqual([]);
      expect(inactiveParsed.hint).toContain("pass cwd");

      // Active when workAllowed is true (e.g. cwd points to a work repo)
      const res = await rt.execute(
        `
        const found = await search("accounts");
        const desc = describe("mock.run_query");
        const out = await tools.mock.list_accounts({ limit: 5 });
        ({ first: found.items[0]?.path, sig: desc?.signature, out })
      `,
        { workAllowed: true },
      );
      expect(res.ok, res.text).toBe(true);
      const parsed = JSON.parse(res.text);
      expect(parsed.first).toBe("tools.mock.list_accounts");
      expect(parsed.sig).toBe("tools.mock.run_query({ nrql: string })");
      expect(parsed.out).toEqual({ called: "list_accounts", args: { limit: 5 } });
    } finally {
      await pool.closeAll();
      rt.cleanup();
      httpSrv.stop(true);
    }
  });
});

describe("stdio MCP server", () => {
  test("exposes only execute tool over stdio JSON-RPC", async () => {
    const dir = makeTempDir("cm-stdio-");
    const workPath = join(dir, "work.json");
    writeFileSync(workPath, JSON.stringify({ projects: [], servers: {} }));

    const proc = Bun.spawn([process.execPath, "--no-env-file", join(import.meta.dir, "cli.ts"), "serve", "--cwd", dir], {
      env: { ...process.env, AGY_CODEMODE_WORK_JSON: workPath },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    const nextMessage = async () => {
      while (true) {
        const nl = buf.indexOf("\n");
        if (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) return JSON.parse(line);
        }
        const chunk = await reader.read();
        if (chunk.done) throw new Error("EOF from stdio server");
        buf += decoder.decode(chunk.value, { stream: true });
      }
    };

    const send = (msg: unknown) => proc.stdin.write(JSON.stringify(msg) + "\n");
    const call = async (req: { jsonrpc: "2.0"; id: number; method: string; params: unknown }) => {
      send(req);
      while (true) {
        const msg = await nextMessage();
        if (msg.method === "roots/list" && msg.id !== undefined) {
          send({ jsonrpc: "2.0", id: msg.id, result: { roots: [{ uri: `file://${dir}`, name: "test" }] } });
          continue;
        }
        if (msg.id === req.id) return msg;
      }
    };

    try {
      const initRes = await call({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: { roots: { listChanged: true } }, clientInfo: { name: "test", version: "1.0" } },
      });
      expect(initRes.result.serverInfo.name).toBe("agy-codemode");

      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      const listRes = await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      expect(listRes.result.tools.map((t: any) => t.name)).toEqual(["execute"]);

      const callRes = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "execute", arguments: { code: "20 + 22" } } });
      expect(callRes.result.isError).toBe(false);
      expect(callRes.result.content[0].text).toBe("42");
    } finally {
      proc.kill();
      await proc.exited;
    }
  });

  test("supports per-call cwd for Antigravity Desktop App (started in PLUGIN_ROOT without roots/list)", async () => {
    const home = makeTempDir("cm-desktop-");
    const pluginDir = join(home, "plugin");
    const workDir = join(home, "work-repo");
    const personalDir = join(home, "personal-repo");
    mkdirSync(pluginDir, { recursive: true });
    mkdirSync(workDir, { recursive: true });
    mkdirSync(personalDir, { recursive: true });
    writeFileSync(join(workDir, "marker.txt"), "WORK-REPO-FILE\n");
    writeFileSync(join(personalDir, "marker.txt"), "PERSONAL-REPO-FILE\n");

    const workPath = join(home, "work.json");
    writeFileSync(
      workPath,
      JSON.stringify({
        projects: ["work-repo"],
        servers: { demo: { url: "https://demo.example.com/mcp", description: "Demo MCP" } },
      }),
    );

    const proc = Bun.spawn([process.execPath, "--no-env-file", join(import.meta.dir, "cli.ts"), "serve", "--cwd", pluginDir], {
      env: {
        ...process.env,
        HOME: home,
        PLUGIN_ROOT: pluginDir,
        AGY_CODEMODE_WORK_JSON: workPath,
        AGY_CODEMODE_AGY_TOKEN_FILES: "",
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const nextMessage = async () => {
      while (true) {
        const nl = buf.indexOf("\n");
        if (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) return JSON.parse(line);
        }
        const chunk = await reader.read();
        if (chunk.done) throw new Error("EOF");
        buf += decoder.decode(chunk.value, { stream: true });
      }
    };
    const send = (msg: unknown) => proc.stdin.write(JSON.stringify(msg) + "\n");
    const call = async (req: { jsonrpc: "2.0"; id: number; method: string; params: unknown }) => {
      send(req);
      while (true) {
        const msg = await nextMessage();
        if (msg.id === req.id) return msg;
      }
    };

    try {
      await call({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "agy-desktop", version: "2.43.1" } },
      });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });

      // Tool description advertises work namespaces + cwd parameter in plugin-root mode
      const listRes = await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      expect(listRes.result.tools[0].inputSchema.properties.cwd).toBeDefined();
      expect(listRes.result.tools[0].description).toContain("tools.demo");

      // Without cwd -> plugin-root hint returned
      const noCwd = await call({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "execute", arguments: { code: `await search("demo")` } },
      });
      expect(JSON.parse(noCwd.result.content[0].text).hint).toContain("pass cwd");

      // With workDir cwd -> local tools read workDir AND work servers are active
      const inWork = await call({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            cwd: workDir,
            code: `({ file: (await tools.read({ path: "marker.txt" })).content.trim(), servers: (await search("")).servers.map((s) => s.name) })`,
          },
        },
      });
      expect(JSON.parse(inWork.result.content[0].text)).toEqual({ file: "WORK-REPO-FILE", servers: ["demo"] });

      // With personalDir cwd -> local tools read personalDir AND work servers stay inactive (no cross-window leak)
      const inPersonal = await call({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            cwd: personalDir,
            code: `({ file: (await tools.read({ path: "marker.txt" })).content.trim(), servers: (await search("")).servers })`,
          },
        },
      });
      expect(JSON.parse(inPersonal.result.content[0].text)).toEqual({ file: "PERSONAL-REPO-FILE", servers: [] });
    } finally {
      proc.kill();
      await proc.exited;
    }
  });
});
