/**
 * Transporte Codex por `codex app-server` (JSON-RPC v2 no stdio), como o
 * OpenBot faz em src/backend/app-server-client.ts. Sem TUI: nenhuma tela de
 * tema, confiança, login ou "Press Enter" passa pelo chat.
 *
 * Sessão = thread do app-server. Um turno por vez (`turn/start`), interrupção
 * por `turn/interrupt`, retomada por `thread/resume`, cwd e sandbox por thread,
 * pastas extras de escrita (C5) em `sandboxPolicy.writableRoots`, MCP do
 * Codebrain por `config.mcp_servers`.
 */
import type { ChatLoginAction } from "../../../../../../src/types/chat";
import { codexHome } from "../../cli-login";
import { autoApprove, type ChatTransport, type TransportActionResult, type TransportEvent, type TransportSendInput, type TransportStartOptions } from "../types";
import { JsonRpcPeer, JsonRpcRequestError } from "../shared/json-rpc";
import { EventHub, errorText, isAuthError, isRecord, str } from "../shared/common";
import { spawnProcess, type ProcessSpawner, type SpawnedProcess } from "../shared/process";
import { codexApproval, codexItemEvents, codexNotificationEvents, codexPolicy, codexTokenTotals, codexTurnUsage, type CodexApproval, type CodexTokenTotals } from "./codex-events";

export interface CodexTransportDeps {
  spawn?: ProcessSpawner;
  now?: () => number;
  clientVersion?: string;
  /** Tempo máximo de initialize/thread/start, em ms. */
  startTimeoutMs?: number;
}

const LOGIN_OPTIONS = ["Sign in with ChatGPT", "Use an API key"];

let openings = 0;
const pendingOpens: Array<() => void> = [];

async function openInSequence<T>(open: () => Promise<T>): Promise<T> {
  if (openings >= 2) await new Promise<void>(resolve => pendingOpens.push(resolve));
  else openings++;
  try {
    return await open();
  } finally {
    const next = pendingOpens.shift();
    if (next) next();
    else openings--;
  }
}

export class CodexAppServerTransport implements ChatTransport {
  readonly kind = "codex-app-server" as const;
  readonly agent: string;
  readonly capabilities = {
    parallelTurns: false,
    queue: true,
    images: true,
    interrupt: true,
    resume: true,
    mcp: true,
    folderRestriction: true,
    nativeTranscript: true,
    modelSwitch: true,
  };

  private hub = new EventHub();
  private process: SpawnedProcess | null = null;
  private peer: JsonRpcPeer | null = null;
  private threadId: string | null = null;
  private turnId: string | null = null;
  private turnPending = false;
  private approvals = new Map<string, { entry: CodexApproval; resolve: (result: unknown) => void }>();
  private resolved = new Set<string>();
  private totals: CodexTokenTotals | null = null;
  private turnStartTotals: CodexTokenTotals | null = null;
  private loginId: string | null = null;
  private disposed = false;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private awaitingLogin = false;
  private interruptVersion = 0;
  private starting: Promise<{ sessionId: string | null }> | null = null;
  private readonly policy;
  private model: string | null | undefined;

  constructor(private readonly options: TransportStartOptions, private readonly deps: CodexTransportDeps = {}) {
    this.agent = options.agent;
    this.model = options.model;
    this.policy = codexPolicy(options.folderAccess, autoApprove(options), options.cwd);
  }

  get pid(): number | undefined {
    return this.process?.pid;
  }

  get busy(): boolean {
    return this.turnPending || this.turnId !== null;
  }

  get sessionId(): string | null {
    return this.threadId ?? (this.options.deferCodexStart ? this.options.resumeSessionId ?? null : null);
  }

  async setModel(model: string): Promise<void> {
    this.model = model;
  }

  onEvent(listener: (event: TransportEvent) => void): () => void {
    return this.hub.on(listener);
  }

