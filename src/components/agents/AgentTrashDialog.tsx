import React from "react";
import { RotateCcw, X } from "lucide-react";
import { useFormat, useT } from "../../i18n";
import { useResource } from "../../pages/parts";
import { useAgentsStore } from "../../stores/agents-store";
import type { AgentTrashEntry } from "../../types/agents";
import { pathBasename } from "../panes/pane-identity";
import { Button, Dialog } from "../ui/ob";
import { useAgentsUi } from "./use-agents";
import "./agents.css";

export function AgentTrashDialog() {
  const t = useT();
  const open = useAgentsUi((state) => state.trashOpen);
  const setOpen = useAgentsUi((state) => state.setTrashOpen);
  const close = React.useCallback(() => setOpen(false), [setOpen]);
  const title = React.useId();
  const description = React.useId();

  return (
    <Dialog open={open} onClose={close} labelledBy={title} describedBy={description} className="cb-agent-trash">
      <header className="cb-agent-trash-header">
        <h2 id={title}>{t("agents.trash.title")}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={close}>
          <X aria-hidden />
        </Button>
      </header>
      <p id={description}>{t("agents.trash.retention")}</p>
      {open && <AgentTrashContents />}
    </Dialog>
  );
}

function AgentTrashContents() {
  const t = useT();
  const format = useFormat();
  const listTrash = useAgentsStore((state) => state.listTrash);
  const restore = useAgentsStore((state) => state.restore);
  const { data, loading, error, reload, setData } = useResource(listTrash, [listTrash], []);
  const [restoring, setRestoring] = React.useState<string | null>(null);
  const [restoreError, setRestoreError] = React.useState(false);
  const [restoredName, setRestoredName] = React.useState<string | null>(null);

  const restoreAgent = async (item: AgentTrashEntry) => {
    if (restoring) return;
    setRestoring(item.id);
    setRestoreError(false);
    setRestoredName(null);
    const result = await restore(item.id);
    if (result.ok) {
      setData(data.filter((entry) => entry.id !== item.id));
      setRestoredName(item.name);
      if (useAgentsUi.getState().pendingUndo?.agent.id === item.id) useAgentsUi.getState().dismissUndo();
    } else {
      setRestoreError(true);
      await reload();
    }
    setRestoring(null);
  };

  return (
    <>
      {restoredName && <p role="status">{t("agents.trash.restored", { name: restoredName })}</p>}
      {restoreError && <p role="alert">{t("agents.trash.restoreFailed")}</p>}
      {error && <div role="alert">
        <p>{t("agents.trash.loadFailed")}</p>
        <Button variant="outline" size="sm" onClick={() => void reload()}>{t("pages.retry")}</Button>
      </div>}
      {loading && data.length === 0 && <p role="status">{t("common.loading")}</p>}
      {!loading && !error && data.length === 0 && <p>{t("agents.trash.empty")}</p>}
      {data.length > 0 && <ul className="cb-agent-trash-list" aria-busy={loading}>
        {data.map((item) => (
          <li key={item.id} className="cb-agent-trash-row">
            <div>
              <strong>{item.name}</strong>
              {item.workspacePath && <span title={item.workspacePath}>{pathBasename(item.workspacePath)}</span>}
              <time dateTime={new Date(item.expiresAt).toISOString()}>{t("agents.trash.expires", { date: format.dateTime(item.expiresAt) })}</time>
            </div>
            <Button variant="outline" size="sm" disabled={restoring !== null || loading} onClick={() => void restoreAgent(item)} aria-label={t("agents.trash.restoreNamed", { name: item.name })}>
              <RotateCcw aria-hidden />
              {t(restoring === item.id ? "agents.trash.restoring" : "agents.trash.restore")}
            </Button>
          </li>
        ))}
      </ul>}
    </>
  );
}
