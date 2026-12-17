// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proxyMcpServer } from "./mcp-oauth-proxy";

let upstream: Server;
let upstreamUrl = "";
let seenAuthorization: string | undefined;

beforeAll(async () => {
  upstream = createServer((req, res) => {
    seenAuthorization = req.headers.authorization;
    req.resume();
    req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end('{"jsonrpc":"2.0","id":1,"result":{}}'));
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp`;
});

afterAll(() => new Promise<void>(resolve => upstream.close(() => resolve())));

async function callThroughProxy(name: string, token: string | undefined) {
  seenAuthorization = undefined;
  const proxied = await proxyMcpServer({ name, url: upstreamUrl }, async () => token);
  return fetch(proxied.url!, {
    method: "POST",
    headers: { Authorization: proxied.headers!.Authorization, "content-type": "application/json" },
    body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}',
  });
}

describe("mcp-oauth-proxy", () => {
  it("encaminha tokens com ':' como os da Cloudflare (userId:grantId:segredo)", async () => {
    const res = await callThroughProxy("Cloudflare", "abc123:grant456:S3cr3tValue");
    expect(res.status).toBe(200);
    expect(seenAuthorization).toBe("Bearer abc123:grant456:S3cr3tValue");
  });

  it("encaminha tokens base64url e JWT", async () => {
    const res = await callThroughProxy("jwt", "eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl");
    expect(res.status).toBe(200);
    expect(seenAuthorization).toBe("Bearer eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl");
  });

  it("recusa token ausente ou com espaço e quebra de linha", async () => {
    expect((await callThroughProxy("empty", undefined)).status).toBe(401);
    expect((await callThroughProxy("space", "a b")).status).toBe(401);
    expect((await callThroughProxy("crlf", "a\r\nX-Injected: 1")).status).toBe(401);
    expect(seenAuthorization).toBeUndefined();
  });
});
