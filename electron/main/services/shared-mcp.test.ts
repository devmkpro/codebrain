// @vitest-environment node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

vi.mock("electron-log/main.js", () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));

import { isShareable, SharedMcpHub } from "./shared-mcp";
import { codexShareableSpecs } from "./shared-mcp-codex";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shared-mcp-"));
const sdk = path.resolve("node_modules/@modelcontextprotocol/sdk");
const fixture = path.join(dir, "server.cjs");
// Servidor stdio mínimo: a ferramenta `pid` devolve o PID do processo.
fs.writeFileSync(fixture, `
const { McpServer } = require(${JSON.stringify(path.join(sdk, "dist/cjs/server/mcp.js"))});
const { StdioServerTransport } = require(${JSON.stringify(path.join(sdk, "dist/cjs/server/stdio.js"))});
const server = new McpServer({ name: "fixture", version: "1.0.0" });
server.tool("pid", async () => ({ content: [{ type: "text", text: String(process.pid) }] }));
server.connect(new StdioServerTransport());
`);

const hub = new SharedMcpHub();
afterAll(async () => {
  await hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function connect(url: string, headers: Record<string, string>) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  return client;
}

describe("shared MCP hub", () => {
  it("serve vários agentes com um único processo stdio", async () => {
    const server = await hub.serverFor({ name: "fixture", command: process.execPath, args: [fixture] });
    const a = await connect(server.url!, server.headers!);
    const b = await connect(server.url!, server.headers!);
    const tools = await a.listTools();
    expect(tools.tools.map(t => t.name)).toEqual(["pid"]);
    const pidA = (await a.callTool({ name: "pid", arguments: {} })).content as Array<{ text: string }>;
    const pidB = (await b.callTool({ name: "pid", arguments: {} })).content as Array<{ text: string }>;
    expect(pidA[0].text).toMatch(/^\d+$/);
    expect(pidB[0].text).toBe(pidA[0].text);
    expect(hub.stats()).toEqual([{ name: "fixture", running: true, sessions: 2 }]);
    await a.close();
    await b.close();
  }, 30_000);

  it("recusa requisição sem o token do hub", async () => {
    const server = await hub.serverFor({ name: "fixture", command: process.execPath, args: [fixture] });
    const res = await fetch(server.url!, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
    expect(res.status).toBe(403);
  });
});

describe("quais servidores são compartilhados", () => {
  it("compartilha servidores sem estado e mantém REPL, navegador e caminhos relativos por agente", () => {
    expect(isShareable({ name: "http-toolkit", command: "C:\\HTTP Toolkit\\httptoolkit-mcp.cmd", args: [] })).toBe(true);
    expect(isShareable({ name: "aws-mcp", command: "uvx", args: ["mcp-proxy-for-aws@latest", "https://aws-mcp.us-east-1.api.aws/mcp"] })).toBe(true);
    expect(isShareable({ name: "node_repl", command: "node_repl.exe", args: [] })).toBe(false);
    expect(isShareable({ name: "pw", command: "npx", args: ["@playwright/mcp"] })).toBe(false);
    expect(isShareable({ name: "local", command: "node", args: ["./server.js"] })).toBe(false);
  });

  it("lê o config.toml do Codex, respeita enabled, url, exclude e env_vars", () => {
    const toml = `
[mcp_servers.http-toolkit]
command = 'C:\\HTTP Toolkit\\httptoolkit-mcp.cmd'

[mcp_servers.aws-mcp]
command = "uvx"
args = ["mcp-proxy-for-aws@latest"]
env_vars = ["AWS_PROFILE", "MISSING"]

[mcp_servers.node_repl]
command = "node_repl.exe"

[mcp_servers.off]
command = "x"
enabled = false

[mcp_servers.remote]
url = "https://example.com/mcp"
`;
    const specs = codexShareableSpecs(toml, { AWS_PROFILE: "dev" }, { enabled: true, exclude: [] });
    expect(specs).toEqual([
      { name: "http-toolkit", command: "C:\\HTTP Toolkit\\httptoolkit-mcp.cmd", args: [] },
      { name: "aws-mcp", command: "uvx", args: ["mcp-proxy-for-aws@latest"], env: { AWS_PROFILE: "dev" } },
    ]);
    expect(codexShareableSpecs(toml, {}, { enabled: true, exclude: ["aws-mcp"] }).map(s => s.name)).toEqual(["http-toolkit"]);
    expect(codexShareableSpecs(toml, {}, { enabled: false, exclude: [] })).toEqual([]);
  });
});
