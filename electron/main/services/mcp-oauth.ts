import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { OAuthTokens, OAuthClientInformationFull } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { TransportMcpServer } from "./chat/transports/types";
import type { McpDefinition } from "../../../src/types/mcp-settings";

interface Session {
  url: string;
  issuer: string;
  client: OAuthClientInformationFull;
  tokens: OAuthTokens;
  expires?: number;
}
interface Storage {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

function sameOrigin(address: URL | string, resource: URL) {
  const url = new URL(address);
  if (url.username || url.password || url.hash || url.origin !== resource.origin) throw new Error();
  return url;
}

async function discover(address: string, signal: AbortSignal) {
  const sdk = await import("@modelcontextprotocol/sdk/client/auth.js");
  const resource = new URL(address);
  if (resource.protocol !== "https:" && !(resource.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(resource.hostname))) throw new Error();
  const fetchFn = async (url: URL | string, init?: RequestInit) => {
    const response = await fetch(sameOrigin(url, resource), { ...init, signal, credentials: "omit", redirect: "error" });
    if (Number(response.headers.get("content-length")) > 524288) throw new Error();
    return response;
  };
  let info = await sdk.discoverOAuthServerInfo(resource, { fetchFn });
  let requestedScope: string | undefined;
  if (!info.resourceMetadata) {
    const response = await fetchFn(resource, { headers: { Accept: "text/event-stream" } });
    await response.body?.cancel();
    if (response.status === 401) {
      const challenge = sdk.extractWWWAuthenticateParams(response);
      requestedScope = challenge.scope;
      if (challenge.resourceMetadataUrl) {
        const resourceMetadataUrl = sameOrigin(challenge.resourceMetadataUrl, resource);
        info = await sdk.discoverOAuthServerInfo(resource, { resourceMetadataUrl, fetchFn });
        if (!info.resourceMetadata) throw new Error();
      }
    }
  }
  const metadata = info.authorizationServerMetadata;
  const issuer = info.authorizationServerUrl;
  if (!metadata?.registration_endpoint || !metadata.authorization_endpoint || !metadata.token_endpoint ||
      new URL(metadata.issuer).href !== new URL(issuer).href || !metadata.code_challenge_methods_supported?.includes("S256")) throw new Error();
  for (const endpoint of [issuer, metadata.registration_endpoint, metadata.authorization_endpoint, metadata.token_endpoint]) sameOrigin(endpoint, resource);
  if (info.resourceMetadata && new URL(info.resourceMetadata.resource).href !== resource.href) throw new Error();
  const scope = requestedScope ?? info.resourceMetadata?.scopes_supported?.join(" ");
  return { sdk, issuer, metadata, scope, resource, fetchFn };
}

async function grant(address: string, open: (url: string) => Promise<void>, signal: AbortSignal) {
  const { sdk, issuer, metadata, scope, resource, fetchFn } = await discover(address, signal);
  const state = randomBytes(32).toString("hex");
  const callback = createServer();
  try {
    callback.listen(0, "127.0.0.1");
    await once(callback, "listening", { signal });
    const bound = callback.address();
    if (!bound || typeof bound === "string") throw new Error();
    const redirectUrl = "http://127.0.0.1:" + bound.port + "/mcp-auth";
    const client = await sdk.registerClient(issuer, {
      metadata, scope, fetchFn, clientMetadata: {
        client_name: "Codebrain", redirect_uris: [redirectUrl], grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"], token_endpoint_auth_method: "none",
      },
    });
    const { authorizationUrl, codeVerifier } = await sdk.startAuthorization(issuer, {
      metadata, clientInformation: client, redirectUrl, scope, state, resource,
    });
    sameOrigin(authorizationUrl, resource);
    const code = new Promise<string>((resolve, reject) => {
      callback.on("request", (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Referrer-Policy", "no-referrer");
        if (req.method !== "GET" || req.headers.host !== new URL(redirectUrl).host || !req.url?.startsWith("/mcp-auth?")) {
          res.writeHead(404).end();
          return;
        }
        const params = new URLSearchParams(req.url.slice(req.url.indexOf("?") + 1));
        if (params.get("state") !== state) {
          res.writeHead(400).end("Solicitação inválida.");
          return;
        }
        const value = params.get("code");
        if (!value || params.has("error")) {
          res.writeHead(400).end("Autorização recusada. Volte ao Codebrain.");
          reject(new Error());
          return;
        }
        res.end("Resposta recebida. Volte ao Codebrain para conferir a conexão.");
        resolve(value);
      });
      signal.addEventListener("abort", () => reject(new Error()), { once: true });
    });
    signal.throwIfAborted();
    const [authorizationCode] = await Promise.all([code, open(authorizationUrl.href)]);
    const tokens = await sdk.exchangeAuthorization(issuer, {
      metadata, clientInformation: client, authorizationCode, codeVerifier, redirectUri: redirectUrl, resource, fetchFn,
    });
    return { url: address, issuer, client, tokens };
  } finally {
    callback.close();
    callback.closeAllConnections();
  }
}

type Target = { name: string; url?: string };
export class McpOAuth {
  private known = new Set<string>();
  private sessions = new Map<string, Session>();
  private disconnected = new Set<string>();
  private pending = new Map<string, Promise<string | undefined>>();
  private controller?: AbortController;
  constructor(private directory: string, private storage: Storage, private open: (url: string) => Promise<void>) {}

