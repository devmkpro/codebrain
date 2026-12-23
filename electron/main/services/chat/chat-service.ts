/**
 * Chat com o agente (contrato C1 em contracts.md).
 *
 * C1.6: CLIs com protocolo (stream-json, app-server, ACP) chegam por
 * onStructured com eventos tipados: texto em stream, passos, aprovações,
 * login e fim de turno. Sem tela de TUI para ler.
 *
 * Enviar continua sendo o mesmo submit do PTY. Receber lê a sessão nativa do
 * CLI; sem ela, usa as respostas que o rastreador de turnos já grava no mailbox
 * a partir do PTY limpo de ANSI. A fila segura mensagens enquanto o agente
 * trabalha e entrega uma por vez quando ele fica ocioso.
 */
import { withoutLinkTargets } from "../../../../src/lib/file-link";
import type {
  ChatApprovalRequest,
  ChatStep,
  ChatTransportKind,
  CliLoginSession,
  ChatAgentState,
  ChatAgentStatus,
  ChatAwaitingReply,
  ChatCliPrompt,
  ChatLoginAction,
  ChatPromptAction,
  ChatProtocolFailure,
  ChatLoginRequired,
  ChatMessage,
  ChatQueuedMessage,
  ChatQuote,
  ChatSendResult,
  ChatTranscriptKind,
} from "../../../../src/types/chat";
import { chatCapabilities, interruptKeys } from "./capabilities";
import { appendScreenTail, cursorOptionIndex, describeCliPrompt, describeLoginScreen, detectCliPrompt, detectLoginScreen, isPressEnterPrompt, stripCliNoise, themeMenu } from "./cli-screens";
import { parseTranscript, TranscriptReader } from "./transcript";
import { GOAL_MESSAGE_TYPE, GOAL_SENDER, goalReminderNumber } from "../goals/goal-prompt";
import { quoteOf, readUserMessage, withConversationHandoff, withQuote } from "./message-format";
import type { AgentDeliveryMode } from "./structured-pane";
import type { TransportEvent } from "./transports/types";

export const MAX_CHAT_TEXT = 20_000;
const UPDATE_THROTTLE_MS = 1_500;
const WORKING_OUTPUT_CHARS = 400;
const SENT_ECHO_WINDOW_MS = 5 * 60_000;
const OPERATOR = "operator";
const AUTO_ENTER_COOLDOWN_MS = 3_000;
const LOGIN_TAIL_CHARS = 1_500;
const LOGIN_WATCH_AFTER_SEND_MS = 30_000;
/** Texto de reserva; o LoginCard traduz (cliLogin.option.account). */
export const STRUCTURED_LOGIN_OPTION = "Sign in with your account";
/** Tela de tema: espera esta janela pela mudança antes de reenviar (uma vez) ou devolver ao usuário. */
export const THEME_RETRY_MS = 5_000;
const THEME_MAX_ENTERS = 2;

const CLI_NAMES: Record<string, string> = {
  claude: "Claude Code", openclaude: "OpenClaude", codex: "Codex", gemini: "Gemini CLI", "gemini-cli": "Gemini CLI",
  kimi: "Kimi", copilot: "GitHub Copilot", kiro: "Kiro", cursor: "Cursor", antigravity: "Antigravity", grok: "Grok", hermes: "Hermes", shell: "Terminal",
};

export function cliName(agent: string | undefined): string {
  return (agent && CLI_NAMES[agent]) || agent || "Agente";
}

export interface MailboxRow {
  id: string;
  from_pane: string;
  to_pane: string;
  content: string;
  type: string;
  parent_id?: string | null;
  workspace?: string | null;
  created_at: number;
}

export interface ChatPaneInfo {
  agent: string;
  cwd: string;
  workspacePath?: string;
  name?: string;
}

export interface ChatDeps {
  submit: (paneId: string, text: string) => void;
  /** Modo YOLO do agente salvo dono do pane: pedidos de permissão são aprovados sem cartão. */
  autoApprove?: (paneId: string) => boolean;
  /** Mensagem de outro agente: entra no turno em andamento. Sem ela, usa `submit`. */
  deliver?: (paneId: string, text: string) => Promise<AgentDeliveryMode>;
  maskResult?: (text: string) => Promise<string>;
  isAlive: (paneId: string) => boolean;
  pane: (paneId: string) => ChatPaneInfo | undefined;
  livePaneIds: () => string[];
  /** Arquivo da sessão nativa legível deste pane, quando houver. */
  transcriptFile: (paneId: string) => string | undefined;
  readEntries?: (file: string) => unknown[];
  saveMessage?: (row: { fromPane: string; toPane: string; content: string; type: string; parentId?: string; workspace?: string }) => { ok: boolean; id?: string; error?: string } | undefined;
  conversation?: (args: { paneId: string; limit: number }) => { ok: boolean; messages?: MailboxRow[] } | undefined;
  /** Abre o turno no rastreador do PTY, para o fallback sem sessão nativa. */
  beginTurn?: (args: { paneId: string; parentId?: string; workspace?: string }) => void;
  emitUpdated: (paneId: string, liveOnly?: boolean) => void;
  emitState: (state: ChatAgentState) => void;
  /** Tecla Enter no PTY, sem colar texto ("Press Enter to continue"). */
  pressEnter?: (paneId: string) => void;
  /** Escreve teclas cruas no PTY (interromper o turno). */
  writeKeys?: (paneId: string, keys: string) => void;
  emitLogin?: (login: ChatLoginRequired) => void;
  /** A tela de login sumiu (login concluído ou cancelado): recalcular o estado de login dos CLIs. */
  onLoginCleared?: (paneId: string, agent: string) => void;
  openExternal?: (url: string) => void;
  /** Guarda a chave de API do CLI no armazenamento seguro do Codebrain. */
  saveApiKey?: (agent: string, apiKey: string) => { ok: boolean; error?: string };
  /** Atraso entre teclas de um menu, para o TUI ler uma por vez. */
  keyDelayMs?: number;
  /** Agenda uma checagem; devolve o cancelamento. Padrão: setTimeout. */
  schedule?: (callback: () => void, ms: number) => () => void;
  now?: () => number;
  /** C1.6: transporte estruturado do pane, quando houver. */
  structured?: (paneId: string) => {
    kind: ChatTransportKind;
    respondApproval: (id: string, optionId: string) => Promise<{ ok: boolean; error?: string }>;
    restart: () => Promise<void>;
    login?: (action: ChatLoginAction) => Promise<{ ok: boolean; error?: string; restartRequired?: boolean }>;
    steer?: (text: string, id: string) => Promise<void>;
    interruptTurn?: () => Promise<void>;
  } | undefined;
  /** C4.2: login num terminal privado, para o cartão de um pane estruturado. */
  loginSessions?: {
    start: (agent: string) => Promise<CliLoginSession>;
    action: (id: string, action: ChatLoginAction) => Promise<{ ok: boolean; error?: string; restartRequired?: boolean }> | { ok: boolean; error?: string; restartRequired?: boolean };
    stop: (id: string) => void;
  };
  /** C1.6: tokens e custo de um turno estruturado (página Uso). */
  recordUsage?: (paneId: string, usage: Extract<TransportEvent, { type: "usage" }>) => void;
}

interface LiveItem {
  id: string;
  text: string;
  thinking: boolean;
  createdAt: number;
  final: boolean;
}

/** O que o agente está fazendo agora, para os outros agentes. */
export interface AgentActivity {
  name?: string;
  status: ChatAgentStatus;
  /** Passo em andamento: ferramenta e alvo. */
  doing?: string;
  /** Último pedido que recebeu. */
  task?: string;
  lastSaid?: string;
  waitingFor?: "login" | "approval" | "the user";
  secondsSinceActivity?: number;
}

/** O que a meta precisa saber de uma conversa para decidir se lembra o agente. */
export interface GoalSnapshot {
  status: ChatAgentStatus;
  structured: boolean;
  /** Login, aprovação, escolha na tela ou protocolo fechado: só a pessoa resolve. */
  held: boolean;
  queued: number;
  /** O agente perguntou algo à pessoa e ela não respondeu. */
  askedUser: boolean;
  lastUserAt?: number;
  lastTurn?: { status: string; steps: number; at: number };
  /** Agentes que receberam pedido desta conversa e ainda não responderam. */
  team: Array<{ paneId: string; name: string; status: string; idleSeconds?: number }>;
}

