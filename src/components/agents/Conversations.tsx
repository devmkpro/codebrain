import React from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Pencil, Plus, Trash2, X } from "lucide-react";
import { useT } from "../../i18n";
import { notify } from "../../lib/notify";
import { agentsBridge, useAgentsStore } from "../../stores/agents-store";
import { usePanesStore } from "../../stores/panes-store";
import { AGENT_LIMITS, type Agent, type AgentConversation } from "../../types/agents";
import { agentStatus, agentStatusLabel, chatBridge, chatDrafts, shortTime, topicTitle, useChatStatesStore } from "../chat/chat-data";
import { ConfirmDialog } from "../ui/ob/ConfirmDialog";
import { openAgent } from "./agent-launch";
import { useAgentsUi } from "./use-agents";
import "./conversations.css";

/* Conversas de um agente: uma lista só, usada na barra lateral e no topo do
   chat. Trocar, renomear e apagar ficam na própria linha da conversa. */

type PaneLike = { id: string; agentId?: string; workspacePath?: string; cwd?: string; status?: string; activitySince?: number };

/** Salvas mais as abertas que o main ainda não registrou, da mais nova para a mais antiga. */
export function conversationsOf(agent: Agent, panes: readonly PaneLike[]): AgentConversation[] {
  const saved = agent.conversations ?? [];
  const known = new Set([...saved, ...(agent.removedConversations ?? [])].map((item) => item.paneId));
  const extra = panes
    .filter((pane) => !known.has(pane.id) && (pane.agentId === agent.id || agent.paneIds?.includes(pane.id)))
    .map((pane) => ({ paneId: pane.id, workspacePath: pane.workspacePath ?? pane.cwd ?? null, createdAt: pane.activitySince ?? Date.now() }));
  return [...extra, ...saved];
}

const titled = new Set<string>();

/** Dá nome às conversas que ainda não têm, pelo primeiro pedido. Uma vez por conversa. */
function useConversationTitles(agent: Agent, conversations: AgentConversation[]): void {
  const missing = conversations.filter((item) => !item.title && !titled.has(item.paneId)).map((item) => item.paneId).join("\n");
  const agentId = agent.id;
  const replies = useChatStatesStore((store) => conversations.reduce((sum, item) => sum + (store.states[item.paneId]?.lastReplyAt ?? 0), 0));
  React.useEffect(() => {
    const bridge = chatBridge();
    if (!missing || !bridge || !agentsBridge()?.renameConversation) return;
    let cancelled = false;
    void (async () => {
      for (const paneId of missing.split("\n")) {
        if (cancelled || titled.has(paneId)) continue;
        const reply = await bridge.history({ paneId, limit: 60 }).catch(() => null);
        const title = topicTitle(reply?.messages ?? []);
        if (!title || cancelled) continue;
        titled.add(paneId);
        const current = useAgentsStore.getState().agents.find((item) => item.id === agentId)?.conversations?.find((item) => item.paneId === paneId);
        if (current && !current.title) await useAgentsStore.getState().renameConversation(agentId, paneId, title);
      }
    })();
    return () => { cancelled = true; };
  }, [agentId, missing, replies]);
}

/** Vai para a lixeira, fecha a sessão e, se era a da tela, abre outra do mesmo agente. */
export async function deleteConversation(agent: Agent, conversation: AgentConversation, label: string): Promise<{ ok: boolean; error?: string }> {
  const { paneId } = conversation;
  const panes = usePanesStore.getState() as any;
  const wasActive = panes.activePaneId === paneId;
  let current = agent;
  if (agent.conversations?.some((item) => item.paneId === paneId)) {
    const result = await useAgentsStore.getState().removeConversation(agent.id, paneId);
    if (!result.ok) return { ok: false, error: result.error };
    current = result.agent ?? agent;
    useAgentsUi.getState().offerConversationUndo({ agentId: agent.id, agentName: agent.name, paneId, title: label });
  }
  if (panes.panes.some((pane: PaneLike) => pane.id === paneId)) {
    void window.codeBrainApp?.pty?.kill?.(paneId);
    panes.removePane(paneId);
  }
  chatDrafts.delete(paneId);
  if (wasActive) {
    const left = (usePanesStore.getState() as any).panes as PaneLike[];
    const next = conversationsOf({ ...current, paneIds: (current.paneIds ?? []).filter((id) => id !== paneId) }, left)[0];
    await openAgent(current, next ? { paneId: next.paneId, showWhileOpening: true } : { newTopic: true });
  }
  return { ok: true };
}

