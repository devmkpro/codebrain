/**
 * Pane com transporte estruturado (C1.6): o PtyManager guarda este objeto no
 * lugar do node-pty. Quem escreve no pane (chat, MCP, outro agente) continua
 * usando submit/write; aqui isso vira um turno do protocolo. A saída é um
 * registro legível (sem TUI) para o painel Terminal e para pane_read; o
 * ocioso sai exatamente no fim do turno, não por silêncio.
 */
import type { ChatTransport, TransportEvent } from "./transports/types";
import type { ChatRuntimeChange } from "../../../../src/types/chat";

export interface StructuredPaneIo {
  output: (data: string) => void;
  idle: () => void;
  exit: (code: number | null) => void;
  event: (event: TransportEvent) => void;
}

/**
 * Como a mensagem de outro agente chegou: `now` abriu um turno, `mid-turn`
 * entrou no turno em andamento, `next-step` entra assim que a ferramenta atual
 * terminar, `held` espera o usuário (login, abertura ou escolha na tela).
 */
export type AgentDeliveryMode = "now" | "mid-turn" | "next-step" | "held";

export interface StructuredHandle {
  write: (data: string) => void;
  submit: (text: string) => void;
  deliver?: (text: string) => Promise<AgentDeliveryMode>;
  kill: () => void;
  readonly pid?: number;
}

type TransportFactory = (resumeSessionId?: string | null) => ChatTransport;

interface PendingTurn {
  text: string;
  tried: Set<string>;
  controller: AbortController;
}

interface RuntimeFallback {
  candidates: () => ChatRuntimeChange[];
  mask: (text: string) => Promise<string>;
  switchTo: (candidate: ChatRuntimeChange, signal: AbortSignal) => Promise<{ ok: boolean }>;
}

type TurnFailure = Extract<TransportEvent, { type: "turn-completed" | "exit" }>;

function canRecover(event: TurnFailure): boolean {
  if (event.type === "exit") return true;
  if (event.status !== "failed") return false;
  return /(?:\b429\b|too many requests|resource[_ ]exhausted|rate[_ -]?limit|usage[_ -]?limit|quota[_ -]?(?:exceeded|exhausted|reached)|exceeded (?:your |the )?(?:current )?quota|hit your (?:.* )?limit|limite (?:de uso |de requisições )?(?:atingido|excedido)|cota (?:esgotada|excedida)|encerrou durante o turno)/i.test(event.error ?? "");
}

export type RuntimeHandover = ({
  /** Cria o transporte com as mesmas regras de seleção e permissões do spawn. */
  create: TransportFactory;
  prepare?: never;
} | {
  create?: never;
  prepare: () => Promise<TransportFactory>;
}) & {
  /** Uma troca manual pode continuar no cartão de login do novo transporte. */
  allowLogin?: boolean;
  /** Confirma metadados só após o transporte novo abrir. */
  commit: () => void;
  finished: (result: { ok: true } | { ok: false; error: string }) => void;
};

const ESC = "\x1b";
const DIM = `${ESC}[2m`;
const RESET = `${ESC}[0m`;
const USER = `${ESC}[1;36m`;
const WARN = `${ESC}[33m`;
const ERROR = `${ESC}[31m`;
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;
const HANDOVER_START_TIMEOUT_MS = 60_000;

