/**
 * MCP compartilhado entre agentes.
 *
 * Sem isto, cada agente abre sua própria cópia de cada servidor MCP stdio do
 * CLI (ex.: 20 agentes Codex = 20 processos do http-toolkit). Aqui o main
 * process roda uma única cópia de cada servidor compartilhável e a expõe por
 * Streamable HTTP em 127.0.0.1, com caminho aleatório e token Bearer. Cada
 * agente abre a própria sessão MCP no hub, e o hub repassa as chamadas
 * (ferramentas, recursos, prompts) para o processo único.
 *
 * Só servidores sem estado por sessão podem ser compartilhados: um REPL ou um
 * navegador misturaria o estado de agentes diferentes. Veja `isShareable`.
 * Quando ninguém usa um servidor por IDLE_MS, o processo é encerrado.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import log from "electron-log/main.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema, CallToolResultSchema, CompleteRequestSchema, CompleteResultSchema,
  GetPromptRequestSchema, GetPromptResultSchema, isInitializeRequest, ListPromptsRequestSchema, ListPromptsResultSchema,
  ListResourcesRequestSchema, ListResourcesResultSchema, ListResourceTemplatesRequestSchema, ListResourceTemplatesResultSchema,
  ListToolsRequestSchema, ListToolsResultSchema, PromptListChangedNotificationSchema, ReadResourceRequestSchema,
  ReadResourceResultSchema, ResourceListChangedNotificationSchema, ToolListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { TransportMcpServer } from "./chat/transports/types";

export interface StdioServerSpec {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
}

const IDLE_MS = 10 * 60_000;
const SESSION_IDLE_MS = 30 * 60_000;
const CALL_TIMEOUT_MS = 30 * 60_000;
const MAX_BODY = 4 * 1024 * 1024;
/** Depois de uma falha ao iniciar, novas sessões falham na hora por este tempo. */
const RETRY_AFTER_MS = 60_000;

/**
 * Nomes e comandos de servidores que guardam estado por sessão ou dependem da
 * pasta do agente. Esses continuam com uma cópia por agente.
 */
const STATEFUL = /repl|browser|playwright|puppeteer|chrome|computer|desktop|filesystem|(^|[^a-z])fs([^a-z]|$)|git|memory|sqlite|postgres|mysql|shell|terminal|codebrain/i;

export function isShareable(spec: StdioServerSpec): boolean {
  if (!spec.command.trim()) return false;
  const haystack = [spec.name, spec.command, ...spec.args].join(" ");
  if (STATEFUL.test(haystack)) return false;
  // Caminho relativo nos argumentos depende do cwd de cada agente.
  if (spec.args.some(arg => /^\.{1,2}[\\/]/.test(arg))) return false;
  return true;
}

