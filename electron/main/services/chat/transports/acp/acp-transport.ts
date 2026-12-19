/**
 * Transporte ACP genérico (Agent Client Protocol v1, JSON-RPC no stdio), como
 * o OpenBot faz em src/backend/acp-client.ts e acp-connection.ts. Serve ao
 * Gemini CLI (`gemini --acp`), Kiro (`kiro-cli acp`), Copilot, OpenCode, Qwen,
 * Goose e a quem mais falar ACP (detecção em acp-support.ts).
 *
 * Sem TUI: o login é pelo `authenticate` do protocolo, as permissões chegam
 * por `session/request_permission` e viram cartões de aprovação. Em acesso
 * total (C5 "full") o transporte responde "permitir" sozinho, como o
 * bypass/yolo que o Codebrain já usa.
 */
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import type { ChatLoginAction, ChatStep } from "../../../../../../src/types/chat";
import { ANTIGRAVITY_APP_DATA, antigravityGeminiHome, kiroProcessEnv } from "../../cli-login";
import { autoApprove, type ChatTransport, type TransportActionResult, type TransportEvent, type TransportSendInput, type TransportStartOptions } from "../types";
import { JsonRpcPeer, JsonRpcRequestError } from "../shared/json-rpc";
import { EventHub, errorText, isAuthError, isRecord, str } from "../shared/common";
import { spawnProcess, spawnProcessWithoutShell, type ProcessSpawner, type SpawnedProcess } from "../shared/process";
import { acpAgentId, acpFlavor, acpFolderArgs, acpFolderRestriction, detectAcpSupport, type AcpSupport, type AcpSupportDeps } from "./acp-support";
import { isKiroAcpCommand } from "../../../custom-acp-store";
import { acpAuthMethods, acpContentText, acpPermission, acpStopStatus, acpToolStep, acpUsage, withInstructions, withoutInstructions, type AcpAuthMethod, type AcpPermission } from "./acp-events";

export interface AcpTransportDeps {
  spawn?: ProcessSpawner;
  support?: AcpSupportDeps;
  now?: () => number;
  clientVersion?: string;
  startTimeoutMs?: number;
  idleReleaseMs?: number;
  /** Lê uma imagem anexada (base64). */
  readFile?: (file: string) => Buffer;
}

const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IDLE_RELEASE_MS = 10 * 60_000;

interface MessageBuffer {
  id: string;
  providerId?: string;
  text: string;
  thinking: boolean;
}

function fileUri(file: string): string {
  const normalized = file.replace(/\\/g, "/");
  return `file://${normalized.startsWith("/") ? "" : "/"}${encodeURI(normalized)}`;
}

export class AcpTransport implements ChatTransport {
  readonly kind = "acp" as const;
  readonly agent: string;
  readonly capabilities = {
    parallelTurns: false,
    queue: true,
    images: false,
    interrupt: true,
    resume: false,
    mcp: true,
    folderRestriction: false,
    nativeTranscript: true,
    modelSwitch: false,
  };

  private hub = new EventHub();
  private process: SpawnedProcess | null = null;
  private peer: JsonRpcPeer | null = null;
  private session: string | null = null;
  private initialize: Record<string, unknown> = {};
  private authMethods: AcpAuthMethod[] = [];
  private turnId: string | null = null;
  private copilotTurnError: string | null = null;
  private replaying = false;
  private instructionsSent = false;
  private steps = new Map<string, ChatStep>();
  private message: MessageBuffer | null = null;
  private messageCount = 0;
  private permissions = new Map<string, { entry: AcpPermission; resolve: (result: unknown) => void }>();
  private disposed = false;
  private starting: Promise<{ sessionId: string | null }> | null = null;
  private needsLogin = false;
  private availableModels: string[] = [];
  private modelConfigId: string | undefined;
  private chosenModel: string | undefined;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private resumeAfterIdle: string | null = null;

  constructor(private readonly options: TransportStartOptions, private readonly deps: AcpTransportDeps = {}) {
    this.agent = options.agent;
    this.capabilities.folderRestriction = acpFolderRestriction(options.agent);
  }

