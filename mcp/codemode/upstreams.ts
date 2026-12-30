import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createAuthFetch, getAuthStatus, NeedsAuthError } from "./auth.ts";
import type { WorkServer } from "./catalog.ts";

const CONNECT_TIMEOUT_MS = 15_000;
const WAIT_CONNECTING_MS = 15_000;
const CALL_TIMEOUT_MS = 90_000;
const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "is", "it", "of", "on", "or", "that", "the", "this", "to", "with",
]);

export type UpstreamStatus = "idle" | "connecting" | "connected" | "needs-auth" | "error";

export type SearchResponse = {
  items: Array<{ server: string; tool: string; path: string; description: string; signature: string }>;
  total: number;
  remaining: number;
  next: { offset: number } | null;
  servers: Array<{ name: string; status: UpstreamStatus; toolCount: number; error?: string }>;
};

type IndexedTool = {
  server: string;
  name: string;
  path: string;
  description: string;
  inputSchema: Record<string, unknown>;
  signature: string;
  nameTerms: Set<string>;
  textCounts: Map<string, number>;
  textLength: number;
};

type ServerEntry = {
  name: string;
  config: WorkServer;
  state: "idle" | "connected" | "needs-auth" | "error";
  error?: string;
  client?: Client;
  transport?: StreamableHTTPClientTransport;
  tools: Map<string, IndexedTool>;
  connectPromise?: Promise<void>;
};

function stem(term: string): string {
  if (term.length > 4 && term.endsWith("ies")) return `${term.slice(0, -3)}y`;
  if (term.length > 4 && /(ches|shes|sses|xes|zes)$/.test(term)) return term.slice(0, -2);
  if (term.length > 3 && term.endsWith("s") && !term.endsWith("ss")) return term.slice(0, -1);
  return term;
}

function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w))
    .map(stem);
}

function formatCallPath(server: string, tool: string): string {
  const seg = (s: string) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s) ? `.${s}` : `[${JSON.stringify(s)}]`);
  return `tools${seg(server)}${seg(tool)}`;
}

function schemaTypeToTs(schema: Record<string, unknown> | undefined, depth = 0): string {
  if (!schema || typeof schema !== "object") return "unknown";
  if (Array.isArray(schema.enum) && schema.enum.length) {
    return schema.enum.slice(0, 6).map((v) => JSON.stringify(v)).join(" | ");
  }
  const t = schema.type;
  if (Array.isArray(t)) return t.join(" | ");
  if (t === "string" || t === "number" || t === "boolean" || t === "null") return t;
  if (t === "integer") return "number";
  if (t === "array") {
    return `${depth < 2 ? schemaTypeToTs(schema.items as Record<string, unknown>, depth + 1) : "unknown"}[]`;
  }
  if (t === "object" || schema.properties) {
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const entries = Object.entries(props);
    if (!entries.length) return "Record<string, unknown>";
    if (depth >= 2) return "object";
    const req = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
    const fields = entries.slice(0, 10).map(([k, v]) => `${k}${req.has(k) ? "" : "?"}: ${schemaTypeToTs(v, depth + 1)}`);
    if (entries.length > 10) fields.push(`/* +${entries.length - 10} more */`);
    return `{ ${fields.join(", ")} }`;
  }
  return "unknown";
}

function formatSignature(server: string, tool: string, inputSchema: Record<string, unknown> | undefined): string {
  const path = formatCallPath(server, tool);
  const props = (inputSchema?.properties ?? {}) as Record<string, Record<string, unknown>>;
  return Object.keys(props).length ? `${path}(${schemaTypeToTs(inputSchema, 0)})` : `${path}()`;
}

function collectSchemaText(schema: unknown, root: Record<string, unknown>, seen = new Set<unknown>(), depth = 0): string[] {
  if (!schema || typeof schema !== "object" || depth > 5 || seen.has(schema)) return [];
  seen.add(schema);
  const s = schema as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof s.$ref === "string" && s.$ref.startsWith("#/")) {
    let cur: unknown = root;
    for (const seg of s.$ref.slice(2).split("/")) {
      cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[seg] : undefined;
    }
    parts.push(...collectSchemaText(cur, root, seen, depth + 1));
  }
  if (typeof s.description === "string") parts.push(s.description);
  if (Array.isArray(s.enum)) parts.push(...s.enum.map(String));
  if (s.properties && typeof s.properties === "object") {
    for (const [k, v] of Object.entries(s.properties as Record<string, unknown>)) {
      parts.push(k, ...collectSchemaText(v, root, seen, depth + 1));
    }
  }
  if (s.items) parts.push(...collectSchemaText(s.items, root, seen, depth + 1));
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    if (Array.isArray(s[key])) {
      for (const branch of s[key] as unknown[]) parts.push(...collectSchemaText(branch, root, seen, depth + 1));
    }
  }
  return parts;
}

