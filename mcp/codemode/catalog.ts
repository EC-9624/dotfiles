import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

export type WorkServer = {
  url: string;
  headers?: Record<string, string>;
  description?: string;
};

export type WorkCatalog = {
  projects: string[];
  projectRoots: string[];
  servers: Record<string, WorkServer>;
};

export const DEFAULT_CATALOG_PATH = join(dirname(import.meta.dir), "work.json");

export const safeRealpath = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export function isSameOrInside(child: string, parent: string): boolean {
  const c = safeRealpath(child);
  const p = safeRealpath(parent);
  if (c === p) return true;
  const rel = relative(p, c);
  return Boolean(rel && !rel.startsWith("..") && !rel.startsWith("/"));
}

export function loadWorkCatalog(
  catalogPath = process.env.AGY_CODEMODE_WORK_JSON || DEFAULT_CATALOG_PATH,
  homeDir = homedir(),
): WorkCatalog {
  const parsed = JSON.parse(readFileSync(catalogPath, "utf8")) as Record<string, unknown>;
  const { projects, servers: serversRaw } = parsed;
  if (!Array.isArray(projects) || !projects.every((p) => typeof p === "string" && p.length > 0)) {
    throw new Error(`Invalid projects array in ${catalogPath}`);
  }
  if (!serversRaw || typeof serversRaw !== "object" || Array.isArray(serversRaw)) {
    throw new Error(`Invalid servers map in ${catalogPath}`);
  }

  const home = resolve(homeDir);
  const projectRoots = projects.map((dir) => safeRealpath(resolve(home, dir)));
  const servers: Record<string, WorkServer> = {};

  for (const [name, value] of Object.entries(serversRaw as Record<string, unknown>)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) || !value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Invalid server config for ${name}`);
    }
    const s = value as Record<string, unknown>;
    if (typeof s.url !== "string" || !URL.canParse(s.url)) throw new Error(`Invalid URL for ${name}`);
    const parsedUrl = new URL(s.url);
    const localHttp = parsedUrl.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(parsedUrl.hostname);
    if (parsedUrl.protocol !== "https:" && !localHttp) throw new Error(`Expected HTTPS URL for ${name}`);

    const entry: WorkServer = { url: s.url };
    if (typeof s.description === "string" && s.description.trim()) entry.description = s.description.trim();
    if (s.headers !== undefined) {
      if (!s.headers || typeof s.headers !== "object" || Array.isArray(s.headers)) {
        throw new Error(`Invalid headers for ${name}`);
      }
      entry.headers = Object.fromEntries(
        Object.entries(s.headers as Record<string, unknown>).map(([k, v]) => {
          if (!/^[A-Za-z0-9_-]+$/.test(k) || typeof v !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(v)) {
            throw new Error(`Invalid header mapping ${k} for ${name}`);
          }
          return [k, v];
        }),
      );
    }
    servers[name] = entry;
  }

  return { projects, projectRoots, servers };
}

export function isWorkWorkspace(roots: string[], catalog: WorkCatalog): boolean {
  return roots.some((root) => catalog.projectRoots.some((projectRoot) => isSameOrInside(root, projectRoot)));
}

export const hasWorkCatalog = (catalogPath = process.env.AGY_CODEMODE_WORK_JSON || DEFAULT_CATALOG_PATH) =>
  Boolean(lstatSync(catalogPath, { throwIfNoEntry: false })?.isFile());
