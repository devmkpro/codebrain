/**
 * Transporte Claude Code por stream-json no stdio (C1.6), o protocolo do
 * @anthropic-ai/claude-agent-sdk que o OpenBot usa em src/backend/claude-client.ts:
 *
 *   claude -p --input-format stream-json --output-format stream-json --verbose
 *          --include-partial-messages --permission-prompt-tool stdio
 *
 * Um processo por agente, vivo entre os turnos e fechado depois de 1 hora sem
 * uso; a mensagem seguinte o reabre na mesma conversa. Sem TUI: nenhuma tela de tema,
 * confiança na pasta, login ou "Press Enter" chega ao chat. Pedidos de
 * permissão chegam como `control_request` `can_use_tool` e viram cartões;
 * interromper é `control_request` `interrupt`; falta de login é
 * `assistant.error = "authentication_failed"` e vira o LoginCard (C4).
 *
 * Os argumentos do pane (prompt de sistema, --add-dir e permissões do C5,
 * --session-id/--resume, modelo, ferramentas) vêm prontos do pane-spawn em
 * `extraArgs`; aqui só entram os do protocolo.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ChatAttachment, ChatLoginAction } from "../../../../../../src/types/chat";
import type { ChatTransport, TransportActionResult, TransportEvent, TransportSendInput, TransportStartOptions } from "../types";
import { EventHub, errorText, isAuthError, isRecord, makeStep, str } from "../shared/common";
import { spawnProcess, type ProcessSpawner, type SpawnedProcess } from "../shared/process";
import { loginReason, permissionApproval, readPermissionRequest, resultUsage, runningStep, toolResultText, type ClaudePermissionRequest } from "./claude-events";

export interface ClaudeTransportDeps {
  spawn?: ProcessSpawner;
  now?: () => number;
  /** Tempo máximo da resposta ao `initialize`, em ms. */
  startTimeoutMs?: number;
  /** Tempo parado até fechar o processo, em ms. */
  idleReleaseMs?: number;
  /** Credencial ausente antes de abrir (C4): cartão de login já na abertura. */
  checkLogin?: (env: Record<string, string | undefined>) => "signed-in" | "signed-out" | "unknown";
  readFile?: (file: string) => Buffer;
}

const PROTOCOL_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
/** Flags que só fazem sentido no TUI ou que o protocolo já define. */
const DROP_FLAGS = new Set(["-p", "--print", "--input-format", "--output-format", "--verbose", "--include-partial-messages", "--permission-prompt-tool", "--replay-user-messages"]);
const VALUE_FLAGS = new Set(["--input-format", "--output-format", "--permission-prompt-tool"]);
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IDLE_RELEASE_MS = 10 * 60 * 1000;
/** Ferramentas cujo agendamento vive dentro do processo. */
const SCHEDULING_TOOLS = new Set(["CronCreate", "ScheduleWakeup"]);

/** Argumentos do pane sem os do protocolo, mais os do protocolo. */
export function claudeProtocolArgs(extraArgs: readonly string[], options: { model?: string | null; resumeSessionId?: string; askPermissions: boolean }): string[] {
  const args: string[] = [];
  for (let index = 0; index < extraArgs.length; index += 1) {
    const arg = extraArgs[index];
    const flag = arg.split("=")[0];
    if (DROP_FLAGS.has(flag)) {
      if (VALUE_FLAGS.has(arg)) index += 1;
      continue;
    }
    args.push(arg);
  }
  const has = (...flags: string[]) => args.some((arg) => flags.includes(arg.split("=")[0]));
  if (options.model && !has("--model")) args.push("--model", options.model);
  if (options.resumeSessionId && !has("--resume", "-r", "--continue", "-c", "--session-id")) args.push("--resume", options.resumeSessionId);
  if (options.askPermissions) args.push("--permission-prompt-tool", "stdio");
  return [...PROTOCOL_ARGS, ...args];
}

/** Tira --session-id/--resume dos argumentos para retomar outra sessão. */
export function withoutSessionArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index].split("=")[0];
    if (["--session-id", "--resume", "-r", "--continue", "-c"].includes(flag)) {
      if (!args[index].includes("=") && flag !== "--continue" && flag !== "-c" && args[index + 1] && !args[index + 1].startsWith("-")) index += 1;
      continue;
    }
    out.push(args[index]);
  }
  return out;
}