const VISIBLE = 5;

export function ConversationList({ agent, activePaneId, onOpened, showNew = true, limit = VISIBLE }: {
  agent: Agent;
  activePaneId: string | null;
  onOpened?: () => void;
  showNew?: boolean;
  limit?: number;
}) {
  const t = useT();
  const panes = usePanesStore((state: any) => state.panes) as PaneLike[];
  const states = useChatStatesStore((store) => store.states);
  const conversations = conversationsOf(agent, panes);
  const [all, setAll] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState<{ conversation: AgentConversation; label: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  useConversationTitles(agent, conversations);

  const run = async (action: () => Promise<{ ok: boolean; error?: string }>) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) notify(t("agents.conversations.failed"), result.error, "error");
    } catch {
      notify(t("agents.conversations.failed"), undefined, "error");
    } finally { setBusy(false); }
  };

  const activeIndex = conversations.findIndex((item) => item.paneId === activePaneId);
  const shown = all || conversations.length <= limit + 1 ? conversations : conversations.filter((_, index) => index < limit || index === activeIndex);

  return (
    <>
      <ul className="cb-threads" aria-label={t("agents.conversations.listOf", { name: agent.name })}>
        {shown.map((conversation) => {
          const { paneId } = conversation;
          const label = conversation.title || t("chat.header.topicNumber", { number: conversations.length - conversations.indexOf(conversation) });
          const status = agentStatus(null, states[paneId]);
          const live = status !== "idle" && status !== "exited" ? status : undefined;
          const draft = paneId !== activePaneId && Boolean(chatDrafts.get(paneId)?.trim());
          const detail = live ? agentStatusLabel(status) : draft ? t("chat.header.topicDraft") : shortTime(states[paneId]?.lastActivityAt ?? conversation.createdAt);
          if (editing === paneId) return (
            <li key={paneId} className="cb-thread">
              <ThreadNameInput
                value={conversation.title ?? ""}
                placeholder={label}
                label={t("agents.conversations.rename", { title: label })}
                onCancel={() => setEditing(null)}
                onSave={(title) => {
                  setEditing(null);
                  if (title !== (conversation.title ?? "")) void run(() => useAgentsStore.getState().renameConversation(agent.id, paneId, title));
                }}
              />
            </li>
          );
          const remove = () => live
            ? setConfirming({ conversation, label })
            : void run(() => deleteConversation(agent, conversation, label));
          const saved = agent.conversations?.includes(conversation) ?? false;
          return (
            <li key={paneId} className="cb-thread" data-active={paneId === activePaneId || undefined} data-status={live}>
              <button
                type="button"
                className="cb-thread-open"
                aria-current={paneId === activePaneId ? "true" : undefined}
                aria-label={`${label}. ${detail}`}
                title={label}
                disabled={busy}
                onDoubleClick={() => { if (saved) setEditing(paneId); }}
                onKeyDown={(event) => {
                  if (event.key === "Delete") { event.preventDefault(); remove(); }
                  if (event.key === "F2" && saved) { event.preventDefault(); setEditing(paneId); }
                }}
                onClick={() => {
                  if (paneId === activePaneId) return onOpened?.();
                  void run(async () => {
                    const result = await openAgent(agent, { paneId, showWhileOpening: true });
                    if (result.ok) onOpened?.();
                    return result;
                  });
                }}
              >
                <i className="cb-thread-dot" aria-hidden />
                <span className="cb-thread-title" dir="auto">{label}</span>
                <span className="cb-thread-detail">{detail}</span>
              </button>
              <span className="cb-thread-actions">
                <button type="button" aria-label={t("agents.conversations.rename", { title: label })} title={t("agents.conversations.renameHint")} disabled={busy || !saved} onClick={() => setEditing(paneId)}><Pencil aria-hidden /></button>
                <button type="button" data-danger="" aria-label={t("agents.conversations.delete", { title: label })} title={t("agents.conversations.deleteHint")} disabled={busy} onClick={remove}><Trash2 aria-hidden /></button>
              </span>
            </li>
          );
        })}
        {shown.length < conversations.length && <li><button type="button" className="cb-thread-more" onClick={() => setAll(true)}>{t("agents.conversations.more", { count: conversations.length - shown.length })}</button></li>}
        {showNew && <li><button type="button" className="cb-thread-more" disabled={busy} onClick={() => void run(async () => {
          const result = await openAgent(agent, { newTopic: true });
          if (result.ok) onOpened?.();
          return result;
        })}><Plus aria-hidden />{t("agents.conversations.new")}</button></li>}
      </ul>
      <ConfirmDialog
        open={confirming !== null}
        title={t("agents.conversations.confirmTitle")}
        description={t("agents.conversations.confirmText", { title: confirming?.label ?? "", name: agent.name })}
        confirmLabel={t("agents.conversations.confirmAction")}
        onCancel={() => setConfirming(null)}
        onConfirm={async () => {
          const target = confirming;
          if (!target) return;
          await run(() => deleteConversation(agent, target.conversation, target.label));
          setConfirming(null);
        }}
      />
    </>
  );
}

