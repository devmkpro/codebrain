import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
mkdirSync("local", { recursive: true });
const temp = mkdtempSync("local/mcp-test-");
const entry = join(process.cwd(), temp, "check.cjs");
let testMcpConnection;
try {
  await build({
    entryPoints: [fileURLToPath(new URL("../electron/main/services/mcp-connection-test.ts", import.meta.url))],
    bundle: true, packages: "external", platform: "node", format: "cjs", outfile: entry,
  });
  ({ testMcpConnection } = require(entry));
} finally {
  rmSync(temp, { recursive: true, force: true });
}

function answer({ id, method, params }) {
  if (id === undefined) return null;
  const tool = name => ({ name, inputSchema: { type: "object" } });
  const result = method === "initialize"
    ? { protocolVersion: params.protocolVersion, serverInfo: { name: "local-fixture", version: "1" }, capabilities: { tools: {} } }
    : params?.cursor === "next" ? { tools: [tool("second")] } : { tools: [tool("first")], nextCursor: "next" };
  return { id, jsonrpc: "2.0", result };
}

async function listen(handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, origin: "http://127.0.0.1:" + server.address().port };
}

const name = "local-fixture";
const headers = { Authorization: "Bearer test-only" };
let leaked = 0;
let terminated = false;
let stream;
const other = await listen((req, res) => { leaked++; res.writeHead(403).end(); });
const fixture = await listen(async (req, res) => {
  if (req.headers.authorization !== headers.Authorization) return res.writeHead(401).end();
  if (req.url === "/redirect") return res.writeHead(307, { location: other.origin }).end();
  if (req.url === "/blocked" || req.url === "/events") {
    stream = res;
    const target = req.url === "/events" ? "/messages" : other.origin + "/messages";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("event: endpoint\ndata: " + target + "\n\n");
    return;
  }
  if (req.url === "/slow") return;
  if (req.url === "/bad") return res.writeHead(403).end("fixture-error-private");
  if (req.method === "DELETE") {
    terminated = req.headers["mcp-session-id"] === "local-session";
    return res.writeHead(204).end();
  }
  if (req.method !== "POST") return res.writeHead(405).end();
  let text = "";
  for await (const chunk of req) text += chunk;
  const input = JSON.parse(text);
  assert(["initialize", "notifications/initialized", "tools/list"].includes(input.method));
  const response = answer(input);
  if (req.url === "/messages") {
    if (response) stream.write("event: message\ndata: " + JSON.stringify(response) + "\n\n");
    return res.writeHead(202).end();
  }
  if (!response) return res.writeHead(202).end();
  if (req.url === "/cycle") response.result.nextCursor = "next";
  res.writeHead(200, { "Content-Type": "application/json", "mcp-session-id": "local-session" });
  res.end(JSON.stringify(response));
});
const probe = (path, transport = "http") => testMcpConnection({ name, transport, url: fixture.origin + path, headers });
const masked = { message: "Não foi possível verificar a conexão MCP." };
try {
  const script = [
    'if(process.env.CB_MCP_TEST !== "fixture") process.exit(1)',
    answer.toString(),
    'require("node:readline").createInterface({input:process.stdin}).on("line", line => {',
    'const reply = answer(JSON.parse(line)); if(reply) console.log(JSON.stringify(reply));',
    '})',
  ].join("\n");
  const stdio = { name, command: process.execPath, args: ["--input-type=commonjs", "-e", script], env: { CB_MCP_TEST: "fixture" }, transport: "stdio" };
  assert.equal(await testMcpConnection(stdio), 2);
  assert.equal(await probe("/http"), 2);
  assert(terminated);
  assert.equal(await probe("/events", "sse"), 2);
  await assert.rejects(probe("/redirect"), masked);
  await assert.rejects(probe("/blocked", "sse"), masked);
  await assert.rejects(probe("/bad"), masked);
  await assert.rejects(probe("/cycle"), masked);
  await assert.rejects(testMcpConnection({ name, url: "http://example.invalid", headers }), masked);
  assert.equal(leaked, 0);
  if (process.argv.includes("--timeout")) {
    const started = Date.now();
    await assert.rejects(probe("/slow"), masked);
    assert(Date.now() - started < 15000);
    const directory = mkdtempSync("local/mcp-stdio-");
    const pidFile = join(process.cwd(), directory, "fixture.pid");
    try {
      const stuck = 'require("node:fs").writeFileSync(process.env.CB_PID_FILE, String(process.pid)); process.stdin.resume(); setInterval(() => {}, 1000)';
      const childStarted = Date.now();
      await assert.rejects(testMcpConnection({
        ...stdio, args: ["--input-type=commonjs", "-e", stuck], env: { CB_PID_FILE: pidFile },
      }), masked);
      assert(Date.now() - childStarted < 15000);
      const pid = Number(readFileSync(pidFile, "utf8"));
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const report = { stdio: true, http: true, sse: true, paging: true, terminated, crossOriginRequests: leaked, timeoutChecked: process.argv.includes("--timeout") };
  writeFileSync("local/mcp-connection-smoke.json", JSON.stringify(report, null, 2));
  console.log("PASS MCP connection", report);
} finally {
  for (const { server } of [fixture, other]) {
    server.closeAllConnections();
    server.close();
  }
}