const PEER_TYPES = new Set(["update", "question", "task", "result"]);
const AGENT_MESSAGE_HEADER = /(^|\n)\[MESSAGE from /;
const AGENT_DELIVERY = /^\[MESSAGE from (.+?) \(([^()\r\n]+)\) \| (UPDATE|QUESTION|TASK|RESULT)\] ([\s\S]*?)\n\nSender now: [^\n]*\n(?:Team now:\n(?:- [^\n]*\n)*)?(?:Reply with pane_send_message\(\{ to: "[^"\r\n]+" \}\) only when an answer or a result is needed\. Keep working on your own task otherwise\.|Codebrain reply: [^\n]+)$/;

function deliveryText(text: string) {
  return text.replace(/\r\n/g, "\n")
    .replace(/^ORCHESTRATOR: não edite arquivos nem rode Bash para implementar\. Use task_create → task_assign → pane_write\.\n\n/, "")
    .replace(/^Contexto: para task não trivial, use memory_search \+ pattern_list uma vez antes de agir\.\nEntrega: use handoff_submit ao concluir; registre decisões duráveis com memory_write\.\nCoordenação: pane_write entrega tasks; pane_send_message envia updates curtos\.\n\n/, "");
}

interface PaneRuntime {
  status: ChatAgentStatus;
  /** Mensagens de agentes seguradas enquanto o TUI mostra login ou uma escolha: Enter ali responderia à tela. */
  heldFromAgents?: string[];
  previousRuntimeMessages?: ChatMessage[];
  continuation?: string;
  directingMessage?: string;
  queue: ChatQueuedMessage[];
  sent: ChatMessage[];
  outputSinceIdle: number;
  lastActivityAt?: number;
  lastReplyAt?: number;
  lastUpdateAt: number;
  preview?: string;
  screen: string;
  login?: ChatLoginRequired;
  cliPrompt?: ChatCliPrompt;
  lastAutoEnterAt: number;
  lastDeliveryAt: number;
  /** C1.6 */
  live: Map<string, LiveItem>;
  liveSteps: Map<string, ChatStep>;
  approvals: ChatApprovalRequest[];
  turnParentId?: string;
  delegatedTask?: MailboxRow;
  lastTurn?: GoalSnapshot["lastTurn"];
  loginSessionId?: string;
  /** Enters automáticos já mandados na tela de tema (no máximo THEME_MAX_ENTERS). */
  themeEnters: number;
  /** Última tela de tema lida, para o cartão e o cursor quando a escolha volta ao usuário. */
  themeScreen: string;
  cancelThemeCheck?: () => void;
  /** C1.6: protocolo não abriu; o chat não fala com o TUI. */
  protocolFailure?: ChatProtocolFailure;
}

function mailboxTime(value: number): number {
  return value < 10_000_000_000 ? value * 1000 : value;
}

function previewOf(text: string): string {
  const line = withoutLinkTargets(text).replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim();
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

function sameText(left: string, right: string): boolean {
  return left.replace(/\s+/g, " ").trim() === right.replace(/\s+/g, " ").trim();
}

function replyFields(value: { replyTo?: string; quote?: ChatQuote }): Pick<ChatMessage, "replyTo" | "quote"> {
  return { ...(value.replyTo ? { replyTo: value.replyTo } : {}), ...(value.quote ? { quote: value.quote } : {}) };
}

function peerType(type: string): Pick<ChatMessage, "peerType"> {
  return PEER_TYPES.has(type) ? { peerType: type as NonNullable<ChatMessage["peerType"]> } : {};
}

/** A sessão nativa guarda a mensagem de outro agente como se fosse do usuário; o mailbox já a mostra com o remetente. */
function isAgentEcho(message: ChatMessage, rows: readonly MailboxRow[]): boolean {
  if (!AGENT_MESSAGE_HEADER.test(message.text)) return false;
  return rows.some((row) => {
    // Compare o cabe?alho e o corpo inteiro; uma cita??o ou trecho igual n?o prova entrega.
    const header = /^\[MESSAGE from (.*?) \| ([A-Z]+)\] ([\s\S]*)$/.exec(message.text);
    if (!header || header[2] !== row.type.toUpperCase()) return false;
    if (header[1] !== row.from_pane && !header[1].endsWith(` (${row.from_pane})`)) return false;
    const full = AGENT_DELIVERY.exec(message.text);
    if (sameText(full ? full[4] : header[3], row.content)) return true;
    // Sess?es antigas podem conter apenas o primeiro campo do contexto.
    const prefix = `${row.content}\n\nSender now: `;
    return header[3].startsWith(prefix) && !header[3].slice(prefix.length).includes("\n");
  });
}

let sequence = 0;
function localId(prefix: string, now: number): string {
  sequence = (sequence + 1) % 1_000_000;
  return `${prefix}_${now.toString(36)}_${sequence.toString(36)}`;
}

export class ChatService {
  private panes = new Map<string, PaneRuntime>();
  private readonly transcripts = new TranscriptReader();
  private readonly parsed = new Map<string, { entries: unknown[]; agent: string; messages: ChatMessage[] }>();

  /** A pessoa apertou Parar nesta conversa. */
  onUserInterrupt?: (paneId: string) => void;
  /** Alguma conversa mudou de estado. */
  onStateChange?: () => void;

  constructor(private readonly deps: ChatDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private runtime(paneId: string): PaneRuntime {
    let runtime = this.panes.get(paneId);
    if (!runtime) {
      runtime = { status: this.deps.isAlive(paneId) ? "starting" : "exited", queue: [], sent: [], outputSinceIdle: 0, lastUpdateAt: 0, screen: "", lastAutoEnterAt: 0, lastDeliveryAt: 0, live: new Map(), liveSteps: new Map(), approvals: [], themeEnters: 0, themeScreen: "" };
      this.panes.set(paneId, runtime);
    }
    return runtime;
  }

  private mailbox(paneId: string): MailboxRow[] {
    try {
      const result = this.deps.conversation?.({ paneId, limit: 500 });
      return result?.ok && Array.isArray(result.messages) ? result.messages : [];
    } catch {
      return [];
    }
  }

  private nativeMessages(paneId: string): ChatMessage[] | null {
    const pane = this.deps.pane(paneId);
    const file = this.deps.transcriptFile(paneId);
    if (!pane || !file) return null;
    if (this.deps.readEntries) return parseTranscript(pane.agent, this.deps.readEntries(file), paneId).map(readUserMessage);
    const entries = this.transcripts.read(file);
    const known = this.parsed.get(paneId);
    if (known && known.entries === entries && known.agent === pane.agent) return known.messages;
    const messages = parseTranscript(pane.agent, entries, paneId).map(readUserMessage);
    this.parsed.set(paneId, { entries, agent: pane.agent, messages });
    return messages;
  }

  private name(paneId: string): string | undefined {
    return this.deps.pane(paneId)?.name;
  }

  history(paneId: string, limit = 200): { messages: ChatMessage[]; transcript: ChatTranscriptKind } {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 200, 500));
    const runtime = this.runtime(paneId);
    const native = this.nativeMessages(paneId);
    const rows = this.mailbox(paneId);
    const previous = runtime.previousRuntimeMessages ?? [];
    const fromPeers = rows.filter((row) => row.to_pane === paneId && row.from_pane !== OPERATOR && !row.from_pane.startsWith("codebrain:") && row.content.trim());
    const senderNames = new Map<string, string>();
    const messages: ChatMessage[] = [];
    for (const message of [...previous, ...(native ?? [])]) {
      if (message.role !== "user") { messages.push(message); continue; }
      // A mensagem humana registrada no mailbox tem prioridade, mesmo se citar o protocolo.
      const goalNumber = goalReminderNumber(message.text);
      if (goalNumber !== null) {
        // O CLI grava o lembrete como se fosse da pessoa; o mailbox já o mostra.
        if (!rows.some((row) => row.from_pane === GOAL_SENDER && sameText(row.content, message.text))) messages.push({ ...message, role: "system", event: { kind: "goal", reminder: goalNumber } });
        continue;
      }
      const human = rows.some((row) => row.from_pane === OPERATOR && row.to_pane === paneId && sameText(readUserMessage({ ...message, text: row.content }).text, message.text));
      if (human) { messages.push(message); continue; }
      const text = deliveryText(message.text);
      const delivery = AGENT_DELIVERY.exec(text);
      if (delivery) senderNames.set(delivery[2], delivery[1]);
      if (isAgentEcho({ ...message, text }, fromPeers)) continue;
      // O mailbox pode ter sido truncado ou removido. Recupere apenas o envelope completo
      // gerado pelo bridge; entradas humanas sem essa assinatura permanecem intactas.
      if (delivery) {
        messages.push({ ...message, role: "peer", authorName: delivery[1], authorPaneId: delivery[2], ...peerType(delivery[3].toLowerCase()), text: delivery[4] });
      } else messages.push(message);
    }
    const persistedNative = [...previous, ...(native ?? [])];
    const alreadyRecorded = (role: "user" | "agent", text: string, createdAt: number) =>
      persistedNative.some((message) => message.role === role && Math.abs(message.createdAt - createdAt) < 5_000 && sameText(message.text, text));
    let terminalReplies = 0;
    const nativeAnswers = new Map<string, number[]>();
    for (const message of persistedNative) {
      if (message.role !== "agent" || message.thinking || !message.text) continue;
      const key = message.text.replace(/\s+/g, " ").trim();
      const times = nativeAnswers.get(key) ?? [];
      times.push(message.createdAt);
      nativeAnswers.set(key, times);
    }

    for (const row of rows) {
      const createdAt = mailboxTime(row.created_at);
      const fromOperator = row.from_pane === OPERATOR;
      if (fromOperator && row.to_pane === paneId) {
        const sent = readUserMessage({ id: row.id, paneId, role: "user", text: row.content, createdAt, source: "mailbox", status: "sent", ...(row.parent_id ? { replyTo: row.parent_id } : {}) });
        if (alreadyRecorded("user", sent.text, createdAt)) continue;
        messages.push(sent);
      } else if (row.from_pane === paneId && row.to_pane === OPERATOR) {
        const isAnswer = row.type === "answer" || row.type === "structured_answer";
        const text = isAnswer ? stripCliNoise(row.content) : row.content;
        if (row.type === "structured_answer") {
          const times = nativeAnswers.get(text.replace(/\s+/g, " ").trim());
          const match = times?.findIndex(time => time <= createdAt + 5000 && time >= createdAt - 1800000) ?? -1;
          if (times && match !== -1) { times.splice(match, 1); continue; }
        } else if (row.type === "answer" && (native || alreadyRecorded("agent", text, createdAt))) continue;
        if (!text) continue;
        if (isAnswer) terminalReplies += 1;
        messages.push({ id: row.id, paneId, role: "agent", text, createdAt, source: isAnswer ? "terminal" : "mailbox", ...(row.parent_id ? { replyTo: row.parent_id } : {}) });
      } else if (row.to_pane === paneId && row.from_pane.startsWith("codebrain:")) {
        // Só o início e o fim do CLI aparecem, traduzíveis; o resto é evento interno.
        const agent = this.deps.pane(paneId)?.agent ?? "";
        if (row.type === GOAL_MESSAGE_TYPE) {
          messages.push({ id: row.id, paneId, role: "system", text: row.content, createdAt, source: "mailbox", event: { kind: "goal", reminder: goalReminderNumber(row.content) ?? 0 } });
        } else if (row.type === "session_started") {
          messages.push({ id: row.id, paneId, role: "system", text: `${cliName(agent)} iniciado`, createdAt, source: "mailbox", event: { kind: "cli-started", agent } });
        } else if (row.type === "session_ended") {
          const exitCode = Number(/(-?\d+)\s*$/.exec(row.content)?.[1]);
          messages.push({ id: row.id, paneId, role: "system", text: `${cliName(agent)} encerrado`, createdAt, source: "mailbox", event: { kind: "cli-exited", agent, ...(Number.isFinite(exitCode) ? { exitCode } : {}) } });
        }
      } else if (row.from_pane === paneId && !row.to_pane.startsWith("codebrain:")) {
        // O que este agente mandou para outro: entra no grupo "mensagens com agentes".
        if (!row.content.trim()) continue;
        messages.push({ id: row.id, paneId, role: "peer", direction: "outgoing", authorPaneId: paneId, toPaneId: row.to_pane, toName: this.name(row.to_pane), ...peerType(row.type), text: row.content, createdAt, source: "mailbox", ...(row.parent_id ? { replyTo: row.parent_id } : {}) });
      } else if (row.to_pane === paneId) {
        messages.push({ id: row.id, paneId, role: "peer", authorPaneId: row.from_pane, authorName: this.name(row.from_pane) || senderNames.get(row.from_pane), ...peerType(row.type), text: row.content, createdAt, source: "mailbox", ...(row.parent_id ? { replyTo: row.parent_id } : {}) });
      }
    }

    // Entregue há pouco e ainda não gravada pelo CLI: continua visível.
    const cutoff = this.now() - SENT_ECHO_WINDOW_MS;
    runtime.sent = runtime.sent.filter((message) => message.createdAt >= cutoff);
    for (const sent of runtime.sent) {
      const echoed = messages.some((message) => message.role === "user" && message.createdAt >= sent.createdAt - 2_000 && sameText(message.text, sent.text));
      if (!echoed) messages.push(sent);
    }

    messages.push(...this.liveHistory(paneId, messages));

    messages.sort((left, right) => left.createdAt - right.createdAt);
    // Conversa aberta por outro agente: "<nome> iniciou este tópico.", como no OpenBot.
    const opener = messages.find((message) => message.role !== "system");
    if (opener?.role === "peer" && opener.direction !== "outgoing") {
      const byName = opener.authorName ?? opener.authorPaneId ?? "";
      messages.unshift({ id: `${opener.id}:topic`, paneId, role: "system", text: `${byName} iniciou este tópico.`, createdAt: opener.createdAt, source: "mailbox", event: { kind: "topic-started", byPaneId: opener.authorPaneId, byName } });
    }
    for (const queued of runtime.queue) {
      messages.push(readUserMessage({ id: queued.id, paneId, role: "user", text: queued.text, createdAt: queued.createdAt, source: "mailbox", status: "queued", ...replyFields(queued) }));
    }
    const transcript: ChatTranscriptKind = native ? "native" : terminalReplies ? "terminal" : "none";
    const visible = messages.slice(-safeLimit);
    const last = [...visible].reverse().find((message) => !message.thinking && message.text && message.role !== "system");
    if (last) runtime.preview = previewOf(last.text);
    return { messages: visible, transcript };
  }

  preserveRuntimeHistory(paneId: string): void {
    const runtime = this.runtime(paneId);
    runtime.previousRuntimeMessages = this.history(paneId, 500).messages
      .filter((message) => message.source === "native" && !message.thinking && message.text)
      .map((message) => ({ ...message, streaming: false }));
    runtime.live.clear();
    runtime.liveSteps.clear();
    if (runtime.loginSessionId) this.deps.loginSessions?.stop(runtime.loginSessionId);
    runtime.loginSessionId = undefined;
    runtime.login = undefined;
  }

  liveHistory(paneId: string, persisted: ChatMessage[] = []): ChatMessage[] {
    const runtime = this.runtime(paneId);
    const steps = [...runtime.liveSteps.values()];
    const items = [...runtime.live.values()].filter(item => !item.final || !persisted.some(message =>
      message.role === "agent" && message.createdAt >= item.createdAt - 2_000 && sameText(message.text, item.text)));
    if (!items.length && steps.length) {
      return [{ id: `live:steps:${paneId}`, paneId, role: "agent", text: "", createdAt: runtime.lastDeliveryAt || this.now(), source: "native", streaming: true, steps }];
    }
    return items.map((item, index) => ({
      id: `live:${item.id}`, paneId, role: "agent", text: item.text, createdAt: item.createdAt, source: "native", streaming: true,
      ...(item.thinking ? { thinking: true } : {}), ...(index === items.length - 1 && steps.length ? { steps } : {}),
    }));
  }

  private awaiting(paneId: string, rows: MailboxRow[]): ChatAwaitingReply[] {
    const asked = rows.filter((row) => row.from_pane === paneId && row.to_pane !== OPERATOR && !row.to_pane.startsWith("codebrain:") && (row.type === "question" || row.type === "request" || row.type === "task"));
    return asked.slice(-10).map((row) => {
      const askedAt = mailboxTime(row.created_at);
      const answer = rows.find((other) => other.from_pane === row.to_pane && other.to_pane === paneId &&
        (other.type === "result" || other.type === "answer" || (row.type !== "task" && other.type === "update")) &&
        (other.parent_id ? other.parent_id === row.id : mailboxTime(other.created_at) > askedAt &&
          !asked.some(next => next.to_pane === row.to_pane && next.created_at > row.created_at && next.created_at <= other.created_at)));
      const target = this.panes.get(row.to_pane);
      const status: ChatAwaitingReply["status"] = answer ? "answered" : target?.status === "working" ? "working" : "requested";
      return {
        id: row.id,
        toPaneId: row.to_pane,
        toName: this.name(row.to_pane),
        question: previewOf(row.content),
        askedAt,
        status,
        ...(answer ? { answerPreview: previewOf(answer.content) } : {}),
      };
    });
  }

  state(paneId: string): ChatAgentState {
    const runtime = this.runtime(paneId);
    if (!this.deps.isAlive(paneId)) runtime.status = "exited";
    const rows = this.mailbox(paneId);
    const waitingOperator = (() => {
      const lastQuestion = [...rows].reverse().find((row) => row.from_pane === paneId && row.to_pane === OPERATOR && row.type === "question");
      if (!lastQuestion) return false;
      return !rows.some((row) => row.from_pane === OPERATOR && row.to_pane === paneId && row.created_at >= lastQuestion.created_at);
    })();
    const structured = this.deps.structured?.(paneId);
    const status: ChatAgentStatus = runtime.status !== "exited" && (runtime.login || runtime.cliPrompt || runtime.approvals.length) ? "waiting" : runtime.status === "idle" && waitingOperator ? "waiting" : runtime.status;
    if (runtime.preview === undefined) {
      const last = [...rows].reverse().find((row) => (row.to_pane === paneId || row.from_pane === paneId) && !row.from_pane.startsWith("codebrain:") && Boolean(stripCliNoise(row.content)));
      if (last) runtime.preview = previewOf(stripCliNoise(last.content));
    }
    const transcript: ChatTranscriptKind = this.deps.transcriptFile(paneId) ? "native" : rows.some((row) => row.from_pane === paneId && (row.type === "answer" || row.type === "structured_answer")) ? "terminal" : "none";
    return {
      paneId,
      status,
      queued: [...runtime.queue],
      ...(runtime.lastActivityAt ? { lastActivityAt: runtime.lastActivityAt } : {}),
      ...(runtime.lastReplyAt ? { lastReplyAt: runtime.lastReplyAt } : {}),
      ...(runtime.preview ? { preview: runtime.preview } : {}),
      awaiting: this.awaiting(paneId, rows),
      transcript,
      ...(runtime.login && runtime.status !== "exited" ? { login: { ...runtime.login } } : {}),
      ...(runtime.cliPrompt && !runtime.login && runtime.status !== "exited" ? { cliPrompt: { ...runtime.cliPrompt } } : {}),
      agent: this.deps.pane(paneId)?.agent ?? "",
      capabilities: structured ? { ...chatCapabilities(this.deps.pane(paneId)?.agent), nativeTranscript: true, interrupt: true, queue: true, steer: Boolean(structured.steer), sendQueuedNow: Boolean(structured.interruptTurn) } : chatCapabilities(this.deps.pane(paneId)?.agent),
      ...(structured ? { transport: structured.kind } : {}),
      ...(runtime.protocolFailure && !structured && runtime.status !== "exited" ? { protocolFailure: { ...runtime.protocolFailure } } : {}),
      ...(runtime.approvals.length && runtime.status !== "exited" ? { approvals: runtime.approvals.map((approval) => ({ ...approval, options: [...approval.options] })) } : {}),
    };
  }

  /** Retrato do momento para os outros agentes do projeto. */
  activity(paneId: string): AgentActivity | undefined {
    const pane = this.deps.pane(paneId);
    if (!pane || !this.deps.isAlive(paneId)) return undefined;
    const runtime = this.runtime(paneId);
    const state = this.state(paneId);
    const native = this.nativeMessages(paneId) ?? [];
    const turn = native.map((message) => message.role).lastIndexOf("user");
    const steps = runtime.liveSteps.size ? [...runtime.liveSteps.values()] : native.slice(turn + 1).flatMap((message) => message.steps ?? []);
    const step = state.status === "idle" ? undefined : [...steps].reverse().find((entry) => entry.status === "running") ?? steps.at(-1);
    const rows = this.mailbox(paneId);
    const request = [...rows].reverse().find((row) => row.to_pane === paneId && !row.from_pane.startsWith("codebrain:") && (row.from_pane === OPERATOR || row.type === "task"));
    const said = [...runtime.live.values()].filter((item) => !item.thinking && item.text.trim()).at(-1)?.text
      ?? [...native].reverse().find((message) => message.role === "agent" && !message.thinking && message.text)?.text
      ?? [...rows].reverse().find((row) => row.from_pane === paneId && (row.type === "answer" || row.type === "structured_answer"))?.content;
    const waitingFor = state.status !== "waiting" ? undefined : runtime.login ? "login" : runtime.approvals.length ? "approval" : "the user";
    return {
      ...(pane.name ? { name: pane.name } : {}),
      status: state.status,
      ...(step ? { doing: [step.name, step.summary].filter(Boolean).join(" ") } : {}),
      ...(request ? { task: previewOf(request.content) } : {}),
      ...(said ? { lastSaid: previewOf(stripCliNoise(said)) } : {}),
      ...(waitingFor ? { waitingFor } : {}),
      ...(runtime.lastActivityAt ? { secondsSinceActivity: Math.max(0, Math.round((this.now() - runtime.lastActivityAt) / 1000)) } : {}),
    };
  }

  /**
   * Mensagem de outro agente: não entra na fila do chat. Só espera quando o
   * terminal mostra login ou uma escolha, porque o Enter responderia à tela.
   */
  async deliverFromAgent(paneId: string, text: string): Promise<AgentDeliveryMode> {
    if (!this.deps.isAlive(paneId)) throw new Error("Este agente está encerrado.");
    const runtime = this.runtime(paneId);
    if (runtime.protocolFailure || (!this.deps.structured?.(paneId) && (runtime.login || runtime.cliPrompt))) {
      (runtime.heldFromAgents ??= []).push(text);
      return "held";
    }
    if (!this.deps.structured?.(paneId)) {
      runtime.status = "working";
      runtime.outputSinceIdle = 0;
    }
    const mode = this.deps.deliver ? await this.deps.deliver(paneId, text) : (this.deps.submit(paneId, text), "now" as const);
    const envelope = AGENT_DELIVERY.exec(deliveryText(text));
    if (mode === "now" && envelope?.[3] === "TASK" && !runtime.turnParentId) {
      const id = /\nCodebrain reply: [^\n]*"replyTo":"(amsg_[\w-]+)"/.exec(text)?.[1];
      runtime.delegatedTask = id ? this.mailbox(paneId).find(row =>
        row.id === id && row.type === "task" && row.to_pane === paneId && row.from_pane === envelope[2] &&
        row.from_pane !== OPERATOR && row.from_pane !== paneId && sameText(row.content, envelope[4])) : undefined;
    } else if (mode === "mid-turn" && envelope?.[3] !== "RESULT" && envelope?.[3] !== "UPDATE") {
      runtime.delegatedTask = undefined;
    }
    runtime.lastActivityAt = this.now();
    this.publish(paneId);
    this.deps.emitUpdated(paneId);
    return mode;
  }

  private async completeDelegation(task: MailboxRow, text: string) {
    if (!this.deps.maskResult || !text) return;
    const worker = task.to_pane;
    const sender = task.from_pane;
    const workspace = (id: string) => this.deps.pane(id)?.workspacePath ?? this.deps.pane(id)?.cwd;
    const content = (await this.deps.maskResult(text)).slice(0, MAX_CHAT_TEXT);
    if (!content || !workspace(worker) || !workspace(sender)) return;
    const rows = this.mailbox(worker);
    const index = rows.findIndex(row => row.id === task.id);
    if (index < 0 || rows.slice(index + 1).some(row =>
      (row.to_pane === worker && (row.from_pane === OPERATOR || row.type === "task")) ||
      (row.from_pane === worker && row.to_pane === sender && (row.type === "result" || row.type === "answer") &&
        (!row.parent_id || row.parent_id === task.id)))) return;
    const saved = this.deps.saveMessage?.({ fromPane: worker, toPane: sender, type: "result", content, parentId: task.id, workspace: workspace(worker) });
    if (!saved?.ok) return;
    this.deps.emitUpdated(worker);
    this.deps.emitUpdated(sender);
    this.publish(sender);
    if (this.deps.isAlive(sender)) {
      const name = (this.name(worker) ?? worker).replace(/[\r\n]/g, " ");
      await this.deliverFromAgent(sender, `[MESSAGE from ${name} (${worker}) | RESULT] ${content}\n\nSender now: idle\nCodebrain reply: Incorpore este resultado sem responder automaticamente.`);
    }
  }

  private releaseHeld(paneId: string, pending: string[]): void {
    const batch = pending.splice(0);
    void this.deliverFromAgent(paneId, batch.join("\n\n")).catch(() => {
      pending.unshift(...batch);
      const current = this.panes.get(paneId);
      if (current?.heldFromAgents !== pending || current.status !== "working") return;
      current.status = this.deps.isAlive(paneId) ? "idle" : "exited";
      this.publish(paneId);
    });
  }

  goalSnapshot(paneId: string, workers: readonly string[] = []): GoalSnapshot | undefined {
    if (!this.deps.isAlive(paneId)) return undefined;
    const runtime = this.runtime(paneId);
    const state = this.state(paneId);
    if (runtime.status === "exited") return undefined;
    const pending = new Set([...state.awaiting.filter((item) => item.status !== "answered").map((item) => item.toPaneId), ...workers]);
    pending.delete(paneId);
    const team = [...pending].flatMap((id) => {
      if (!this.deps.isAlive(id)) return [];
      const other = this.runtime(id);
      const held = other.login || other.cliPrompt || other.approvals.length;
      return [{
        paneId: id, name: this.name(id) ?? id, status: held ? "waiting" : other.status,
        ...(other.lastActivityAt ? { idleSeconds: Math.max(0, Math.round((this.now() - other.lastActivityAt) / 1000)) } : {}),
      }];
    });
    const held = Boolean(runtime.login || runtime.cliPrompt || runtime.approvals.length || runtime.protocolFailure);
    const lastUser = this.mailbox(paneId).filter((row) => row.from_pane === OPERATOR && row.to_pane === paneId).at(-1);
    return {
      status: runtime.status, structured: Boolean(this.deps.structured?.(paneId)), held, queued: runtime.queue.length,
      askedUser: state.status === "waiting" && !held, team,
      ...(lastUser ? { lastUserAt: mailboxTime(lastUser.created_at) } : {}),
      ...(runtime.lastTurn ? { lastTurn: { ...runtime.lastTurn } } : {}),
    };
  }

  /** Lembrete automático da meta: abre um turno só quando o agente está mesmo parado. */
  remind(paneId: string, text: string): { ok: boolean; error?: string } {
    if (!this.deps.isAlive(paneId)) return { ok: false, error: "Este agente está encerrado." };
    const runtime = this.runtime(paneId);
    if ((runtime.status !== "idle" && runtime.status !== "starting") || runtime.protocolFailure || runtime.login || runtime.cliPrompt ||
      runtime.approvals.length || runtime.queue.length || runtime.directingMessage || runtime.heldFromAgents?.length) return { ok: false, error: "O agente está ocupado." };
    const pane = this.deps.pane(paneId);
    const workspace = pane?.workspacePath ?? pane?.cwd;
    try {
      const saved = this.deps.saveMessage?.({ fromPane: GOAL_SENDER, toPane: paneId, content: text, type: GOAL_MESSAGE_TYPE, workspace });
      if (saved && !saved.ok) return { ok: false, error: saved.error };
      runtime.delegatedTask = undefined;
      if (this.deps.structured?.(paneId)) runtime.turnParentId = saved?.id;
      else this.deps.beginTurn?.({ paneId, parentId: saved?.id, workspace });
      this.deps.submit(paneId, withConversationHandoff(text, runtime.continuation));
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    runtime.continuation = undefined;
    runtime.lastDeliveryAt = this.now();
    runtime.lastActivityAt = runtime.lastDeliveryAt;
    runtime.status = "working";
    runtime.outputSinceIdle = 0;
    this.publish(paneId);
    this.deps.emitUpdated(paneId);
    return { ok: true };
  }

  states(): ChatAgentState[] {
    return this.deps.livePaneIds().map((paneId) => this.state(paneId));
  }

  private publish(paneId: string): void {
    try { this.deps.emitState(this.state(paneId)); } catch { /* janela fechada */ }
    this.onStateChange?.();
  }

  private quoteFor(paneId: string, replyTo?: string): ChatQuote | undefined {
    return replyTo ? quoteOf(this.history(paneId, 500).messages.find((message) => message.id === replyTo)) : undefined;
  }

  /** O mailbox só conhece as próprias linhas: o id de uma mensagem da sessão nativa não serve de pai. */
  private mailboxParent(paneId: string, replyTo?: string): string | undefined {
    return replyTo && this.mailbox(paneId).some((row) => row.id === replyTo) ? replyTo : undefined;
  }

  private deliver(paneId: string, text: string, replyTo?: string, quote = this.quoteFor(paneId, replyTo)): ChatMessage {
    const runtime = this.runtime(paneId);
    const pane = this.deps.pane(paneId);
    const workspace = pane?.workspacePath ?? pane?.cwd;
    const wire = withQuote(text, quote);
    runtime.delegatedTask = undefined;
    const saved = this.deps.saveMessage?.({ fromPane: OPERATOR, toPane: paneId, content: wire, type: "question", parentId: this.mailboxParent(paneId, replyTo), workspace });
    if (saved && !saved.ok) throw new Error(saved.error || "Não foi possível registrar a mensagem.");
    if (this.deps.structured?.(paneId)) runtime.turnParentId = saved?.id;
    else this.deps.beginTurn?.({ paneId, parentId: saved?.id, workspace });
    this.deps.submit(paneId, withConversationHandoff(wire, runtime.continuation));
    runtime.continuation = undefined;
    const now = this.now();
    const message = readUserMessage({ id: saved?.id ?? localId("chat", now), paneId, role: "user", text, createdAt: now, source: "mailbox", status: "sent", ...replyFields({ replyTo, quote }) });
    runtime.sent.push(message);
    runtime.lastDeliveryAt = now;
    runtime.status = "working";
    runtime.outputSinceIdle = 0;
    runtime.lastActivityAt = now;
    runtime.preview = previewOf(text);
    return message;
  }

  send(paneId: string, rawText: string, replyTo?: string): ChatSendResult {
    const text = typeof rawText === "string" ? rawText.trim() : "";
    if (!paneId) return { ok: false, error: "Escolha um agente." };
    if (!text) return { ok: false, error: "Escreva uma mensagem." };
    if (text.length > MAX_CHAT_TEXT) return { ok: false, error: `A mensagem passa de ${MAX_CHAT_TEXT.toLocaleString("pt-BR")} caracteres.` };
    if (!this.deps.isAlive(paneId)) return { ok: false, error: "Este agente está encerrado. Reinicie-o para conversar." };
    const runtime = this.runtime(paneId);
    if (runtime.protocolFailure) {
      const failure = runtime.protocolFailure;
      return { ok: false, error: `Não consegui abrir o ${cliName(failure.agent)} pelo protocolo. Motivo: ${failure.reason}. Use "Tentar de novo".` };
    }
    try {
      if (runtime.status === "working" || runtime.login || runtime.cliPrompt || runtime.approvals.length || runtime.queue.length > 0) {
        const now = this.now();
        const queued: ChatQueuedMessage = { id: localId("queued", now), paneId, text, createdAt: now, ...replyFields({ replyTo, quote: this.quoteFor(paneId, replyTo) }) };
        runtime.queue.push(queued);
        this.publish(paneId);
        this.deps.emitUpdated(paneId);
        return { ok: true, queued: true, message: readUserMessage({ id: queued.id, paneId, role: "user", text, createdAt: now, source: "mailbox", status: "queued", ...replyFields(queued) }) };
      }
      const message = this.deliver(paneId, text, replyTo);
      this.publish(paneId);
      this.deps.emitUpdated(paneId);
      return { ok: true, queued: false, message };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  cancelQueued(paneId: string, id: string): { ok: boolean; error?: string } {
    const runtime = this.runtime(paneId);
    if (runtime.directingMessage === id) return { ok: false, error: "A mensagem está sendo encaminhada." };
    const before = runtime.queue.length;
    runtime.queue = runtime.queue.filter((item) => item.id !== id);
    if (runtime.queue.length === before) return { ok: false, error: "Mensagem já entregue." };
    this.publish(paneId);
    this.deps.emitUpdated(paneId);
    return { ok: true };
  }

  async sendQueuedNow(paneId: string, id: string, action: "steer" | "interrupt"): Promise<{ ok: boolean; error?: string }> {
    const runtime = this.runtime(paneId);
    const queued = runtime.queue.find((message) => message.id === id);
    const structured = this.deps.structured?.(paneId);
    if (!queued || runtime.status !== "working" || runtime.login || runtime.cliPrompt || runtime.approvals.length || runtime.directingMessage || !this.deps.isAlive(paneId)) {
      return { ok: false, error: "O turno ou a fila mudou." };
    }
    if (!structured || (action === "steer" ? !structured.steer : !structured.interruptTurn)) {
      return { ok: false, error: "Este provedor não oferece essa ação." };
    }
    runtime.directingMessage = id;
    try {
      if (action === "steer") {
        runtime.delegatedTask = undefined;
        const wire = withQuote(queued.text, queued.quote);
        await structured.steer!(wire, id);
        runtime.queue = runtime.queue.filter((message) => message.id !== id);
        const pane = this.deps.pane(paneId);
        const saved = this.deps.saveMessage?.({ fromPane: OPERATOR, toPane: paneId, content: wire, type: "question", parentId: this.mailboxParent(paneId, queued.replyTo), workspace: pane?.workspacePath ?? pane?.cwd });
        runtime.sent.push(readUserMessage({ ...queued, id: saved?.id ?? id, role: "user", status: "sent", source: "mailbox" }));
      } else {
        await structured.interruptTurn!();
        if (runtime.queue.includes(queued)) {
          runtime.queue = [queued, ...runtime.queue.filter((message) => message.id !== id)];
        }
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      runtime.directingMessage = undefined;
      if (this.runtime(paneId).status === "idle") this.onIdle(paneId);
      else {
        this.publish(paneId);
        this.deps.emitUpdated(paneId);
      }
    }
  }

  /** Move o cursor do menu do CLI até a opção e confirma com Enter, uma tecla por vez. */
  private pickOption(paneId: string, runtime: PaneRuntime, count: number, index: number, invalid: string, cursor?: number): { ok: boolean; error?: string } {
    const write = this.deps.writeKeys;
    if (!write || !Number.isInteger(index) || index < 0 || index >= count) return { ok: false, error: invalid };
    const from = cursor ?? cursorOptionIndex(runtime.screen);
    const step = index > from ? "\x1b[B" : "\x1b[A";
    const keys = [...Array(Math.abs(index - from)).fill(step), "\r"];
    const delay = this.deps.keyDelayMs ?? 60;
    keys.forEach((key, position) => {
      if (!delay || position === 0) write(paneId, key);
      else setTimeout(() => { try { write(paneId, key); } catch { /* pane encerrou */ } }, delay * position);
    });
    return { ok: true };
  }

  /** Cartão de escolha (C4): o usuário decide; o Codebrain só leva a resposta ao terminal. */
  promptAction(paneId: string, action: ChatPromptAction): { ok: boolean; error?: string } {
    const runtime = this.runtime(paneId);
    if (!this.deps.isAlive(paneId)) return { ok: false, error: "Este agente está encerrado." };
    const prompt = runtime.cliPrompt;
    if (!prompt) return { ok: false, error: "O agente não está esperando uma escolha agora." };
    try {
      if (action.kind === "cancel") {
        if (!this.deps.writeKeys) return { ok: false, error: "Use o painel Terminal." };
        this.deps.writeKeys(paneId, "\x1b");
        return { ok: true };
      }
      if (action.kind === "chooseOption") {
        const cursor = prompt.kind === "theme" ? themeMenu(runtime.themeScreen).cursor : undefined;
        return this.pickOption(paneId, runtime, prompt.options?.length ?? 0, action.index, "Opção inválida.", cursor);
      }
      return { ok: false, error: "Ação desconhecida." };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Cartão de login (C4): responde ao menu do CLI pelo PTY. Nunca registra código ou chave. */
  loginAction(paneId: string, action: ChatLoginAction): { ok: boolean; error?: string; restartRequired?: boolean } {
    const runtime = this.runtime(paneId);
    const login = runtime.login;
    if (!this.deps.isAlive(paneId)) return { ok: false, error: "Este agente está encerrado." };
    if (!login && action.kind !== "saveApiKey") return { ok: false, error: "O agente não está pedindo login agora." };
    const write = this.deps.writeKeys;
    try {
      switch (action.kind) {
        case "chooseOption":
          return this.pickOption(paneId, runtime, login?.options?.length ?? 0, action.index, "Opção de login inválida.");
        case "submitCode": {
          const code = typeof action.code === "string" ? action.code.trim() : "";
          if (!code || code.length > 2_000 || /[\r\n]/.test(code)) return { ok: false, error: "Cole o código exibido na página." };
          this.deps.submit(paneId, code);
          return { ok: true };
        }
        case "openUrl":
          if (!login?.url || !this.deps.openExternal) return { ok: false, error: "O agente ainda não mostrou um link de login." };
          this.deps.openExternal(login.url);
          return { ok: true };
        case "saveApiKey": {
          const agent = login?.agent ?? this.deps.pane(paneId)?.agent ?? "";
          const apiKey = typeof action.apiKey === "string" ? action.apiKey.trim() : "";
          if (!apiKey || apiKey.length > 500 || /\s/.test(apiKey)) return { ok: false, error: "Cole uma chave de API válida." };
          const saved = this.deps.saveApiKey?.(agent, apiKey) ?? { ok: false, error: "Este agente não aceita chave de API pelo Codebrain." };
          if (!saved.ok) return saved;
          try { this.deps.onLoginCleared?.(paneId, agent); } catch { /* sem ouvinte */ }
          // O CLI lê a chave ao iniciar: o agente precisa ser reaberto.
          return { ok: true, restartRequired: true };
        }
        case "cancel":
          if (!write) return { ok: false, error: "Use o painel Terminal." };
          write(paneId, "\x1b");
          return { ok: true };
        default:
          return { ok: false, error: "Ação de login desconhecida." };
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Para o turno atual com a tecla do CLI. A fila continua esperando o ocioso. */
  interrupt(paneId: string): { ok: boolean; error?: string } {
    const keys = interruptKeys(this.deps.pane(paneId)?.agent);
    if (!keys || !this.deps.writeKeys) return { ok: false, error: "Este agente não pode ser interrompido pelo chat. Use o painel Terminal." };
    if (!this.deps.isAlive(paneId)) return { ok: false, error: "Este agente está encerrado." };
    try {
      this.deps.writeKeys(paneId, keys);
      this.onUserInterrupt?.(paneId);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** C1.6: responde ao ApprovalCard. */
  async respondApproval(paneId: string, id: string, optionId: string): Promise<{ ok: boolean; error?: string }> {
    const structured = this.deps.structured?.(paneId);
    if (!structured) return { ok: false, error: "Este agente pede aprovação no terminal." };
    const runtime = this.runtime(paneId);
    const approval = runtime.approvals.find((entry) => entry.id === id);
    if (!approval) return { ok: false, error: "Este pedido já foi respondido." };
    if (!approval.options.some((option) => option.id === optionId)) return { ok: false, error: "Opção inválida." };
    try {
      const result = await structured.respondApproval(id, optionId);
      if (result.ok) {
        runtime.approvals = runtime.approvals.filter((entry) => entry.id !== id);
        this.publish(paneId);
      }
      return result.ok ? { ok: true } : { ok: false, error: result.error || "Não foi possível responder." };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Login de um pane estruturado: terminal privado do C4.2, espelhado no cartão do chat. */
  isStructured(paneId: string): boolean {
    return Boolean(this.deps.structured?.(paneId));
  }

  async structuredLoginAction(paneId: string, action: ChatLoginAction): Promise<{ ok: boolean; error?: string; restartRequired?: boolean }> {
    const runtime = this.runtime(paneId);
    const agent = runtime.login?.agent ?? this.deps.pane(paneId)?.agent ?? "";
    if (action.kind === "saveApiKey") {
      const apiKey = typeof action.apiKey === "string" ? action.apiKey.trim() : "";
      if (!apiKey || apiKey.length > 500 || /\s/.test(apiKey)) return { ok: false, error: "Cole uma chave de API válida." };
      const saved = this.deps.saveApiKey?.(agent, apiKey) ?? { ok: false, error: "Este agente não aceita chave de API pelo Codebrain." };
      if (!saved.ok) return saved;
      await this.finishStructuredLogin(paneId, agent);
      return { ok: true };
    }
    if (!runtime.login) return { ok: false, error: "O agente não está pedindo login agora." };
    const nativeLogin = this.deps.structured?.(paneId)?.login;
    if (nativeLogin) {
      if (action.kind === "openUrl") {
        if (!runtime.login.url || !this.deps.openExternal) return { ok: false, error: "O agente ainda não mostrou um link de login." };
        this.deps.openExternal(runtime.login.url);
        return { ok: true };
      }
      return nativeLogin(action);
    }
    const sessions = this.deps.loginSessions;
    if (!sessions) return { ok: false, error: "O login deste agente est\u00e1 indispon\u00edvel." };
    if (action.kind === "cancel") {
      if (runtime.loginSessionId) sessions.stop(runtime.loginSessionId);
      runtime.loginSessionId = undefined;
      runtime.login = { ...runtime.login, reason: "not-logged-in", options: [STRUCTURED_LOGIN_OPTION], url: undefined, userCode: undefined, needsCode: undefined };
      this.publish(paneId);
      return { ok: true };
    }
    if (!runtime.loginSessionId) {
      const session = await sessions.start(agent);
      if (session.status === "failed") return { ok: false, error: session.error || "Não foi possível iniciar o login." };
      runtime.loginSessionId = session.id;
      this.onLoginSession(session);
      // Primeiro clique só abre o login; a escolha vale para o menu que aparecer.
      if (action.kind === "chooseOption" && !session.login?.options?.length) return { ok: true };
    }
    return sessions.action(runtime.loginSessionId!, action);
  }

  private async finishStructuredLogin(paneId: string, agent: string): Promise<void> {
    const runtime = this.runtime(paneId);
    if (runtime.loginSessionId) this.deps.loginSessions?.stop(runtime.loginSessionId);
    runtime.loginSessionId = undefined;
    runtime.login = undefined;
    this.publish(paneId);
    try { this.deps.onLoginCleared?.(paneId, agent); } catch { /* sem ouvinte */ }
    // O CLI lê a credencial ao abrir: reabre a sessão, que retoma a conversa.
    await this.deps.structured?.(paneId)?.restart();
  }

  /** C4.2: telas do terminal de login privado de um pane estruturado. */
  onLoginSession(session: CliLoginSession): void {
    for (const [paneId, runtime] of this.panes) {
      if (runtime.loginSessionId !== session.id || !runtime.login) continue;
      if (session.status === "done") {
        void this.finishStructuredLogin(paneId, runtime.login.agent);
      } else if (session.status === "running") {
        const screen = session.login;
        runtime.login = { ...runtime.login, reason: screen?.reason ?? runtime.login.reason, options: screen?.options, url: screen?.url, userCode: screen?.userCode, needsCode: screen?.needsCode };
        this.publish(paneId);
      } else {
        runtime.loginSessionId = undefined;
        runtime.login = { ...runtime.login, reason: "not-logged-in", options: [STRUCTURED_LOGIN_OPTION], url: undefined, userCode: undefined, needsCode: undefined };
        this.publish(paneId);
      }
    }
  }

  /** C1.6: evento do transporte estruturado do pane. */
  onStructured(paneId: string, event: TransportEvent): void {
    const runtime = this.runtime(paneId);
    const now = this.now();
    runtime.lastActivityAt = now;
    switch (event.type) {
      case "session":
        if (event.resumed) runtime.continuation = undefined;
        return;
      case "turn-started":
        runtime.status = "working";
        runtime.live.clear();
        runtime.liveSteps.clear();
        this.publish(paneId);
        return;
      case "message-delta": {
        const key = event.thinking ? `thought:${event.itemId}` : `reply:${event.itemId}`;
        const item = runtime.live.get(key) ?? { id: key, text: "", thinking: Boolean(event.thinking), createdAt: now, final: false };
        item.text += event.text;
        runtime.live.set(key, item);
        if (!event.thinking) runtime.preview = previewOf(item.text);
        this.throttledUpdate(paneId, runtime, now);
        return;
      }
      case "message": {
        if (event.replay || event.role === "user") return;
        const key = event.thinking ? `thought:${event.itemId}` : `reply:${event.itemId}`;
        const item = runtime.live.get(key) ?? { id: key, text: "", thinking: Boolean(event.thinking), createdAt: now, final: true };
        item.text = event.text;
        item.final = true;
        runtime.live.set(key, item);
        if (!event.thinking) runtime.preview = previewOf(event.text);
        this.deps.emitUpdated(paneId, true);
        return;
      }
      case "step":
        if (event.replay) return;
        runtime.liveSteps.set(event.step.id, event.step);
        this.throttledUpdate(paneId, runtime, now);
        return;
      case "approval-request": {
        runtime.approvals = [...runtime.approvals.filter((entry) => entry.id !== event.approval.id), event.approval];
        this.publish(paneId);
        const allow = event.approval.kind !== "question" && this.deps.autoApprove?.(paneId)
          ? event.approval.options.find((option) => option.kind === "allow-once") ?? event.approval.options.find((option) => option.kind === "allow-always")
          : undefined;
        if (allow) void this.respondApproval(paneId, event.approval.id, allow.id);
        return;
      }
      case "approval-resolved":
        if (!runtime.approvals.some((entry) => entry.id === event.id)) return;
        runtime.approvals = runtime.approvals.filter((entry) => entry.id !== event.id);
        this.publish(paneId);
        return;
      case "login-required": {
        const agent = this.deps.pane(paneId)?.agent ?? "";
        const login: ChatLoginRequired = {
          paneId, agent, reason: event.reason, detectedAt: runtime.login?.detectedAt ?? now,
          // Sem menu do protocolo: um botão abre o login privado (C4.2), que mostra o menu do CLI.
          options: event.options?.length ? event.options : runtime.login?.options ?? [STRUCTURED_LOGIN_OPTION],
          ...(event.url ? { url: event.url } : {}), ...(event.userCode ? { userCode: event.userCode } : {}),
          ...(event.acceptsApiKey ? { acceptsApiKey: true } : {}),
        };
        runtime.login = login;
        try { this.deps.emitLogin?.({ ...login }); } catch { /* janela fechada */ }
        this.publish(paneId);
        return;
      }
      case "login-completed":
        if (runtime.login) {
          const agent = runtime.login.agent;
          runtime.login = undefined;
          this.publish(paneId);
          try { this.deps.onLoginCleared?.(paneId, agent); } catch { /* sem ouvinte */ }
          if (runtime.status === "idle") this.onIdle(paneId);
        }
        return;
      case "usage":
        try { this.deps.recordUsage?.(paneId, event); } catch { /* uso é melhor esforço */ }
        return;
      case "turn-completed": {
        const pane = this.deps.pane(paneId);
        const task = runtime.delegatedTask;
        runtime.lastTurn = { status: event.status, steps: runtime.liveSteps.size, at: now };
        runtime.delegatedTask = undefined;
        if (task && event.status === "completed" && !runtime.turnParentId) {
          const last = [...runtime.live.values()].reverse().find(item => !item.thinking && item.text.trim());
          if (last) void this.completeDelegation(task, last.text.trim()).catch(() => {});
        }
        const answerType = this.deps.transcriptFile(paneId) ? "structured_answer" : "answer";
        for (const item of runtime.live.values()) {
          const text = item.text.trim();
          if (item.thinking || !text) continue;
          if (event.status === "completed") runtime.lastReplyAt = now;
          try { this.deps.saveMessage?.({ fromPane: paneId, toPane: OPERATOR, content: text, type: answerType, parentId: runtime.turnParentId, workspace: pane?.workspacePath ?? pane?.cwd }); } catch { /* mailbox indisponível */ }
        }
        if (event.status === "failed" && !runtime.login) {
          const pane = this.deps.pane(paneId);
          // Erros do provedor podem conter tokens ou dados de conta; não persistir o texto bruto.
          try { this.deps.saveMessage?.({ fromPane: paneId, toPane: OPERATOR, content: "Não foi possível concluir a resposta do agente.", type: "error", parentId: runtime.turnParentId, workspace: pane?.workspacePath ?? pane?.cwd }); } catch { /* mailbox indisponível */ }
        }
        runtime.turnParentId = undefined;
        runtime.live.clear();
        runtime.liveSteps.clear();
        runtime.approvals = [];
        this.deps.emitUpdated(paneId);
        return;
      }
      default:
        return;
    }
  }

  private throttledUpdate(paneId: string, runtime: PaneRuntime, now: number): void {
    if (now - runtime.lastUpdateAt < 250) return;
    runtime.lastUpdateAt = now;
    this.deps.emitUpdated(paneId, true);
  }

  /** C1.6: o CLI tem protocolo, mas ele não abriu. Mensagens não vão ao TUI. */
  markProtocolFailure(paneId: string, failure: Omit<ChatProtocolFailure, "at">): void {
    const runtime = this.runtime(paneId);
    runtime.protocolFailure = { ...failure, at: this.now() };
    this.publish(paneId);
    this.deps.emitUpdated(paneId);
  }

  clearProtocolFailure(paneId: string): void {
    const runtime = this.panes.get(paneId);
    if (!runtime?.protocolFailure) return;
    runtime.protocolFailure = undefined;
    this.publish(paneId);
  }

  /** Saída do PTY. */
  onOutput(paneId: string, data: string): void {
    const runtime = this.runtime(paneId);
    const now = this.now();
    runtime.lastActivityAt = now;
    // Tela limpa pelo CLI: o que estava antes não está mais visível.
    const cleared = Math.max(data.lastIndexOf("\x1b[2J"), data.lastIndexOf("\x1b[3J"), data.lastIndexOf("\x1bc"));
    // C1.6: o registro de um pane estruturado não tem telas de TUI para ler.
    if (this.deps.structured?.(paneId)) return;
    runtime.screen = cleared >= 0 ? appendScreenTail("", data.slice(cleared)) : appendScreenTail(runtime.screen, data);
    this.watchScreen(paneId, runtime, now);
    if (runtime.status === "idle") {
      runtime.outputSinceIdle += data.length;
      if (runtime.outputSinceIdle >= WORKING_OUTPUT_CHARS) {
        runtime.status = "working";
        this.publish(paneId);
      }
    }
    if (runtime.status === "working" && now - runtime.lastUpdateAt >= UPDATE_THROTTLE_MS) {
      runtime.lastUpdateAt = now;
      this.deps.emitUpdated(paneId);
    }
  }

  /** Tela de login vira estado (o chat não mostra o menu cru); "Press Enter to continue" recebe Enter. */
  private watchScreen(paneId: string, runtime: PaneRuntime, now: number): void {
    const tail = runtime.screen.slice(-LOGIN_TAIL_CHARS);
    // Login só aparece ao abrir o CLI ou logo após um envio (sessão expirada).
    // Fora disso, a mesma frase numa resposta do agente não é tela de login.
    const watching = runtime.status === "starting" || runtime.lastDeliveryAt === 0 || Boolean(runtime.login || runtime.cliPrompt) || now - runtime.lastDeliveryAt <= LOGIN_WATCH_AFTER_SEND_MS;
    const reason = watching ? detectLoginScreen(tail) : null;
    if (reason) {
      const agent = this.deps.pane(paneId)?.agent ?? "";
      const next: ChatLoginRequired = { paneId, agent, reason, detectedAt: runtime.login?.reason === reason ? runtime.login.detectedAt : now, ...describeLoginScreen(tail, agent) };
      const changed = JSON.stringify({ ...next, detectedAt: 0 }) !== JSON.stringify({ ...(runtime.login ?? {}), detectedAt: 0 });
      if (changed) {
        runtime.login = next;
        try { this.deps.emitLogin?.({ ...next }); } catch { /* janela fechada */ }
        this.publish(paneId);
      }
    } else if (runtime.login) {
      const agent = runtime.login.agent;
      runtime.login = undefined;
      this.publish(paneId);
      try { this.deps.onLoginCleared?.(paneId, agent); } catch { /* sem ouvinte */ }
    }
    const promptKind = reason ? null : detectCliPrompt(tail);
    if (promptKind) {
      const current = runtime.cliPrompt;
      const details = describeCliPrompt(tail);
      const sameKind = current?.kind === promptKind;
      // A pergunta e as opções podem chegar em blocos separados do terminal.
      // A tela de tema usa seu próprio temporizador e menu.
      if (!sameKind || (promptKind !== "theme" && JSON.stringify(current.options) !== JSON.stringify(details.options))) {
        runtime.cliPrompt = { paneId, agent: this.deps.pane(paneId)?.agent ?? "", kind: promptKind, ...details, detectedAt: sameKind ? current.detectedAt : now };
        this.publish(paneId);
      }
    } else if (!promptKind && runtime.cliPrompt) {
      runtime.cliPrompt = undefined;
      this.publish(paneId);
    }
    // Primeiro uso: o tema do terminal não muda nada além das cores, então o chat
    // aceita a opção já marcada (tema escuro), como o OpenBot faz. Confiar na
    // pasta, termos, atualização e permissões continuam com o usuário.
    // Limite: um Enter, mais um se a tela não mudar em 5 s; depois a escolha
    // volta ao usuário no cartão (C1.5). Nunca um spinner sem fim.
    if (promptKind === "theme") {
      runtime.themeScreen = tail;
      if (runtime.themeEnters === 0) this.pressThemeEnter(paneId, runtime, now);
      else if (!runtime.cancelThemeCheck && !runtime.cliPrompt?.stuck) this.scheduleThemeCheck(paneId, runtime);
      return;
    }
    // Outra tela ou login: o tema passou. A próxima tela de tema recomeça do zero.
    if (reason || promptKind || isPressEnterPrompt(tail)) this.resetTheme(runtime);
    if (!reason && !promptKind && isPressEnterPrompt(tail) && now - runtime.lastAutoEnterAt >= AUTO_ENTER_COOLDOWN_MS && this.deps.pressEnter) {
      runtime.lastAutoEnterAt = now;
      runtime.screen = "";
      try { this.deps.pressEnter(paneId); } catch { /* pane encerrou */ }
    }
  }

  private pressThemeEnter(paneId: string, runtime: PaneRuntime, now: number): void {
    if (!this.deps.pressEnter) return;
    runtime.themeEnters += 1;
    runtime.lastAutoEnterAt = now;
    // A tela seguinte é lida do zero: se o tema for redesenhado, o Enter não passou.
    runtime.screen = "";
    try { this.deps.pressEnter(paneId); } catch { /* pane encerrou */ }
    this.scheduleThemeCheck(paneId, runtime);
  }

  private scheduleThemeCheck(paneId: string, runtime: PaneRuntime): void {
    runtime.cancelThemeCheck?.();
    const schedule = this.deps.schedule ?? ((callback: () => void, ms: number) => {
      const timer = setTimeout(callback, ms);
      (timer as { unref?: () => void }).unref?.();
      return () => clearTimeout(timer);
    });
    runtime.cancelThemeCheck = schedule(() => {
      runtime.cancelThemeCheck = undefined;
      this.checkTheme(paneId);
    }, THEME_RETRY_MS);
  }

  /** 5 s depois do Enter: a tela de tema continua? Reenvia uma vez; depois devolve ao usuário. */
  private checkTheme(paneId: string): void {
    const runtime = this.panes.get(paneId);
    if (!runtime || runtime.status === "exited" || runtime.cliPrompt?.kind !== "theme" || runtime.cliPrompt.stuck) return;
    if (runtime.themeEnters < THEME_MAX_ENTERS) {
      this.pressThemeEnter(paneId, runtime, this.now());
      return;
    }
    const screen = runtime.themeScreen;
    const { options } = themeMenu(screen);
    runtime.cliPrompt = { ...runtime.cliPrompt, ...describeCliPrompt(screen), ...(options.length ? { options } : {}), stuck: true };
    // A escolha do usuário lê a tela de novo, sem o resto do Enter anterior.
    runtime.screen = screen;
    this.publish(paneId);
  }

  private resetTheme(runtime: PaneRuntime): void {
    runtime.cancelThemeCheck?.();
    runtime.cancelThemeCheck = undefined;
    runtime.themeEnters = 0;
    runtime.themeScreen = "";
  }

  /** Evento de ocioso do PTY: entrega a próxima da fila. */
  onIdle(paneId: string): void {
    const runtime = this.runtime(paneId);
    if (runtime.status === "exited" || runtime.protocolFailure) return;
    if (!this.deps.isAlive(paneId)) { this.onExit(paneId); return; }
    runtime.status = "idle";
    runtime.outputSinceIdle = 0;
    runtime.lastUpdateAt = this.now();
    if (runtime.heldFromAgents?.length && !runtime.login && !runtime.cliPrompt && !runtime.approvals.length) {
      this.releaseHeld(paneId, runtime.heldFromAgents);
      return;
    }
    const next = runtime.status !== "idle" ? undefined : runtime.login || runtime.cliPrompt || runtime.approvals.length || runtime.directingMessage ? undefined : runtime.queue.shift();
    if (next) {
      try {
        if (!this.deps.isAlive(paneId)) throw new Error("Agente encerrado");
        this.deliver(paneId, next.text, next.replyTo, next.quote);
      } catch {
        runtime.queue.unshift(next);
        runtime.status = this.deps.isAlive(paneId) ? "idle" : "exited";
      }
    }
    this.publish(paneId);
    this.deps.emitUpdated(paneId);
  }

  onExit(paneId: string): void {
    const runtime = this.runtime(paneId);
    runtime.delegatedTask = undefined;
    runtime.status = "exited";
    this.resetTheme(runtime);
    this.publish(paneId);
    this.deps.emitUpdated(paneId);
  }

  onPaneOpened(paneId: string): void {
    const previous = this.panes.get(paneId);
    if (previous?.status !== "exited") return;
    this.forget(paneId);
    const runtime = this.runtime(paneId);
    runtime.queue = previous.queue;
    runtime.heldFromAgents = previous.heldFromAgents;
    runtime.continuation = previous.continuation;
    runtime.previousRuntimeMessages = previous.previousRuntimeMessages;
    this.publish(paneId);
  }

  setContinuation(paneId: string, text: string): void {
    this.runtime(paneId).continuation = text || undefined;
  }

  forget(paneId: string): void {
    this.panes.delete(paneId);
    this.parsed.delete(paneId);
  }
}