/** Chave estável: o mesmo comando, argumentos e ambiente usam o mesmo processo. */
export function specKey(spec: StdioServerSpec): string {
  const env = Object.entries(spec.env ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([spec.name, spec.command, spec.args, env, spec.cwd ?? ""]);
}

interface Session { transport: StreamableHTTPServerTransport; server: Server; lastSeen: number }

class Upstream {
  client: Client | null = null;
  connecting: Promise<Client> | null = null;
  lastFailure: { at: number; error: unknown } | null = null;
  sessions = new Map<string, Session>();
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  readonly path = "/shared-mcp/" + randomBytes(24).toString("hex");
  readonly bearer = "Bearer " + randomBytes(32).toString("base64url");

  constructor(readonly spec: StdioServerSpec) {}

  connect(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    if (this.connecting) return this.connecting;
    if (this.lastFailure && Date.now() - this.lastFailure.at < RETRY_AFTER_MS) return Promise.reject(this.lastFailure.error);
    clearTimeout(this.idleTimer);
    this.connecting = (async () => {
      const client = new Client({ name: "codebrain-shared-mcp", version: "1.0.0" }, { capabilities: {} });
      const transport = new StdioClientTransport({
        command: this.spec.command,
        args: this.spec.args,
        env: { ...process.env, ...(this.spec.env ?? {}) } as Record<string, string>,
        ...(this.spec.cwd ? { cwd: this.spec.cwd } : {}),
        stderr: "ignore",
      });
      transport.onclose = () => {
        if (this.client === client) this.client = null;
        log.info(`[shared-mcp] ${this.spec.name}: processo encerrado`);
      };
      await client.connect(transport);
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => this.broadcast(s => s.sendToolListChanged()));
      client.setNotificationHandler(ResourceListChangedNotificationSchema, () => this.broadcast(s => s.sendResourceListChanged()));
      client.setNotificationHandler(PromptListChangedNotificationSchema, () => this.broadcast(s => s.sendPromptListChanged()));
      this.client = client;
      this.lastFailure = null;
      this.lastFailure = null;
      log.info(`[shared-mcp] ${this.spec.name}: processo único iniciado (pid ${transport.pid ?? "?"})`);
      return client;
    })().catch(error => {
      this.lastFailure = { at: Date.now(), error };
      throw error;
    }).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  private broadcast(send: (server: Server) => Promise<void>): void {
    for (const session of this.sessions.values()) void send(session.server).catch(() => {});
  }

  async newSession(): Promise<Session> {
    const client = await this.connect();
    const caps = client.getServerCapabilities() ?? {};
    const server = new Server(
      client.getServerVersion() ?? { name: this.spec.name, version: "0.0.0" },
      {
        capabilities: {
          ...(caps.tools ? { tools: { listChanged: true } } : {}),
          ...(caps.resources ? { resources: { listChanged: true } } : {}),
          ...(caps.prompts ? { prompts: { listChanged: true } } : {}),
          ...(caps.completions ? { completions: {} } : {}),
        },
        ...(client.getInstructions() ? { instructions: client.getInstructions() } : {}),
      },
    );
    const forward = async <T>(fn: (c: Client) => Promise<T>): Promise<T> => fn(await this.connect());
    if (caps.tools) {
      server.setRequestHandler(ListToolsRequestSchema, req => forward(c => c.request({ method: "tools/list", params: req.params }, ListToolsResultSchema)));
      server.setRequestHandler(CallToolRequestSchema, req => forward(c => c.request({ method: "tools/call", params: req.params }, CallToolResultSchema, { timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true })));
    }
    if (caps.resources) {
      server.setRequestHandler(ListResourcesRequestSchema, req => forward(c => c.request({ method: "resources/list", params: req.params }, ListResourcesResultSchema)));
      server.setRequestHandler(ListResourceTemplatesRequestSchema, req => forward(c => c.request({ method: "resources/templates/list", params: req.params }, ListResourceTemplatesResultSchema)));
      server.setRequestHandler(ReadResourceRequestSchema, req => forward(c => c.request({ method: "resources/read", params: req.params }, ReadResourceResultSchema)));
    }
    if (caps.prompts) {
      server.setRequestHandler(ListPromptsRequestSchema, req => forward(c => c.request({ method: "prompts/list", params: req.params }, ListPromptsResultSchema)));
      server.setRequestHandler(GetPromptRequestSchema, req => forward(c => c.request({ method: "prompts/get", params: req.params }, GetPromptResultSchema)));
    }
    if (caps.completions) {
      server.setRequestHandler(CompleteRequestSchema, req => forward(c => c.request({ method: "completion/complete", params: req.params }, CompleteResultSchema)));
    }

    let session!: Session;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: id => { this.sessions.set(id, session); },
    });
    transport.onclose = () => {
      if (transport.sessionId) this.sessions.delete(transport.sessionId);
      this.scheduleIdle();
    };
    session = { transport, server, lastSeen: Date.now() };
    await server.connect(transport);
    return session;
  }

  scheduleIdle(): void {
    clearTimeout(this.idleTimer);
    if (this.sessions.size) return;
    this.idleTimer = setTimeout(() => {
      if (this.sessions.size) return;
      log.info(`[shared-mcp] ${this.spec.name}: sem uso, encerrando o processo`);
      void this.client?.close().catch(() => {});
      this.client = null;
    }, IDLE_MS);
    this.idleTimer.unref?.();
  }

  pruneSessions(now: number): void {
    for (const [id, session] of this.sessions) {
      if (now - session.lastSeen > SESSION_IDLE_MS) {
        this.sessions.delete(id);
        void session.transport.close().catch(() => {});
      }
    }
    this.scheduleIdle();
  }

  async close(): Promise<void> {
    clearTimeout(this.idleTimer);
    // Encerra o processo primeiro: no quit pode não haver tempo para o resto.
    const client = this.client;
    this.client = null;
    const closing = client?.close().catch(() => {});
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all([closing, ...sessions.map(s => s.transport.close().catch(() => {}))]);
  }
}

