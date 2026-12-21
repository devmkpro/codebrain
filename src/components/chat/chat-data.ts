import React from "react";
import { create } from "zustand";
import type { ChatAgentState, ChatBridge, ChatMessage, ChatTranscriptKind } from "../../types/chat";
import { getLocale, t } from "@/i18n";

/* Acesso à ponte do chat (contrato C1, contracts.md). Enquanto o processo
   principal não registra os handlers (main antigo, recarga parcial), cai para
   a ponte antiga `conversation`, que lista e entrega mensagens do mailbox.
   Sem nenhuma das duas (teste, navegador comum) o chat fica vazio. */

export function isMissingHandler(error: unknown): boolean {
  return /No handler registered/i.test(error instanceof Error ? error.message : String(error));
}

let bridgeUnavailable = false;

export function __resetChatBridge(): void {
  bridgeUnavailable = false;
  historyCache.clear();
  chatDrafts.clear();
  pendingStates.clear();
  useChatStatesStore.setState({ states: {}, started: false });
}

export function chatBridge(): ChatBridge | null {
  if (bridgeUnavailable) return null;
  // A vitrine de dev (gallery/) injeta uma ponte de exemplo: no Electron o
  // `codeBrainApp` do preload é somente leitura.
  const bridge = ((window as any).__codebrainChatFixture ?? (window as any).codeBrainApp?.chat) as ChatBridge | undefined;
  return bridge && typeof bridge.history === "function" ? bridge : null;
}

function legacyConversation(): any {
  const conversation = (window as any).codeBrainApp?.conversation;
  return conversation && typeof conversation.list === "function" ? conversation : null;
}

function toMillis(value: number): number {
  return value < 10_000_000_000 ? value * 1000 : value;
}

const CONVERSATIONAL = new Set(["message", "text", "question", "answer", "reply", "request", "response", "note"]);

/** Eventos de sessão do mailbox → linha curta e traduzida; o resto não aparece. */
export function systemLineFor(type: string, cliLabel: string): string | null {
  if (type === "session_started") return t("chat.system.cliStarted", { name: cliLabel });
  if (type === "session_ended" || type === "session_exited") return t("chat.system.cliExited", { name: cliLabel });
  return null;
}

/** Mensagem do mailbox antigo → ChatMessage, ou null quando é evento interno. */
export function fromLegacyMessage(paneId: string, message: any, cliLabel = "Agente"): ChatMessage | null {
  const type = String(message.type ?? "message");
  if (!CONVERSATIONAL.has(type)) {
    const line = systemLineFor(type, cliLabel);
    if (!line) return null;
    return { id: String(message.id), paneId, role: "system", text: line, createdAt: toMillis(Number(message.created_at) || Date.now()), source: "mailbox" };
  }
  if (!String(message.content ?? "").trim()) return null;
  const mine = message.from_pane === "operator";
  const peer = !mine && message.from_pane !== paneId;
  return {
    id: String(message.id),
    paneId,
    role: mine ? "user" : peer ? "peer" : "agent",
    authorPaneId: peer ? message.from_pane : undefined,
    text: String(message.content ?? ""),
    createdAt: toMillis(Number(message.created_at) || Date.now()),
    source: "mailbox",
    replyTo: message.parent_id ?? undefined,
  };
}

/** Texto de uma mensagem de sistema: o evento traduzido vence o texto de reserva. */
export function systemText(message: ChatMessage, nameFor: (paneId?: string, fallback?: string) => string, cliName: (agent?: string) => string): string {
  const event = (message as any).event as { kind?: string; agent?: string; byPaneId?: string; byName?: string; reminder?: number } | undefined;
  if (event?.kind === "cli-started") return t("chat.system.cliStarted", { name: cliName(event.agent) });
  if (event?.kind === "cli-exited") return t("chat.system.cliExited", { name: cliName(event.agent) });
  if (event?.kind === "topic-started") return t("chat.system.topicStarted", { name: nameFor(event.byPaneId, event.byName) });
  if (event?.kind === "goal") return event.reminder ? t("goal.system.reminder", { count: event.reminder }) : t("goal.system.start");
  return message.text;
}

