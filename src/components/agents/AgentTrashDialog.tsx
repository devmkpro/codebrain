import React from "react";
import { Folder, MessageSquare, RotateCcw, Trash2, X } from "lucide-react";
import { useFormat, useT } from "../../i18n";
import { useResource } from "../../pages/parts";
import { useAgentsStore } from "../../stores/agents-store";
import type { AgentTrashEntry } from "../../types/agents";
import { pathBasename } from "../panes/pane-identity";
import { AgentAvatar, Button, ConfirmDialog, Dialog } from "../ui/ob";
import { useAgentsUi } from "./use-agents";
import "./agent-trash.css";

const DAY = 86_400_000;
const RETENTION_DAYS = 7;

/** Lixeira: agentes e conversas apagados, com o prazo de cada um à vista. */
export function AgentTrashDialog() {
  const open = useAgentsUi((state) => state.trashOpen);
  const setOpen = useAgentsUi((state) => state.setTrashOpen);
  const close = React.useCallback(() => setOpen(false), [setOpen]);
  const title = React.useId();
  const description = React.useId();

  return (
    <Dialog open={open} onClose={close} labelledBy={title} describedBy={description} className="cb-trash">
      {open && <TrashContents titleId={title} descriptionId={description} onClose={close} />}
    </Dialog>
  );
}

