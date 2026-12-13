import React from "react";
import { resumeIdentity, resumeSavedPane, type ResumePane } from "../../lib/native-resume";
import { usePanesStore } from "../../stores/panes-store";
import { NativeResumeForm } from "./NativeResumeForm";
import { useT } from "../../i18n";

export function NativeConversations({ workspacePath, addPane, onResumed }: {
  workspacePath: string; addPane: (pane: any) => void; onResumed: (paneId: string) => void;
}) {
  const t = useT();
  const [panes, setPanes] = React.useState<(ResumePane & { savedAt: number })[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [loadFailed, setLoadFailed] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPanes([]);
    setError("");
    setLoadFailed(false);
    window.codeBrainApp.session.loadAll(workspacePath).then(rows => {
      if (!cancelled) setPanes(rows.flatMap(row => row.panes.map(pane => ({ ...pane, savedAt: row.savedAt }))));
    }).catch(() => { if (!cancelled) { setLoadFailed(true); setError(t("history.loadError")); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspacePath, t]);
  return <div className="cb-native-conversations">
    <div><h3>{t("history.projectTitle")}</h3><p>{t("history.projectDescription")}</p></div>
    {loading ? <p role="status">{t("history.loadingConversations")}</p> : loadFailed ? null : panes.length === 0 ? <p>{t("history.noConversations")}</p> : <ul className="cb-native-list" aria-label={t("history.savedConversations")}>
      {panes.map(pane => <li key={`${pane.id}:${pane.savedAt}`}>
        <button type="button" disabled={busy || pane.session?.confidence !== "high"} className="ui-button ui-button-variant-ghost cb-native-row" title={pane.session?.confidence === "high" ? t("history.openConversation") : t("history.resumeUnavailable")} onClick={async () => {
          setBusy(true); setError("");
          try {
            const identity = resumeIdentity(pane);
            const store = usePanesStore.getState() as { panes: any[]; setActive: (id: string) => void };
            const existing = identity && store.panes.find(item => item.status !== "exited" && item.status !== "error" && resumeIdentity(item) === identity);
            if (existing) { store.setActive(existing.id); onResumed(existing.id); }
            else { const result = await resumeSavedPane(pane, workspacePath, addPane); onResumed(result.paneId); }
          } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
          finally { setBusy(false); }
        }}>
          <span><strong>{pane.agent}</strong><small>{pane.accountLabel ?? t("history.defaultProfile")} {pane.model ? `· ${pane.model}` : ""} · {new Date(pane.savedAt).toLocaleString()}</small></span>
        </button>
      </li>)}
    </ul>}
    {error && <p role="alert" className="text-xs text-cb-danger">{error}</p>}
    <NativeResumeForm workspacePath={workspacePath} addPane={addPane} onResumed={onResumed} />
  </div>;
}