export interface ChatHistoryView {
  messages: ChatMessage[];
  transcript: ChatTranscriptKind;
  loading: boolean;
  error: string | null;
  reload: () => void;
  /** Há mensagens mais antigas para buscar. */
  hasOlder: boolean;
  loadOlder: () => void;
}

/** Mensagens pedidas ao abrir; as antigas chegam ao rolar para cima. */
export const HISTORY_PAGE = 60;
const HISTORY_STEP = 120;
const HISTORY_MAX = 500;
const HISTORY_CACHE_LIMIT = 40;

interface HistorySnapshot {
  messages: ChatMessage[];
  transcript: ChatTranscriptKind;
  loading: boolean;
  error: string | null;
}

/** Última conversa vista de cada agente: trocar de agente mostra esta na hora e atualiza por trás. */
const historyCache = new Map<string, HistorySnapshot>();
/** Rascunho de cada agente, para não se perder ao trocar de conversa. */
export const chatDrafts = new Map<string, string>();

/** Nome de uma conversa: a primeira linha do primeiro pedido. */
export function topicTitle(messages: readonly ChatMessage[]): string {
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "peer") continue;
    const text = message.text.trim().split("\n", 1)[0].trim();
    // Anexo sozinho ou só pontuação não identifica a conversa.
    if (!/[\p{L}\p{N}]/u.test(text) || /^@(?:[A-Za-z]:[\\/]|\/)/.test(text)) continue;
    const chars = Array.from(text.slice(0, 100));
    return chars.length > 46 ? chars.slice(0, 45).join("") + "…" : text;
  }
  return "";
}

function remember(paneId: string, snapshot: HistorySnapshot): void {
  historyCache.delete(paneId);
  historyCache.set(paneId, snapshot);
  while (historyCache.size > HISTORY_CACHE_LIMIT) historyCache.delete(historyCache.keys().next().value as string);
}

/** Reaproveita o objeto das mensagens que não mudaram, para a linha não ser redesenhada. */
export function reconcileMessages(previous: ChatMessage[], next: ChatMessage[]): ChatMessage[] {
  if (!previous.length) return next;
  const known = new Map(previous.map((message) => [message.id, message]));
  let changed = previous.length !== next.length;
  const merged = next.map((message, index) => {
    const old = known.get(message.id);
    const kept = old && JSON.stringify(old) === JSON.stringify(message) ? old : message;
    if (kept !== previous[index]) changed = true;
    return kept;
  });
  return changed ? merged : previous;
}

async function fetchHistory(paneId: string, limit: number, workspace?: string, cliLabel?: string): Promise<{ messages: ChatMessage[]; transcript: ChatTranscriptKind } | null> {
  const bridge = chatBridge();
  if (bridge) {
    try {
      const result = await bridge.history({ paneId, limit });
      if (!result.ok) throw new Error(result.error || t("chat.timeline.loadFailed"));
      return { messages: result.messages, transcript: result.transcript };
    } catch (error) {
      if (!isMissingHandler(error)) throw error;
      bridgeUnavailable = true;
    }
  }
  const legacy = legacyConversation();
  if (!legacy) return null;
  const result = await legacy.list({ paneId, workspace });
  if (!result?.ok) throw new Error(result?.error || t("chat.timeline.loadFailed"));
  return { messages: (result.messages ?? []).map((item: any) => fromLegacyMessage(paneId, item, cliLabel)).filter(Boolean) as ChatMessage[], transcript: "none" };
}

const prefetching = new Map<string, ReturnType<typeof fetchHistory>>();

/** Ponteiro sobre a linha do agente: a conversa já está pronta quando o clique chega. */
export function prefetchChatHistory(paneId: string): void {
  if (historyCache.has(paneId) || prefetching.has(paneId) || !chatBridge()) return;
  const pending = fetchHistory(paneId, HISTORY_PAGE);
  prefetching.set(paneId, pending);
  void pending
    .then((result) => {
      if (result && !historyCache.has(paneId)) remember(paneId, { ...result, loading: false, error: null });
    })
    .catch(() => {})
    .finally(() => prefetching.delete(paneId));
}

