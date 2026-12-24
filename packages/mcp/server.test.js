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

it("binds permanent API approvals to the server-issued pane endpoint", async () => {
  await server.close();
  const accessSecretHttpGet = vi.fn(async () => ({ ok: true, status: 200 }));
  const panes = new EventEmitter();
  const accessSecretCopyLocal = vi.fn(async () => ({ ok: true, created: true }));
  const paneBound = { accessSecretCopyEnv: vi.fn(async () => ({ ok: true })), accessSshOpen: vi.fn(async () => ({ ok: true, paneId: "ssh-1" })), accessHostList: vi.fn(async () => ({ ok: true, hosts: [] })) };
  server = await startMCPServer(panes, { port: 0, accessSecretHttpGet, accessSecretCopyLocal, ...paneBound });
  client = new Client({ name: "agent-scope-regression", version: "1" });
  const url = server.agentStreamableHttpUrl("trusted-pane");
  const transport = new StreamableHTTPClientTransport(new URL(url));
  await client.connect(transport);
  const args = { name: "API_TOKEN", url: "https://api.example.test/data" };
  const result = await client.callTool({ name: "access_secret_http_get", arguments: { ...args, callerPaneId: "spoofed" } });
  expect(result.isError).toBe(false);
  expect(accessSecretHttpGet).toHaveBeenCalledWith(args, "trusted-pane");
  const local = { name: "SOURCE_TOKEN", localPath: "backend/.env", destination: "APP_TOKEN" };
  const copy = await client.callTool({ name: "access_secret_copy_local", arguments: { ...local, callerPaneId: "spoofed", value: "ignored" } });
  expect(copy.isError).toBe(false);
  expect(accessSecretCopyLocal).toHaveBeenCalledWith(local, "trusted-pane");
  for (const [method, tool, toolArgs] of [
    ["accessSecretCopyEnv", "access_secret_copy_env", { hostId: "de296b89-f75e-48ac-88ad-905899fdbfb7", name: "API_TOKEN", remotePath: "/srv/app/.env" }],
    ["accessSshOpen", "access_ssh_open", { hostId: "de296b89-f75e-48ac-88ad-905899fdbfb7", callerPaneId: "spoofed" }],
    ["accessHostList", "access_host_list", { callerPaneId: "spoofed" }],
  ]) {
    const called = await client.callTool({ name: tool, arguments: toolArgs });
    expect(called.isError).toBe(false);
    expect(paneBound[method]).toHaveBeenCalledWith(expect.anything(), "trusted-pane");
  }
  expect((await rpc("tools/list", transport.sessionId)).status).toBe(404);
  panes.emit("exit", "trusted-pane");
  const closed = await fetch(url);
  expect(closed.status).toBe(404);
  await closed.text();
});

it("lets a client without a pane write to the SSH terminal it opened, also after reconnecting", async () => {
  await server.close();
  const paneConfigs = new Map([["ssh-user", { agent: "shell", sshHostId: "host" }]]);
  const panes = Object.assign(new EventEmitter(), {
    hasPane: (id) => paneConfigs.has(id),
    list: () => [...paneConfigs.keys()].map((paneId) => ({ paneId, agent: "shell" })),
    read: () => ["user@host:~$ "], write: vi.fn(), writeSilent: vi.fn(),
  });
  const accessSshOpen = vi.fn(async ({ callerPaneId }) => {
    paneConfigs.set("ssh-1", { agent: "shell", sshHostId: "host", ownerPaneId: callerPaneId });
    return { ok: true, paneId: "ssh-1" };
  });
  server = await startMCPServer(panes, { port: 0, paneConfigs, accessSshOpen });
  const connect = async (name) => {
    const next = new Client({ name, version: "1" });
    await next.connect(new StreamableHTTPClientTransport(new URL(server.streamableHttpUrl)));
    return next;
  };
  const write = async (from, paneId, extra = {}) =>
    JSON.parse((await from.callTool({ name: "pane_write", arguments: { paneId, text: "uptime", submit: false, ...extra } })).content[0].text);
  client = await connect("Claude Desktop");
  await client.callTool({ name: "access_ssh_open", arguments: { hostId: "de296b89-f75e-48ac-88ad-905899fdbfb7" } });
  // O dono lógico vai como dica do chamador, nunca como pane confiável.
  expect(accessSshOpen.mock.calls[0][0]).toMatchObject({ callerPaneId: "mcp-client-Claude-Desktop" });
  expect(accessSshOpen.mock.calls[0][1]).toBeUndefined();
  expect(await write(client, "ssh-1")).toEqual({ ok: true });
  expect(panes.writeSilent).toHaveBeenCalledExactlyOnceWith("ssh-1", "uptime", true);
  await client.close();
  client = await connect("Claude Desktop");
  expect(await write(client, "ssh-1")).toEqual({ ok: true });
  // O terminal aberto pelo usuário e o de outro cliente continuam fechados.
  expect((await write(client, "ssh-user")).code).toBe("shell_owner_unknown");
  expect((await write(client, "ssh-1", { fromPaneId: "other" })).code).toBe("shell_owner_mismatch");
  const other = await connect("outra-ide");
  expect((await write(other, "ssh-1")).code).toBe("shell_owner_mismatch");
  await other.close();
  expect(panes.writeSilent).toHaveBeenCalledTimes(2);
});