function indexTool(server: string, tool: { name: string; description?: string; inputSchema?: Record<string, unknown> }): IndexedTool {
  const inputSchema = (tool.inputSchema ?? {}) as Record<string, unknown>;
  const description = (tool.description ?? "").trim();
  const nameTokens = tokenize(`${server} ${tool.name}`);
  const allTokens = [
    ...nameTokens,
    ...tokenize(description),
    ...tokenize(collectSchemaText(inputSchema, inputSchema).join(" ")),
  ];
  const textCounts = new Map<string, number>();
  for (const tok of allTokens) textCounts.set(tok, (textCounts.get(tok) ?? 0) + 1);
  return {
    server,
    name: tool.name,
    path: formatCallPath(server, tool.name),
    description,
    inputSchema,
    signature: formatSignature(server, tool.name, inputSchema),
    nameTerms: new Set(nameTokens),
    textCounts,
    textLength: Math.max(1, allTokens.length),
  };
}

function unwrapMcpResult(result: { content?: unknown[]; structuredContent?: unknown; isError?: boolean }) {
  if (result.isError) {
    const msg = Array.isArray(result.content)
      ? result.content.map((c: any) => (c?.type === "text" ? c.text : JSON.stringify(c))).join("\n")
      : "Upstream MCP tool returned an error";
    throw new Error(msg || "Upstream MCP tool returned an error");
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  if (!content.length) return null;
  if (content.length === 1 && (content[0] as any)?.type === "text") {
    const text = String((content[0] as any).text ?? "");
    const trimmed = text.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return JSON.parse(trimmed);
      } catch {}
    }
    return text;
  }
  return content.every((c: any) => c?.type === "text") ? content.map((c: any) => c.text).join("\n") : content;
}

const entryStatus = (e: ServerEntry): UpstreamStatus => (e.connectPromise ? "connecting" : e.state);

async function closeEntry(entry: ServerEntry, nextState: ServerEntry["state"] = "idle", error?: string) {
  const { client, transport } = entry;
  entry.client = undefined;
  entry.transport = undefined;
  entry.connectPromise = undefined;
  entry.tools.clear();
  entry.state = nextState;
  entry.error = error;
  await client?.close().catch(() => {});
  await transport?.close().catch(() => {});
}

export class UpstreamPool {
  private readonly entries = new Map<string, ServerEntry>();
  private generation = 0;

  constructor(
    servers: Record<string, WorkServer>,
    private readonly tokenPaths?: string[],
  ) {
    for (const [name, config] of Object.entries(servers)) {
      this.entries.set(name, { name, config, state: "idle", tools: new Map() });
    }
  }

  getServerNames(): string[] {
    return [...this.entries.keys()];
  }

  getSummaries(): Array<{ name: string; description?: string }> {
    return [...this.entries.values()].map((e) => ({ name: e.name, description: e.config.description }));
  }

  warmUp(): void {
    for (const entry of this.entries.values()) void this.connectIfReady(entry);
  }

  async closeAll(): Promise<void> {
    this.generation++;
    await Promise.allSettled([...this.entries.values()].map((e) => closeEntry(e)));
  }

  async connectAndWait(name: string): Promise<{ status: UpstreamStatus; toolCount: number; error?: string }> {
    const entry = this.entries.get(name);
    if (!entry) return { status: "error", toolCount: 0, error: `Unknown server "${name}"` };
    await this.ensureConnected(entry);
    return { status: entryStatus(entry), toolCount: entry.tools.size, error: entry.error };
  }

  private async connectIfReady(entry: ServerEntry): Promise<void> {
    if (entry.state === "connected" && entry.client) return;
    if (entry.connectPromise) {
      await Promise.race([entry.connectPromise, new Promise((r) => setTimeout(r, WAIT_CONNECTING_MS))]);
      return;
    }
    const auth = getAuthStatus(entry.name, entry.config, this.tokenPaths);
    if (auth.status === "ready") {
      await this.ensureConnected(entry);
    } else {
      entry.state = "needs-auth";
      entry.error = auth.detail;
    }
  }

  private async ensureConnected(entry: ServerEntry): Promise<void> {
    if (entry.state === "connected" && entry.client) return;
    if (entry.connectPromise) {
      await Promise.race([entry.connectPromise, new Promise((r) => setTimeout(r, WAIT_CONNECTING_MS))]);
      return;
    }

    const gen = this.generation;
    entry.error = undefined;
    const promise = (async () => {
      let client: Client | undefined;
      let transport: StreamableHTTPClientTransport | undefined;
      try {
        const authFetch = createAuthFetch(entry.name, entry.config, this.tokenPaths);
        transport = new StreamableHTTPClientTransport(new URL(entry.config.url), { fetch: authFetch });
        client = new Client({ name: "agy-codemode", version: "0.2.0" });
        await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
        const listed = await client.listTools(undefined, { timeout: CONNECT_TIMEOUT_MS });
        if (gen !== this.generation) {
          await client.close().catch(() => {});
          await transport.close().catch(() => {});
          return;
        }
        entry.client = client;
        entry.transport = transport;
        entry.tools.clear();
        for (const t of listed.tools ?? []) {
          entry.tools.set(t.name, indexTool(entry.name, { name: t.name, description: t.description, inputSchema: t.inputSchema as Record<string, unknown> }));
        }
        entry.state = "connected";
        entry.error = undefined;
      } catch (error) {
        await client?.close().catch(() => {});
        await transport?.close().catch(() => {});
        if (gen !== this.generation) return;
        const msg = error instanceof Error ? error.message : String(error);
        const needsAuth = error instanceof NeedsAuthError || /\b401\b|unauthorized|needs auth/i.test(msg);
        await closeEntry(entry, needsAuth ? "needs-auth" : "error", msg);
      } finally {
        if (entry.connectPromise === promise) entry.connectPromise = undefined;
      }
    })();

    entry.connectPromise = promise;
    await promise;
  }