  private key(item: Target) {
    return createHash("sha256").update(JSON.stringify([item.name, item.url])).digest("hex");
  }
  private encrypted() {
    return this.storage.isEncryptionAvailable() && (process.platform !== "linux" || this.storage.getSelectedStorageBackend?.() !== "basic_text");
  }
  private async read(item: Target) {
    const key = this.key(item);
    if (this.disconnected.has(key)) return;
    const saved = this.sessions.get(key);
    if (saved) return saved;
    try {
      const bytes = await fs.readFile(join(this.directory, key));
      if (this.disconnected.has(key) || !this.encrypted()) return;
      const value = JSON.parse(this.storage.decryptString(bytes));
      if (value.key !== key || value.url !== item.url || !value.tokens?.access_token) return;
      this.sessions.set(key, value);
      return value as Session;
    } catch { return; }
  }
  private async save(item: Target, session: Session) {
    const key = this.key(item);
    if (!session.tokens.access_token || session.tokens.token_type.toLowerCase() !== "bearer") throw new Error();
    session.expires = session.tokens.expires_in === undefined ? undefined : Date.now() + session.tokens.expires_in * 1000;
    if (this.encrypted()) {
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      const temp = join(this.directory, randomUUID());
      try {
        await fs.writeFile(temp, this.storage.encryptString(JSON.stringify({ ...session, key })), { flag: "wx", mode: 0o600 });
        await fs.rename(temp, join(this.directory, key));
      } finally { await fs.unlink(temp).catch(() => {}); }
    }
    this.sessions.set(key, session);
  }
  async status(item: McpDefinition) {
    if (!item.url || item.transport !== "http" || item.bearerTokenEnvVar || Object.keys(item.envHttpHeaders ?? {}).length) return;
    const session = await this.read(item);
    if (session && (!session.expires || session.expires > Date.now() || session.tokens.refresh_token)) return "connected" as const;
    if (session || this.known.has(this.key(item))) return "available" as const;
  }
  async detect(item: McpDefinition) {
    if (!item.url || item.transport !== "http" || item.bearerTokenEnvVar || Object.keys(item.envHttpHeaders ?? {}).length) return;
    try {
      await discover(item.url, AbortSignal.timeout(5000));
      this.known.add(this.key(item));
    } catch { return; }
  }
  cancel() { this.controller?.abort(); }
  async login(item: McpDefinition, stillCurrent: () => Promise<boolean>) {
    if (!item.url || item.transport !== "http" || item.bearerTokenEnvVar || Object.keys(item.envHttpHeaders ?? {}).length) throw new Error();
    const controller = new AbortController();
    this.controller = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
    try {
      const session = await grant(item.url, this.open, signal);
      if (!await stillCurrent()) throw new Error();
      signal.throwIfAborted();
      await this.save(item, session);
      this.disconnected.delete(this.key(item));
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      throw error;
    } finally { this.controller = undefined; }
  }
  async logout(item: Target) {
    const key = this.key(item);
    this.disconnected.add(key);
    await this.pending.get(key);
    this.sessions.delete(key);
    await fs.unlink(join(this.directory, key)).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
  private async refresh(item: Target) {
    const session = await this.read(item);
    if (!session || !item.url) return;
    if (!session.expires || session.expires > Date.now() + 15000) return session.tokens.access_token;
    const refreshToken = session.tokens.refresh_token;
    if (!refreshToken) return;
    const { sdk, metadata, issuer, resource, fetchFn } = await discover(item.url, AbortSignal.timeout(8000));
    if (issuer !== session.issuer) return;
    const tokens = await sdk.refreshAuthorization(issuer, { metadata, resource, clientInformation: session.client, refreshToken, fetchFn });
    if (this.sessions.get(this.key(item)) !== session) return;
    await this.save(item, { ...session, tokens: { ...tokens, refresh_token: tokens.refresh_token ?? refreshToken } });
    return tokens.access_token;
  }
  token(item: Target) {
    const key = this.key(item);
    if (this.disconnected.has(key)) return Promise.resolve(undefined);
    const existing = this.pending.get(key);
    if (existing) return existing;
    const task = this.refresh(item).catch(() => undefined).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
  async attach(server: TransportMcpServer, probe = false) {
    if (!server.url || server.transport === "sse" || Object.keys(server.headers ?? {}).length || !await this.read(server)) return server;
    if (!probe) {
      const { proxyMcpServer } = await import("./mcp-oauth-proxy");
      return proxyMcpServer(server, () => this.token(server));
    }
    const token = await this.token(server);
    if (!token) throw new Error();
    return { ...server, headers: { Authorization: "Bearer " + token } };
  }
}

let runtime: McpOAuth | undefined;
export function useMcpOAuth(oauth: McpOAuth) { runtime = oauth; }
export async function authenticatedServers(servers: TransportMcpServer[]) {
  const oauth = runtime;
  return oauth ? Promise.all(servers.map(server => oauth.attach(server))) : servers;
}
