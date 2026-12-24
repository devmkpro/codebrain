/* Padrão de ações de pasta inspirado no OpenBot. Ver src/styles/openbot/NOTICE-OPENBOT.md. */
import React from "react";
import { createPortal } from "react-dom";
import { FolderInput, FolderPlus, Pencil } from "lucide-react";
import { useT } from "../../i18n";
import { useAgentsStore } from "../../stores/agents-store";
import { useTeamsStore } from "../../stores/teams-store";
import type { TeamLayout, TeamSection } from "../../types/teams";
import { folderDestinations, type Destination } from "./folder-destinations";
import { ConfirmDialog, Field, Input, NativeSelect } from "../ui/ob";
import { TeamTransfer } from "./TeamTransfer";

/** Mantém o menu inteiro na janela, também quando ele cresce depois de aberto. */
function useMenuPosition(ref: React.RefObject<HTMLElement | null>, x: number, y: number): React.CSSProperties {
  const [size, setSize] = React.useState({ width: 250, height: 0 });
  React.useLayoutEffect(() => {
    const menu = ref.current;
    if (menu && (menu.offsetHeight !== size.height || menu.offsetWidth !== size.width)) setSize({ width: menu.offsetWidth, height: menu.offsetHeight });
  });
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - size.width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - size.height - 8)),
    maxHeight: "calc(100vh - 16px)",
    overflowY: "auto",
  };
}

/** Menu do botão direito da barra lateral: setas, Escape, clique fora e posição dentro da janela. */
export function SidebarMenu({ label, x, y, onClose, children }: { label: string; x: number; y: number; onClose: () => void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const position = useMenuPosition(ref, x, y);
  React.useEffect(() => { ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true }); }, []);
  React.useEffect(() => {
    const outside = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("mousedown", outside);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);
  return createPortal(<div ref={ref} role="menu" tabIndex={-1} data-expanded="" aria-label={label} className="ui-action-menu cb-agent-context-menu" style={position} onContextMenu={(event) => event.preventDefault()} onKeyDown={(event) => {
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : event.key === "ArrowDown" ? (index + 1) % buttons.length : index <= 0 ? buttons.length - 1 : index - 1;
    buttons[next]?.focus();
  }}>{children}</div>, document.body);
}

/** Campos dentro do diálogo de confirmação: Enter confirma, como o botão. */
function DialogForm({ onSubmit, children }: { onSubmit: () => void; children: React.ReactNode }) {
  return <form className="cb-folder-form" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>{children}</form>;
}

function FolderName({ value, onChange, busy }: { value: string; onChange: (value: string) => void; busy: boolean }) {
  const t = useT();
  return <Field label={t("sidebar.team.name")}><Input value={value} maxLength={80} disabled={busy} onChange={(event) => onChange(event.target.value)} /></Field>;
}

/** Cria uma pasta e, se pedido, já põe o agente nela. */
export function NewFolderDialog({ parentId, agentId, onClose }: { parentId: string | null; agentId?: string; onClose: () => void }) {
  const t = useT();
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true); setError("");
    const { layout, mutate } = useTeamsStore.getState();
    const known = new Set(layout?.sections.map((item) => item.id));
    const created = await mutate({ type: "create", name: name.trim(), parentId });
    const folder = created.layout?.sections.find((item) => !known.has(item.id));
    const done = created.ok && (!agentId || (folder && (await mutate({ type: "assign", agentId, sectionId: folder.id, beforeAgentId: null })).ok));
    setBusy(false);
    if (done) onClose(); else setError(t("sidebar.team.failed"));
  };
  return <ConfirmDialog open tone="default" icon={<FolderPlus />} title={t("sidebar.team.new")} confirmLabel={t("sidebar.team.create")} confirmDisabled={!name.trim()} pending={busy} error={error} onCancel={onClose} onConfirm={create}>
    <DialogForm onSubmit={() => void create()}><FolderName value={name} onChange={setName} busy={busy} /></DialogForm>
  </ConfirmDialog>;
}

