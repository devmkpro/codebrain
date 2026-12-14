import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { transform } from "esbuild";

const source = readFileSync(new URL("../electron/main/services/mcp-oauth-proxy.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "node22" });
const { proxyMcpServer } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
let secret = "example-token-1";
const requests = [];
const upstream = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  requests.push({ method: req.method, headers: req.headers, body, path: req.url });
  if (req.url === "/redirect") return res.writeHead(307, { location: "/unexpected" }).end();
  if (req.url === "/echo") {
    res.write(secret.slice(0, 5));
    return setImmediate(() => res.end(secret.slice(5)));
  }
  if (req.url === "/error") return res.writeHead(401).end(secret);
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    return res.write("data: first\n\n");
  }
  if (req.method === "DELETE") return res.writeHead(204).end();
  res.writeHead(200, { "mcp-session-id": "session", "set-cookie": secret, "content-type": "application/json" }).end("{}");
});
upstream.listen(0, "127.0.0.1");
await once(upstream, "listening");
try {
  const base = "http://127.0.0.1:" + upstream.address().port;
  const server = { name: "probe", transport: "http", url: base + "/mcp" };
  const token = async () => secret;
  const connect = (path, name = server.name) => proxyMcpServer({ ...server, url: base + path, name }, token);
  const [local, copy] = await Promise.all([connect("/mcp"), connect("/mcp")]);
  assert.deepEqual(local, copy);
  assert.equal(local.name, server.name);
  assert.ok(!JSON.stringify(local).includes(secret));
  const request = (endpoint, method = "POST", extra = {}) => fetch(endpoint.url, {
    headers: { ...endpoint.headers, ...extra }, method, signal: AbortSignal.timeout(3000),
    body: method === "POST" ? "{}" : undefined,
  });
  for (const config of [{ transport: "sse" }, { url: "http://example.org" }, { url: "https://foo:secret@example.org" }]) {
    await assert.rejects(proxyMcpServer({ ...server, ...config }, token));
  }
  const other = await connect("/mcp", "another");
  for (const headers of [{ Authorization: "" }, other.headers, { origin: "https://example.org" }]) {
    assert.equal((await request(local, "POST", headers)).status, 403);
  }
  assert.equal((await request({ ...local, url: local.url + "?override" })).status, 403);
  assert.equal(requests.length, 0);
  const response = await request(local, "POST", { cookie: "private", "mcp-protocol-version": "test" });
  assert.equal(await response.text(), "{}");
  assert.equal(response.headers.get("mcp-session-id"), "session");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(requests[0].headers.authorization, "Bearer " + secret);
  assert.equal(requests[0].headers.cookie, undefined);
  assert.equal(requests[0].headers["mcp-protocol-version"], "test");
  assert.equal(requests[0].body, "{}");
  secret = "rotated-token";
  assert.equal((await request(local, "DELETE")).status, 204);
  assert.equal(requests[1].headers.authorization, "Bearer " + secret);
  const stream = await request(local, "GET");
  const reader = stream.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: first\n\n");
  await reader.cancel();
  assert.equal((await request(await connect("/redirect"))).status, 502);
  assert.ok(!requests.some(r => r.path === "/unexpected"));
  const error = await request(await connect("/error"));
  assert.equal(error.status, 401);
  assert.equal(await error.text(), "");
  await assert.rejects(async () => (await request(await connect("/echo"))).text());
  const count = requests.length;
  secret = undefined;
  assert.equal((await request(local)).status, 401);
  assert.equal(requests.length, count);
  console.log("MCP OAuth loopback proxy smoke passed");
} finally {
  upstream.close();
  upstream.closeAllConnections();
}
