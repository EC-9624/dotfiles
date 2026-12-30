import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const home = resolve(homedir());
const state = process.env.DOTFILES_MCP_STATE_DIR
  ? resolve(process.env.DOTFILES_MCP_STATE_DIR)
  : join(home, ".local", "state", "dotfiles", "mcp");
const catalogPath = process.env.DOTFILES_MCP_WORK_JSON || join(import.meta.dir, "work.json");

function readSecret(name: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error(`Invalid secret name: ${name}`);
  const filePath = join(state, "secrets", name);
  const info = lstatSync(filePath, { throwIfNoEntry: false });
  if (!info?.isFile() || (process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077) !== 0) {
    throw new Error(`Need owner-only mode 600 secret file: ${name}`);
  }
  const value = readFileSync(filePath, "utf8").replace(/\r?\n$/, "");
  if (!value || value !== value.trim() || /[\r\n\0]/.test(value)) {
    throw new Error(`Expected one non-empty header value in secret file ${name}`);
  }
  return value;
}

const serverName = process.argv[2] || process.env.CLAUDE_CODE_MCP_SERVER_NAME || "";
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(serverName)) {
  console.error("Usage: mcp-headers <server>");
  process.exit(1);
}

const work = JSON.parse(readFileSync(catalogPath, "utf8")) as {
  servers?: Record<string, { headers?: Record<string, string> }>;
};
const server = work.servers?.[serverName];
if (!server?.headers || typeof server.headers !== "object") {
  console.error(`mcp-headers: no static headers configured for "${serverName}"`);
  process.exit(1);
}

const headers: Record<string, string> = {};
for (const [key, secretName] of Object.entries(server.headers)) {
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error(`Invalid header name: ${key}`);
  headers[key] = readSecret(secretName);
}

process.stdout.write(JSON.stringify(headers) + "\n");
