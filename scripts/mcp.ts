import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

type Client = "opencode" | "pi" | "agy";
type Server = {
  url: string;
  headers?: Record<string, string>;
  scope?: string;
  description?: string;
  pi?: { name?: string; url?: string };
};
type Config = Record<string, unknown>;

const home = resolve(homedir());
const state = ".local/state/dotfiles/mcp";
const catalog = join(import.meta.dir, "../mcp");
const files = {
  opencode: "opencode.json",
  pi: ".pi/mcp.json",
  agy: ".agents/mcp_config.json",
};
const clients = Object.keys(files) as Client[];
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
function safeParents(path: string) {
  check(path.startsWith(home + "/"), `Outside home: ${path}`);
  for (let dir = dirname(path); dir !== home; dir = dirname(dir)) {
    const info = stat(dir);
    check(!info || info.isDirectory(), `Unsafe directory: ${dir}`);
  }
}

function checkSecret(name: unknown) {
  check(
    typeof name === "string" && /^[A-Z][A-Z0-9_]*$/.test(name),
    "Headers must reference private file names",
  );
  const path = join(home, state, "secrets", name);
  safeParents(path);
  const info = stat(path);
  check(
    info?.isFile() && info.uid === process.getuid!() && (info.mode & 0o077) === 0,
    `Need an owner-only file: ${label(path)} (mode 600)`,
  );
  const value = readFileSync(path, "utf8").replace(/\n$/, "");
  check(
    value && value === value.trim() && !/[\r\n\0]/.test(value),
    `Expected one nonempty header value in ${label(path)}`,
  );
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

function render(client: Client, server: Server): Config {
  const url = (client === "pi" && server.pi?.url) || server.url;
  check(
    typeof url === "string" && url.startsWith("https://") && URL.canParse(url),
    "Expected an HTTPS server URL",
  );
  const entry: Config = client === "agy" ? { serverUrl: url } : { url };
  if (client === "opencode") entry.type = "remote";
  if (client === "pi" && server.description) entry.description = server.description;
  if (client !== "agy" && server.scope) entry.oauth = { scope: server.scope };
  if (server.headers) {
    const headers = Object.entries(object(server.headers, "headers"));
    check(headers.length, "Expected at least one header");
    for (const [key, name] of headers) {
      check(/^[A-Za-z0-9_-]+$/.test(key), "Invalid header name");
      checkSecret(name);
    }
    if (client === "agy") return agyBridge(url, server.headers);
    if (client === "opencode" && !server.scope) entry.oauth = false;
    entry.headers = Object.fromEntries(
      headers.map(([key, name]) => {
        const file = `${state}/secrets/${name}`;
        return [key, client === "opencode" ? `{file:~/${file}}` : `!/bin/cat "$HOME/${file}"`];
      }),
    );
  }
  return entry;
}

function changes(before: Config, after: Config) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names]
    .filter((k) => !isDeepStrictEqual(before[k], after[k]))
    .map((k) => (!Object.hasOwn(after, k) ? "-" : !Object.hasOwn(before, k) ? "+" : "~") + k);
}

type Update = { path: string; reason: string; content: Config };

function write(update: Update) {
  const { path } = update;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${crypto.randomUUID()}`;
  writeFileSync(temp, JSON.stringify(update.content, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

function configUpdate(path: string, client: Client, desired: Config): Update | undefined {
  const info = stat(path);
  check(!info || info.isFile(), `Expected regular file: ${path}`);
  const config = info ? object(json(path), path) : {};
  const mcp = client === "opencode" ? object((config.mcp ??= {}), path) : config;
  const key = client === "opencode" ? "servers" : "mcpServers";
  const diff = changes(object(mcp[key] ?? {}, path), desired);
  if (!diff.length && info && !(info.mode & 0o077)) return;
  mcp[key] = desired;
  return { path, content: config, reason: diff.join(" ") || "mode 600" };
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
      const name = (client === "pi" && server.pi?.name) || key;
      check(
        /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) && !Object.hasOwn(desired, name),
        `Invalid or duplicate server in work.json: ${name}`,
      );
      desired[name] = render(client, server);
    }
    for (const dir of projects) {
      const root = resolve(home, dir);
      check(relative(home, root) === dir && dir && root.startsWith(home + "/"), `Invalid project: ${dir}`);
      const update = configUpdate(projectFile(root, client), client, desired);
      if (update) updates.push(update);
    }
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