function flagValue(args: readonly string[], ...flags: string[]): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split(/=(.*)/s);
    if (flags.includes(flag)) return inline ?? args[index + 1];
  }
  return undefined;
}

interface PendingApproval {
  request: ClaudePermissionRequest;
}

export class ClaudeStreamTransport implements ChatTransport {
  readonly kind = "claude-sdk" as const;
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
  private starting: Promise<{ sessionId: string | null }> | null = null;
  private session: string | null = null;
  private turn: string | null = null;
  /** Mensagem aceita, com o processo ainda abrindo. */
  private turnPending = false;
  private interruptVersion = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;
  /** A sessão já recebeu mensagem: reabrir usa --resume. */
  private conversed = false;
  private selectedModel?: string;
  private startupError = "";
  private backgroundTasks = 0;
  /** Comando em segundo plano que o CLI ainda não listou. */
  private untrackedBackground = false;
  private scheduled = false;
  private turnSeq = 0;
  private interrupting = false;
  private steered = false;
  private authFailed = false;
  private model: string | undefined;
  private messageId: string | null = null;
  private blocks = new Map<number, { itemId: string; kind: "text" | "thinking" | "tool" }>();
  private tools = new Map<string, { name: string; input: unknown }>();
  private approvals = new Map<string, PendingApproval>();
  private requests = new Map<string, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  private requestSeq = 0;
  private disposed = false;
  private readonly askPermissions: boolean;

  constructor(private readonly options: TransportStartOptions, private readonly deps: ClaudeTransportDeps = {}) {
    this.agent = options.agent;
    const mode = flagValue(options.extraArgs ?? [], "--permission-mode");
    // bypassPermissions/dontAsk não perguntam nada; os demais modos perguntam pelo cartão.
    this.askPermissions = !(options.extraArgs ?? []).includes("--dangerously-skip-permissions") && mode !== "bypassPermissions" && mode !== "dontAsk";
    this.session = flagValue(options.extraArgs ?? [], "--session-id", "--resume", "-r") ?? options.resumeSessionId ?? null;
  }

  get pid(): number | undefined {
    return this.process?.pid;
  }

  get busy(): boolean {
    return this.turnPending || this.turn !== null;
  }

  get sessionId(): string | null {
    return this.session;
  }

  async setModel(model: string): Promise<void> {
    if (this.process) await this.control({ subtype: "set_model", model });
    this.selectedModel = model;
    this.model = model;
  }

