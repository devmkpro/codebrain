import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { TransportMcpServer } from "./chat/transports/types";

type TokenProvider = () => Promise<string | undefined>;
type Route = { path: string; bearer: string; target: URL; token: TokenProvider };
const routes = new Map<string, Route>();
const paths = new Map<string, Route>();
let listening: Promise<number> | undefined;
const requestHeaders = new Set(["accept", "content-type", "last-event-id", "mcp-session-id", "mcp-protocol-version", "mcp-method", "mcp-name"]);
const responseHeaders = ["content-type", "mcp-session-id", "mcp-protocol-version", "cache-control"];

function matches(value: string | undefined, expected: string) {
  const bytes = Buffer.from(value ?? "");
  return bytes.length === expected.length && timingSafeEqual(bytes, Buffer.from(expected));
}

function fail(res: ServerResponse, code: number) {
  if (res.headersSent) return res.destroy();
  res.writeHead(code, { "Cache-Control": "no-store" }).end();
}

async function relay(body: ReadableStream<Uint8Array>, res: ServerResponse, secret: string, signal: AbortSignal) {
  const reader = body.getReader();
  const needle = Buffer.from(secret);
  let pending = Buffer.alloc(0);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = Buffer.concat([pending, value]);
      if (bytes.includes(needle)) throw new Error();
      let cut = bytes.length;
      for (let i = Math.max(0, bytes.length - needle.length + 1); i < bytes.length; i++) {
        if (bytes[i] === needle[0] && needle.subarray(0, bytes.length - i).equals(bytes.subarray(i))) {
          cut = i;
          break;
        }
      }
      pending = bytes.subarray(cut);
      if (cut && !res.write(bytes.subarray(0, cut))) await once(res, "drain", { signal });
    }
    res.end(pending);
  } finally {
    reader.releaseLock();
  }
}

async function forward(req: IncomingMessage, res: ServerResponse) {
  const route = paths.get(req.url ?? "");
  if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.headers.origin !== undefined || !route || !matches(req.headers.authorization, route.bearer)) return fail(res, 403);
  const method = req.method;
  if (method !== "GET" && method !== "POST" && method !== "DELETE") return fail(res, 405);
  const controller = new AbortController();
  const { signal } = controller;
  res.once("close", () => controller.abort());
  const timeout = setTimeout(() => {
    controller.abort();
    fail(res, 504);
  }, method === "POST" ? 300000 : 30000);
  timeout.unref();
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 4194304 || method !== "POST") return fail(res, 413);
      chunks.push(chunk);
    }
    const secret = await route.token().catch(() => undefined);
    if (signal.aborted) return;
    // Só ASCII visível, sem espaço nem quebra de linha: impede injeção de
    // cabeçalho sem recusar formatos reais. A Cloudflare (workers-oauth-provider)
    // emite `userId:grantId:segredo`, com `:`, fora do b64token do RFC 6750.
    if (!secret || !/^[\x21-\x7e]+$/.test(secret)) return fail(res, 401);
    const headers = new Headers({ Authorization: "Bearer " + secret });
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string" && (requestHeaders.has(name) || name.startsWith("mcp-param-"))) headers.set(name, value);
    }
    const upstream = await fetch(route.target, {
      method, headers, redirect: "error", credentials: "omit", signal,
      body: method === "POST" ? Buffer.concat(chunks) : undefined,
    });
    clearTimeout(timeout);
    if (!upstream.ok) return fail(res, upstream.status);
    for (const name of responseHeaders) {
      const value = upstream.headers.get(name);
      if (value && !value.includes(secret)) res.setHeader(name, value);
    }
    res.writeHead(upstream.status);
    res.flushHeaders();
    if (upstream.body) await relay(upstream.body, res, secret, signal);
    else res.end();
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

function listen(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, (req, res) => {
      void forward(req, res).catch(() => fail(res, 502));
    });
    server.on("connection", socket => socket.unref());
    server.on("error", () => reject(new Error("MCP proxy unavailable")));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        return reject(new Error("MCP proxy unavailable"));
      }
      server.unref();
      process.once("exit", () => {
        server.close();
        server.closeAllConnections();
        routes.clear();
        paths.clear();
      });
      resolve(address.port);
    });
  });
}

export async function proxyMcpServer(server: TransportMcpServer, token: TokenProvider): Promise<TransportMcpServer> {
  const target = server.url && URL.parse(server.url);
  if (!target || target.username || target.password || target.hash || server.command ||
      (server.transport && server.transport !== "http") || Object.keys(server.headers ?? {}).length ||
      (target.protocol !== "https:" && !(target.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)))) {
    throw new Error("Invalid OAuth MCP server");
  }
  const port = await (listening ??= listen().catch(error => {
    listening = undefined;
    throw error;
  }));
  const key = JSON.stringify([server.name, target.href]);
  let route = routes.get(key);
  if (!route) {
    route = {
      path: "/mcp/" + randomBytes(24).toString("hex"),
      bearer: "Bearer " + randomBytes(32).toString("base64url"),
      target, token,
    };
    routes.set(key, route);
    paths.set(route.path, route);
  } else {
    route.token = token;
  }
  return {
    name: server.name, transport: "http",
    url: "http://127.0.0.1:" + port + route.path,
    headers: { Authorization: route.bearer },
  };
}