  get pid(): number | undefined {
    return this.process?.pid;
  }

  get busy(): boolean {
    return this.turnId !== null;
  }

  get sessionId(): string | null {
    return this.session ?? this.resumeAfterIdle ?? (this.options.deferCodexStart && !this.starting ? this.options.resumeSessionId ?? null : null);
  }

  get modelIds(): readonly string[] {
    return this.availableModels;
  }

  onEvent(listener: (event: TransportEvent) => void): () => void {
    return this.hub.on(listener);
  }

  /** Só existe quando o CLI anuncia `_meta.steering` no initialize (extensão `_session/steering`). */
  steer?: (input: TransportSendInput) => Promise<void>;

  private enableSteering(): void {
    const meta = isRecord(this.initialize._meta) ? this.initialize._meta : {};
    if (!isRecord(meta.steering) || meta.steering.supported !== true) return;
    this.steer = async (input) => {
      if (!this.peer || !this.session || !this.turnId) throw new Error("O turno mudou.");
      const answer = await this.peer.request<Record<string, unknown>>("_session/steering", { sessionId: this.session, prompt: this.prompt(input) }, 15_000);
      if (str(answer?.outcome) === "promptRequired") throw new Error("O turno mudou.");
    };
  }

  private emit(event: TransportEvent): void {
    this.hub.emit(event);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private get flavor() {
    return acpFlavor(this.agent, this.options.customAcp?.command);
  }

  /** Aprova sozinho (agentCommandApproval "always" ou acesso total sem preferência). */
  private get fullAccess(): boolean {
    return autoApprove(this.options);
  }

  /** Com deferCodexStart o processo do CLI só abre na primeira mensagem, login ou troca de modelo. */
  start(): Promise<{ sessionId: string | null }> {
    if (this.options.deferCodexStart && !this.starting && !this.disposed) return Promise.resolve({ sessionId: this.sessionId });
    return this.connect();
  }

  private connect(): Promise<{ sessionId: string | null }> {
    if (this.disposed) return Promise.reject(new Error("Conversa encerrada."));
    this.starting ??= this.open().then(result => {
      this.scheduleIdleRelease();
      return result;
    }).catch(error => {
      this.disconnect();
      throw error;
    });
    return this.starting;
  }

  private scheduleIdleRelease(): void {
    clearTimeout(this.idleTimer);
    const harness = acpAgentId(this.agent);
    if ((harness !== "gemini" && harness !== "antigravity") || !this.canReleaseIdleProcess()) return;
    this.idleTimer = setTimeout(() => {
      if (!this.canReleaseIdleProcess() || !this.session) return;
      this.resumeAfterIdle = this.session;
      this.session = null;
      this.instructionsSent = false;
      this.disconnect();
    }, this.deps.idleReleaseMs ?? IDLE_RELEASE_MS);
    this.idleTimer.unref?.();
  }

  private canReleaseIdleProcess(): boolean {
    return this.capabilities.resume && Boolean(this.session) && !this.disposed && !this.busy &&
      !this.needsLogin && !this.permissions.size && ![...this.steps.values()].some(step => step.status === "running");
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

  private mcpServers(): unknown[] {
    const caps = isRecord(this.initialize.agentCapabilities) ? this.initialize.agentCapabilities : {};
    const mcp = isRecord(caps.mcpCapabilities) ? caps.mcpCapabilities : {};
    const list: unknown[] = [];
    for (const server of this.options.mcpServers ?? []) {
      const pairs = (record?: Record<string, string>) => Object.entries(record ?? {}).map(([name, value]) => ({ name, value }));
      if (server.command) list.push({ name: server.name, command: server.command, args: server.args ?? [], env: pairs(server.env) });
      else if (server.url && mcp.http && server.transport !== "sse") list.push({ type: "http", name: server.name, url: server.url, headers: pairs(server.headers) });
      else if (server.url && mcp.sse) list.push({ type: "sse", name: server.name, url: server.url, headers: pairs(server.headers) });
      else if (server.url) this.emit({ type: "warning", message: `O ${this.agent} não aceita MCP por HTTP; o servidor ${server.name} ficou de fora.` });
    }
    return list;
  }

  private async open(): Promise<{ sessionId: string | null }> {
    const custom = this.options.agent.startsWith("custom-acp:") ? this.options.customAcp : undefined;
    if (custom && (typeof custom.command !== "string" || !custom.command.trim() || custom.command.includes("\0") || !Array.isArray(custom.args) || custom.args.some((arg) => typeof arg !== "string" || arg.includes("\0")))) {
      throw new Error("Configuração ACP personalizada inválida.");
    }
    const support: AcpSupport = custom ? { supported: true, command: custom.command, args: custom.args } : await detectAcpSupport(this.options.agent, this.options.executable, this.deps.support);
    if (this.disposed) throw new Error("Conversa encerrada.");
    if (!support.supported || !support.command) {
      const message = support.reason === "not-installed" ? "O CLI não está instalado." : `Esta versão do CLI não tem modo ACP${support.detail ? ` (${support.detail})` : ""}.`;
      this.emit({ type: "error", message });
      throw new Error(message);
    }
    const antigravity = acpAgentId(this.agent) === "antigravity";
    // OpenBot keeps Antigravity ACP state separate from its interactive CLI.
    const spawn = this.deps.spawn ?? (custom ? spawnProcessWithoutShell : spawnProcess);
    const env = { ...process.env, ...(acpAgentId(this.agent) === "mistral" ? { VIBE_ENABLE_TELEMETRY: "false", VIBE_EXPERIMENTAL_ENABLE_MODEL_CATALOG: "true" } : {}), ...(acpAgentId(this.agent) === "cline" ? { CLINE_SESSION_BACKEND_MODE: "local", CLINE_NO_AUTO_UPDATE: "1" } : {}), ...(acpAgentId(this.agent) === "copilot" ? { COPILOT_AUTO_UPDATE: "false" } : {}), ...(antigravity ? { WSL_DISTRO_NAME: "OpenBot", AGY_CLI_DISABLE_AUTO_UPDATE: "true" } : {}), ...(this.options.env ?? {}) };
    const model = this.chosenModel ?? this.options.model;
    const args = [...(support.args ?? []), ...(antigravity ? [`--gemini-dir=${antigravityGeminiHome(env)}`, `--app-data-dir=${ANTIGRAVITY_APP_DATA}`] : []), ...acpFolderArgs(this.options.agent, this.options.folderAccess, os.homedir()), ...(model && this.flavor.modelFlag ? [this.flavor.modelFlag, model] : []), ...(this.options.extraArgs ?? [])];
    const kiro = acpAgentId(this.agent) === "kiro" || Boolean(custom && isKiroAcpCommand(custom.command, custom.args));
    const proc = spawn(support.command, args, { cwd: this.options.cwd, env: kiro ? kiroProcessEnv(env) : env });
    this.process = proc;
    const peer = new JsonRpcPeer(proc.streams, {
      jsonrpcField: true,
      onNotification: (method, params) => { if (this.process === proc) this.onNotification(method, params); },
      onRequest: (request) => this.onRequest(request.method, String(request.id), request.params),
    });
    this.peer = peer;
    proc.streams.onClose((code) => {
      if (this.disposed || this.process !== proc) return;
      clearTimeout(this.idleTimer);
      if (this.turnId) this.finishTurn("failed", `O ${this.agent} encerrou durante o turno.`);
      this.cancelPermissions();
      this.emit({ type: "exit", code });
    });
    const timeout = this.deps.startTimeoutMs ?? 90_000;
    try {
      const init = await peer.request<Record<string, unknown>>("initialize", {
        protocolVersion: 1,
        // Sem fs/terminal do cliente: o agente usa as próprias ferramentas, com as regras dele.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...(acpAgentId(this.agent) === "copilot" ? { _meta: { "github.com/copilot": { events: ["session.error", "session.info"] } } } : {}) },
        clientInfo: { name: "codebrain", title: "Codebrain", version: this.deps.clientVersion ?? "0.0.0" },
      }, timeout);
      this.initialize = isRecord(init) ? init : {};
      this.authMethods = acpAuthMethods(this.initialize);
      this.enableSteering();
      const caps = isRecord(this.initialize.agentCapabilities) ? this.initialize.agentCapabilities : {};
      const prompt = isRecord(caps.promptCapabilities) ? caps.promptCapabilities : {};
      this.capabilities.images = prompt.image === true;
      this.capabilities.resume = caps.loadSession === true;
      return await this.openSession(timeout);
    } catch (error) {
      const message = errorText(error);
      if (this.loginError(error)) return { sessionId: null };
      const detail = proc.stderrTail().trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
      this.emit({ type: "error", message: `O ${this.agent} não iniciou: ${message}${detail && !message.includes(detail) ? ` (${detail.slice(0, 200)})` : ""}` });
      throw new Error(message);
    }
  }

  private async openSession(timeout = 90_000): Promise<{ sessionId: string | null }> {
    const peer = this.peer!;
    const resumeId = this.resumeAfterIdle ?? this.options.resumeSessionId;
    if (this.resumeAfterIdle && !this.capabilities.resume) throw new Error("O CLI não pode retomar a sessão preservada.");
    if (resumeId && this.capabilities.resume) {
      let restoredModel: string | undefined;
      let loaded = false;
      this.replaying = true;
      try {
        const restored = await peer.request<Record<string, unknown>>("session/load", { sessionId: resumeId, cwd: this.options.cwd, mcpServers: this.mcpServers(), ...(acpAgentId(this.agent) === "antigravity" ? { _meta: { antigravity: { disabledTools: ["schedule", "run_workflow"] } } } : {}) }, timeout);
        this.session = resumeId;
        restoredModel = this.readModels(restored);
        this.flushMessage(true);
        this.emit({ type: "session", sessionId: resumeId, resumed: true });
        loaded = true;
      } catch (error) {
        if (this.loginError(error)) return { sessionId: null };
        if (this.resumeAfterIdle) throw error;
        this.emit({ type: "warning", message: `Não foi possível retomar a conversa anterior: ${errorText(error)}` });
      } finally {
        this.replaying = false;
        this.message = null;
      }
      if (loaded) {
        await this.applyModel(restoredModel);
        this.resumeAfterIdle = null;
        return { sessionId: resumeId };
      }
    }
    const result = await peer.request<Record<string, unknown>>("session/new", { cwd: this.options.cwd, mcpServers: this.mcpServers(), ...(acpAgentId(this.agent) === "antigravity" ? { _meta: { antigravity: { disabledTools: ["schedule", "run_workflow"] } } } : {}) }, timeout);
    const id = str(result?.sessionId);
    if (!id) throw new Error("O agente não abriu a sessão.");
    this.session = id;
    this.needsLogin = false;
    const currentModel = this.readModels(result);
    this.emit({ type: "session", sessionId: id });
    await this.applyModel(currentModel);
    return { sessionId: id };
  }

  /**
   * Modelo do agente: `session/set_config_option` no CLI com `modelConfigId`
   * (kiro-cli: "model"), senão `session/set_model` quando o modelo está na
   * lista da sessão. Falha vira aviso: a conversa segue com o modelo padrão.
   */
  private readModels(session: Record<string, unknown> | undefined): string | undefined {
    const models = isRecord(session?.models) ? session.models : undefined;
    const listed = Array.isArray(models?.availableModels)
      ? models.availableModels.filter(isRecord).map((entry) => str(entry.modelId)).filter((id): id is string => Boolean(id))
      : [];
    const config = Array.isArray(session?.configOptions)
      ? session.configOptions.filter(isRecord).find((option) =>
        option.type === "select" && option.category === "model" && str(option.id))
      : undefined;
    const values = Array.isArray(config?.options)
      ? config.options.filter(isRecord).flatMap((option) => Array.isArray(option.options) ? option.options.filter(isRecord) : [option])
      : [];
    const configured = values.map((option) => str(option.value)).filter((id): id is string => Boolean(id));
    this.modelConfigId = str(config?.id) ?? this.flavor.modelConfigId;
    this.availableModels = [...new Set(configured.length ? configured : listed)];
    this.capabilities.modelSwitch = Boolean(this.modelConfigId || this.availableModels.length);
    return str(config?.currentValue) ?? str(models?.currentModelId);
  }

  async setModel(model: string): Promise<void> {
    if (!this.peer && (this.resumeAfterIdle || this.options.deferCodexStart)) await this.connect();
    clearTimeout(this.idleTimer);
    const sessionId = this.session;
    const peer = this.peer;
    if (!peer || !sessionId) throw new Error("A conversa ainda não está pronta.");
    const configId = this.modelConfigId;
    try {
      if (acpAgentId(this.agent) === "antigravity" && this.availableModels.length && !this.availableModels.includes(model)) {
        throw new Error(`O modelo ${model} não está disponível nesta conta. Atualize os modelos do provedor e escolha um da lista.`);
      }
      if (configId) {
        await peer.request("session/set_config_option", { sessionId, configId, value: model }, 20_000);
      } else if (this.availableModels.includes(model)) {
        await peer.request("session/set_model", { sessionId, modelId: model }, 20_000);
      } else {
        throw new Error("Este modelo não está disponível para troca nesta conversa.");
      }
      this.chosenModel = model;
    } finally {
      this.scheduleIdleRelease();
    }
  }

  private async applyModel(current: string | undefined): Promise<void> {
    const model = this.chosenModel ?? this.options.model?.trim();
    const flavor = this.flavor;
    if (!model || flavor.modelFlag || !this.peer) return;
    if (current === model) return;
    if (this.options.requireModel) {
      await this.setModel(model);
      return;
    }
    if (!this.capabilities.modelSwitch) return;
    try {
      await this.setModel(model);
    } catch (error) {
      this.emit({ type: "warning", message: `Não foi possível escolher o modelo ${model}: ${errorText(error)}. Usando o padrão.` });
    }
  }

  /** Erro de login → cartão C4 com os métodos do próprio CLI. */
  private loginError(error: unknown): boolean {
    const code = error instanceof JsonRpcRequestError ? error.code : undefined;
    const message = error instanceof Error ? error.message : String(error);
    const auth = (code === -32000 && /auth/i.test(message)) || isAuthError(message, code);
    if (!auth) return false;
    this.needsLogin = true;
    this.emit({
      type: "login-required",
      reason: /expired/i.test(message) ? "expired" : /api key not valid|invalid api key/i.test(message) ? "invalid-key" : "not-logged-in",
      ...(this.authMethods.length ? { options: this.authMethods.map((method) => method.name) } : {}),
      acceptsApiKey: this.authMethods.some((method) => method.apiKey),
    });
    return true;
  }

  private flushMessage(replay = false): void {
    const message = this.message;
    this.message = null;
    if (!message || !message.text) return;
    this.emit({ type: "message", itemId: message.id, role: "agent", text: message.text, ...(message.thinking ? { thinking: true } : {}), ...(replay ? { replay } : {}) });
  }

  private chunk(text: string, thinking: boolean, messageId?: string): void {
    if (!text) return;
    const key = this.turnId ?? "replay";
    if (!this.message || this.message.thinking !== thinking || (messageId && this.message.providerId !== messageId)) {
      this.flushMessage(this.replaying);
      this.messageCount += 1;
      this.message = { id: `${key}:${thinking ? "thought" : "msg"}:${this.messageCount}`, providerId: messageId, text: "", thinking };
    }
    this.message.text += text;
    if (!this.replaying) this.emit({ type: "message-delta", itemId: this.message.id, text, ...(thinking ? { thinking: true } : {}) });
  }

  private onNotification(method: string, params: unknown): void {
    // Copilot's ACP extension reports some failures outside session/update.
    if (acpAgentId(this.agent) === "copilot" && method.replace(/^_/, "") === "github.com/copilot/sessionEvent" && isRecord(params) && params.sessionId === this.session && params.agentId === undefined && isRecord(params.data)) {
      const message = str(params.data.message);
      if (message && params.type === "session.error" && this.turnId) this.copilotTurnError = message;
      if (message && params.type === "session.info" && params.data.infoType === "model_retry") this.emit({ type: "warning", message });
      return;
    }
    if (method !== "session/update" || !isRecord(params)) return;
    if (this.session && str(params.sessionId) && params.sessionId !== this.session && !this.replaying) return;
    const update = isRecord(params.update) ? params.update : {};
    const kind = str(update.sessionUpdate);
    const replay = this.replaying;
    switch (kind) {
      case "agent_message_chunk":
        this.chunk(acpContentText(update.content), false, str(update.messageId));
        break;
      case "agent_thought_chunk":
        this.chunk(acpContentText(update.content), true, str(update.messageId));
        break;
      case "user_message_chunk": {
        if (!replay) break;
        this.flushMessage(true);
        const text = withoutInstructions(acpContentText(update.content));
        this.messageCount += 1;
        if (text) this.emit({ type: "message", itemId: `replay:user:${this.messageCount}`, role: "user", text, replay: true });
        break;
      }
      case "tool_call":
      case "tool_call_update": {
        const id = str(update.toolCallId);
        if (!id) break;
        this.flushMessage(replay);
        const step = acpToolStep(update, this.steps.get(id));
        if (!step) break;
        this.steps.set(id, step);
        this.emit({ type: "step", step, ...(replay ? { replay } : {}) });
        break;
      }
      default:
        // available_commands_update, usage_update, plan, current_mode_update...: nada para o chat.
        break;
    }
  }

  private onRequest(method: string, id: string, params: unknown): Promise<unknown> {
    if (method !== "session/request_permission") {
      // fs/* e terminal/* não foram anunciados no initialize.
      return Promise.reject(new JsonRpcRequestError(method, { code: -32601, message: `O Codebrain não atende ${method}.` }));
    }
    const entry = acpPermission(id, params, this.options.paneId, this.now());
    if (!entry) return Promise.resolve({ outcome: { outcome: "cancelled" } });
    if (this.fullAccess && entry.allowOnce) return Promise.resolve({ outcome: { outcome: "selected", optionId: entry.allowOnce } });
    return new Promise((resolve) => {
      this.permissions.set(id, { entry, resolve });
      this.emit({ type: "approval-request", approval: entry.approval });
    });
  }

  private cancelPermissions(): void {
    for (const [id, pending] of this.permissions) {
      pending.resolve({ outcome: { outcome: "cancelled" } });
      this.permissions.delete(id);
      this.emit({ type: "approval-resolved", id });
    }
  }

  async respondApproval(id: string, optionId: string): Promise<TransportActionResult> {
    const pending = this.permissions.get(id);
    if (!pending) return { ok: false, error: "Este pedido já foi respondido." };
    if (!pending.entry.approval.options.some((option) => option.id === optionId)) return { ok: false, error: "Opção inválida." };
    this.permissions.delete(id);
    pending.resolve({ outcome: { outcome: "selected", optionId } });
    this.emit({ type: "approval-resolved", id });
    return { ok: true };
  }

  private prompt(input: TransportSendInput): unknown[] {
    const text = this.instructionsSent ? input.text : withInstructions(input.text, this.options.instructions);
    const blocks: unknown[] = [{ type: "text", text }];
    const read = this.deps.readFile ?? ((file: string) => fs.readFileSync(file));
    for (const attachment of input.attachments ?? []) {
      if (!attachment.path) continue;
      const mimeType = attachment.mediaType ?? IMAGE_TYPES[path.extname(attachment.path).toLowerCase()];
      if (attachment.kind === "image" && this.capabilities.images && mimeType?.startsWith("image/")) {
        try {
          const data = read(attachment.path);
          if (data.length <= MAX_IMAGE_BYTES) {
            blocks.push({ type: "image", mimeType, data: data.toString("base64") });
            continue;
          }
        } catch {
          /* cai no link abaixo */
        }
      }
      blocks.push({ type: "resource_link", uri: fileUri(attachment.path), name: attachment.name || path.basename(attachment.path) });
    }
    return blocks;
  }

  private finishTurn(status: ReturnType<typeof acpStopStatus>, error?: string, result?: unknown): void {
    const turnId = this.turnId;
    if (!turnId) return;
    this.flushMessage();
    this.turnId = null;
    this.cancelPermissions();
    const usage = acpUsage(result);
    if (usage) this.emit(usage);
    this.emit({ type: "turn-completed", turnId, status, ...(error ? { error } : {}) });
    this.scheduleIdleRelease();
  }

  async send(input: TransportSendInput): Promise<void> {
    await this.connect();
    clearTimeout(this.idleTimer);
    if (!this.peer || this.peer.isClosed) throw new Error(`O ${this.agent} não está aberto.`);
    if (this.busy) throw new Error(`O ${this.agent} ainda está respondendo. A mensagem espera na fila.`);
    if (!this.session) {
      // Depois de um login concluído, abre a sessão que faltou.
      try {
        await this.openSession();
      } catch (error) {
        if (this.loginError(error)) throw new Error("Entre na conta do agente para conversar.");
        throw new Error(errorText(error));
      }
      if (!this.session) throw new Error("Entre na conta do agente para conversar.");
    }
    const turnId = `turn_${input.messageId}`;
    this.turnId = turnId;
    this.copilotTurnError = null;
    this.message = null;
    this.emit({ type: "turn-started", turnId });
    const prompt = this.prompt(input);
    this.instructionsSent = true;
    // O turno termina quando o session/prompt responde; o envio não espera por isso.
    this.peer.request<Record<string, unknown>>("session/prompt", { sessionId: this.session, prompt }).then(
      (result) => this.finishTurn(this.copilotTurnError ? "failed" : acpStopStatus(result?.stopReason), this.copilotTurnError ?? undefined, result),
      (error) => {
        // Falta de login vira cartão (C4); o turno termina com o erro para a fila andar.
        this.loginError(error);
        this.finishTurn("failed", errorText(error));
      },
    );
  }

  async interrupt(): Promise<void> {
    if (!this.peer || !this.session || !this.turnId) return;
    this.cancelPermissions();
    this.peer.notify("session/cancel", { sessionId: this.session });
  }

  /** C4 pelo protocolo: `authenticate` com o método escolhido no cartão. */
  async loginAction(action: ChatLoginAction): Promise<TransportActionResult> {
    await this.connect().catch(() => undefined);
    const peer = this.peer;
    if (!peer || peer.isClosed) return { ok: false, error: `O ${this.agent} não está aberto.` };
    if (action.kind === "chooseOption") {
      const method = this.authMethods[action.index];
      if (!method) return { ok: false, error: "Opção de login inválida." };
      if (method.apiKey) return { ok: false, error: "Cole a chave de API no cartão.", restartRequired: true };
      this.emit({ type: "login-required", reason: "in-progress", options: this.authMethods.map((entry) => entry.name), acceptsApiKey: this.authMethods.some((entry) => entry.apiKey) });
      try {
        // O próprio CLI abre o navegador do login; pode levar minutos.
        await peer.request("authenticate", { methodId: method.id }, 10 * 60_000);
        this.needsLogin = false;
        if (!this.session) await this.openSession();
        this.emit({ type: "login-completed" });
        return { ok: true };
      } catch (error) {
        this.loginError(error);
        return { ok: false, error: errorText(error) };
      }
    }
    if (action.kind === "saveApiKey") {
      // A chave fica no provider do Codebrain (C4); o CLI a lê do ambiente ao reabrir.
      return { ok: false, error: "A chave é guardada pelo Codebrain.", restartRequired: true };
    }
    if (action.kind === "cancel") return { ok: true };
    return { ok: false, error: "Este login não usa código." };
  }

  /** Precisa de login antes de conversar. */
  get loginPending(): boolean {
    return this.needsLogin;
  }

  listModels(): string[] {
    return [...this.availableModels];
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPermissions();
    if (this.peer && this.session && this.turnId) this.peer.notify("session/cancel", { sessionId: this.session });
    this.disconnect();
    this.hub.clear();
  }
}

export function createAcpTransport(options: TransportStartOptions, deps?: AcpTransportDeps): AcpTransport {
  return new AcpTransport(options, deps);
}