  onEvent(listener: (event: TransportEvent) => void): () => void {
    return this.hub.on(listener);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private emit(event: TransportEvent): void {
    this.hub.emit(event);
  }

  private write(message: Record<string, unknown>): void {
    if (!this.process) throw new Error("O Claude Code não está aberto.");
    this.process.streams.write(`${JSON.stringify(message)}\n`);
  }

  private control(request: Record<string, unknown>, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    this.requestSeq += 1;
    const id = `cb_${this.requestSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.requests.delete(id);
        reject(new Error(`O Claude Code não respondeu a ${String(request.subtype)}.`));
      }, timeoutMs);
      this.requests.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      try {
        this.write({ type: "control_request", request_id: id, request });
      } catch (error) {
        clearTimeout(timer);
        this.requests.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  start(): Promise<{ sessionId: string | null }> {
    // Sem login, abre já para o cartão aparecer antes da primeira mensagem.
    if (this.options.deferCodexStart && !this.starting && this.deps.checkLogin?.(this.environment()) !== "signed-out") {
      return Promise.resolve({ sessionId: this.session });
    }
    return this.connect();
  }

  private environment(): Record<string, string | undefined> {
    return { ...process.env, ...(this.options.env ?? {}) };
  }

  private connect(): Promise<{ sessionId: string | null }> {
    if (this.disposed) return Promise.reject(new Error("Conversa encerrada."));
    this.starting ??= this.openOrCreate().then((result) => {
      this.scheduleIdleRelease();
      return result;
    }).catch((error) => {
      this.disconnect();
      throw error;
    });
    return this.starting;
  }

  /** Uma sessão reservada que nunca recebeu mensagem não existe no CLI: cria com o mesmo id. */
  private async openOrCreate(): Promise<{ sessionId: string | null }> {
    try {
      return await this.open();
    } catch (error) {
      const missing = /No conversation found/i.test(`${errorText(error)} ${this.startupError}`);
      if (!missing || this.disposed || !this.session || !(this.options.deferCodexStart || this.conversed)) throw this.startFailed(error);
      this.disconnect(true);
      this.conversed = false;
      this.emit({ type: "warning", message: "Não encontrei uma conversa anterior no Claude Code; esta começa do zero." });
      try {
        return await this.open(true);
      } catch (retryError) {
        throw this.startFailed(retryError);
      }
    }
  }

  private startFailed(error: unknown): Error {
    const message = errorText(error);
    this.emit({ type: "error", message: `O Claude Code não iniciou: ${message}` });
    return new Error(message);
  }

  private scheduleIdleRelease(): void {
    clearTimeout(this.idleTimer);
    if (this.disposed || !this.process) return;
    this.idleTimer = setTimeout(() => {
      const working = this.busy || this.approvals.size || this.requests.size || this.backgroundTasks || this.untrackedBackground || this.scheduled;
      if (working || !this.session) this.scheduleIdleRelease();
      else this.disconnect();
    }, this.deps.idleReleaseMs ?? IDLE_RELEASE_MS);
    this.idleTimer.unref?.();
  }

  private disconnect(keepStarting = false): void {
    clearTimeout(this.idleTimer);
    const proc = this.process;
    this.process = null;
    if (!keepStarting) this.starting = null;
    this.backgroundTasks = 0;
    this.untrackedBackground = false;
    this.scheduled = false;
    this.steered = false;
    this.tools.clear();
    if (proc?.shutdown) proc.shutdown();
    else proc?.kill();
  }

  private launchArgs(fresh: boolean): string[] {
    const extra = this.options.extraArgs ?? [];
    const base = { model: this.options.model, askPermissions: this.askPermissions };
    if (fresh) return claudeProtocolArgs([...withoutSessionArgs(extra), "--session-id", this.session!], base);
    if (this.conversed && this.session) return claudeProtocolArgs(withoutSessionArgs(extra), { ...base, resumeSessionId: this.session });
    return claudeProtocolArgs(extra, { ...base, resumeSessionId: this.options.resumeSessionId });
  }

  private async open(fresh = false): Promise<{ sessionId: string | null }> {
    const env = this.environment();
    const args = this.launchArgs(fresh);
    this.startupError = "";
    const spawn = this.deps.spawn ?? spawnProcess;
    const proc = spawn(this.options.executable || this.options.agent || "claude", args, { cwd: this.options.cwd, env });
    this.process = proc;
    let opening = true;
    proc.streams.onLine((line) => { if (this.process === proc) this.onLine(line); });
    proc.streams.onClose((code) => {
      if (this.process !== proc) return;
      for (const pending of this.requests.values()) pending.reject(new Error("O Claude Code encerrou."));
      this.requests.clear();
      // Falha ao abrir vira erro em `open`; a conversa continua disponível para tentar de novo.
      if (this.disposed || opening) return;
      if (this.turn) this.finishTurn("failed", "O Claude Code encerrou durante o turno.");
      this.clearApprovals();
      this.emit({ type: "exit", code });
    });
    try {
      await this.control({ subtype: "initialize", hooks: null }, this.deps.startTimeoutMs ?? 60_000);
    } catch (error) {
      const stderr = proc.stderrTail().trim();
      this.startupError += ` ${stderr}`;
      const detail = stderr.split(/\r?\n/).pop() ?? "";
      throw new Error(errorText(error) + (detail ? ` (${detail.slice(0, 200)})` : ""));
    }
    opening = false;
    if (this.selectedModel) {
      await this.control({ subtype: "set_model", model: this.selectedModel }).catch(() =>
        this.emit({ type: "warning", message: `O Claude Code não aplicou o modelo ${this.selectedModel}.` }));
    }
    if (this.session) this.emit({ type: "session", sessionId: this.session, ...(flagValue(args, "--resume", "-r") ? { resumed: true } : {}) });
    if (this.options.mcpServers?.length) {
      const servers = Object.fromEntries(this.options.mcpServers.map(({ name, transport, ...config }) =>
        [name, { ...config, type: transport ?? (config.url ? "http" : "stdio") }]));
      const warn = () => this.emit({ type: "warning", message: "O Claude não conseguiu ativar todos os MCPs importados." });
      try {
        const result = await this.control({ subtype: "mcp_set_servers", servers }, 10000);
        if (isRecord(result.errors) && Object.keys(result.errors).length) warn();
      } catch {
        warn();
      }
    }
    if (this.deps.checkLogin?.(env) === "signed-out") {
      this.emit({ type: "login-required", reason: "not-logged-in", acceptsApiKey: true });
    }
    return { sessionId: this.session };
  }

  private content(input: TransportSendInput): unknown[] {
    const blocks: unknown[] = [];
    for (const attachment of input.attachments ?? []) {
      const image = this.imageBlock(attachment);
      if (image) blocks.push(image);
      else if (attachment.path) blocks.push({ type: "text", text: `Arquivo anexado: ${attachment.path}` });
    }
    blocks.push({ type: "text", text: input.text });
    return blocks;
  }

  private imageBlock(attachment: ChatAttachment): unknown | null {
    if (attachment.kind !== "image" || !attachment.path) return null;
    const mediaType = attachment.mediaType ?? IMAGE_TYPES[path.extname(attachment.path).toLowerCase()];
    if (!mediaType) return null;
    try {
      const data = (this.deps.readFile ?? fs.readFileSync)(attachment.path);
      if (data.length > MAX_IMAGE_BYTES) return null;
      return { type: "image", source: { type: "base64", media_type: mediaType, data: data.toString("base64") } };
    } catch {
      return null;
    }
  }

  async send(input: TransportSendInput): Promise<void> {
    if (this.busy) throw new Error("O agente ainda está respondendo.");
    clearTimeout(this.idleTimer);
    const version = this.interruptVersion;
    this.turnPending = true;
    try {
      await this.connect();
    } finally {
      this.turnPending = false;
    }
    if (this.disposed) throw new Error("Conversa encerrada.");
    if (version !== this.interruptVersion) {
      this.emit({ type: "turn-completed", turnId: input.messageId, status: "interrupted" });
      return;
    }
    this.turnSeq += 1;
    const turnId = `${input.messageId || "turn"}:${this.turnSeq}`;
    this.turn = turnId;
    this.interrupting = false;
    this.authFailed = false;
    this.emit({ type: "turn-started", turnId });
    try {
      this.write({ type: "user", message: { role: "user", content: this.content(input) }, parent_tool_use_id: null, session_id: this.session ?? "" });
    } catch (error) {
      this.finishTurn("failed", errorText(error));
      throw error;
    }
  }

  /**
   * Mensagem no meio do turno: o Claude Code a lê na próxima fronteira de
   * ferramenta, sem parar o que está fazendo. Se o turno acabar antes, o CLI
   * abre outro sozinho, e `implicitTurn` o acompanha.
   */
  async steer(input: TransportSendInput): Promise<void> {
    if (!this.turn) throw new Error("O turno do Claude Code mudou.");
    this.write({ type: "user", message: { role: "user", content: this.content(input) }, parent_tool_use_id: null, session_id: this.session ?? "", uuid: randomUUID() });
    this.steered = true;
  }

  /** O CLI começou um turno que não veio de `send` (mensagem direcionada lida depois do fim do anterior). */
  private implicitTurn(): void {
    if (this.turn || this.disposed) return;
    this.steered = false;
    this.turnSeq += 1;
    this.turn = `steered:${this.turnSeq}`;
    this.interrupting = false;
    this.authFailed = false;
    this.emit({ type: "turn-started", turnId: this.turn });
  }

  async interrupt(): Promise<void> {
    if (this.turnPending) {
      this.interruptVersion += 1;
      return;
    }
    if (!this.turn || !this.process) return;
    this.interrupting = true;
    this.clearApprovals();
    try {
      await this.control({ subtype: "interrupt" }, 10_000);
    } catch {
      /* o `result` do turno chega mesmo assim; sem ele, o encerramento fecha o turno */
    }
  }

  async respondApproval(id: string, optionId: string): Promise<TransportActionResult> {
    const pending = this.approvals.get(id);
    if (!pending) return { ok: false, error: "Este pedido já foi respondido." };
    const allow = optionId === "allow-once" || optionId === "allow-always";
    const response = allow
      ? { behavior: "allow", updatedInput: pending.request.input, ...(optionId === "allow-always" && pending.request.suggestions ? { updatedPermissions: pending.request.suggestions } : {}) }
      : { behavior: "deny", message: "O usuário recusou este pedido.", ...(optionId === "reject-always" ? { interrupt: true } : {}) };
    try {
      this.write({ type: "control_response", response: { subtype: "success", request_id: id, response } });
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
    this.approvals.delete(id);
    this.emit({ type: "approval-resolved", id });
    return { ok: true };
  }

  /** O login do Claude acontece fora da sessão (C4.2); a chave de API reabre o processo. */
  async loginAction(_action: ChatLoginAction): Promise<TransportActionResult> {
    return { ok: false, restartRequired: true };
  }

  private clearApprovals(): void {
    for (const id of [...this.approvals.keys()]) {
      this.approvals.delete(id);
      this.emit({ type: "approval-resolved", id });
    }
  }

  private finishTurn(status: "completed" | "interrupted" | "failed", error?: string): void {
    const turnId = this.turn;
    if (!turnId) return;
    this.turn = null;
    this.messageId = null;
    this.blocks.clear();
    this.clearApprovals();
    this.scheduleIdleRelease();
    this.emit({ type: "turn-completed", turnId, status, ...(error ? { error } : {}) });
  }

  private onLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let message: unknown;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(message)) return;
    try {
      this.handle(message);
    } catch {
      /* mensagem fora do esperado não derruba o transporte */
    }
  }

  private handle(message: Record<string, unknown>): void {
    switch (message.type) {
      case "control_response": {
        const response = isRecord(message.response) ? message.response : {};
        const pending = this.requests.get(str(response.request_id) ?? "");
        if (!pending) return;
        this.requests.delete(str(response.request_id)!);
        if (response.subtype === "error") pending.reject(new Error(str(response.error) ?? "Falha no Claude Code."));
        else pending.resolve(isRecord(response.response) ? response.response : {});
        return;
      }
      case "control_request": {
        const request = readPermissionRequest(message);
        if (request) {
          this.approvals.set(request.requestId, { request });
          this.emit({ type: "approval-request", approval: permissionApproval(request, this.options.paneId, this.options.cwd, this.now()) });
          return;
        }
        // Pedido que o Codebrain não atende (hook, MCP do SDK): recusa explícita para o CLI não esperar.
        const id = str(message.request_id);
        if (id) this.write({ type: "control_response", response: { subtype: "error", request_id: id, error: "Não suportado pelo Codebrain." } });
        return;
      }
      case "control_cancel_request": {
        const id = str(message.request_id);
        if (id && this.approvals.delete(id)) this.emit({ type: "approval-resolved", id });
        return;
      }
      case "system": {
        if (message.subtype === "background_tasks_changed" && Array.isArray(message.tasks)) {
          this.backgroundTasks = message.tasks.filter((task) => !isRecord(task) || task.ambient !== true).length;
          this.untrackedBackground = false;
          this.scheduleIdleRelease();
        }
        if (message.subtype === "init") {
          this.conversed = true;
          // O CLI anuncia aqui o turno que abre para uma mensagem direcionada ainda não lida.
          if (this.steered) this.implicitTurn();
          const id = str(message.session_id);
          this.model = str(message.model) ?? this.model;
          if (id && id !== this.session) {
            this.session = id;
            this.emit({ type: "session", sessionId: id });
          }
        }
        return;
      }
      case "stream_event":
        if (message.parent_tool_use_id == null) {
          const event = isRecord(message.event) ? message.event : {};
          if (event.type === "message_start") this.implicitTurn();
          this.streamEvent(event);
        }
        return;
      case "assistant":
        if (message.parent_tool_use_id == null) this.assistant(message);
        return;
      case "user":
        this.toolResults(message);
        return;
      case "result":
        this.result(message);
        return;
      default:
        return;
    }
  }

  private streamEvent(event: Record<string, unknown>): void {
    if (event.type === "message_start") {
      const msg = isRecord(event.message) ? event.message : {};
      this.messageId = str(msg.id) ?? `msg_${this.now().toString(36)}`;
      this.blocks.clear();
      return;
    }
    const index = typeof event.index === "number" ? event.index : -1;
    if (event.type === "content_block_start") {
      const block = isRecord(event.content_block) ? event.content_block : {};
      const kind = block.type === "thinking" ? "thinking" : block.type === "tool_use" ? "tool" : "text";
      this.blocks.set(index, { itemId: `${this.messageId ?? "msg"}:${index}`, kind });
      return;
    }
    if (event.type === "content_block_delta") {
      const delta = isRecord(event.delta) ? event.delta : {};
      const block = this.blocks.get(index) ?? { itemId: `${this.messageId ?? "msg"}:${index}`, kind: "text" as const };
      if (delta.type === "text_delta" && typeof delta.text === "string") this.emit({ type: "message-delta", itemId: block.itemId, text: delta.text });
      else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") this.emit({ type: "message-delta", itemId: block.itemId, text: delta.thinking, thinking: true });
    }
  }

  private assistant(message: Record<string, unknown>): void {
    const body = isRecord(message.message) ? message.message : {};
    const blocks = Array.isArray(body.content) ? body.content : [];
    const text = blocks.map((block) => (isRecord(block) && block.type === "text" ? String(block.text ?? "") : "")).join("");
    if (message.error === "authentication_failed" || (str(body.model) === "<synthetic>" && isAuthError(text))) {
      this.authFailed = true;
      this.emit({ type: "login-required", reason: loginReason(text), acceptsApiKey: true });
      return;
    }
    if (typeof message.error === "string" && message.error !== "max_output_tokens") {
      if (text) this.emit({ type: "warning", message: text });
      return;
    }
    const id = str(body.id) ?? str(message.uuid) ?? `msg_${this.now().toString(36)}`;
    blocks.forEach((block, index) => {
      if (!isRecord(block)) return;
      const itemId = `${id}:${index}`;
      if (block.type === "text" && typeof block.text === "string" && block.text.trim()) this.emit({ type: "message", itemId, role: "agent", text: block.text });
      else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) this.emit({ type: "message", itemId, role: "agent", text: block.thinking, thinking: true });
      else if (block.type === "tool_use") {
        const toolId = str(block.id) ?? itemId;
        const name = str(block.name) ?? "tool";
        this.tools.set(toolId, { name, input: block.input });
        if (SCHEDULING_TOOLS.has(name)) this.scheduled = true;
        if (isRecord(block.input) && block.input.run_in_background === true) this.untrackedBackground = true;
        this.emit({ type: "step", step: runningStep(toolId, name, block.input) });
      }
    });
  }

  private toolResults(message: Record<string, unknown>): void {
    const body = isRecord(message.message) ? message.message : {};
    const blocks = Array.isArray(body.content) ? body.content : [];
    for (const block of blocks) {
      if (!isRecord(block) || block.type !== "tool_result") continue;
      const id = str(block.tool_use_id);
      const tool = id ? this.tools.get(id) : undefined;
      if (!id || !tool) continue;
      this.tools.delete(id);
      const base = runningStep(id, tool.name, tool.input);
      this.emit({ type: "step", step: makeStep({ ...base, status: block.is_error === true ? "error" : "done", output: toolResultText(block.content) }) });
    }
  }

  private result(message: Record<string, unknown>): void {
    // Antes do primeiro turno, um resultado com erro explica por que o CLI não abriu.
    if (!this.turn && message.is_error === true && Array.isArray(message.errors)) this.startupError += ` ${message.errors.join(" ")}`;
    const usage = resultUsage(message, this.model);
    if (usage) this.emit({ type: "usage", ...usage });
    const id = str(message.session_id);
    if (id && id !== this.session) {
      this.session = id;
      this.emit({ type: "session", sessionId: id });
    }
    if (this.interrupting) return this.finishTurn("interrupted");
    if (this.authFailed) return this.finishTurn("failed", str(message.result) ?? "O Claude Code pediu login.");
    if (message.is_error === true) {
      const errors = Array.isArray(message.errors) ? message.errors.filter((entry) => typeof entry === "string").join(" ") : "";
      return this.finishTurn("failed", str(message.result) || errors || "O Claude Code não concluiu o turno.");
    }
    this.finishTurn("completed");
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    this.clearApprovals();
    for (const pending of this.requests.values()) pending.reject(new Error("Encerrado."));
    this.requests.clear();
    this.process?.kill();
    this.process = null;
    this.hub.clear();
  }
}

export function createClaudeStreamTransport(options: TransportStartOptions, deps?: ClaudeTransportDeps): ChatTransport {
  return new ClaudeStreamTransport(options, deps);
}
