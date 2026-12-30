import { resolve } from "node:path";
import { Runtime } from "psychoscript";
import { getAuthStatus } from "./auth.ts";
import { RG_BIN } from "./builtins.ts";
import { hasWorkCatalog, isWorkWorkspace, loadWorkCatalog, type WorkCatalog } from "./catalog.ts";
import { createCodeModeServer } from "./server.ts";
import { UpstreamPool } from "./upstreams.ts";

function usage() {
  console.log(`Usage: agy-codemode <command>

  serve               Start the stdio MCP server (default)
  doctor [--offline]  Check runtime, static secrets, Antigravity OAuth tokens, and live upstreams`);
}

async function runServe(args: string[]) {
  const cwdIdx = args.indexOf("--cwd");
  const initialRoot = resolve(cwdIdx !== -1 && args[cwdIdx + 1] ? args[cwdIdx + 1]! : process.cwd());
  let catalog: WorkCatalog | undefined;
  let pool: UpstreamPool | undefined;

  if (hasWorkCatalog()) {
    try {
      catalog = loadWorkCatalog();
      pool = new UpstreamPool(catalog.servers);
      if (isWorkWorkspace([initialRoot], catalog)) pool.warmUp();
    } catch (error) {
      console.error("agy-codemode: failed to load work.json:", error instanceof Error ? error.message : String(error));
    }
  }

  await createCodeModeServer({
    initialRoot,
    pluginRoot: process.env.PLUGIN_ROOT,
    upstreamResolver: pool,
    isWorkDir: (dir) => Boolean(catalog && isWorkWorkspace([dir], catalog)),
    onWorkWorkspace: () => pool?.warmUp(),
    getWorkNamespaces: () => pool?.getSummaries() ?? [],
    onClose: () => pool?.closeAll(),
  }).startStdio();
}

async function runDoctor(args: string[]) {
  const offline = args.includes("--offline");
  let failed = false;

  const rgCheck = Bun.spawnSync([RG_BIN, "--version"]);
  if (rgCheck.success) console.log(`ok: rg (${rgCheck.stdout.toString().split("\n")[0]?.trim()})`);
  else {
    console.error("missing: rg (ripgrep)");
    failed = true;
  }

  try {
    await Runtime.warmup();
    const res = await Runtime.make({ typescript: true }).execute("const x: number = 40 + 2; x");
    if (res.ok && res.value === 42) console.log("ok: psychoscript runtime");
    else {
      console.error("error: psychoscript self-test failed");
      failed = true;
    }
  } catch (error) {
    console.error("error: psychoscript:", error instanceof Error ? error.message : String(error));
    failed = true;
  }

  if (!hasWorkCatalog()) {
    console.log("warn: mcp/work.json not found");
    if (failed) process.exitCode = 1;
    return;
  }

  const catalog = loadWorkCatalog();
  console.log(`ok: work.json (${catalog.projects.length} projects, ${Object.keys(catalog.servers).length} servers)`);
  const pool = new UpstreamPool(catalog.servers);
  const probes: Promise<void>[] = [];

  for (const [name, server] of Object.entries(catalog.servers)) {
    const st = getAuthStatus(name, server);
    if (st.status === "missing-secret") {
      console.error(`error: ${name}: ${st.detail}`);
      failed = true;
    } else if (st.status !== "ready") {
      console.log(`warn: ${name}: ${st.detail}`);
    } else if (offline) {
      console.log(`ok: ${name} (${st.detail})`);
    } else {
      probes.push(
        pool.connectAndWait(name).then((res) => {
          if (res.status === "connected") console.log(`ok: ${name} (${res.toolCount} tools, ${st.detail})`);
          else if (res.status === "needs-auth") console.log(`warn: ${name}: ${res.error ?? res.status}`);
          else {
            console.error(`error: ${name}: ${res.error ?? res.status}`);
            failed = true;
          }
        }),
      );
    }
  }

  if (probes.length) {
    await Promise.allSettled(probes);
    await pool.closeAll();
  }
  if (failed) process.exitCode = 1;
}

const [command = "serve", ...rest] = process.argv.slice(2);
(async () => {
  if (command === "serve") await runServe(rest);
  else if (command === "doctor") await runDoctor(rest);
  else {
    usage();
    if (!["-h", "--help", "help"].includes(command)) process.exitCode = 1;
  }
})().catch((error) => {
  console.error("agy-codemode:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
