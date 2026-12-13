import React from "react";
import { Select } from "../../components/ui/ob/Select";
import { useAgentsStore } from "../../stores/agents-store";
import { TASK_BRIEF_LIMIT, TASK_TITLE_LIMIT, type StartLocalTaskResult } from "../../types/local-task";
import { ErrorLine, GoAgentsButton, useText } from "../parts";

type StartError = Extract<StartLocalTaskResult, { ok: false }>["error"];

function projectKey(workspace: string) {
  const windows = /^[a-z]:[\\/]|^[\\]{2}/i.test(workspace);
  return windows ? workspace.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : workspace.replace(/\/+$/, "");
}

export function TaskStartForm({ workspace, onStarted }: { workspace: string; onStarted: (id: string) => void }) {
  const { t } = useText();
  const { agents, loaded, load } = useAgentsStore();
  const [title, setTitle] = React.useState("");
  const [brief, setBrief] = React.useState("");
  const [agentId, setAgentId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<StartError | null>(null);
  const eligible = agents.filter((agent) => agent.workspacePath && agent.cli !== "shell" && projectKey(agent.workspacePath) === projectKey(workspace));
  const agent = eligible.find((item) => item.id === agentId) ?? eligible[0];
  React.useEffect(() => { if (!loaded) void load(); }, [loaded, load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !agent || !title.trim() || !brief.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await window.codeBrainApp?.tasks?.start?.({ workspace, agentId: agent.id, title: title.trim(), brief: brief.trim() });
      if (result?.ok) onStarted(result.taskId);
      else setError(result?.ok === false ? result.error : "start");
    } catch { setError("start"); }
    finally { setBusy(false); }
  }

  if (!loaded) return <p className="ob-state">{t("pages.loading")}</p>;
  if (!eligible.length) return <div className="ob-detail"><p>{t("tasks.start.noAgents")}</p><GoAgentsButton /></div>;

  return (
    <form className="ob-detail" onSubmit={(event) => void submit(event)}>
      <label className="ob-field">
        <span className="ui-label">{t("tasks.start.agent")}</span>
        <Select aria-label={t("tasks.start.agent")} value={agent?.id ?? ""} onChange={setAgentId} options={eligible.map(({ id, name }) => ({ value: id, label: name }))} />
      </label>
      <label className="ob-field">
        <span className="ui-label">{t("tasks.start.title")}</span>
        <input className="ui-input" value={title} maxLength={TASK_TITLE_LIMIT} required onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="ob-field">
        <span className="ui-label">{t("tasks.start.brief")}</span>
        <textarea className="ui-input" value={brief} maxLength={TASK_BRIEF_LIMIT} required rows={5} onChange={(event) => setBrief(event.target.value)} />
      </label>
      {error && <ErrorLine message={t(`tasks.start.error.${error}`)} />}
      <div className="ob-detail-actions">
        <button type="submit" className="ui-button ui-button-variant-default" disabled={busy || !title.trim() || !brief.trim()}>{t(busy ? "tasks.start.pending" : "tasks.start.submit")}</button>
      </div>
    </form>
  );
}
