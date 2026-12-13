import React from "react";
import { Download, History, Trash2, X } from "lucide-react";
import { useT } from "../../i18n";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useSessionHistoryStore } from "../../stores/session-history-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { Button, ConfirmDialog } from "../ui/ob";
import { NativeConversations } from "./NativeConversations";
import { ImportedHistory } from "./ImportedHistory";
import { navigateToPane } from "../shell/shell-navigation";
import "./session-history.css";

/** Conversas anteriores do projeto e arquivos de sessões antigas. */
export function SessionHistoryPanel() {
  const t = useT();
  const visible = useSessionHistoryStore((s) => s.visible);
  const sessions = useSessionHistoryStore((s) => s.sessions);
  const loading = useSessionHistoryStore((s) => s.loading);
  const toggle = useSessionHistoryStore((s) => s.toggle);
  const deleteOne = useSessionHistoryStore((s) => s.deleteOne);
  const tabs = useNavStore((s: any) => s.tabs) as { workspacePath: string }[];
  const index = useNavStore((s: any) => s.activeTabIndex) as number;
  const fallback = useWorkspaceStore((s: any) => s.path) as string | null;
  const workspace = tabs[index]?.workspacePath ?? fallback;
  const addPane = usePanesStore((s: any) => s.addPane);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const [error, setError] = React.useState(false);
  if (!visible) return null;
  return <>
    <div className="side-panel-scrim cb-history-scrim" aria-hidden onClick={toggle} />
    <aside className="browser-panel cb-history-panel" aria-label={t("history.title")} data-shown="">
      <header className="file-preview-header side-panel-pane-header">
        <History className="browser-toolbar-icon" aria-hidden />
        <h2>{t("history.title")}</h2>
        <button type="button" className="browser-toolbar-button" aria-label={t("history.close")} onClick={toggle}><X className="browser-toolbar-icon" aria-hidden /></button>
      </header>
      <div className="cb-history-body">
        {workspace ? <NativeConversations workspacePath={workspace} addPane={addPane} onResumed={navigateToPane} /> : <p className="cb-history-empty">{t("history.chooseProject")}</p>}
        <ImportedHistory />
        <section className="cb-history-archive" aria-label={t("history.archive")}>
          <div className="cb-history-archive-header"><h3>{t("history.archive")}</h3>
            <Button variant="ghost" size="sm" onClick={async () => { try { setError(false); await window.codeBrainApp.session.export({ format: "markdown", includeAll: true }); } catch { setError(true); } }}><Download aria-hidden />{t("history.export")}</Button>
          </div>
          {error && <p role="alert">{t("history.exportError")}</p>}
          {loading ? <p role="status">{t("history.loading")}</p> : sessions.length === 0 ? <p>{t("history.empty")}</p> : <ul className="cb-history-list">{sessions.map((session) => <li key={session.id}>
            <span>{session.label || session.agent || t("history.session")} {(session.ended_at || session.savedAt) ? <small>{new Date(session.ended_at || session.savedAt).toLocaleDateString()}</small> : null}</span>
            <button type="button" className="browser-toolbar-button" aria-label={t("history.delete")} onClick={() => setDeleting(session.id)}><Trash2 className="browser-toolbar-icon" aria-hidden /></button>
          </li>)}</ul>}
        </section>
      </div>
    </aside>
    <ConfirmDialog open={deleting !== null} title={t("history.deleteTitle")} description={t("history.deleteDescription")} confirmLabel={t("history.delete")} onCancel={() => setDeleting(null)} onConfirm={async () => { if (deleting) await deleteOne(deleting); setDeleting(null); }} />
  </>;
}