function startCandidate(transport: ChatTransport): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("O novo provedor não abriu a tempo.")), HANDOVER_START_TIMEOUT_MS);
    transport.start().then(
      (result) => { clearTimeout(timer); resolve(result); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

const RESUME_NOTE = "You were paused only to read this. Handle it, then continue what you were doing from where you stopped.";

function crlf(text: string): string {
  return text.replace(/\r?\n/g, "\r\n");
}

let sequence = 0;

export class StructuredPane implements StructuredHandle {
  private transport: ChatTransport;
  private unsubscribe: () => void = () => {};
  private queue: string[] = [];
  /** Mensagens de agentes que entram na próxima fronteira de ferramenta. */
  private urgent: string[] = [];
  private runningSteps = new Set<string>();
  private yielding = false;
  private pendingApprovals = new Set<string>();
  private typed = "";
  private ready = false;
  private loginPending = false;
  private closed = false;
  private streamed = new Map<string, number>();
  private lineOpen = false;
  private handover?: RuntimeHandover;
  private switching = false;
  private modelChange?: { model: string; resolve: () => void; reject: (error: unknown) => void };
  private selectedModel?: string;
  private turn?: PendingTurn;
  private recovering = false;
  private deferredExit?: number | null;
  fallback?: RuntimeFallback;

  get isRecovering(): boolean {
    return this.recovering;
  }

  /** `create(sessão anterior)`: ao reabrir, o transporte retoma a mesma conversa. */
  constructor(private create: (resumeSessionId?: string | null) => ChatTransport, private readonly io: StructuredPaneIo) {
    this.transport = create();
  }

  get pid(): number | undefined {
    return this.transport.pid;
  }

  get kind(): ChatTransport["kind"] {
    return this.transport.kind;
  }

  get current(): ChatTransport {
    return this.transport;
  }

  /** Abre a sessão. Falha ao iniciar = exceção, para o pane-spawn cair no PTY. */
  async start(): Promise<void> {
    this.unsubscribe = this.transport.onEvent((event) => this.onEvent(event));
    await this.transport.start();
    if (this.selectedModel && !this.loginPending) await this.transport.setModel?.(this.selectedModel);
    this.ready = true;
    this.io.idle();
    this.drain();
  }

  /** Reabre o processo (depois do login ou de salvar a chave), retomando a sessão. */
  async restart(): Promise<void> {
    this.unsubscribe();
    const previous = this.transport;
    await previous.dispose().catch(() => {});
    this.transport = this.create(previous.sessionId);
    this.ready = false;
    this.loginPending = false;
    this.print(`${DIM}Reabrindo a sessão…${RESET}\r\n`);
    try {
      await this.start();
    } catch (error) {
      this.print(`${ERROR}${error instanceof Error ? error.message : String(error)}${RESET}\r\n`);
      this.close(1);
    }
  }

  private print(data: string): void {
    if (this.closed || !data) return;
    this.io.output(data);
  }

  private endLine(): void {
    if (this.lineOpen) {
      this.io.output("\r\n");
      this.lineOpen = false;
    }
  }

  submit(text: string): void {
    const clean = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!clean || this.closed) return;
    this.queue.push(clean);
    this.drain();
  }

  /**
   * Mensagem de outro agente: nunca espera o fim do turno. Entra no turno em
   * andamento quando o protocolo aceita; senão, pausa o agente assim que a
   * ferramenta atual termina e ele retoma o trabalho depois de ler.
   */
  async deliver(text: string): Promise<AgentDeliveryMode> {
    const clean = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (this.closed) throw new Error("A conversa foi encerrada.");
    if (!clean) throw new Error("Mensagem vazia.");
    if (!this.ready || this.loginPending || this.recovering || this.switching || this.handover || this.modelChange) {
      this.queue.push(clean);
      return "held";
    }
    const transport = this.transport;
    if (transport.busy && transport.steer) {
      try {
        sequence = (sequence + 1) % 1_000_000;
        await transport.steer({ text: clean, messageId: `cb_${Date.now().toString(36)}_${sequence}` });
        this.endLine();
        this.print(`${USER}› ${crlf(clean)}${RESET}\r\n`);
        return "mid-turn";
      } catch {
        // O turno acabou ou não aceita direção agora: segue pelos caminhos abaixo.
      }
      if (this.closed) throw new Error("A conversa foi encerrada.");
    }
    if (!this.transport.busy) {
      this.queue.unshift(clean);
      this.drain();
      return "now";
    }
    this.urgent.push(clean);
    return "next-step";
  }

  private yieldForAgents(): void {
    if (!this.urgent.length || this.yielding || this.runningSteps.size || this.pendingApprovals.size || !this.transport.busy || !this.transport.capabilities.interrupt) return;
    this.yielding = true;
    void this.transport.interrupt().catch(() => { this.yielding = false; });
  }

  /** Fim do turno: o que os agentes mandaram vai antes da fila do usuário. */
  private releaseUrgent(interrupted: boolean): void {
    const yielded = this.yielding && interrupted;
    this.yielding = false;
    this.runningSteps.clear();
    this.pendingApprovals.clear();
    if (!this.urgent.length) return;
    const messages = this.urgent.splice(0).join("\n\n");
    this.queue.unshift(yielded ? `${messages}\n\n${RESUME_NOTE}` : messages);
  }

  /** Teclas cruas: Ctrl+C ou Esc sozinho interrompem; texto + Enter vira um turno. */
  write(data: string): void {
    if (this.closed) return;
    if (data === "\x03" || data === ESC) {
      void this.interrupt().catch(() => {});
      return;
    }
    let rest = data.split(PASTE_START).join("").split(PASTE_END).join("");
    // Setas e outras sequências de controle não têm sentido sem TUI.
    rest = rest.replace(/\x1b\[[0-9;?]*[A-Za-z~]/g, "");
    for (const char of rest) {
      if (char === "\r") {
        const text = this.typed;
        this.typed = "";
        this.submit(text);
      } else if (char === "\x7f" || char === "\b") {
        this.typed = this.typed.slice(0, -1);
      } else if (char >= " " || char === "\n" || char === "\t") {
        this.typed += char;
      }
    }
  }

  async respondApproval(id: string, optionId: string) {
    return this.transport.respondApproval(id, optionId);
  }

  async interrupt(): Promise<void> {
    this.turn?.controller.abort();
    await this.transport.interrupt();
  }

  setModel(model: string): Promise<void> {
    if (this.closed || !this.ready || this.loginPending) return Promise.reject(new Error("A conversa não está disponível para trocar de modelo."));
    if (!this.transport.capabilities.modelSwitch || !this.transport.setModel) return Promise.reject(new Error("Este provedor não permite trocar o modelo nesta conversa."));
    if (this.recovering || this.switching || this.handover || this.modelChange) return Promise.reject(new Error("Já existe uma troca em andamento."));
    return new Promise((resolve, reject) => {
      this.modelChange = { model, resolve, reject };
      this.drain();
    });
  }

  private async applyModelChange(change: NonNullable<StructuredPane["modelChange"]>): Promise<void> {
    this.switching = true;
    try {
      await this.transport.setModel!(change.model);
      if (!this.closed) {
        this.selectedModel = change.model;
        change.resolve();
      }
    } catch (error) {
      change.reject(error);
    } finally {
      this.modelChange = undefined;
      this.switching = false;
      this.drain();
    }
  }

  /** A entrega atual termina antes de preparar o próximo runtime. */
  queueRuntimeHandover(handover: RuntimeHandover): { ok: boolean; pending?: boolean; error?: string } {
    if (this.closed || !this.ready) return { ok: false, error: "A conversa não está disponível." };
    if (this.handover || this.switching || this.modelChange) return { ok: false, error: "Já existe uma troca em andamento." };
    this.handover = handover;
    const pending = this.transport.busy && !this.recovering;
    if (!pending) void this.followHandover();
    return { ok: true, pending };
  }

  private async followHandover(): Promise<void> {
    if (!this.handover || this.switching || (this.transport.busy && !this.recovering) || this.closed) return;
    const handover = this.handover;
    this.handover = undefined;
    this.switching = true;
    let candidate: ChatTransport | undefined;
    let unsubscribe = () => {};
    const buffered: TransportEvent[] = [];
    let active = false;
    try {
      const create = handover.prepare ? await handover.prepare() : handover.create;
      if (this.closed) throw new Error("A conversa foi encerrada durante a troca.");
      candidate = create();
      unsubscribe = candidate.onEvent(event => { if (active) this.onEvent(event); else buffered.push(event); });
      await startCandidate(candidate);
      if (this.closed) throw new Error("A conversa foi encerrada durante a troca.");
      if (buffered.some(event => event.type === "exit")) throw new Error("O novo provedor encerrou antes de abrir a conversa.");
      if (buffered.some(event => event.type === "login-required") && (!handover.allowLogin || !candidate.loginAction)) {
        throw new Error("Conecte a conta do CLI escolhido em Configurações › Providers e tente de novo.");
      }
      handover.commit();
      const previous = this.transport;
      this.unsubscribe();
      this.transport = candidate;
      this.create = create;
      this.selectedModel = undefined;
      this.unsubscribe = unsubscribe;
      active = true;
      this.loginPending = false;
      for (const event of buffered) this.onEvent(event);
      void previous.dispose().catch(() => {});
      try { handover.finished({ ok: true }); } catch { /* consumidor já encerrou */ }
    } catch (error) {
      unsubscribe();
      if (candidate) await candidate.dispose().catch(() => {});
      try { handover.finished({ ok: false, error: error instanceof Error ? error.message : String(error) }); } catch { /* consumidor já encerrou */ }
    } finally {
      this.switching = false;
      if (!this.closed && !this.recovering) { this.io.idle(); this.drain(); }
    }
  }

  private drain(): void {
    if (!this.ready || this.loginPending || this.closed || this.recovering || this.transport.busy || this.handover || this.switching) return;
    if (this.modelChange) { void this.applyModelChange(this.modelChange); return; }
    const next = this.queue.shift();
    if (next === undefined) return;
    this.endLine();
    this.print(`\r\n${USER}› ${crlf(next)}${RESET}\r\n`);
    this.turn = { text: next, tried: new Set(), controller: new AbortController() };
    this.sendTurn(next);
  }

  private sendTurn(text: string): void {
    const source = this.transport;
    const turn = this.turn;
    sequence = (sequence + 1) % 1_000_000;
    const turnId = "cb_" + Date.now().toString(36) + "_" + sequence;
    void source.send({ text, messageId: turnId }).catch((error) => {
      if (this.closed || this.recovering || this.turn !== turn || this.transport !== source) return;
      this.onEvent({ type: "turn-completed", status: "failed", turnId, error: error instanceof Error ? error.message : String(error) });
    });
  }

  private async resumeTurn(turn: PendingTurn, fallback: RuntimeFallback, candidates: ChatRuntimeChange[]): Promise<string | null> {
    const request = await fallback.mask(turn.text);
    for (const candidate of candidates) {
      if (turn.controller.signal.aborted || this.closed) return null;
      if (turn.tried.has(candidate.agent)) continue;
      turn.tried.add(candidate.agent);
      const result = await fallback.switchTo(candidate, turn.controller.signal);
      if (result.ok) {
        return "Retome a tarefa interrompida. Confira o progresso e o estado real antes de agir. Não repita operações concluídas nem ações externas de resultado incerto.\n\nPedido original:\n" + request;
      }
    }
    return null;
  }

  private tryFallback(event: TurnFailure): boolean {
    if (this.recovering) {
      if (event.type === "exit") this.deferredExit = event.code;
      return true;
    }
    const turn = this.turn;
    if (!turn || !this.fallback || turn.controller.signal.aborted || this.loginPending || this.yielding ||
        this.pendingApprovals.size || this.runningSteps.size || this.handover || this.switching || this.modelChange || !canRecover(event)) return false;
    turn.tried.add(this.transport.agent);
    let candidates: ChatRuntimeChange[];
    try {
      candidates = this.fallback.candidates().filter(candidate => !turn.tried.has(candidate.agent));
    } catch {
      return false;
    }
    if (!candidates.length) return false;
    this.recovering = true;
    const attempt = this.resumeTurn(turn, this.fallback, candidates);
    if (event.type === "exit") this.deferredExit = event.code;
    this.print(WARN + "Tentando um modelo reserva…" + RESET + "\r\n");
    void attempt.catch(() => null).then((continuation) => {
      this.recovering = false;
      if (this.closed || this.turn !== turn) return;
      const exit = this.deferredExit;
      this.deferredExit = undefined;
      if (continuation && !turn.controller.signal.aborted) {
        this.streamed.clear();
        this.sendTurn(continuation);
        return;
      }
      this.turn = undefined;
      if (turn.controller.signal.aborted) {
        this.onEvent({ type: "turn-completed", status: "interrupted", turnId: "" });
      } else {
        this.onEvent({ type: "turn-completed", status: "failed", turnId: "", error: "Nenhum modelo reserva disponível. Confira os limites e logins." });
      }
      if (exit !== undefined && !continuation) this.close(exit);
    });
    return true;
  }

  private onEvent(event: TransportEvent): void {
    if (event.type === "turn-completed" || event.type === "exit") {
      if (this.tryFallback(event)) return;
      this.turn = undefined;
    }
    this.io.event(event);
    switch (event.type) {
      case "message-delta":
        if (event.thinking) return;
        this.streamed.set(event.itemId, (this.streamed.get(event.itemId) ?? 0) + event.text.length);
        this.io.output(crlf(event.text));
        this.lineOpen = !event.text.endsWith("\n");
        return;
      case "message": {
        if (event.thinking || event.replay || event.role === "user") return;
        const done = this.streamed.get(event.itemId) ?? 0;
        const rest = event.text.slice(done);
        this.streamed.delete(event.itemId);
        if (rest) this.io.output(crlf(rest));
        this.lineOpen = false;
        this.io.output("\r\n");
        return;
      }
      case "step":
        if (event.replay) return;
        if (event.step.status === "running") this.runningSteps.add(event.step.id);
        else if (this.runningSteps.delete(event.step.id)) this.yieldForAgents();
        this.endLine();
        if (event.step.status === "running") this.print(`${DIM}• ${event.step.name}${event.step.summary ? ` ${event.step.summary}` : ""}${RESET}\r\n`);
        else if (event.step.status === "error") this.print(`${ERROR}✗ ${event.step.name}${RESET}\r\n`);
        return;
      case "approval-resolved":
        this.pendingApprovals.delete(event.id);
        return;
      case "approval-request":
        this.pendingApprovals.add(event.approval.id);
        this.endLine();
        this.print(`${WARN}? Aguardando aprovação: ${event.approval.title}${RESET}\r\n`);
        return;
      case "login-required":
        this.loginPending = true;
        this.endLine();
        this.print(`${WARN}Login necessário. Entre pelo cartão no chat.${RESET}\r\n`);
        return;
      case "login-completed":
        this.loginPending = false;
        this.drain();
        return;
      case "warning":
        this.endLine();
        this.print(`${WARN}${crlf(event.message)}${RESET}\r\n`);
        return;
      case "error":
        this.endLine();
        this.print(`${ERROR}${crlf(event.message)}${RESET}\r\n`);
        return;
      case "turn-completed":
        this.endLine();
        this.streamed.clear();
        if (event.status === "failed" && event.error && !this.loginPending) this.print(`${ERROR}${crlf(event.error)}${RESET}\r\n`);
        if (event.status === "interrupted" && !this.yielding) this.print(`${DIM}Interrompido.${RESET}\r\n`);
        this.releaseUrgent(event.status === "interrupted");
        if (this.handover) { void this.followHandover(); return; }
        this.io.idle();
        // O ouvinte de ocioso pode ter mandado a próxima; senão, a fila daqui.
        queueMicrotask(() => this.drain());
        return;
      case "exit":
        this.close(event.code);
        return;
      default:
        return;
    }
  }

  private close(code: number | null): void {
    if (this.closed) return;
    this.turn?.controller.abort();
    this.closed = true;
    this.modelChange?.reject(new Error("A conversa foi encerrada."));
    const waiting = this.handover;
    this.handover = undefined;
    if (waiting) try { waiting.finished({ ok: false, error: "A conversa foi encerrada antes da troca." }); } catch { /* consumidor já encerrou */ }
    this.unsubscribe();
    this.io.exit(code);
  }

  kill(): void {
    if (this.closed) return;
    this.turn?.controller.abort();
    this.closed = true;
    this.modelChange?.reject(new Error("A conversa foi encerrada."));
    const waiting = this.handover;
    this.handover = undefined;
    if (waiting) try { waiting.finished({ ok: false, error: "A conversa foi encerrada antes da troca." }); } catch { /* consumidor já encerrou */ }
    this.unsubscribe();
    void this.transport.dispose().catch(() => {});
  }
}
