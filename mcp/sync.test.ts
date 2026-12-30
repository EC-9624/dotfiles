import {afterEach, beforeEach, expect, test} from "bun:test";
import {
  chmodSync,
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
const claude = "repo/.mcp.json";
const codex = "repo/.codex/config.toml";
const key = ".local/state/dotfiles/mcp/secrets/TEST_KEY";

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "dot-mcp-")));
  for (const dir of ["mcp", "bin", ".local/bin", ".local/state/dotfiles/mcp/secrets"])
    mkdirSync(path(dir), {recursive: true});
  copyFileSync(join(import.meta.dir, "sync.ts"), path("mcp/sync.ts"));
  copyFileSync(join(import.meta.dir, "headers.ts"), path("mcp/headers.ts"));
  copyFileSync(join(import.meta.dir, "secrets.ts"), path("mcp/secrets.ts"));
  symlinkSync(join(import.meta.dir, "node_modules"), path("mcp/node_modules"));
  // Write a test mcp-headers wrapper that uses process.execPath (bun)
  writeFileSync(
    path("bin/mcp-headers"),
    `#!/bin/sh\nexec "${process.execPath}" --no-env-file "${path("mcp/headers.ts")}" "$@"\n`,
    {mode: 0o755},
  );
  chmodSync(path("bin/mcp-headers"), 0o755);
  symlinkSync(path("bin/mcp-headers"), path(".local/bin/mcp-headers"));

  writeFileSync(
    path("mcp/work.json"),
    JSON.stringify({
      projects: ["repo"],
      servers: {
        docs: {url: "https://docs.example.org", scope: "read write"},
        pluginOnly: {url: "https://figma.example.org", claude: false},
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
    "/opencode.json\n/.agents/mcp_config.json\n/.pi/mcp.json\n/.mcp.json\n/.codex/config.toml\n",
  );
  writeFileSync(
    path(oc),
    '{"formatter":false,"mcp":{"timeout":{"startup":5000},"servers":{"old":{}}}}',
  );
  mkdirSync(path("repo/.codex"), {recursive: true});
  writeFileSync(path(codex), '# user setting\nmodel = "gpt-6.3-astra"\n');
  writeFileSync(path(key), "private-test-value\n", {mode: 0o600});
});

afterEach(() => rmSync(home, {recursive: true, force: true}));

function run(command: string, status = 0) {
  const result = Bun.spawnSync(
    [process.execPath, "--no-env-file", path("mcp/sync.ts"), command],
    {
      env: {...process.env, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null"},
    },
  );
  const output = result.stdout.toString() + result.stderr.toString();
  expect(output).not.toContain("private-test-value");
  expect(result.exitCode, output).toBe(status);
  return output;
}

test("preview is read-only; all 5 agents receive their work servers cleanly", () => {
  const before = read(oc);
  expect(run("list")).toContain("docs, pluginOnly, api");
  expect(run("diff")).toContain("-old");
  run("doctor", 1);
  expect(read(oc)).toBe(before);
  expect(existsSync(path(agy))).toBeFalse();
  expect(existsSync(path(claude))).toBeFalse();
  run("sync");

  // OpenCode
  const config = JSON.parse(read(oc));
  expect(config.formatter).toBeFalse();
  expect(config.mcp.timeout.startup).toBe(5000);
  expect(Object.keys(config.mcp.servers)).toEqual(["docs", "pluginOnly", "api"]);
  expect(config.mcp.servers.docs.oauth.scope).toBe("read write");
  expect(config.mcp.servers.api.headers["api-key"]).toBe(`{file:~/${key}}`);

  // Pi
  const piServers = JSON.parse(read(pi)).mcpServers;
  expect(Object.keys(piServers)).toEqual(["docs", "pluginOnly", "pi-api"]);
  expect(piServers["pi-api"].headers["api-key"]).toBe(`!/bin/cat "$HOME/${key}"`);

  // AGY
  const agyServers = JSON.parse(read(agy)).mcpServers;
  expect(Object.keys(agyServers)).toEqual(["docs", "pluginOnly", "api"]);
  expect(agyServers.docs.serverUrl).toBe("https://docs.example.org");
  const agyHeaders = () =>
    Bun.spawnSync(["/bin/sh", "-c", agyServers.api.args.at(-1)], {
      env: {HOME: home},
    }).stdout.toString();
  expect(agyHeaders()).toBe("api-key: private-test-value\n");

  // Claude Code (.mcp.json) — skips claude:false, uses type:http + oauth.scopes + headersHelper
  const claudeServers = JSON.parse(read(claude)).mcpServers;
  expect(Object.keys(claudeServers)).toEqual(["docs", "api"]);
  expect(claudeServers.docs).toEqual({
    type: "http",
    url: "https://docs.example.org",
    oauth: {scopes: "read write"},
  });
  expect(claudeServers.api.type).toBe("http");
  expect(claudeServers.api.headersHelper).toBe(`${path(".local/bin/mcp-headers")} api`);

  // Codex (.codex/config.toml) — preserves user settings, uses scopes array + http_headers_helper
  const codexText = read(codex);
  expect(codexText).toContain('# user setting\nmodel = "gpt-6.3-astra"');
  expect(codexText).toContain("[mcp_servers.docs]");
  expect(codexText).toContain('scopes = ["read", "write"]');
  expect(codexText).toContain("[mcp_servers.pluginOnly]");
  expect(codexText).toContain(`http_headers_helper = ${JSON.stringify(`${path(".local/bin/mcp-headers")} api`)}`);

  // Execute mcp-headers helper and verify secret rotation
  const helperJson = () =>
    JSON.parse(
      Bun.spawnSync(["/bin/sh", "-c", claudeServers.api.headersHelper], {
        env: {HOME: home},
      }).stdout.toString(),
    );
  expect(helperJson()).toEqual({"api-key": "private-test-value"});

  for (const file of [oc, pi, agy, claude, codex]) {
    expect(read(file)).not.toContain("private-test-value");
    expect(statSync(path(file)).mode & 0o777).toBe(0o600);
  }

  writeFileSync(path(key), "rotated");
  expect(agyHeaders()).toBe("api-key: rotated\n");
  expect(helperJson()).toEqual({"api-key": "rotated"});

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
    "/opencode.json\n/.pi/mcp.json\n/.mcp.json\n/.codex/config.toml\n",
  );
  expect(run("sync", 1)).toContain("Git-ignored");
  expect(read(oc)).toBe(before);
  expect(existsSync(path(pi))).toBeFalse();
  expect(existsSync(path(claude))).toBeFalse();
});

test("doctor warns when a work project is not trusted in ~/.codex/config.toml", () => {
  run("sync");
  mkdirSync(path(".codex"), {recursive: true});
  writeFileSync(path(".codex/config.toml"), '[projects."/other"]\ntrust_level = "trusted"\n');
  expect(run("doctor")).toContain("Codex project not trusted");
  writeFileSync(path(".codex/config.toml"), `[projects.${JSON.stringify(path("repo"))}]\ntrust_level = "trusted"\n`);
  expect(run("doctor")).not.toContain("Codex project not trusted");
});

test("invalid JSON diagnostics do not include file contents", () => {
  writeFileSync(path(oc), '{"api-key":"private-test-value"');
  expect(run("sync", 1)).toContain("Invalid JSON");
});
