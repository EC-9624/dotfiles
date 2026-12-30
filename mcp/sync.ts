import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readSecretFile, safeParentsUnderHome } from "./secrets.ts";

type Client = "opencode" | "pi" | "agy" | "claude" | "codex";
type Server = {
  url: string;
  headers?: Record<string, string>;
  scope?: string;
  description?: string;
  claude?: boolean;
  codex?: boolean;
  pi?: { name?: string; url?: string };
};
type Config = Record<string, unknown>;

const home = resolve(homedir());
const state = ".local/state/dotfiles/mcp";
const catalog = import.meta.dir;
const files: Record<Client, string> = {
  opencode: "opencode.json",
  pi: ".pi/mcp.json",
  agy: ".agents/mcp_config.json",
  claude: ".mcp.json",
  codex: ".codex/config.toml",
};
const clients = Object.keys(files) as Client[];
const TOML_BEGIN = "# BEGIN dotfiles mcp/sync";
const TOML_END = "# END dotfiles mcp/sync";
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const label = (path: string) => "~/" + relative(home, path);

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function object(value: unknown, path: string): Config {
  check(value && typeof value === "object" && !Array.isArray(value), `Expected an object in ${path}`);
  return value as Config;
}

function json(path: string) {
  const raw = readFileSync(path, "utf8");
  try {
    return JSON.parse(raw);
  } catch {
    // Parser diagnostics can contain credentials.
    throw new Error(`Invalid JSON in ${path}`);
  }
}

// Never follow a checkout's directory symlinks when writing configs.
const safeParents = (path: string) => safeParentsUnderHome(path, home);

function checkSecret(name: unknown) {
  check(
    typeof name === "string" && /^[A-Z][A-Z0-9_]*$/.test(name),
    "Headers must reference private file names",
  );
  readSecretFile(name, { checkHomeParents: true });
}

function checkCodexProjectTrust(projectRoots: string[]) {
  const cfgPath = join(home, ".codex", "config.toml");
  if (!stat(cfgPath)) return;
  const text = readFileSync(cfgPath, "utf8");
  for (const root of projectRoots) {
    const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const trusted = new RegExp(`\\[projects\\."${escaped}"\\][^\\[]*?trust_level\\s*=\\s*"trusted"`).test(text);
    if (!trusted) {
      console.log(`warn: Codex project not trusted in ~/.codex/config.toml: ${label(root)} (.codex/config.toml will be ignored until trusted)`);
    }
  }
}

function headersHelperCommand(serverName: string): string {
  const helper = join(home, ".local/bin/mcp-headers");
  check(stat(helper), `Missing ${label(helper)} (run ./dot stow)`);
  return `${helper} ${serverName}`;
}

// AGY ignores out-of-workspace links and sends header placeholders literally.
// mcp-remote reads the private files at startup. Only file names enter argv.
function agyBridge(url: string, headers: Record<string, string>) {
  const node = Bun.which("node");
  const proxy = join(catalog, "node_modules/mcp-remote/dist/proxy.js");
  check(node, "Node.js is required for AGY header authentication");
  check(stat(proxy)?.isFile(), "Run bun install --cwd mcp --frozen-lockfile --ignore-scripts");
  const commands = Object.entries(headers).map(
    ([key, name]) => `/usr/bin/awk '{print "${key}: " $0}' "$HOME/${state}/secrets/${name}"`,
  );
  return {
    command: node,
    args: [
      proxy,
      url,
      "--transport",
      "http-only",
      "--no-oauth",
      "--silent",
      "--header-command",
      commands.join(" && "),
    ],
  };
}

