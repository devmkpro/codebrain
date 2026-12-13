/* Padrão de ações de pasta inspirado no OpenBot. Ver src/styles/openbot/NOTICE-OPENBOT.md. */
import React from "react";
import { createPortal } from "react-dom";
import { useT } from "../../i18n";
import { useAgentsStore } from "../../stores/agents-store";
import { useTeamsStore } from "../../stores/teams-store";
import type { TeamLayout, TeamSection } from "../../types/teams";
import { TeamTransfer } from "./TeamTransfer";

function descendants(layout: TeamLayout, id: string): TeamSection[] {
  const root = layout.sections.find((section) => section.id === id);
  if (!root) return [];
  const result = [root];
  for (let i = 0; i < result.length; i++) result.push(...layout.sections.filter((section) => section.parentId === result[i].id));
  return result;
}

export function TeamContextMenu({ section, x, y, onClose }: { section: TeamSection; x: number; y: number; onClose: () => void }) {
  const t = useT();
  const [dialog, setDialog] = React.useState<null | "rename" | "delete" | "copy" | "import" | "export">(null);
  const [name, setName] = React.useState(section.name);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const ref = React.useRef<HTMLDivElement>(null);
  const layout = useTeamsStore((state) => state.layout);
  const sections = layout ? descendants(layout, section.id) : [];
  const ids = new Set(sections.map((item) => item.id));
  const agentIds = layout ? Object.keys(layout.agentAssignments).filter((id) => ids.has(layout.agentAssignments[id])) : [];
  React.useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: MouseEvent) => { if (!dialog && !ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [dialog, onClose]);
  const mutate = useTeamsStore.getState().mutate;
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); onClose(); }
    catch { setError(t("sidebar.team.failed")); }
    finally { setBusy(false); }
  };
  const duplicate = () => run(async () => {
    if (!layout || !sections.length) throw new Error();
    const mapping = new Map<string, string>();
    const newAgents: string[] = [];
    let rootCopy: string | undefined;
    try {
      for (const source of sections) {
        const current = useTeamsStore.getState().layout;
        if (!current) throw new Error();
        const before = new Set(current.sections.map((item) => item.id));
        const parentId = source.id === section.id ? source.parentId : mapping.get(source.parentId!) ?? null;
        const siblings = current.sections.filter((item) => item.parentId === parentId);
        let copyName = source.name;
        if (source.id === section.id) {
          let suffix = 1;
          do { const tail = suffix === 1 ? t("sidebar.team.copySuffix") : `${t("sidebar.team.copySuffix")} ${suffix}`; copyName = `${source.name.slice(0, 80 - tail.length)}${tail}`; suffix++; } while (siblings.some((item) => item.name.toLocaleLowerCase() === copyName.toLocaleLowerCase()));
        }
        const result = await mutate({ type: "create", name: copyName, parentId });
        if (!result.ok || !result.layout) throw new Error();
        const added = result.layout.sections.filter((item) => !before.has(item.id));
        if (added.length !== 1) throw new Error();
        mapping.set(source.id, added[0].id);
        rootCopy ??= added[0].id;
      }
      for (const agentId of agentIds) {
        const copied = await useAgentsStore.getState().duplicate(agentId);
        if (!copied.ok || !copied.agent) throw new Error();
        newAgents.push(copied.agent.id);
        const assigned = await mutate({ type: "assign", agentId: copied.agent.id, sectionId: mapping.get(layout.agentAssignments[agentId])!, beforeAgentId: null });
        if (!assigned.ok) throw new Error();
      }
    } catch {
      let cleanupFailed = false;
      for (const id of newAgents) if (!(await useAgentsStore.getState().remove(id)).ok) cleanupFailed = true;
      if (rootCopy && !(await mutate({ type: "remove", id: rootCopy })).ok) cleanupFailed = true;
      if (cleanupFailed) throw new Error("cleanup");
      throw new Error();
    }
  });
  const remove = (withAgents: boolean) => run(async () => {
    if (withAgents) for (const id of agentIds) if (!(await useAgentsStore.getState().remove(id)).ok) throw new Error();
    if (!(await mutate({ type: "remove", id: section.id })).ok) throw new Error();
  });
  return createPortal(<div className={dialog ? "cb-team-dialog-overlay" : ""}>
    {!dialog ? <div ref={ref} role="menu" aria-label={t("sidebar.team.actions")} className="ui-action-menu cb-agent-context-menu" style={{ left: Math.max(0, Math.min(x, window.innerWidth - 250)), top: Math.max(0, Math.min(y, window.innerHeight - 200)) }} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("rename")}>{t("sidebar.team.rename")}</button>
      <button role="menuitem" type="button" disabled={busy} onClick={() => void duplicate()}>{t("sidebar.team.duplicate")}</button>
      <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("copy")}>{t("sidebar.team.transfer.copy")}</button>
      <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("export")}>{t("sidebar.team.transfer.export")}</button>
      <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("import")}>{t("sidebar.team.transfer.import")}</button>
      <button role="menuitem" type="button" className="ui-action-menu-danger" disabled={busy} onClick={() => setDialog("delete")}>{t("sidebar.team.delete")}</button>
      {error && <p role="alert">{error}</p>}
    </div> : dialog === "copy" || dialog === "import" || dialog === "export" ? <TeamTransfer mode={dialog} sectionId={section.id} onClose={onClose} /> : <div role="dialog" aria-modal="true" aria-labelledby="team-action-title" className="cb-team-dialog" onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
      <h2 id="team-action-title">{t(dialog === "rename" ? "sidebar.team.rename" : "sidebar.team.deleteQuestion", { name: section.name })}</h2>
      {dialog === "rename" ? <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) void run(async () => { if (!(await mutate({ type: "rename", id: section.id, name: name.trim() })).ok) throw new Error(); }); }}><label>{t("sidebar.team.name")}<input autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label><button type="submit" disabled={busy || !name.trim()}>{t("sidebar.team.save")}</button></form> : <><p>{t("sidebar.team.deleteDescription", { count: agentIds.length })}</p><button type="button" autoFocus disabled={busy} onClick={() => void remove(false)}>{t("sidebar.team.folderOnly")}</button><button type="button" disabled={busy} onClick={() => void remove(true)}>{t("sidebar.team.folderAndAgents")}</button></>}
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={onClose}>{t("sidebar.team.cancel")}</button>
    </div>}
  </div>, document.body);
}