function matches(value: string | undefined, expected: string): boolean {
  const a = Buffer.from(value ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function fail(res: ServerResponse, code: number, message?: string): void {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" })
    .end(message ? JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }) : undefined);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export class SharedMcpHub {
  private upstreams = new Map<string, Upstream>();
  private byPath = new Map<string, Upstream>();
  private http: HttpServer | null = null;
  private port: Promise<number> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | undefined;

  private listen(): Promise<number> {
    return this.port ??= new Promise<number>((resolve, reject) => {
      const http = createServer((req, res) => { void this.handle(req, res).catch(error => {
        log.warn("[shared-mcp] erro na requisição:", error);
        fail(res, 500, "shared MCP error");
      }); });
      http.on("error", reject);
      http.listen(0, "127.0.0.1", () => {
        const address = http.address();
        if (!address || typeof address === "string") return reject(new Error("shared MCP unavailable"));
        http.unref();
        this.http = http;
        this.pruneTimer = setInterval(() => { const now = Date.now(); this.upstreams.forEach(u => u.pruneSessions(now)); }, 60_000);
        this.pruneTimer.unref?.();
        resolve(address.port);
      });
    }).catch(error => { this.port = null; throw error; });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const upstream = this.byPath.get((req.url ?? "").split("?")[0]);
    if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.origin !== undefined || !upstream || !matches(req.headers.authorization, upstream.bearer)) {
      return fail(res, 403);
    }
    const sessionId = req.headers["mcp-session-id"];
    const existing = typeof sessionId === "string" ? upstream.sessions.get(sessionId) : undefined;
    if (req.method === "POST") {
      const body = await readJson(req);
      if (existing) {
        existing.lastSeen = Date.now();
        return existing.transport.handleRequest(req, res, body);
      }
      if (sessionId !== undefined) return fail(res, 404, "Session not found");
      const initialize = Array.isArray(body) ? body.some(isInitializeRequest) : isInitializeRequest(body);
      if (!initialize) return fail(res, 400, "Missing initialize");
      let session: Session;
      try {
        session = await upstream.newSession();
      } catch (error) {
        // Uma linha por janela de espera: o erro se repete a cada agente que tenta abrir.
        return fail(res, 502, `MCP ${upstream.spec.name} não iniciou`);
      }
      return session.transport.handleRequest(req, res, body);
    }
    if (req.method === "GET" || req.method === "DELETE") {
      if (!existing) return fail(res, 404, "Session not found");
      existing.lastSeen = Date.now();
      return existing.transport.handleRequest(req, res);
    }
    return fail(res, 405);
  }

  /** Endereço HTTP do processo único deste servidor, criado na primeira chamada. */
  async serverFor(spec: StdioServerSpec): Promise<TransportMcpServer> {
    const port = await this.listen();
    const key = specKey(spec);
    let upstream = this.upstreams.get(key);
    if (!upstream) {
      upstream = new Upstream(spec);
      this.upstreams.set(key, upstream);
      this.byPath.set(upstream.path, upstream);
    }
    return { name: spec.name, transport: "http", url: `http://127.0.0.1:${port}${upstream.path}`, headers: { Authorization: upstream.bearer } };
  }

  stats(): Array<{ name: string; running: boolean; sessions: number }> {
    return [...this.upstreams.values()].map(u => ({ name: u.spec.name, running: !!u.client, sessions: u.sessions.size }));
  }

  async close(): Promise<void> {
    clearInterval(this.pruneTimer);
    await Promise.all([...this.upstreams.values()].map(u => u.close()));
    this.http?.close();
    this.http?.closeAllConnections();
    this.http = null;
    this.port = null;
  }
}

let hub: SharedMcpHub | undefined;
export function sharedMcpHub(): SharedMcpHub {
  return hub ??= new SharedMcpHub();
}
export async function closeSharedMcpHub(): Promise<void> {
  await hub?.close();
  hub = undefined;
}