function render(client: Client, name: string, server: Server): Config {
  const url = (client === "pi" && server.pi?.url) || server.url;
  check(
    typeof url === "string" && url.startsWith("https://") && URL.canParse(url),
    "Expected an HTTPS server URL",
  );
  const entry: Config = client === "agy" ? { serverUrl: url } : { url };
  if (client === "opencode") entry.type = "remote";
  if (client === "claude") entry.type = "http";
  if (client === "pi" && server.description) entry.description = server.description;
  if (server.scope) {
    if (client === "opencode" || client === "pi") entry.oauth = { scope: server.scope };
    else if (client === "claude") entry.oauth = { scopes: server.scope };
    else if (client === "codex") entry.scopes = server.scope.trim().split(/\s+/).filter(Boolean);
  }
  if (server.headers) {
    const headers = Object.entries(object(server.headers, "headers"));
    check(headers.length, "Expected at least one header");
    for (const [key, secret] of headers) {
      check(/^[A-Za-z0-9_-]+$/.test(key), "Invalid header name");
      checkSecret(secret);
    }
    if (client === "agy") return agyBridge(url, server.headers);
    if (client === "claude") {
      entry.headersHelper = headersHelperCommand(name);
      return entry;
    }
    if (client === "codex") {
      entry.http_headers_helper = headersHelperCommand(name);
      return entry;
    }
    if (client === "opencode" && !server.scope) entry.oauth = false;
    entry.headers = Object.fromEntries(
      headers.map(([key, secret]) => {
        const file = `${state}/secrets/${secret}`;
        return [key, client === "opencode" ? `{file:~/${file}}` : `!/bin/cat "$HOME/${file}"`];
      }),
    );
  }
  return entry;
}

function renderCodexTomlBlock(desired: Config): string {
  const sections = Object.entries(desired).map(([name, raw]) => {
    const s = raw as { url: string; scopes?: string[]; http_headers_helper?: string };
    const lines = [`[mcp_servers.${name}]`, `url = ${JSON.stringify(s.url)}`];
    if (s.scopes?.length) lines.push(`scopes = [${s.scopes.map((x) => JSON.stringify(x)).join(", ")}]`);
    if (s.http_headers_helper) lines.push(`http_headers_helper = ${JSON.stringify(s.http_headers_helper)}`);
    return lines.join("\n");
  });
  return [TOML_BEGIN, ...sections, TOML_END].join("\n\n").replace(`${TOML_BEGIN}\n\n`, `${TOML_BEGIN}\n`).replace(`\n\n${TOML_END}`, `\n${TOML_END}`);
}

function parseCodexManagedSections(block: string): Record<string, string> {
  const map: Record<string, string> = {};
  let current: string | undefined;
  for (const line of block.split(/\r?\n/)) {
    if (line === TOML_BEGIN || line === TOML_END) continue;
    const m = line.match(/^\[mcp_servers\.([a-zA-Z0-9][a-zA-Z0-9_-]*)\]$/);
    if (m?.[1]) {
      current = m[1];
      map[current] = line;
    } else if (current && line.trim()) {
      map[current] += `\n${line}`;
    }
  }
  return map;
}

function changes(before: Config, after: Config) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names]
    .filter((k) => !isDeepStrictEqual(before[k], after[k]))
    .map((k) => (!Object.hasOwn(after, k) ? "-" : !Object.hasOwn(before, k) ? "+" : "~") + k);
}

type Update = { path: string; reason: string; raw: string };