const EMPTY_HISTORY: HistorySnapshot = { messages: [], transcript: "none", loading: true, error: null };
const NO_HISTORY: HistorySnapshot = { ...EMPTY_HISTORY, loading: false };

export function useChatHistory(paneId: string | null, workspace?: string, cliLabel?: string): ChatHistoryView {
  const [state, setState] = React.useState<{ paneId: string | null; view: HistorySnapshot }>(() => ({ paneId, view: (paneId && historyCache.get(paneId)) || EMPTY_HISTORY }));
  const [page, setPage] = React.useState({ paneId, limit: HISTORY_PAGE });
  const limit = page.paneId === paneId ? page.limit : HISTORY_PAGE;
  const runRef = React.useRef<(liveOnly?: boolean) => void>(() => {});
  const reload = React.useCallback(() => runRef.current(), []);

  React.useEffect(() => {
    if (!paneId) return;
    let cancelled = false;
    let running = false;
    let pending: "live" | "full" | undefined;
    const commit = (change: (current: HistorySnapshot) => HistorySnapshot) => {
      if (cancelled) return;
      const current = historyCache.get(paneId) ?? EMPTY_HISTORY;
      const next = change(current);
      if (next === current) return;
      if (!next.error) remember(paneId, next);
      setState({ paneId, view: next });
    };
    // Uma leitura por vez: avisos que chegam durante ela viram uma só leitura depois.
    const run = async (liveOnly = false) => {
      if (running) {
        if (!liveOnly || pending !== "full") pending = liveOnly ? "live" : "full";
        return;
      }
      running = true;
      try {
        const bridge = chatBridge();
        const current = historyCache.get(paneId);
        if (liveOnly && bridge && current && !current.loading) {
          const result = await bridge.history({ paneId, liveOnly: true }).catch(() => null);
          if (result?.ok && result.liveOnly) {
            commit(view => {
              const previousLive = view.messages.filter(message => message.streaming);
              const live = reconcileMessages(previousLive, result.messages);
              if (live === previousLive || (!live.length && !previousLive.length)) return view;
              const history = view.messages.filter(message => !message.streaming && message.status !== "queued");
              const queued = view.messages.filter(message => message.status === "queued");
              return { ...view, messages: [...history, ...live].sort((a, b) => a.createdAt - b.createdAt).concat(queued) };
            });
            return;
          }
        }
        const prefetched = limit === HISTORY_PAGE ? prefetching.get(paneId) : undefined;
        const read = () => fetchHistory(paneId, limit, workspace, cliLabel);
        const result = await (prefetched ? prefetched.catch(read) : read());
        commit((current) => (result ? { messages: reconcileMessages(current.messages, result.messages), transcript: result.transcript, loading: false, error: null } : { ...current, loading: false }));
      } catch (error) {
        commit((current) => ({ ...current, loading: false, error: error instanceof Error ? error.message : String(error) }));
      } finally {
        running = false;
        if (pending && !cancelled) {
          const next = pending;
          pending = undefined;
          void run(next === "live");
        }
      }
    };
    runRef.current = (liveOnly) => void run(liveOnly);
    void run();
    return () => {
      cancelled = true;
    };
  }, [paneId, workspace, limit, cliLabel]);

  React.useEffect(() => {
    if (!paneId) return;
    const bridge = chatBridge();
    const subscribe = bridge?.onUpdated ?? legacyConversation()?.onUpdated;
    if (typeof subscribe !== "function") return;
    return subscribe((updated: string, liveOnly?: boolean) => {
      if (updated === paneId) runRef.current(liveOnly);
    });
  }, [paneId, reload]);

  const view = !paneId ? NO_HISTORY : state.paneId === paneId ? state.view : historyCache.get(paneId) ?? EMPTY_HISTORY;
  const hasOlder = view.messages.length >= limit && limit < HISTORY_MAX;
  const loadOlder = React.useCallback(() => {
    if (hasOlder) setPage({ paneId, limit: Math.min(HISTORY_MAX, limit + HISTORY_STEP) });
  }, [hasOlder, paneId, limit]);
  return { ...view, reload, hasOlder, loadOlder };
}

// ── Estado dos agentes: uma fonte só para sidebar, cabeçalho, composer e painéis ──

