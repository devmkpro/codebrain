import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temp = mkdtempSync(join(realpathSync(tmpdir()), "cb-import-mcp-"));
const rootsFor = home => ({ home, claude: join(home, ".claude"), codex: join(home, ".codex"), sharedSkills: join(home, ".agents", "skills"), codebrain: join(home, ".codebrain") });
const roots = rootsFor(temp);
function write(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
}

try {
  const output = join(temp, "import.cjs");
  await build({
    stdin: { contents: 'export * from "./electron/main/services/local-import-mcp"; export * from "./electron/main/services/external-mcp"', resolveDir: repo },
    bundle: true, format: "cjs", platform: "node", outfile: output,
  });
  const { scanLocalMcp, importedTransportServers, readImportedMcpServers, readExternalMcpServers } = createRequire(import.meta.url)(output);
  const dest = join(roots.codebrain, "mcp.json");
  const registry = { note: "preserve", mcpServers: { Manual: { command: "existing" } } };
  write(dest, registry);
  const source = join(roots.home, ".claude.json");
  const tripwire = join(temp, "executed");
  const claude = {
    projects: { test: { mcpServers: { projectOnly: { command: "skip" } } } },
    mcpServers: {
      claudeHTTP: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer ${DEMO_TOKEN}" } },
      blocked: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer fixture-private" } },
      invalid: { url: "https://example.test/mcp?token=fixture-private" },
      local: { command: process.execPath, args: [join(temp, "probe.cjs")] },
      codebrain: { url: "http://localhost:12345/mcp" },
      loop: { url: "http://localhost:12345/mcp/" },
      manual: { command: "replacement" },
      updated: { command: "before" },
      duplicate: { command: "from-claude" },
      environment: { command: "node", env: { PRIVATE: "fixture-private" } },
    },
  };
  write(join(temp, "probe.cjs"), "require('node:fs').writeFileSync(" + JSON.stringify(tripwire) + ",'x')");
  write(source, claude);
  write(join(roots.claude, "mcp.json"), { mcpServers: { standalone: { command: "standalone" } } });
  write(join(roots.codex, "config.toml"), [
    '[mcp_servers."tool-stdio"]', 'command = "node"', 'args = ["server.js"]', 'env_vars = ["DEMO_TOKEN"]',
    '[mcp_servers.off]', 'command = "disabled"', 'enabled = false',
    '[mcp_servers.http]', 'url = "https://example.test/api/mcp"', 'env_http_headers = { "X-Key" = "DEMO_TOKEN" }',
    '[mcp_servers.bearer]', 'url = "https://example.test/api/mcp"', 'bearer_token_env_var = "DEMO_TOKEN"',
    '[mcp_servers.duplicate]', 'command = "from-codex"',
    '[mcp_servers.codebrain]', 'command = "ignored"',
    '[mcp_servers.bad]', 'command = "fixture"', 'args = ["--token", "fixture-private"]',
  ].join("\n"));

  const plugins = join(roots.claude, "plugins");
  const installed = {};
  for (const id of ["active", "disabled", "project", "escape"]) {
    const dir = join(plugins, "cache", id);
    installed[id] = [{ scope: id === "project" ? "project" : "user", installPath: dir }];
    const config = id === "escape" ? "../../outside.json" : "./mcp.claude-code.json";
    write(join(dir, ".claude-plugin", "plugin.json"), { mcpServers: config });
    write(join(dir, config), { mcpServers: { [id]: { type: "http", url: "https://example.test/mcp", headers: { "User-Agent": "demo-plugin/1.2.3" } } } });
  }
  write(join(plugins, "installed_plugins.json"), { plugins: installed });
  write(join(roots.claude, "settings.json"), { enabledPlugins: { active: true, disabled: false, project: true, escape: true } });
  const entries = await scanLocalMcp(roots);
  const find = (name, source) => entries.find(c => c.item.name === name && (!source || c.item.source === source));
  for (const name of ["projectOnly", "codebrain", "loop", "off"]) assert.equal(find(name), undefined);
  assert.equal(find("active", "claude").item.status, "available");
  for (const name of ["disabled", "project", "escape"]) assert.equal(find(name), undefined);
  for (const name of ["blocked", "invalid", "environment", "bad"]) {
    assert.equal(find(name).item.status, "unsupported");
    assert.equal(await find(name).apply(), false);
  }
  assert.equal(find("manual").item.status, "conflict");
  assert.equal(await find("manual").apply(), false);
  assert.doesNotMatch(JSON.stringify(entries), /DEMO_TOKEN|fixture-private|example\.test|probe\.cjs/);
  assert.deepEqual(JSON.parse(readFileSync(dest)), registry);
  claude.mcpServers.updated.command = "after";
  write(source, claude);
  assert.equal(await find("updated").apply(), false);
  for (const name of ["local", "tool-stdio", "http", "bearer", "claudeHTTP", "standalone"]) {
    assert.equal(await find(name).apply(), true);
    assert.equal(await find(name).apply(), false);
  }
  assert.equal(await find("duplicate", "claude").apply(), true);
  assert.equal(await find("duplicate", "codex").apply(), false);
  assert.equal((await scanLocalMcp(roots)).find(c => c.item.name === "local").item.status, "existing");
  assert.equal(JSON.parse(readFileSync(dest)).note, "preserve");
  assert.deepEqual(readExternalMcpServers(temp), { Manual: { command: "existing", args: [] } });
  assert.equal(Object.keys(readImportedMcpServers(temp)).length, 7);
  const env = { DEMO_TOKEN: "fixture-private" };
  assert.equal(importedTransportServers("codex", temp, env).http, undefined);
  assert.equal(importedTransportServers("codex", temp, env).duplicate, undefined);
  assert.equal(importedTransportServers("claude", temp, env).local, undefined);
  assert.equal(importedTransportServers("claude", temp, env).standalone.command, "standalone");
  write(join(temp, "project", ".mcp.json"), { mcpServers: { STANDALONE: { command: "custom" } } });
  assert.equal(importedTransportServers("claude", temp, env, join(temp, "project")).standalone, undefined);
  assert.equal(importedTransportServers("claude", temp, { ...env, CLAUDE_CONFIG_DIR: join(temp, "account") }).local.command, process.execPath);
  assert.equal(importedTransportServers("other", temp, {}).http, undefined);
  const injected = importedTransportServers("other", temp, env);
  assert.equal(injected.claudeHTTP.headers.Authorization, "Bearer fixture-private");
  assert.equal(injected.http.headers["X-Key"], "fixture-private");
  assert.equal(injected.bearer.headers.Authorization, "Bearer fixture-private");
  assert.deepEqual(injected["tool-stdio"].env, env);
  assert.doesNotMatch(readFileSync(dest, "utf8"), /fixture-private/);
  assert(!existsSync(tripwire));
  const trap = join(temp, "trap");
  symlinkSync(roots.codebrain, trap, "junction");
  const viaLink = await scanLocalMcp({ ...roots, codebrain: trap });
  assert.equal(await viaLink.find(c => c.item.name === "updated").apply(), false);
  write(dest, "{bad");
  assert.equal((await scanLocalMcp(roots)).some(c => c.item.status === "available"), false);
  assert.equal(readFileSync(dest, "utf8"), "{bad");
  console.log("PASS local MCP import, HTTP, stdio, masked IPC, source changes, conflict, symlink, invalid registry, no execution");
  if (process.argv.includes("--real")) {
    const home = join(temp, "real");
    const origin = rootsFor(homedir());
    const live = await scanLocalMcp({ ...origin, claude: process.env.CLAUDE_CONFIG_DIR || origin.claude, codex: process.env.CODEX_HOME || origin.codex, codebrain: rootsFor(home).codebrain });
    const counts = {};
    let imported = 0;
    for (const candidate of live) {
      const key = candidate.item.source + "/" + candidate.item.status;
      counts[key] = (counts[key] || 0) + 1;
      if (candidate.item.status === "available" && await candidate.apply()) imported++;
    }
    assert.equal(Object.keys(readImportedMcpServers(home)).length, imported);
    assert.deepEqual(readExternalMcpServers(home), {});
    console.log("PASS isolated MCP import from actual home", { counts, imported });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
