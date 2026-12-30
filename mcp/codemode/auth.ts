import { lstatSync, readFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { WorkServer } from "./catalog.ts";

const EXPIRY_SKEW_MS = 15_000;

export type AgyTokenLookup =
  | { status: "ready"; accessToken: string; tokenType: string; expiryMs?: number; source: string }
  | { status: "expired"; expiryMs: number; source: string }
  | { status: "missing" };

export type ServerAuthStatus = {
  status: "ready" | "missing-secret" | "missing" | "expired";
  detail: string;
};

export class NeedsAuthError extends Error {
  constructor(
    public readonly serverName: string,
    message: string,
  ) {
    super(message);
    this.name = "NeedsAuthError";
  }
}

function stateDir(): string {
  return process.env.AGY_CODEMODE_STATE_DIR
    ? resolve(process.env.AGY_CODEMODE_STATE_DIR)
    : join(homedir(), ".local", "state", "dotfiles", "mcp");
}

function agyTokenPaths(override?: string[]): string[] {
  if (override) return override;
  if (process.env.AGY_CODEMODE_AGY_TOKEN_FILES !== undefined) {
    return process.env.AGY_CODEMODE_AGY_TOKEN_FILES.split(":").map((p) => p.trim()).filter(Boolean);
  }
  const home = homedir();
  return [
    join(home, ".gemini", "antigravity-cli", "mcp_oauth_tokens.json"),
    join(home, ".gemini", "antigravity", "mcp_oauth_tokens.json"),
  ];
}

function assertPrivateStat(info: Stats | undefined, filePath: string, label: string): void {
  if (!info?.isFile()) throw new Error(`Missing ${label}: ${filePath}`);
  if (process.getuid && info.uid !== process.getuid()) throw new Error(`${label} is not owned by current user: ${filePath}`);
  if ((info.mode & 0o077) !== 0) throw new Error(`${label} must be mode 600: ${filePath}`);
}

function resolveStaticHeaders(server: WorkServer): Record<string, string> {
  if (!server.headers) return {};
  return Object.fromEntries(
    Object.entries(server.headers).map(([k, secret]) => {
      if (!/^[A-Z][A-Z0-9_]*$/.test(secret)) throw new Error(`Invalid secret name: ${secret}`);
      const filePath = join(stateDir(), "secrets", secret);
      assertPrivateStat(lstatSync(filePath, { throwIfNoEntry: false }), filePath, "secret file");
      const value = readFileSync(filePath, "utf8").replace(/\r?\n$/, "");
      if (!value || value !== value.trim() || /[\r\n\0]/.test(value)) {
        throw new Error(`Expected one non-empty header value in secret file ${secret}`);
      }
      return [k, value];
    }),
  );
}

type RawAgyStore = Record<string, { token?: { access_token?: unknown; token_type?: unknown; expiry?: unknown } }>;

function storeLabel(filePath: string): string {
  const parent = basename(dirname(filePath));
  return parent === "antigravity-cli" ? "agy-cli" : parent === "antigravity" ? "agy-app" : basename(filePath);
}

/**
 * Strictly read-only lookup across Antigravity App & CLI OAuth token stores.
 * Never mutates AGY's token files or calls refresh_token (avoids rotating-refresh races).
 */
export function readAgyToken(serverUrl: string, paths?: string[], now = Date.now()): AgyTokenLookup {
  const altUrl = serverUrl.endsWith("/") ? serverUrl.slice(0, -1) : `${serverUrl}/`;
  let bestReady: Extract<AgyTokenLookup, { status: "ready" }> | undefined;
  let bestExpired: Extract<AgyTokenLookup, { status: "expired" }> | undefined;

  for (const filePath of agyTokenPaths(paths)) {
    const info = lstatSync(filePath, { throwIfNoEntry: false });
    if (!info) continue;
    assertPrivateStat(info, filePath, "Antigravity OAuth store");
    let parsed: RawAgyStore;
    try {
      parsed = JSON.parse(readFileSync(filePath, "utf8")) as RawAgyStore;
    } catch {
      continue;
    }
    const tok = (parsed?.[serverUrl] ?? parsed?.[altUrl])?.token;
    if (!tok || typeof tok.access_token !== "string" || !tok.access_token.trim()) continue;

    const rawType = typeof tok.token_type === "string" && tok.token_type.trim() ? tok.token_type.trim() : "Bearer";
    const tokenType = rawType.toLowerCase() === "bearer" ? "Bearer" : rawType;
    const parsedExpiry = typeof tok.expiry === "string" && tok.expiry ? Date.parse(tok.expiry) : Number.NaN;
    const expiryMs = Number.isFinite(parsedExpiry) ? parsedExpiry : undefined;
    const source = storeLabel(filePath);

    if (expiryMs !== undefined && expiryMs <= now + EXPIRY_SKEW_MS) {
      if (!bestExpired || expiryMs > bestExpired.expiryMs) bestExpired = { status: "expired", expiryMs, source };
      continue;
    }

    const better =
      !bestReady ||
      (expiryMs !== undefined && bestReady.expiryMs !== undefined && expiryMs > bestReady.expiryMs) ||
      (expiryMs === undefined && bestReady.expiryMs !== undefined);
    if (better) bestReady = { status: "ready", accessToken: tok.access_token, tokenType, expiryMs, source };
  }

  return bestReady ?? bestExpired ?? { status: "missing" };
}

function formatExpiry(expiryMs: number | undefined, now = Date.now()): string {
  if (expiryMs === undefined) return "no expiry";
  const mins = Math.round((expiryMs - now) / 60_000);
  if (mins >= 60 * 24) return `valid ~${Math.round(mins / (60 * 24))}d`;
  if (mins >= 60) return `valid ~${Math.round(mins / 60)}h`;
  return mins > 0 ? `valid ~${mins}m` : "expired";
}

function unavailableReason(serverName: string, lookup: Exclude<AgyTokenLookup, { status: "ready" }>): string {
  return lookup.status === "expired"
    ? `${lookup.source} token expired — refresh via native AGY /mcp or a native ${serverName} tool call`
    : `not authorized in Antigravity (/mcp)`;
}

export function getAuthStatus(serverName: string, server: WorkServer, tokenPaths?: string[]): ServerAuthStatus {
  if (server.headers) {
    try {
      resolveStaticHeaders(server);
      return { status: "ready", detail: `secrets (${Object.values(server.headers).join(", ")})` };
    } catch (error) {
      return { status: "missing-secret", detail: error instanceof Error ? error.message : String(error) };
    }
  }
  try {
    const lookup = readAgyToken(server.url, tokenPaths);
    if (lookup.status === "ready") {
      return { status: "ready", detail: `${lookup.source} (${formatExpiry(lookup.expiryMs)})` };
    }
    return { status: lookup.status, detail: unavailableReason(serverName, lookup) };
  } catch (error) {
    return { status: "missing", detail: error instanceof Error ? error.message : String(error) };
  }
}

export function createAuthFetch(serverName: string, server: WorkServer, tokenPaths?: string[]): typeof fetch {
  if (server.headers) {
    const headersMap = resolveStaticHeaders(server);
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      for (const [k, v] of Object.entries(headersMap)) headers.set(k, v);
      return fetch(input, { ...init, headers });
    }) as typeof fetch;
  }

  const sendWith = (input: string | URL | Request, init: RequestInit | undefined, tok: Extract<AgyTokenLookup, { status: "ready" }>) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `${tok.tokenType} ${tok.accessToken}`);
    return fetch(input, { ...init, headers });
  };

  return (async (input: string | URL | Request, init?: RequestInit) => {
    const first = readAgyToken(server.url, tokenPaths);
    if (first.status !== "ready") throw new NeedsAuthError(serverName, `${serverName}: ${unavailableReason(serverName, first)}`);

    const res = await sendWith(input, init, first);
    if (res.status !== 401) return res;

    // Re-read AGY's token store once in case AGY refreshed concurrently.
    const retry = readAgyToken(server.url, tokenPaths);
    if (retry.status === "ready" && retry.accessToken !== first.accessToken) {
      await res.body?.cancel().catch(() => {});
      return sendWith(input, init, retry);
    }
    throw new NeedsAuthError(
      serverName,
      `Antigravity's access token for "${serverName}" was rejected (HTTP 401). Call one native ${serverName} MCP tool (or run /mcp in AGY) to refresh it, then retry in execute.`,
    );
  }) as typeof fetch;
}