interface ChatStatesState {
  states: Record<string, ChatAgentState>;
  started: boolean;
  put: (state: ChatAgentState) => void;
  setAll: (list: ChatAgentState[]) => void;
}

export const useChatStatesStore = create<ChatStatesState>((set) => ({
  states: {},
  started: false,
  put: (next) => set((current) => ({ states: { ...current.states, [next.paneId]: next } })),
  setAll: (list) => set({ states: Object.fromEntries(list.map((item) => [item.paneId, item])) }),
}));

let stopStates: (() => void) | null = null;

/** Liga a escuta da ponte uma vez por janela. */
function ensureStates(): void {
  const store = useChatStatesStore.getState();
  if (store.started) return;
  const bridge = chatBridge();
  if (!bridge) return;
  useChatStatesStore.setState({ started: true });
  void bridge
    .states()
    .then((list) => useChatStatesStore.getState().setAll(Array.isArray(list) ? list : []))
    .catch((error) => {
      if (isMissingHandler(error)) bridgeUnavailable = true;
    });
  stopStates = bridge.onState((next) => queueState(next)) ?? null;
}

/* Estados chegam a cada pedaço de resposta de cada agente. Com dezenas de
   agentes falando, um setState por evento redesenhava a sidebar inteira
   dezenas de vezes por segundo. Junta tudo que chegar em 150 ms num único
   setState; o último estado de cada pane vence. */
const STATE_FLUSH_MS = 150;
const pendingStates = new Map<string, ChatAgentState>();
let stateFlushTimer: ReturnType<typeof setTimeout> | null = null;

function queueState(next: ChatAgentState): void {
  pendingStates.set(next.paneId, next);
  if (stateFlushTimer) return;
  stateFlushTimer = setTimeout(flushStates, STATE_FLUSH_MS);
}

function flushStates(): void {
  stateFlushTimer = null;
  if (!pendingStates.size) return;
  const batch = [...pendingStates.values()];
  pendingStates.clear();
  useChatStatesStore.setState((current) => {
    const states = { ...current.states };
    for (const item of batch) states[item.paneId] = item;
    return { states };
  });
}

export function __stopChatStates(): void {
  stopStates?.();
  stopStates = null;
  if (stateFlushTimer) clearTimeout(stateFlushTimer);
  stateFlushTimer = null;
  pendingStates.clear();
}

/** Estado de todos os agentes, mapa por paneId. */
export function useChatStates(): Record<string, ChatAgentState> {
  React.useEffect(ensureStates, []);
  return useChatStatesStore((state) => state.states);
}

export function useChatState(paneId: string | null | undefined): ChatAgentState | undefined {
  React.useEffect(ensureStates, []);
  return useChatStatesStore((state) => (paneId ? state.states[paneId] : undefined));
}

// ── Estado único mostrado em toda a interface ─────────────────────────────────

export type AgentStatusKind = "starting" | "idle" | "working" | "waiting" | "login" | "exited" | "failed";

/**
 * O que o usuário vê sobre um agente, em todos os lugares. O estado do chat
 * (C1) vence o derivado do terminal: ele sabe quando o CLI está numa tela de
 * login ou de escolha, que o terminal sozinho lê como "trabalhando".
 */
export function agentStatus(pane: { status?: unknown; exitCode?: number | null } | null | undefined, state?: ChatAgentState): AgentStatusKind {
  const raw = typeof pane?.status === "string" ? pane.status : "";
  const failed = raw === "error" || raw === "failed" || (raw === "exited" && pane?.exitCode != null && pane.exitCode !== 0);
  if (state) {
    if (state.login) return "login";
    if (state.cliPrompt || state.approvals?.length || state.status === "waiting") return "waiting";
    if (state.status === "exited") return failed ? "failed" : "exited";
    if (state.status === "working") return "working";
    if (state.status === "starting") return "starting";
    return failed ? "failed" : "idle";
  }
  if (failed) return "failed";
  if (raw === "exited") return "exited";
  if (raw === "waiting" || raw === "needs_input" || raw === "awaiting_input" || (pane as any)?.live === "waiting") return "waiting";
  if (raw === "booting" || raw === "waking") return "starting";
  if ((pane as any)?.live === "thinking" || (pane as any)?.live === "running") return "working";
  return "idle";
}