function descendants(layout: TeamLayout, id: string): TeamSection[] {
  const root = layout.sections.find((section) => section.id === id);
  if (!root) return [];
  const result = [root];
  for (let i = 0; i < result.length; i++) result.push(...layout.sections.filter((section) => section.parentId === result[i].id));
  return result;
}

function FolderDestination({ options, value, onChange, current, busy }: {
  options: Destination[];
  value: string | null;
  onChange: (value: string | null) => void;
  current?: string | null;
  busy: boolean;
}) {
  const t = useT();
  return <Field label={t("sidebar.team.destination")}>
    <NativeSelect disabled={busy} value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
      {options.map((option) => <option key={option.id ?? ""} value={option.id ?? ""} disabled={option.id === current}>
        {option.label || t("sidebar.team.root")}
      </option>)}
    </NativeSelect>
  </Field>;
}

export function TeamContextMenu({ section, x, y, onClose, onNewFolder }: { section: TeamSection; x: number; y: number; onClose: () => void; onNewFolder: (parentId: string) => void }) {
  const t = useT();
  const [dialog, setDialog] = React.useState<null | "rename" | "move" | "delete" | "copy" | "import" | "export">(null);
  const [destination, setDestination] = React.useState(section.parentId);
  const [name, setName] = React.useState(section.name);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const layout = useTeamsStore((state) => state.layout);
  const agents = useAgentsStore((state) => state.agents);
  const destinations = dialog === "move" && layout ? folderDestinations(layout, section.id) : [];
  const current = layout?.sections.find((item) => item.id === section.id);
  const canMove = current && current.parentId !== destination && destinations.some((option) => option.id === destination);
  const sections = layout ? descendants(layout, section.id) : [];
  const ids = new Set(sections.map((item) => item.id));
  // A pasta guarda o vínculo de agentes que estão na lixeira, para o desfazer. Eles não contam aqui.
  const agentIds = layout ? agents.map((agent) => agent.id).filter((id) => ids.has(layout.agentAssignments[id])) : [];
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
  if (dialog === "copy" || dialog === "import" || dialog === "export") {
    return createPortal(<TeamTransfer mode={dialog} sectionId={section.id} onClose={onClose} />, document.body);
  }
  if (dialog === "rename" || dialog === "move") {
    const ready = dialog === "rename" ? Boolean(name.trim()) : Boolean(canMove);
    const submit = () => {
      if (!ready || busy) return;
      return run(async () => {
        const action = dialog === "rename"
          ? { type: "rename" as const, id: section.id, name: name.trim() }
          : { type: "move" as const, id: section.id, parentId: destination, beforeId: null };
        if (!(await mutate(action)).ok) throw new Error();
      });
    };
    const stuck = dialog === "move" && destinations.length < 2;
    return <ConfirmDialog open tone="default" icon={dialog === "rename" ? <Pencil /> : <FolderInput />}
      title={t(dialog === "rename" ? "sidebar.team.rename" : "sidebar.team.moveTitle", { name: section.name })}
      description={stuck ? t("sidebar.team.noDestination") : undefined}
      confirmLabel={t(dialog === "rename" ? "sidebar.team.save" : "sidebar.team.move")} confirmDisabled={!ready}
      pending={busy} error={error} onCancel={onClose} onConfirm={submit}>
      {!stuck && <DialogForm onSubmit={() => void submit()}>
        {dialog === "rename" ? <FolderName value={name} onChange={setName} busy={busy} />
          : <FolderDestination options={destinations} value={destination} current={current?.parentId} onChange={setDestination} busy={busy} />}
      </DialogForm>}
    </ConfirmDialog>;
  }
  if (dialog === "delete") {
    const text = [t(agentIds.length ? "sidebar.team.deleteDescription" : "sidebar.team.deleteEmpty", { count: agentIds.length })];
    if (sections.length > 1) text.push(t("sidebar.team.deleteSubfolders"));
    return <ConfirmDialog open title={t("sidebar.team.deleteQuestion", { name: section.name })} description={text.join(" ")}
      confirmLabel={t(agentIds.length ? "sidebar.team.folderAndAgents" : "sidebar.team.deleteConfirm")}
      secondaryLabel={t("sidebar.team.folderOnly")} onSecondary={agentIds.length ? () => void remove(false) : undefined}
      pending={busy} error={error} onCancel={onClose} onConfirm={() => remove(agentIds.length > 0)} />;
  }
  return <SidebarMenu label={t("sidebar.team.actions")} x={x} y={y} onClose={onClose}>
    {layout && folderDestinations(layout).some((item) => item.id === section.id) && <button role="menuitem" type="button" disabled={busy} onClick={() => { onClose(); onNewFolder(section.id); }}>{t("sidebar.team.newInside")}</button>}
    <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("rename")}>{t("sidebar.team.rename")}</button>
    <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("move")}>{t("sidebar.team.moveTo")}</button>
    <button role="menuitem" type="button" disabled={busy} onClick={() => void duplicate()}>{t("sidebar.team.duplicate")}</button>
    <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("copy")}>{t("sidebar.team.transfer.copy")}</button>
    <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("export")}>{t("sidebar.team.transfer.export")}</button>
    <button role="menuitem" type="button" disabled={busy} onClick={() => setDialog("import")}>{t("sidebar.team.transfer.import")}</button>
    <button role="menuitem" type="button" className="ui-action-menu-danger" disabled={busy} onClick={() => setDialog("delete")}>{t("sidebar.team.delete")}</button>
    {error && <p role="alert">{error}</p>}
  </SidebarMenu>;
}

