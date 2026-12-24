import React from "react";
import { useT } from "../../i18n";
import { ProjectPicker } from "../projects";
import { Button } from "../ui/ob";
import { useTeamsStore } from "../../stores/teams-store";
import { useAgentsStore } from "../../stores/agents-store";

export function TeamTransfer({ mode, sectionId, onClose }: { mode: "copy" | "import" | "export"; sectionId: string; onClose: () => void }) {
  const t = useT();
  const [workspace, setWorkspace] = React.useState("");
  const [picker, setPicker] = React.useState(false);
  const projectButton = React.useRef<HTMLButtonElement>(null);
  const restoreProjectFocus = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!picker && restoreProjectFocus.current) {
      restoreProjectFocus.current = false;
      projectButton.current?.focus();
    }
  }, [picker]);
  const [text, setText] = React.useState("");
  const [filename, setFilename] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [folders, setFolders] = React.useState<string[] | null>(null);
  const layout = useTeamsStore((state) => state.layout);
  const agents = useAgentsStore((state) => state.agents);
  const members = React.useMemo(() => {
    if (!layout) return [];
    const sectionIds = new Set([sectionId]);
    let previousSize = 0;
    while (previousSize !== sectionIds.size) {
      previousSize = sectionIds.size;
      for (const section of layout.sections) if (section.parentId && sectionIds.has(section.parentId)) sectionIds.add(section.id);
    }
    return agents.map((agent) => agent.id).filter((id) => sectionIds.has(layout.agentAssignments[id]));
  }, [layout, agents, sectionId]);
  const [selected, setSelected] = React.useState<string[] | null>(null);
  const chosen = selected === null ? members : selected.filter((id) => members.includes(id));
  const fileGeneration = React.useRef(0);
  const execute = async () => {
    setBusy(true); setError("");
    try {
      if (mode === "export") {
        const result = await window.codeBrainApp.teams.export({ sectionId });
        if (!result.ok || !result.text) throw new Error(result.error || t("sidebar.team.transferError"));
        const url = URL.createObjectURL(new Blob([result.text], { type: "application/json" }));
        const link = document.createElement("a"); link.href = url; link.download = "time.codebrain-team.json"; link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        onClose(); return;
      }
      const result = mode === "copy" ? await window.codeBrainApp.teams.copy({ sectionId, workspacePath: workspace, ...(chosen.length ? { agentIds: chosen } : {}) }) : await window.codeBrainApp.teams.import({ text, workspacePath: workspace });
      if (!result.ok) throw new Error(result.error || t("sidebar.team.transferError"));
      if (result.layout) useTeamsStore.setState({ layout: result.layout, loaded: true });
      setFolders(result.externalFolders ?? []);
      void useAgentsStore.getState().load();
    } catch (err) { setError(err instanceof Error ? err.message : t("sidebar.team.transferError")); }
    finally { setBusy(false); }
  };
  // No documento: depois de um erro o botão desabilitado perde o foco, e o Escape não chegaria ao diálogo.
  React.useEffect(() => {
    if (picker || busy) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [picker, busy, onClose]);
  const title = t(`sidebar.team.transfer.${mode}`);
  return <>
    <div className="cb-team-dialog-overlay" hidden={picker}>
    <div role="dialog" aria-modal="true" aria-label={title} className="cb-team-dialog">
      <h2>{title}</h2>
      {folders !== null ? <><p>{t("sidebar.team.transferDone")}</p>{folders.length > 0 && <><p>{t("sidebar.team.externalFolders")}</p><ul>{folders.map((folder) => <li key={folder}>{folder}</li>)}</ul></>}<footer className="cb-team-dialog-actions"><Button type="button" onClick={onClose}>{t("sidebar.team.close")}</Button></footer></> : <>
        {mode === "export" ? <p>{t("sidebar.team.exportWarning")}</p> : <>
          {mode === "copy" && <fieldset><legend>{t("sidebar.team.members")}</legend>{members.length === 0 ? <p>{t("sidebar.team.noMembers")}</p> : members.map((id) => <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={(event) => setSelected(event.target.checked ? [...chosen, id] : chosen.filter((item) => item !== id))} /> {agents.find((agent) => agent.id === id)?.name ?? t("sidebar.team.unknownMember")}</label>)}</fieldset>}
          {mode === "import" && <label>{t("sidebar.team.importFile")}<input type="file" accept=".json,application/json" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (!file) return; const generation = ++fileGeneration.current; setError(""); setText(""); setFilename(""); void file.text().then((value) => { if (generation === fileGeneration.current) { setText(value); setFilename(file.name); } }).catch(() => { if (generation === fileGeneration.current) setError(t("sidebar.team.transferError")); }); }} /></label>}
          {filename && <p>{filename}</p>}
          <button type="button" ref={projectButton} disabled={busy} onClick={() => { restoreProjectFocus.current = true; setPicker(true); }}>{t("sidebar.team.chooseProject")}</button>
          {workspace && <p>{workspace}</p>}
        </>}
        {error && <p role="alert">{error}</p>}
        <footer className="cb-team-dialog-actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{t("sidebar.team.cancel")}</Button>
          <Button type="button" disabled={busy || (mode !== "export" && (!workspace || (mode === "import" && !text) || (mode === "copy" && (!layout || (members.length > 0 && chosen.length === 0)))))} onClick={() => void execute()}>{mode === "import" ? t("sidebar.team.importSubmit") : title}</Button>
        </footer>
      </>}
    </div>
    </div>
    <ProjectPicker open={picker} current={workspace} title={t("sidebar.team.chooseProject")} onPick={setWorkspace} onClose={() => setPicker(false)} />
  </>;
}