/**
 * Um agente, uma linha: as conversas abertas do mesmo agente viram uma só, a
 * que está na tela ou a que mais precisa da pessoa. As outras ficam na lista
 * de conversas. O lugar é o da primeira, para nada pular.
 */
export function onePanePerAgent<T extends { id: string; status?: unknown; exitCode?: number | null; activitySince?: number }>(
  panes: T[],
  ownerOf: (pane: T) => { id: string; workspacePath?: string | null } | undefined,
  states: Record<string, ChatAgentState | undefined>,
  activePaneId: string | null,
): T[] {
  const groups = new Map<string, T[]>();
  for (const pane of panes) {
    const key = ownerOf(pane)?.id ?? `pane:${pane.id}`;
    groups.set(key, [...(groups.get(key) ?? []), pane]);
  }
  const weight = (pane: T) => {
    if (pane.id === activePaneId) return 0;
    const kind = agentStatus(pane, states[pane.id]);
    return kind === "waiting" || kind === "login" ? 1 : kind === "working" || kind === "starting" ? 2 : kind === "exited" ? 4 : 3;
  };
  const at = (pane: T) => states[pane.id]?.lastActivityAt ?? pane.activitySince ?? 0;
  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0];
    const best = [...group].sort((a, b) => weight(a) - weight(b) || at(b) - at(a))[0];
    const home = ownerOf(best)?.workspacePath;
    return home ? { ...best, workspacePath: home } : best;
  });
}

export function agentStatusLabel(kind: AgentStatusKind): string {
  return t(`agentState.${kind}`);
}

/** O agente está ocupado e a próxima mensagem vai para a fila. */
export function agentBusy(kind: AgentStatusKind): boolean {
  return kind === "working" || kind === "starting" || kind === "waiting" || kind === "login";
}

export interface SendOutcome {
  ok: boolean;
  queued: boolean;
  message?: ChatMessage;
  error?: string;
}

export async function sendChatMessage(paneId: string, text: string, workspace?: string, replyTo?: string): Promise<SendOutcome> {
  const bridge = chatBridge();
  if (bridge) {
    try {
      const result = await bridge.send({ paneId, text, replyTo });
      return { ok: result.ok, queued: Boolean(result.queued), ...(result.message ? { message: result.message } : {}), error: result.error };
    } catch (error) {
      if (!isMissingHandler(error)) return { ok: false, queued: false, error: error instanceof Error ? error.message : String(error) };
      bridgeUnavailable = true;
    }
  }
  const legacy = legacyConversation();
  if (!legacy) return { ok: false, queued: false, error: t("composer.bridgeMissing") };
  const result = await legacy.send({ toPane: paneId, content: text, parentId: replyTo, workspace });
  return { ok: Boolean(result?.ok), queued: false, error: result?.error };
}

export function cancelQueuedMessage(paneId: string, id: string): void {
  void chatBridge()?.cancelQueued({ paneId, id });
}

export function interruptAgent(paneId: string): void {
  void (chatBridge() as any)?.interrupt?.({ paneId });
}

/** "agora", "14:32" ou "12 de dez." — a hora curta da sidebar e da timeline. */
/* Criar um Intl.DateTimeFormat custa caro e a sidebar formata a hora de cada
   linha a cada renderização: um formatador por idioma e formato, reaproveitado. */
const timeFormats = new Map<string, Intl.DateTimeFormat>();
function timeFormat(tag: string, kind: "time" | "day"): Intl.DateTimeFormat {
  const key = `${tag}|${kind}`;
  let format = timeFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(tag, kind === "time" ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });
    timeFormats.set(key, format);
  }
  return format;
}

export function shortTime(at: number | undefined, now = Date.now(), locale?: string): string {
  if (!at) return "";
  const diff = now - at;
  if (diff < 60_000) return t("sidebar.time.now");
  const date = new Date(at);
  const today = new Date(now);
  const tag = locale ?? getLocale();
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return timeFormat(tag, sameDay ? "time" : "day").format(date);
}