  async callTool(serverName: string, toolName: string, args: Record<string, unknown>): Promise<unknown> {
    const entry = this.entries.get(serverName);
    if (!entry) throw new Error(`Unknown upstream MCP server: "${serverName}"`);
    await this.ensureConnected(entry);
    if (entry.state !== "connected" || !entry.client) {
      throw new Error(entry.error ?? `Server "${serverName}" is not connected (${entry.state})`);
    }
    try {
      const result = await entry.client.callTool({ name: toolName, arguments: args ?? {} }, undefined, { timeout: CALL_TIMEOUT_MS });
      return unwrapMcpResult(result as { content?: unknown[]; structuredContent?: unknown; isError?: boolean });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (error instanceof NeedsAuthError || /\b401\b|unauthorized/i.test(msg)) {
        await closeEntry(entry, "needs-auth", msg);
      }
      throw error;
    }
  }

  async search(input?: string | { query?: string; server?: string; limit?: number; offset?: number }): Promise<SearchResponse> {
    const opts = typeof input === "string" ? { query: input } : (input ?? {});
    const targetEntries = opts.server
      ? [this.entries.get(opts.server)].filter((e): e is ServerEntry => Boolean(e))
      : [...this.entries.values()];

    await Promise.allSettled(targetEntries.map((e) => this.connectIfReady(e)));

    const docs = targetEntries.flatMap((e) => [...e.tools.values()]);
    const rawQuery = (opts.query ?? "").trim().toLowerCase();
    const qTerms = [...new Set(tokenize(rawQuery))];

    let ranked: IndexedTool[];
    if (!qTerms.length) {
      ranked = docs.sort((a, b) => a.server.localeCompare(b.server) || a.name.localeCompare(b.name));
    } else {
      const N = Math.max(1, docs.length);
      const avgLen = docs.reduce((s, d) => s + d.textLength, 0) / N;
      const df = new Map<string, number>();
      for (const term of qTerms) {
        let count = 0;
        for (const d of docs) if (d.textCounts.has(term)) count++;
        df.set(term, count);
      }
      const k1 = 1.2;
      const b = 0.75;
      ranked = docs
        .map((d) => {
          let matched = 0;
          let score = 0;
          for (const term of qTerms) {
            const tf = d.textCounts.get(term) ?? 0;
            if (!tf) continue;
            matched++;
            const idf = Math.log(1 + (N - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));
            const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.textLength) / avgLen)));
            score += d.nameTerms.has(term) ? bm25 * 2.5 : bm25;
          }
          const exact = d.name.toLowerCase() === rawQuery || `${d.server}.${d.name}`.toLowerCase() === rawQuery ? 1 : 0;
          return { d, exact, matched, score };
        })
        .filter((x) => x.matched > 0 || x.exact > 0)
        .sort((a, b) => b.exact - a.exact || b.matched - a.matched || b.score - a.score || a.d.name.localeCompare(b.d.name))
        .map((x) => x.d);
    }

    const offset = Math.max(0, Math.floor(opts.offset ?? 0));
    const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 15)));
    const page = ranked.slice(offset, offset + limit);
    const remaining = Math.max(0, ranked.length - offset - page.length);

    return {
      items: page.map((t) => ({
        server: t.server,
        tool: t.name,
        path: t.path,
        description: t.description.slice(0, 180),
        signature: t.signature,
      })),
      total: ranked.length,
      remaining,
      next: remaining > 0 ? { offset: offset + page.length } : null,
      servers: targetEntries.map((e) => ({
        name: e.name,
        status: entryStatus(e),
        toolCount: e.tools.size,
        ...(e.error ? { error: e.error } : {}),
      })),
    };
  }

  describe(ref: string): { server: string; tool: string; path: string; description: string; signature: string; inputSchema: Record<string, unknown> } | null {
    const cleaned = ref.trim().replace(/^tools\./, "");
    const dot = cleaned.indexOf(".");
    if (dot === -1) return null;
    const tool = this.entries.get(cleaned.slice(0, dot))?.tools.get(cleaned.slice(dot + 1));
    if (!tool) return null;
    return {
      server: tool.server,
      tool: tool.name,
      path: tool.path,
      description: tool.description,
      signature: tool.signature,
      inputSchema: tool.inputSchema,
    };
  }
}