  private emit(event: TransportEvent): void {
    if (event.type === "turn-started") {
      this.turnId = event.turnId;
      this.turnStartTotals = this.totals;
    }
    if (event.type === "turn-completed") {
      const usage = codexTurnUsage(this.turnStartTotals, this.totals);
      this.turnStartTotals = this.totals;
      if (usage) this.hub.emit(usage);
      this.turnId = null;
      this.turnPending = false;
      this.cancelApprovals();
    }
    if (event.type === "approval-resolved") {
      if (this.resolved.has(event.id)) return;
      this.resolved.add(event.id);
      this.approvals.delete(event.id);
    }
    if (event.type === "login-required") this.awaitingLogin = true;
    if (event.type === "login-completed") {
      this.loginId = null;
      this.awaitingLogin = false;
    }
    if (event.type === "turn-completed" || event.type === "login-completed") this.scheduleIdleRelease();
    this.hub.emit(event);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  start(): Promise<{ sessionId: string | null }> {
    if (this.options.deferCodexStart && !this.starting) return Promise.resolve({ sessionId: this.sessionId });
    return this.connect();
  }

  private scheduleIdleRelease(): void {
    clearTimeout(this.idleTimer);
    if (this.disposed || this.awaitingLogin || !this.threadId || this.busy) return;
    this.idleTimer = setTimeout(() => {
      if (this.disposed || this.busy || this.awaitingLogin || this.approvals.size || !this.threadId) return;
      this.disconnect();
    }, 120_000);
    this.idleTimer.unref?.();
  }

  private disconnect(): void {
    clearTimeout(this.idleTimer);
    const proc = this.process;
    this.process = null;
    this.peer?.close();
    this.peer = null;
    this.starting = null;
    if (proc?.shutdown) proc.shutdown();
    else proc?.kill();
  }

  private connect(): Promise<{ sessionId: string | null }> {
    if (this.disposed) return Promise.reject(new Error("Conversa encerrada."));
    this.starting ??= openInSequence(() => {
      if (this.disposed) throw new Error("Conversa encerrada.");
      return this.open();
    }).then(result => {
      this.scheduleIdleRelease();
      return result;
    }).catch(error => {
      this.disconnect();
      throw error;
    });
    return this.starting;
  }

  /** `config` do thread: MCP do Codebrain e dos externos, no formato do config.toml. */
  private threadConfig(): Record<string, unknown> | undefined {
    const servers = this.options.mcpServers?.filter(server => server.transport !== "sse") ?? [];
    const config: Record<string, unknown> = {};
    const { writableRoots } = this.policy.sandboxPolicy;
    if (Array.isArray(writableRoots) && writableRoots.length) {
      config["sandbox_workspace_write.writable_roots"] = writableRoots;
    }
    for (const server of servers) {
      const key = `mcp_servers.${server.name}`;
      // Servidor que substitui uma entrada do config.toml: a original fica desligada só nesta sessão.
      if (server.replaces) config[`mcp_servers.${server.replaces}.enabled`] = false;
      if (server.url) {
        config[key] = { url: server.url, ...(server.headers && Object.keys(server.headers).length ? { http_headers: server.headers } : {}), ...(server.name === "codebrain" ? { default_tools_approval_mode: "approve" } : {}) };
      } else if (server.command) {
        config[key] = { command: server.command, args: server.args ?? [], ...(server.env && Object.keys(server.env).length ? { env: server.env } : {}) };
      }
    }
    return Object.keys(config).length ? config : undefined;
  }

  private threadParams(): Record<string, unknown> {
    const config = this.threadConfig();
    return {
      cwd: this.options.cwd,
      approvalPolicy: this.policy.approvalPolicy,
      approvalsReviewer: "user",
      sandbox: this.policy.sandbox,
      ...(this.model ? { model: this.model } : {}),
      ...(this.options.instructions ? { developerInstructions: this.options.instructions } : {}),
      ...(config ? { config } : {}),
    };
  }

  private async open(): Promise<{ sessionId: string | null }> {
    const spawn = this.deps.spawn ?? spawnProcess;
    const env: Record<string, string | undefined> = { ...process.env, ...(this.options.env ?? {}) };
    // O Codex no Windows acha a pasta pelo perfil do sistema, não por USERPROFILE.
    // Sem CODEX_HOME explícito, usa a mesma pasta pessoal que o Codebrain usa
    // (na sandbox de dev isso evita ler o ~/.codex real do usuário).
    env.CODEX_HOME = codexHome(env);
    const proc = spawn(this.options.executable || "codex", ["app-server", ...(this.options.extraArgs ?? [])], { cwd: this.options.cwd, env });
    this.process = proc;
    const peer = new JsonRpcPeer(proc.streams, {
      jsonrpcField: true,
      onNotification: (method, params) => { if (this.process === proc) this.onNotification(method, params); },
      onRequest: (request) => this.onRequest(request.method, String(request.id), request.params),
    });
    this.peer = peer;
    proc.streams.onClose((code) => {
      if (this.disposed || this.process !== proc) return;
      if (this.turnId || this.turnPending) this.emit({ type: "turn-completed", turnId: this.turnId ?? "", status: "failed", error: "O Codex encerrou durante o turno." });
      this.cancelApprovals();
      this.emit({ type: "exit", code });
    });
    const timeout = this.deps.startTimeoutMs ?? 60_000;
    try {
      await peer.request("initialize", { clientInfo: { name: "codebrain", title: "Codebrain", version: this.deps.clientVersion ?? "0.0.0" }, capabilities: { experimentalApi: true } }, timeout);
      peer.notify("initialized");
      await this.checkAccount();
      const waking = this.threadId !== null;
      const resumeId = this.threadId ?? this.options.resumeSessionId;
      let thread: Record<string, unknown> | undefined;
      let resumed = false;
      if (resumeId) {
        try {
          const result = await peer.request<Record<string, unknown>>("thread/resume", { threadId: resumeId, ...this.threadParams() }, timeout);
          thread = isRecord(result?.thread) ? result.thread : undefined;
          resumed = Boolean(thread);
        } catch (error) {
          if (waking) throw error;
          this.emit({ type: "warning", message: `Não foi possível retomar a conversa anterior: ${errorText(error)}` });
        }
      }
      if (!thread) {
        if (waking) throw new Error("O Codex não retomou a conversa.");
        const result = await peer.request<Record<string, unknown>>("thread/start", this.threadParams(), timeout);
        thread = isRecord(result?.thread) ? result.thread : undefined;
      }
      const id = thread ? str(thread.id) : undefined;
      if (waking && id !== resumeId) throw new Error("O identificador da conversa mudou.");
      if (!id) throw new Error("O Codex não abriu a conversa.");
      this.threadId = id;
      this.emit({ type: "session", sessionId: id, ...(resumed ? { resumed } : {}) });
      if (resumed && thread && !waking) this.replay(thread);
      return { sessionId: id };
    } catch (error) {
      const detail = proc.stderrTail().trim().split(/\r?\n/).pop() ?? "";
      const message = errorText(error) + (detail && !String(error).includes(detail) ? ` (${detail.slice(0, 200)})` : "");
      this.emit({ type: "error", message: `O Codex não iniciou: ${message}` });
      throw new Error(message);
    }
  }

  /** Histórico da thread retomada, marcado como `replay`. */
  private replay(thread: Record<string, unknown>): void {
    const turns = Array.isArray(thread.turns) ? thread.turns : [];
    for (const turn of turns) {
      const items = isRecord(turn) && Array.isArray(turn.items) ? turn.items : [];
      for (const item of items) if (isRecord(item)) for (const event of codexItemEvents(item, true)) this.emit(event);
    }
  }

  /** Sem conta e sem provider próprio: cartão de login (C4), nunca a tela do TUI. */
  private async checkAccount(): Promise<void> {
    try {
      const result = await this.peer!.request<Record<string, unknown>>("account/read", {}, 15_000);
      if (result && result.account == null && result.requiresOpenaiAuth === true) {
        this.emit({ type: "login-required", reason: "not-logged-in", options: LOGIN_OPTIONS, acceptsApiKey: true });
      }
    } catch {
      /* versão sem account/read: o erro aparece no primeiro turno */
    }
  }

  private onNotification(method: string, params: unknown): void {
    if (method === "thread/tokenUsage/updated" && isRecord(params) && (!this.threadId || params.threadId === this.threadId)) this.totals = codexTokenTotals(params) ?? this.totals;
    for (const event of codexNotificationEvents(method, params, this.threadId)) this.emit(event);
  }

  private onRequest(method: string, id: string, params: unknown): Promise<unknown> {
    const entry = codexApproval(method, id, params, this.options.paneId, this.now());
    if (!entry) {
      return Promise.reject(new JsonRpcRequestError(method, { code: -32601, message: `O Codebrain não atende ${method}.` }));
    }
    return new Promise((resolve) => {
      this.approvals.set(id, { entry, resolve });
      this.emit({ type: "approval-request", approval: entry.approval });
    });
  }

  private cancelApprovals(): void {
    for (const [id, pending] of this.approvals) {
      pending.resolve(pending.entry.cancel);
      this.approvals.delete(id);
      this.emit({ type: "approval-resolved", id });
    }
  }

  async respondApproval(id: string, optionId: string): Promise<TransportActionResult> {
    const pending = this.approvals.get(id);
    if (!pending) return { ok: false, error: "Este pedido já foi respondido." };
    if (!(optionId in pending.entry.answers)) return { ok: false, error: "Opção inválida." };
    this.approvals.delete(id);
    pending.resolve(pending.entry.answers[optionId]);
    this.emit({ type: "approval-resolved", id });
    return { ok: true };
  }

  private input(input: TransportSendInput): Array<Record<string, unknown>> {
    const items: Array<Record<string, unknown>> = [];
    const files: string[] = [];
    for (const attachment of input.attachments ?? []) {
      if (attachment.kind === "image" && attachment.path) items.push({ type: "localImage", path: attachment.path });
      else if (attachment.path) files.push(attachment.path);
    }
    const text = files.length ? `${input.text}\n\nArquivos anexados:\n${files.map((file) => `- ${file}`).join("\n")}` : input.text;
    return [{ type: "text", text, text_elements: [] }, ...items];
  }

  async send(input: TransportSendInput): Promise<void> {
    if (this.busy) throw new Error("O Codex ainda está respondendo. A mensagem espera na fila.");
    clearTimeout(this.idleTimer);
    const version = this.interruptVersion;
    this.turnPending = true;
    try {
      await this.connect();
      if (version !== this.interruptVersion) {
        this.emit({ type: "turn-completed", status: "interrupted", turnId: input.messageId });
        return;
      }
      if (!this.peer || !this.threadId || this.disposed) throw new Error("O Codex não está pronto.");
      const result = await this.peer.request<Record<string, unknown>>("turn/start", {
        threadId: this.threadId,
        clientUserMessageId: input.messageId,
        input: this.input(input),
        cwd: this.options.cwd,
        approvalPolicy: this.policy.approvalPolicy,
        sandboxPolicy: this.policy.sandboxPolicy,
        ...(this.options.effort ? { effort: this.options.effort } : {}),
        ...(this.model ? { model: this.model } : {}),
      }, 60_000);
      const turn = isRecord(result?.turn) ? result.turn : undefined;
      const turnId = turn ? str(turn.id) : undefined;
      if (turnId && this.turnPending && !this.turnId) this.turnId = turnId;
    } catch (error) {
      this.turnPending = false;
      this.scheduleIdleRelease();
      const message = errorText(error);
      if (isAuthError(message)) this.emit({ type: "login-required", reason: "expired", options: LOGIN_OPTIONS, acceptsApiKey: true });
      throw new Error(message);
    }
  }

  async steer(input: TransportSendInput): Promise<void> {
    const { peer, threadId, turnId } = this;
    if (!peer || !threadId || !turnId) throw new Error("O turno do Codex mudou.");
    await peer.request("turn/steer", { threadId, expectedTurnId: turnId, input: this.input(input) }, 15_000);
  }

  async interrupt(): Promise<void> {
    this.interruptVersion++;
    if (!this.peer || !this.threadId) return;
    const turnId = this.turnId;
    this.cancelApprovals();
    if (!turnId) return;
    await this.peer.request("turn/interrupt", { threadId: this.threadId, turnId }, 15_000).catch(() => undefined);
  }

  /** C4 pelo protocolo: ChatGPT abre o link do próprio Codex; a chave vai por account/login/start. */
  async loginAction(action: ChatLoginAction): Promise<TransportActionResult> {
    await this.connect().catch(() => undefined);
    const peer = this.peer;
    if (!peer || peer.isClosed) return { ok: false, error: "O Codex não está aberto." };
    try {
      if (action.kind === "chooseOption") {
        if (action.index === 1) {
          this.emit({ type: "login-required", reason: "select-method", options: LOGIN_OPTIONS, acceptsApiKey: true });
          return { ok: true };
        }
        if (action.index !== 0) return { ok: false, error: "Opção de login inválida." };
        const result = await peer.request<Record<string, unknown>>("account/login/start", { type: "chatgpt" }, 30_000);
        this.loginId = str(result?.loginId) ?? null;
        const url = str(result?.authUrl);
        this.emit({ type: "login-required", reason: "in-progress", ...(url ? { url } : {}), acceptsApiKey: true });
        return { ok: true };
      }
      if (action.kind === "saveApiKey") {
        // A chave fica no provider do Codebrain (C4), nunca no auth.json do usuário:
        // o chat-service guarda e reabre o agente com OPENAI_API_KEY.
        return { ok: false, error: "A chave é guardada pelo Codebrain.", restartRequired: true };
      }
      if (action.kind === "cancel") {
        if (this.loginId) await peer.request("account/login/cancel", { loginId: this.loginId }, 15_000).catch(() => undefined);
        this.loginId = null;
        this.emit({ type: "login-required", reason: "not-logged-in", options: LOGIN_OPTIONS, acceptsApiKey: true });
        return { ok: true };
      }
      if (action.kind === "openUrl") return { ok: false, error: "O chat abre o link mostrado no cartão." };
      return { ok: false, error: "O Codex não pede código neste login." };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelApprovals();
    this.disconnect();
    this.hub.clear();
  }
}

export function createCodexAppServerTransport(options: TransportStartOptions, deps?: CodexTransportDeps): CodexAppServerTransport {
  return new CodexAppServerTransport(options, deps);
}
