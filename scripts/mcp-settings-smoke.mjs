import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "cb-mcp-settings-"));
try {
  const outfile = join(home, "settings.cjs");
  await build({ stdin: { contents: 'export * from "./electron/main/services/mcp-settings";export { importedTransportServers } from "./electron/main/services/local-import-mcp";export { readExternalMcpServers } from "./electron/main/services/external-mcp"', resolveDir: process.cwd() }, bundle: true, platform: "node", format: "cjs", outfile });
  const { createMcpSettings, importedTransportServers, readExternalMcpServers } = createRequire(import.meta.url)(outfile);
  const file = join(home, ".codebrain", "mcp.json");
  const env = { DOCS_TOKEN: "fixture-value" };
  let allowed = false;
  let calls = 0;
  const run = createMcpSettings(file, async () => allowed, async server => {
    calls++;
    assert.equal(server.headers.Authorization, "Bearer fixture-value");
    return 3;
  }, env);
  const list = async () => (await run({ action: "list" })).entries;
  assert.deepEqual(await list(), []);
  const parse = text => run({ action: "parse", text });
  const json = await parse(JSON.stringify({ mcpServers: {
    docs: { type: "http", url: "https://example.org/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } },
    events: { type: "sse", url: "http://127.0.0.1:3245/events" },
  } }));
  const toml = await parse('[mcp_servers.tools]\ncommand="node"\nargs=["tools.mjs"]\nenv_vars=["MISSING_KEY"]');
  const [docs, events] = json.definitions;
  const [tools] = toml.definitions;
  assert.equal(events.transport, "sse");
  assert.equal(tools.command, "node");
  const save = (definition, revision) => run({ action: "save", definition, revision });
  assert.equal((await save(docs)).error, "denied");
  assert(!existsSync(file));
  allowed = true;
  for (const def of [docs, tools, events]) assert.equal((await save(def)).ok, true);
  assert.equal((await save(docs)).error, "conflict");
  for (const bad of [{...docs, name:"codebrain"}, {...docs,name:"localhost",url:"http://example.org"}, {...docs,name:"test",url:"https://example.org/?key=test"}, {...tools,name:"bad",args:["--token","fixture-value"]}])
    assert.equal((await save(bad)).error, "invalid");
  const entries = await list();
  assert.equal(entries.length, 3);
  const request = (action, entry) => run({ action, name: entry.name, revision: entry.revision });
  assert.equal((await request("test", entries[1])).error, "missing");
  assert.equal((await request("test", entries[0])).tools, 3);
  assert.equal(calls, 1);
  assert(!JSON.stringify(entries).includes("fixture-value"));
  assert(!readFileSync(file, "utf8").includes("fixture-value"));
  assert.deepEqual(readExternalMcpServers(home), {});
  assert.equal(importedTransportServers("claude", home).events.transport, "sse");
  assert.equal((await request("disable", entries[2])).ok, true);
  assert.equal(importedTransportServers("claude", home).events, undefined);
  assert.equal((await request("remove", entries[2])).error, "conflict");
  const disabled = (await list())[2];
  assert.equal((await request("enable", disabled)).ok, true);
  assert.equal((await save({...events,url:"https://example.org/events"}, entries[2].revision)).ok, true);
  assert.equal((await request("remove", (await list())[2])).ok, true);
  assert.equal((await list()).length, 2);
  writeFileSync(file, '{"mcpServers":{"old":{"command":"node","env":{"API_KEY":"fixture-value"}}}}');
  assert(!JSON.stringify(await list()).includes("fixture-value"));
  assert.equal((await request("remove", (await list())[0])).error, "unsupported");
  const extended = {
    metadata: { version: 2 },
    mcpServers: {
      docs: { importSource: "codex", type: "http", url: docs.url, extra: { key: "future-private" } },
      tools: { importSource: "claude", command: "node", args: [], cwd: "/custom" },
    },
  };
  writeFileSync(file, JSON.stringify(extended));
  const protectedEntries = await list();
  assert(!JSON.stringify(protectedEntries).includes("future-private"));
  for (const row of protectedEntries) {
    assert.equal(row.source, "legacy");
    assert.equal((await save(row.name === "docs" ? docs : tools, row.revision)).error, "unsupported");
    assert.equal((await request("remove", row)).error, "unsupported");
  }
  assert.equal((await save(events)).ok, true);
  const stored = JSON.parse(readFileSync(file, "utf8"));
  delete stored.mcpServers.events;
  assert.deepEqual(stored, extended);
  const nearLimit = JSON.stringify({ metadata: "á".repeat(4 * 1024 * 1024 - 32), mcpServers: {} });
  assert(Buffer.byteLength(nearLimit) < 8 * 1024 * 1024);
  writeFileSync(file, nearLimit);
  assert.equal((await save(docs)).error, "unavailable");
  assert.equal(readFileSync(file, "utf8"), nearLimit);
  assert.deepEqual(await list(), []);
  assert(!existsSync(file + ".import.lock"));
  writeFileSync(file, "{broken");
  assert.equal((await save(docs)).error, "unavailable");
  assert.equal(readFileSync(file,"utf8"), "{broken");
  console.log("PASS MCP settings, JSON/TOML, consent, env references, routing, disabled state, stale edits and legacy preservation");
} finally {
  rmSync(home, { recursive: true, force: true });
}