/** A seção de projeto é automática e não representa uma pasta C8 renomeável. */
export function ProjectSectionMenu({ name, agentIds, x, y, onClose }: { name: string; agentIds: string[]; x: number; y: number; onClose: () => void }) {
  const t = useT();
  const [editing, setEditing] = React.useState(false);
  const [teamName, setTeamName] = React.useState(name);
  const [parentId, setParentId] = React.useState<string | null>(null);
  const layout = useTeamsStore((state) => state.layout);
  const destinations = layout ? folderDestinations(layout) : [];
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const create = async () => {
    if (!teamName.trim() || busy) return;
    setBusy(true); setError("");
    if (!useTeamsStore.getState().layout) await useTeamsStore.getState().load();
    const current = useTeamsStore.getState().layout;
    if (!current || agentIds.some((id) => current.agentAssignments[id])) { setBusy(false); setError(t("sidebar.team.failed")); return; }
    const result = await useTeamsStore.getState().mutate(agentIds.length
      ? { type: "create-with-agents", name: teamName.trim(), agentIds, ...(parentId && { parentId }) }
      : { type: "create", name: teamName.trim(), parentId });
    setBusy(false);
    if (result.ok) onClose(); else setError(t("sidebar.team.failed"));
  };
  if (!editing) return <SidebarMenu label={t("sidebar.team.actions")} x={x} y={y} onClose={onClose}>
    <button type="button" role="menuitem" onClick={() => setEditing(true)}>{t("sidebar.team.createFromProject")}</button>
  </SidebarMenu>;
  return <ConfirmDialog open tone="default" icon={<FolderPlus />} title={t("sidebar.team.createFromProject")} description={t("sidebar.team.projectExplanation")}
    confirmLabel={t("sidebar.team.create")} confirmDisabled={!teamName.trim() || (!!parentId && !destinations.some((item) => item.id === parentId))}
    pending={busy} error={error} onCancel={onClose} onConfirm={create}>
    <DialogForm onSubmit={() => void create()}>
      <FolderName value={teamName} onChange={setTeamName} busy={busy} />
      {destinations.length > 1 && <FolderDestination options={destinations} value={parentId} onChange={setParentId} busy={busy} />}
    </DialogForm>
  </ConfirmDialog>;
}
