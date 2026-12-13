// @vitest-environment node
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const runtimePaths = require("./runtime-paths.js");
const { startMCPServer } = require("./server.js");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

let server;
let client;
let sandbox;

beforeEach(async () => {
  vi.spyOn(runtimePaths, "writePortFile").mockImplementation(() => {});
  vi.spyOn(runtimePaths, "clearPortFile").mockImplementation(() => {});
  server = await startMCPServer(new EventEmitter(), { port: 0 });
});

afterEach(async () => {
  await client?.close();
  await server?.close();
  if (sandbox) await rm(sandbox, { recursive: true, force: true });
  client = server = sandbox = undefined;
  vi.restoreAllMocks();
});

function rpc(method, sessionId) {
  return fetch(server.streamableHttpUrl, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 7, method }),
  });
}

it("lists the same enabled tools through HTTP discovery, a normal MCP session, and health", async () => {
  const response = await rpc("tools/list");
  expect(response.status).toBe(200);
  expect(response.headers.has("mcp-session-id")).toBe(false);
  const { result } = await response.json();
  expect(server.activeSessions()).toBe(0);
  expect(result.tools.length).toBeGreaterThan(0);
  const names = result.tools.map((tool) => tool.name);
  expect(names).toEqual(server.listToolNames());
  const health = await fetch(new URL("/health", server.streamableHttpUrl)).then((res) => res.json());
  expect(health.tools).toEqual(names);
  expect(health.toolsEnabled).toBe(names.length);

  client = new Client({ name: "http-regression", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(server.streamableHttpUrl));
  await client.connect(transport);
  expect((await client.listTools()).tools).toEqual(result.tools);
  const stale = await rpc("tools/list", "expired-fixture");
  expect(stale.status).toBe(404);
  expect(await stale.json()).toMatchObject({ id: 7, error: { code: -32001 } });
  const callWithoutSession = await rpc("tools/call");
  expect(callWithoutSession.status).toBe(400);
  await callWithoutSession.text();
});

it("reopens an expired HTTP session before listing through stdio", async () => {
  sandbox = await mkdtemp(join(tmpdir(), "codebrain-mcp-stdio-"));
  const config = join(sandbox, ".codebrain");
  await mkdir(config);
  await writeFile(join(config, "mcp-port"), String(server.port));

  client = new Client({ name: "stdio-regression", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [require.resolve("./stdio.js")],
    cwd: sandbox,
    env: { USERPROFILE: sandbox, HOME: sandbox },
    stderr: "pipe",
  }));
  const beforeRestart = await client.listTools();
  expect(beforeRestart.tools.length).toBeGreaterThan(0);
  const port = server.port;
  await server.close();
  server = await startMCPServer(new EventEmitter(), { port });
  expect(server.port).toBe(port);
  expect(server.activeSessions()).toBe(0);
  expect(await client.listTools()).toEqual(beforeRestart);
  expect(server.activeSessions()).toBe(1);
});