function TrashContents({ titleId, descriptionId, onClose }: { titleId: string; descriptionId: string; onClose: () => void }) {
  const t = useT();
  const listTrash = useAgentsStore((state) => state.listTrash);
  const { data, loading, error, reload, setData } = useResource(listTrash, [listTrash], []);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [purging, setPurging] = React.useState<{ item?: AgentTrashEntry } | null>(null);

  const nameOf = (item: AgentTrashEntry) => item.name || t("agents.trash.untitled");

  const restore = async (item: AgentTrashEntry) => {
    if (busy) return;
    setBusy(item.id);
    setFailure(null);
    setDone(null);
    const store = useAgentsStore.getState();
    const result = item.conversationOf ? await store.restoreConversation(item.conversationOf.agentId, item.id) : await store.restore(item.id);
    if (result.ok) {
      const ui = useAgentsUi.getState();
      if (ui.pendingUndo?.agent.id === item.id || ui.pendingConversation?.paneId === item.id) ui.dismissUndo();
      setDone(item.conversationOf ? t("agents.trash.restoredConversation", { title: nameOf(item), name: item.conversationOf.agentName }) : t("agents.trash.restored", { name: item.name }));
      // Um agente que volta traz junto as conversas que ele tinha apagado.
      if (item.conversationOf) setData(data.filter((entry) => entry.id !== item.id));
      else await reload();
    } else {
      setFailure(t(item.conversationOf ? "agents.trash.restoreConversationFailed" : "agents.trash.restoreFailed"));
      await reload();
    }
    setBusy(null);
  };

  const purge = async () => {
    const target = purging?.item;
    setFailure(null);
    setDone(null);
    const result = await useAgentsStore.getState().purge((target ? [target] : data).map((item) => item.id));
    if (result.ok) useAgentsUi.getState().dismissUndo();
    else setFailure(t("agents.trash.purgeFailed"));
    setPurging(null);
    await reload();
  };

  const groups = [
    { id: "agents", label: t("agents.trash.agents"), items: data.filter((item) => !item.conversationOf) },
    { id: "conversations", label: t("agents.trash.conversations"), items: data.filter((item) => item.conversationOf) },
  ].filter((group) => group.items.length > 0);

  return (
    <>
      <header className="cb-trash-head">
        <div>
          <h2 id={titleId}>{t("agents.trash.title")}</h2>
          <p id={descriptionId}>{t("agents.trash.retention")}</p>
        </div>
        {data.length > 0 && <Button variant="ghost" size="sm" disabled={busy !== null || loading} onClick={() => setPurging({})}><Trash2 aria-hidden />{t("agents.trash.emptyAll")}</Button>}
        <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={onClose}><X aria-hidden /></Button>
      </header>
      {done && <p className="cb-trash-note" role="status">{done}</p>}
      {failure && <p className="cb-trash-note" data-tone="error" role="alert">{failure}</p>}
      <div className="cb-trash-body" aria-busy={loading}>
        {error && (
          <div className="cb-trash-empty" role="alert">
            <p>{t("agents.trash.loadFailed")}</p>
            <Button variant="outline" size="sm" onClick={() => void reload()}>{t("pages.retry")}</Button>
          </div>
        )}
        {loading && data.length === 0 && <p className="cb-trash-empty" role="status">{t("common.loading")}</p>}
        {!loading && !error && data.length === 0 && (
          <div className="cb-trash-empty">
            <span className="cb-trash-nap" aria-hidden><AgentAvatar seed="codebrain-trash" color="cyan" mood="asleep" motion="idle" size={124} /><i /><i /><i /></span>
            <strong>{t("agents.trash.empty")}</strong>
            <p>{t("agents.trash.emptyHint")}</p>
          </div>
        )}
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`${titleId}-${group.id}`}>
            <h3 id={`${titleId}-${group.id}`}>{group.label}<span>{group.items.length}</span></h3>
            <ul>
              {group.items.map((item) => (
                <TrashRow key={item.id} item={item} name={nameOf(item)} restoring={busy === item.id} disabled={busy !== null || loading} onRestore={() => void restore(item)} onPurge={() => setPurging({ item })} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <ConfirmDialog
        open={purging !== null}
        title={purging?.item ? t("agents.trash.purgeTitle", { name: nameOf(purging.item) }) : t("agents.trash.emptyTitle")}
        description={purging?.item ? t("agents.trash.purgeText") : t("agents.trash.emptyText", { count: data.length })}
        confirmLabel={t(purging?.item ? "agents.trash.purge" : "agents.trash.emptyAll")}
        onCancel={() => setPurging(null)}
        onConfirm={purge}
      />
    </>
  );
}

function TrashRow({ item, name, restoring, disabled, onRestore, onPurge }: { item: AgentTrashEntry; name: string; restoring: boolean; disabled: boolean; onRestore: () => void; onPurge: () => void }) {
  const t = useT();
  const format = useFormat();
  const left = Math.max(1, Math.ceil((item.expiresAt - Date.now()) / DAY));
  const detail = item.conversationOf
    ? t("agents.trash.from", { name: item.conversationOf.agentName })
    : item.title || (item.conversationCount ? t("agents.trash.withConversations", { count: item.conversationCount }) : "");
  return (
    <li className="cb-trash-row">
      <span className="cb-trash-face" data-conversation={item.conversationOf ? "" : undefined}>
        <AgentAvatar seed={item.avatar?.seed ?? item.id} color={item.avatar?.color ?? null} mood="asleep" motion="hover" size={item.conversationOf ? 34 : 46} />
        {item.conversationOf && <MessageSquare aria-hidden />}
      </span>
      <span className="cb-trash-copy">
        <strong title={name}>{name}</strong>
        <span>
          {detail && <span>{detail}</span>}
          {item.workspacePath && <span title={item.workspacePath}><Folder aria-hidden />{pathBasename(item.workspacePath)}</span>}
        </span>
      </span>
      <time dateTime={new Date(item.expiresAt).toISOString()} title={t("agents.trash.expires", { date: format.dateTime(item.expiresAt) })} data-soon={left <= 2 || undefined}>
        {t("agents.trash.daysLeft", { count: left })}
        <i aria-hidden><i style={{ transform: `scaleX(${Math.min(1, left / RETENTION_DAYS)})` }} /></i>
      </time>
      <span className="cb-trash-actions">
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onRestore} aria-label={t("agents.trash.restoreNamed", { name })}>
          <RotateCcw aria-hidden />{t(restoring ? "agents.trash.restoring" : "agents.trash.restore")}
        </Button>
        <Button variant="ghost" size="icon-sm" className="cb-trash-purge" disabled={disabled} onClick={onPurge} aria-label={t("agents.trash.purgeNamed", { name })} title={t("agents.trash.purge")}><Trash2 aria-hidden /></Button>
      </span>
    </li>
  );
}
