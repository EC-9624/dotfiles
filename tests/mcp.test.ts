import {afterEach, beforeEach, expect, test} from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

let home: string;
const path = (file: string) => join(home, file);
const read = (file: string) => readFileSync(path(file), "utf8");
const oc = "repo/opencode.json";
const agy = "repo/.agents/mcp_config.json";
const pi = "repo/.pi/mcp.json";
const key = ".local/state/dotfiles/mcp/secrets/TEST_KEY";

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "dot-mcp-")));
  for (const dir of ["scripts", "mcp", ".local/state/dotfiles/mcp/secrets"])
    mkdirSync(path(dir), {recursive: true});
  copyFileSync(
    join(import.meta.dir, "../scripts/mcp.ts"),
    path("scripts/mcp.ts"),
  );
  symlinkSync(
    join(import.meta.dir, "../mcp/node_modules"),
    path("mcp/node_modules"),
  );
  writeFileSync(
    path("mcp/work.json"),
    JSON.stringify({
      projects: ["repo"],
      servers: {
        docs: {url: "https://docs.example.org", scope: "read"},
        api: {
          url: "https://api.example.org",
          headers: {"api-key": "TEST_KEY"},
          pi: {name: "pi-api"},
        },
      },
    }),
  );
  Bun.spawnSync(["git", "init", "-q", path("repo")]);
  writeFileSync(
    path("repo/.git/info/exclude"),
    "/opencode.json\n/.agents/mcp_config.json\n/.pi/mcp.json\n",
  );
  writeFileSync(
    path(oc),
    '{"formatter":false,"mcp":{"timeout":{"startup":5000},"servers":{"old":{}}}}',
  );
  writeFileSync(path(key), "private-test-value\n", {mode: 0o600});
});

afterEach(() => rmSync(home, {recursive: true, force: true}));

function run(command: string, status = 0) {
  const result = Bun.spawnSync(
    [process.execPath, "--no-env-file", path("scripts/mcp.ts"), command],
    {
      env: {...process.env, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null"},
    },
  );
  const output = result.stdout.toString() + result.stderr.toString();
  expect(output).not.toContain("private-test-value");
  expect(result.exitCode, output).toBe(status);
  return output;
}

test("preview is read-only; all agents receive the same work servers", () => {
  const before = read(oc);
  expect(run("list")).toContain("docs, api");
  expect(run("diff")).toContain("-old");
  run("doctor", 1);
  expect(read(oc)).toBe(before);
  expect(existsSync(path(agy))).toBeFalse();
  run("sync");
  const config = JSON.parse(read(oc));
  expect(config.formatter).toBeFalse();
  expect(config.mcp.timeout.startup).toBe(5000);
  expect(Object.keys(config.mcp.servers)).toEqual(["docs", "api"]);
  expect(config.mcp.servers.docs.oauth.scope).toBe("read");
  expect(config.mcp.servers.api.headers["api-key"]).toBe(`{file:~/${key}}`);
  const piServers = JSON.parse(read(pi)).mcpServers;
  expect(Object.keys(piServers)).toEqual(["docs", "pi-api"]);
  expect(piServers["pi-api"].headers["api-key"]).toBe(
    `!/bin/cat "$HOME/${key}"`,
  );
  const agyServers = JSON.parse(read(agy)).mcpServers;
  expect(Object.keys(agyServers)).toEqual(["docs", "api"]);
  expect(agyServers.docs.serverUrl).toBe("https://docs.example.org");
  const headers = () =>
    Bun.spawnSync(["/bin/sh", "-c", agyServers.api.args.at(-1)], {
      env: {HOME: home},
    }).stdout.toString();
  expect(headers()).toBe("api-key: private-test-value\n");
  for (const file of [oc, pi, agy]) {
    expect(read(file)).not.toContain("private-test-value");
    expect(statSync(path(file)).mode & 0o777).toBe(0o600);
  }
  writeFileSync(path(key), "rotated");
  expect(headers()).toBe("api-key: rotated\n");
  run("doctor");
  expect(run("sync")).toContain("in sync");
});

test("preflight rejects unsafe targets before any write", () => {
  const before = read(oc);
  symlinkSync(home, path("repo/.agents"));
  expect(run("sync", 1)).toContain("Unsafe directory");
  rmSync(path("repo/.agents"));
  writeFileSync(
    path("repo/.git/info/exclude"),
    "/opencode.json\n/.pi/mcp.json\n",
  );
  expect(run("sync", 1)).toContain("Git-ignored");
  expect(read(oc)).toBe(before);
  expect(existsSync(path(pi))).toBeFalse();
});

test("invalid JSON diagnostics do not include file contents", () => {
  writeFileSync(path(oc), '{"api-key":"private-test-value"');
  expect(run("sync", 1)).toContain("Invalid JSON");
});
