import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveSecretHeaders } from "./secrets.ts";

const catalogPath = process.env.DOTFILES_MCP_WORK_JSON || join(import.meta.dir, "work.json");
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

process.stdout.write(JSON.stringify(resolveSecretHeaders(server.headers)) + "\n");