/** A seção de projeto é automática e não representa uma pasta C8 renomeável. */
export function ProjectSectionMenu({ name, agentIds, x, y, onClose }: { name: string; agentIds: string[]; x: number; y: number; onClose: () => void }) {
  const t = useT();
  const [editing, setEditing] = React.useState(false);
  const [teamName, setTeamName] = React.useState(name);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: MouseEvent) => { if (!editing && !ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [editing, onClose]);
  const create = async () => {
    if (!teamName.trim() || busy) return;
    setBusy(true); setError("");
    if (!useTeamsStore.getState().layout) await useTeamsStore.getState().load();
    const current = useTeamsStore.getState().layout;
    if (!current || agentIds.some((id) => current.agentAssignments[id])) { setBusy(false); setError(t("sidebar.team.failed")); return; }
    const unassigned = agentIds;
    const result = await useTeamsStore.getState().mutate(unassigned.length ? { type: "create-with-agents", name: teamName.trim(), agentIds: unassigned } : { type: "create", name: teamName.trim(), parentId: null });
    setBusy(false);
    if (result.ok) onClose(); else setError(t("sidebar.team.failed"));
  };
  return createPortal(editing ? <div className="cb-team-dialog-overlay"><div role="dialog" aria-modal="true" aria-labelledby="project-team-title" className="cb-team-dialog" onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
    <h2 id="project-team-title">{t("sidebar.team.createFromProject")}</h2>
    <p>{t("sidebar.team.projectExplanation")}</p>
    <form onSubmit={(event) => { event.preventDefault(); void create(); }}><label>{t("sidebar.team.name")}<input autoFocus value={teamName} maxLength={80} onChange={(event) => setTeamName(event.target.value)} /></label><button type="submit" disabled={busy || !teamName.trim()}>{t("sidebar.team.create")}</button></form>
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={onClose}>{t("sidebar.team.cancel")}</button>
  </div></div> : <div ref={ref} role="menu" aria-label={t("sidebar.team.actions")} className="ui-action-menu cb-agent-context-menu" style={{ left: Math.max(0, Math.min(x, window.innerWidth - 250)), top: Math.max(0, Math.min(y, window.innerHeight - 100)) }} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}><button type="button" role="menuitem" onClick={() => setEditing(true)}>{t("sidebar.team.createFromProject")}</button></div>, document.body);
}