function ThreadNameInput({ value, placeholder, label, onSave, onCancel }: { value: string; placeholder: string; label: string; onSave: (value: string) => void; onCancel: () => void }) {
  const t = useT();
  const [text, setText] = React.useState(value);
  const ref = React.useRef<HTMLInputElement>(null);
  const done = React.useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(text.trim());
    else onCancel();
  };
  React.useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <span className="cb-thread-edit">
      <input ref={ref} value={text} maxLength={AGENT_LIMITS.conversationTitle} placeholder={placeholder} aria-label={label}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") { event.preventDefault(); finish(true); }
          if (event.key === "Escape") { event.preventDefault(); event.nativeEvent.stopImmediatePropagation(); finish(false); }
        }} />
      <button type="button" aria-label={t("common.save")} onMouseDown={(event) => event.preventDefault()} onClick={() => finish(true)}><Check aria-hidden /></button>
      <button type="button" aria-label={t("common.cancel")} onMouseDown={(event) => event.preventDefault()} onClick={() => finish(false)}><X aria-hidden /></button>
    </span>
  );
}

/** Topo do chat: mostra a conversa aberta e abre a lista para trocar, renomear ou apagar. */
export function ConversationPicker({ agent, paneId, disabled }: { agent: Agent; paneId: string; disabled?: boolean }) {
  const t = useT();
  const panes = usePanesStore((state: any) => state.panes) as PaneLike[];
  const conversations = conversationsOf(agent, panes);
  const index = conversations.findIndex((item) => item.paneId === paneId);
  const label = conversations[index]?.title || t("chat.header.topicNumber", { number: index < 0 ? conversations.length : conversations.length - index });
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const open = rect !== null;
  const close = React.useCallback(() => setRect(null), []);
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target) && !target.closest?.(".ui-dialog-overlay")) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("[role='alertdialog']")) return;
      close();
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    panel.current?.querySelector<HTMLElement>("[aria-current='true']")?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
    };
  }, [open, close]);
  return (
    <>
      <button ref={trigger} type="button" className="cb-conversation-picker no-drag" aria-haspopup="dialog" aria-expanded={open} aria-label={`${t("chat.header.topics")}: ${label}`} title={label} disabled={disabled}
        onClick={() => setRect(open ? null : trigger.current!.getBoundingClientRect())}>
        <span dir="auto">{label}</span>
        {conversations.length > 1 && <b>{conversations.length}</b>}
        <ChevronDown aria-hidden />
      </button>
      {rect && createPortal(
        <div ref={panel} role="dialog" aria-label={t("chat.header.topics")} className="cb-conversation-panel" style={{ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 348)) }}>
          <header>{t("agents.conversations.listOf", { name: agent.name })}</header>
          <ConversationList agent={agent} activePaneId={paneId} onOpened={close} limit={50} />
        </div>, document.body)}
    </>
  );
}