function write(update: Update) {
  const { path } = update;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${crypto.randomUUID()}`;
  writeFileSync(temp, update.raw, { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

function tomlUpdate(path: string, desired: Config): Update | undefined {
  const info = stat(path);
  check(!info || info.isFile(), `Expected regular file: ${path}`);
  const existing = info ? readFileSync(path, "utf8") : "";
  const block = renderCodexTomlBlock(desired);

  const beginIdx = existing.indexOf(TOML_BEGIN);
  const endIdx = existing.indexOf(TOML_END);
  check((beginIdx === -1) === (endIdx === -1) && (beginIdx === -1 || endIdx > beginIdx), `Malformed managed block in ${path}`);

  const beforeBlock = beginIdx !== -1 ? existing.slice(beginIdx, endIdx + TOML_END.length) : "";
  const diff = changes(parseCodexManagedSections(beforeBlock), parseCodexManagedSections(block));
  if (!diff.length && info && !(info.mode & 0o077)) return;

  let next: string;
  if (beginIdx !== -1) {
    next = existing.slice(0, beginIdx) + block + existing.slice(endIdx + TOML_END.length);
  } else if (existing.trim()) {
    next = existing.replace(/\s*$/, "\n\n") + block + "\n";
  } else {
    next = block + "\n";
  }
  return { path, raw: next, reason: diff.join(" ") || "mode 600" };
}

function configUpdate(path: string, client: Client, desired: Config): Update | undefined {
  if (client === "codex") return tomlUpdate(path, desired);
  const info = stat(path);
  check(!info || info.isFile(), `Expected regular file: ${path}`);
  const config = info ? object(json(path), path) : {};
  const mcp = client === "opencode" ? object((config.mcp ??= {}), path) : config;
  const key = client === "opencode" ? "servers" : "mcpServers";
  const diff = changes(object(mcp[key] ?? {}, path), desired);
  if (!diff.length && info && !(info.mode & 0o077)) return;
  mcp[key] = desired;
  return { path, raw: JSON.stringify(config, null, 2) + "\n", reason: diff.join(" ") || "mode 600" };
}

function projectFile(root: string, client: Client) {
  const path = join(root, files[client]);
  safeParents(path);
  check(stat(root)?.isDirectory(), `Missing project: ${root}`);
  const ignored = Bun.spawnSync(["git", "-C", root, "check-ignore", "-q", "--", files[client]]);
  check(ignored.success, `Must be Git-ignored: ${label(path)} (check .git/info/exclude)`);
  return path;
}

function main(command = "list", ...args: string[]) {
  check(
    !args.length && ["list", "diff", "sync", "doctor"].includes(command),
    "Usage: ./dot mcp <list|diff|sync|doctor>",
  );
  const work = object(json(join(catalog, "work.json")), "work.json");
  const servers = object(work.servers, "work.json") as Record<string, Server>;
  const projects = work.projects;
  check(
    Array.isArray(projects) && projects.length && new Set(projects).size === projects.length,
    "Expected unique project paths in work.json",
  );
  if (command === "list") {
    console.log(`Work servers: ${Object.keys(servers).join(", ")}`);
    for (const dir of projects) console.log(`~/${dir}`);
    return;
  }
  const updates: Update[] = [];
  for (const client of clients) {
    const desired: Config = {};
    for (const [key, server] of Object.entries(servers)) {
      if (client === "claude" && server.claude === false) continue;
      if (client === "codex" && server.codex === false) continue;
      const name = (client === "pi" && server.pi?.name) || key;
      check(
        /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) && !Object.hasOwn(desired, name),
        `Invalid or duplicate server in work.json: ${name}`,
      );
      desired[name] = render(client, name, server);
    }
    for (const dir of projects) {
      const root = resolve(home, dir);
      check(relative(home, root) === dir && dir && root.startsWith(home + "/"), `Invalid project: ${dir}`);
      const update = configUpdate(projectFile(root, client), client, desired);
      if (update) updates.push(update);
    }
  }

  if (command === "doctor") {
    checkCodexProjectTrust(projects.map((dir) => resolve(home, dir)));
  }

  if (!updates.length) {
    console.log(`MCP in sync: ${projects.length} projects.`);
    return;
  }
  for (const change of updates) console.log(`${label(change.path)}: ${change.reason}`);
  if (command === "sync") {
    for (const change of updates) write(change);
    console.log(`Updated ${updates.length} files.`);
  } else {
    console.log(`${updates.length} files would change. Run ./dot mcp sync to apply.`);
    if (command === "doctor") process.exitCode = 1;
  }
}

try {
  main(...process.argv.slice(2));
} catch (error) {
  console.error("mcp:", error instanceof Error ? error.message : "failed");
  process.exitCode = 1;
}
