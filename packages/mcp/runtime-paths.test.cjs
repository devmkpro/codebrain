"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

test("discovers only Codebrain and repairs stale registration without removing another server's port", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-mcp-test-"));
  const originalHomedir = os.homedir;
  os.homedir = () => home;
  const runtime = require("./runtime-paths.js");
  os.homedir = originalHomedir;
  const listen = (body) => new Promise((resolve) => {
    const server = http.createServer((req, res) => res.end(JSON.stringify(body)));
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
  const unrelated = await listen({ ok: true });
  const codebrain = await listen({ ok: true, service: "codebrain-mcp" });
  try {
    const otherPort = unrelated.address().port;
    const actualPort = codebrain.address().port;
    runtime.writePortFile(otherPort);
    runtime.writeDaemonState({ port: actualPort });
    assert.equal((await runtime.findRunningEndpoint()).port, actualPort);
    assert.equal(runtime.readPortFile(), actualPort);
    runtime.clearPortFile(otherPort);
    assert.equal(runtime.readPortFile(), actualPort);
    runtime.clearPortFile(actualPort);
    assert.equal(runtime.readPortFile(), null);
    fs.writeFileSync(runtime.MCP_PORT_FILE, "61010garbage");
    assert.equal(runtime.readPortFile(), null);
  } finally {
    await Promise.all([new Promise((r) => unrelated.close(r)), new Promise((r) => codebrain.close(r))]);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
