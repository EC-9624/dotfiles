import { lstatSync, readFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

export function mcpStateDir(override?: string): string {
  const custom = override ?? process.env.DOTFILES_MCP_STATE_DIR ?? process.env.AGY_CODEMODE_STATE_DIR;
  return custom ? resolve(custom) : join(resolve(homedir()), ".local", "state", "dotfiles", "mcp");
}

export function assertPrivateStat(info: Stats | undefined, filePath: string, label: string): void {
  if (!info?.isFile()) throw new Error(`Missing ${label}: ${filePath}`);
  if (process.getuid && info.uid !== process.getuid()) throw new Error(`${label} is not owned by current user: ${filePath}`);
  if ((info.mode & 0o077) !== 0) throw new Error(`${label} must be mode 600: ${filePath}`);
}

export function safeParentsUnderHome(filePath: string, home = resolve(homedir())): void {
  if (!filePath.startsWith(home + "/")) throw new Error(`Outside home: ${filePath}`);
  for (let dir = dirname(filePath); dir !== home; dir = dirname(dir)) {
    const info = lstatSync(dir, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error(`Unsafe directory: ${dir}`);
  }
}

export function readSecretFile(secretName: string, options: { stateDir?: string; checkHomeParents?: boolean } = {}): string {
  if (typeof secretName !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(secretName)) {
    throw new Error(`Invalid secret name: ${String(secretName)}`);
  }
  const filePath = join(mcpStateDir(options.stateDir), "secrets", secretName);
  const home = resolve(homedir());
  if (options.checkHomeParents && filePath.startsWith(home + "/")) safeParentsUnderHome(filePath, home);
  const display = filePath.startsWith(home + "/") ? "~/" + relative(home, filePath) : filePath;
  assertPrivateStat(lstatSync(filePath, { throwIfNoEntry: false }), filePath, `secret file (${display})`);
  const value = readFileSync(filePath, "utf8").replace(/\r?\n$/, "");
  if (!value || value !== value.trim() || /[\r\n\0]/.test(value)) {
    throw new Error(`Expected one non-empty header value in secret file ${secretName}`);
  }
  return value;
}

export function resolveSecretHeaders(
  headers: Record<string, string> | undefined,
  options?: { stateDir?: string; checkHomeParents?: boolean },
): Record<string, string> {
  if (!headers) return {};
  return Object.fromEntries(
    Object.entries(headers).map(([key, secret]) => {
      if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error(`Invalid header name: ${key}`);
      return [key, readSecretFile(secret, options)];
    }),
  );
}
