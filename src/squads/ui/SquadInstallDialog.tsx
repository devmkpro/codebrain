import React from "react";
import { AlertTriangle, Crown, FolderOpen, FolderPlus, Plus, Shuffle, Trash2, X } from "lucide-react";
import { AGENT_TEMPLATES, templateKey } from "../../components/agents/agent-templates";
import { ActionMenu, AgentAvatar, AVATAR_COLOR_CHOICES, avatarCandidateSeeds, avatarColorKey, Button, ConfirmDialog, Select } from "../../components/ui/ob";
import { useT } from "../../i18n";
import { agentsBridge, useAgentsStore } from "../../stores/agents-store";
import { useModalsStore } from "../../stores/modals-store";
import { useSquadsStore } from "../../stores/squads-store";
import { AGENT_LIMITS, type AgentSkillInfo } from "../../types/agents";
import { blankMember, viewToRecord } from "../custom";
import { useText } from "../i18n";
import { pendingSquad, planSquadInstall, type SquadModelOverride } from "../install";
import type { SquadAgentView, SquadFolderMode, SquadView } from "../types";
import { useActiveProject, useSquadInstaller } from "../use-squad-installer";
import { leadOf, usableProviders, type SquadProvider } from "../views";
import { modelOptionValue, parseModelOption, pathBase, providerLabel, useDialogFocus } from "./parts";
import "./squad-studio.css";

/* Estúdio do squad: a mesma tela instala um time pronto, monta um do zero e
   edita um salvo. O time fica à esquerda; à direita, tudo do agente escolhido
   já aberto para mudar. Topo e rodapé não rolam. */

export interface SquadInstallDialogProps {
  squad: SquadView | null;
  onClose: () => void;
}

const MAX_MEMBERS = 8;
const FOLDER_MODES: SquadFolderMode[] = ["workspace", "workspace+folders", "all"];

function cliName(providers: SquadProvider[], providerId?: string, model?: string): string {
  const provider = providers.find((item) => item.id === providerId);
  const name = provider ? providerLabel(provider) : providerId ?? "";
  return model ? `${name} / ${model}` : name;
}

type Patch = (change: Partial<SquadAgentView>) => void;

function CharacterEditor({ member, patch, disabled }: { member: SquadAgentView; patch: Patch; disabled: boolean }) {
  const { t } = useText();
  const common = useT();
  const [batch, setBatch] = React.useState(0);
  const first = React.useRef(member.avatarSeed);
  const faces = React.useMemo(() => avatarCandidateSeeds(`squad-face:${member.id}`, first.current, batch).slice(0, 9), [member.id, batch]);
  return (
    <section className="squad-studio-character" aria-label={t("squads.studio.character")}>
      <div className="squad-studio-hero"><AgentAvatar seed={member.avatarSeed} color={member.avatarColor ?? null} size={112} motion="idle" /></div>
      <div className="squad-studio-looks">
        <div className="squad-studio-faces">
          {faces.map((seed, index) => (
            <button key={seed} type="button" disabled={disabled} aria-label={common("agents.setup.faceOption", { number: index + 1 })} aria-pressed={member.avatarSeed === seed} onClick={() => patch({ avatarSeed: seed })}>
              <AgentAvatar seed={seed} color={member.avatarColor ?? null} size={34} motion="hover" />
            </button>
          ))}
          <button type="button" disabled={disabled} className="squad-studio-shuffle" aria-label={t("squads.studio.shuffle")} title={t("squads.studio.shuffle")} onClick={() => { first.current = member.avatarSeed; setBatch(batch + 1); }}><Shuffle aria-hidden /></button>
        </div>
        <div className="squad-studio-colors">
          <button type="button" disabled={disabled} data-auto="" aria-label={common("agents.setup.colorAutomatic")} title={common("agents.setup.colorAutomatic")} aria-pressed={!member.avatarColor} onClick={() => patch({ avatarColor: null })} />
          {AVATAR_COLOR_CHOICES.map((choice) => (
            <button key={choice.id} type="button" disabled={disabled} style={{ "--swatch": choice.fallback } as React.CSSProperties} aria-label={common("agents.setup.colorOption", { color: common(avatarColorKey(choice.id)) })} aria-pressed={member.avatarColor === choice.id} onClick={() => patch({ avatarColor: choice.id })} />
          ))}
        </div>
      </div>
    </section>
  );
}

function MemberEditor({ squad, member, skills, providers, model, autoLabel, disabled, patch, onModel, onLead, onRemove }: {
  squad: { agents: SquadAgentView[] };
  member: SquadAgentView;
  skills: AgentSkillInfo[];
  providers: SquadProvider[];
  model: string;
  autoLabel: string;
  disabled: boolean;
  patch: Patch;
  onModel: (value: string) => void;
  onLead: () => void;
  onRemove: () => void;
}) {
  const { t } = useText();
  const id = React.useId();
  const extra = member.folders.extra ?? [];
  const usable = usableProviders(providers);
  const options = [
    { value: "", label: autoLabel },
    ...usable.flatMap((provider) => (provider.models ?? []).map((name) => ({ value: modelOptionValue(provider.id, name), label: `${providerLabel(provider)} / ${name}` }))),
  ];
  const freeSkills = skills.filter((skill) => !member.skills.includes(skill.id));
  return (
    <div className="squad-studio-editor" data-agent={member.id}>
      <CharacterEditor key={member.id} member={member} patch={patch} disabled={disabled} />
      <div className="squad-studio-pair">
        <label className="squad-studio-field">
          <span>{t("squads.studio.name")}</span>
          <input className="ui-input" value={member.name} maxLength={AGENT_LIMITS.name} disabled={disabled} aria-invalid={!member.name.trim() || undefined} placeholder={t("squads.studio.namePlaceholder")} onChange={(event) => patch({ name: event.target.value })} />
        </label>
        <label className="squad-studio-field">
          <span>{t("squads.studio.role")}</span>
          <input className="ui-input" value={member.title} maxLength={AGENT_LIMITS.title} disabled={disabled} placeholder={t("squads.studio.rolePlaceholder")} onChange={(event) => patch({ title: event.target.value })} />
        </label>
      </div>
      <label className="squad-studio-field">
        <span>{t("squads.install.instructions")}</span>
        <textarea className="ui-textarea" value={member.instructions} maxLength={AGENT_LIMITS.instructions - 2_000} rows={8} disabled={disabled} placeholder={t("squads.studio.instructionsPlaceholder")} onChange={(event) => patch({ instructions: event.target.value })} />
      </label>
      {usable.length > 0 && (
        <div className="squad-studio-field">
          <span id={`${id}-model`}>{t("squads.install.model")}</span>
          <Select options={options} value={model} disabled={disabled} aria-label={t("squads.install.modelPick", { name: member.name })} onChange={onModel} />
        </div>
      )}
      <section className="squad-studio-field" aria-label={t("squads.install.skills")}>
        <span>{t("squads.install.skills")}</span>
        <div className="squad-studio-chips">
          {member.skills.map((skill) => (
            <span key={skill} className="squad-studio-chip">
              {skill}
              <button type="button" disabled={disabled} aria-label={t("squads.studio.removeSkill", { name: skill })} onClick={() => patch({ skills: member.skills.filter((item) => item !== skill) })}><X aria-hidden /></button>
            </span>
          ))}
          {freeSkills.length > 0 && (
            <Select size="sm" className="squad-studio-add-skill" options={freeSkills.map((skill) => ({ value: skill.id, label: skill.name || skill.id }))} value={null} disabled={disabled} placeholder={t("squads.studio.addSkill")} aria-label={t("squads.studio.addSkill")} onChange={(value) => patch({ skills: [...member.skills, value] })} />
          )}
        </div>
        {member.skills.length === 0 && <small>{t("squads.studio.allSkills")}</small>}
      </section>
      <section className="squad-studio-field" aria-label={t("squads.install.folders")}>
        <span>{t("squads.install.folders")}</span>
        <div className="squad-studio-segments" role="radiogroup" aria-label={t("squads.install.folders")}>
          {FOLDER_MODES.map((mode) => (
            <button key={mode} type="button" role="radio" aria-checked={member.folders.mode === mode} disabled={disabled} onClick={() => patch({ folders: mode === "workspace+folders" ? { mode, extra } : { ...member.folders, mode } })}>
              {t(`squads.studio.folders.${mode === "workspace+folders" ? "plus" : mode}`)}
            </button>
          ))}
        </div>
        {member.folders.mode === "workspace+folders" && (
          <ul className="squad-studio-folders">
            {extra.map((grant) => (
              <li key={grant.path}>
                <bdi title={grant.path}>{grant.path}</bdi>
                <button type="button" disabled={disabled} aria-pressed={grant.access === "write"} onClick={() => patch({ folders: { ...member.folders, extra: extra.map((item) => item === grant ? { ...grant, access: grant.access === "write" ? "read" : "write" } : item) } })}>{t(grant.access === "write" ? "squads.studio.canWrite" : "squads.studio.readOnly")}</button>
                <button type="button" disabled={disabled} aria-label={t("squads.studio.removeFolder", { name: pathBase(grant.path) })} onClick={() => patch({ folders: { ...member.folders, extra: extra.filter((item) => item !== grant) } })}><X aria-hidden /></button>
              </li>
            ))}
            <li><Button variant="outline" size="sm" disabled={disabled} onClick={() => void agentsBridge()?.pickFolder().then((path) => { if (path && !extra.some((item) => item.path === path)) patch({ folders: { mode: "workspace+folders", extra: [...extra, { path, access: "read" }] } }); })}><FolderPlus aria-hidden />{t("squads.studio.addFolder")}</Button></li>
          </ul>
        )}
      </section>
      <div className="squad-studio-member-foot">
        {member.lead
          ? <span className="squad-studio-lead"><Crown aria-hidden />{t("squads.studio.isLead")}</span>
          : <Button variant="outline" size="sm" disabled={disabled} onClick={onLead}><Crown aria-hidden />{t("squads.studio.makeLead")}</Button>}
        <Button variant="ghost" size="sm" className="squad-studio-remove" disabled={disabled || squad.agents.length < 2} onClick={onRemove}><Trash2 aria-hidden />{t("squads.studio.removeAgent")}</Button>
      </div>
    </div>
  );
}

export function SquadInstallDialog({ squad, onClose }: SquadInstallDialogProps) {
  const { t } = useText();
  const common = useT();
  const ref = React.useRef<HTMLElement | null>(null);
  const { workspace, openProject } = useActiveProject();
  const { install, installing, providers } = useSquadInstaller();
  const [members, setMembers] = React.useState<SquadAgentView[]>(() => squad?.agents ?? []);
  const [selected, setSelected] = React.useState<string | null>(() => (squad ? leadOf(squad)?.id ?? null : null));
  const [choices, setChoices] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [folderName, setFolderName] = React.useState(squad?.name ?? "");
  const [skills, setSkills] = React.useState<AgentSkillInfo[]>([]);
  const [, refresh] = React.useReducer((tick: number) => tick + 1, 0);
  // Cópia de um time pronto: salvar duas vezes atualiza a mesma cópia.
  const copyId = React.useRef<string | undefined>(undefined);
  const created = React.useRef(0);
  const busy = installing !== null || saving;
  useDialogFocus(ref, Boolean(squad) && !deleting, onClose, busy);

  React.useEffect(() => {
    setMembers(squad?.agents ?? []);
    setSelected(squad ? leadOf(squad)?.id ?? null : null);
    setChoices({});
    setError(null);
    setSaved(false);
    setFolderName(squad?.name ?? "");
    copyId.current = undefined;
  }, [squad?.id]);
  React.useEffect(() => {
    let cancelled = false;
    void useAgentsStore.getState().loadSkills().then((list) => { if (!cancelled) setSkills(list); });
    return () => { cancelled = true; };
  }, []);

  const modelChoices = React.useMemo(() => {
    const defaults: Record<string, string> = {};
    for (const { id: memberId, preferredModel: preferred } of members) {
      if (preferred && providers.some(({ id, models }) => id === preferred.providerId && models?.includes(preferred.model))) defaults[memberId] = modelOptionValue(preferred.providerId, preferred.model);
    }
    return { ...defaults, ...choices };
  }, [members, providers, choices]);
  const overrides = React.useMemo(() => Object.fromEntries(
    members.flatMap(({ id }) => { const value = parseModelOption(modelChoices[id] ?? ""); return value ? [[id, value]] : []; }),
  ) as Record<string, SquadModelOverride>, [members, modelChoices]);
  const draft = React.useMemo(() => (squad ? { ...squad, name: folderName.trim() || squad.name, agents: members } : null), [squad, folderName, members]);
  const plan = React.useMemo(() => (draft ? planSquadInstall({ squad: draft, workspace: workspace ?? "", providers }, () => "plan") : null), [draft, workspace, providers]);

  if (!squad || !draft) return null;
  const pending = workspace ? pendingSquad(squad.id, workspace) : null;
  const locked = busy || Boolean(pending);
  const hasModels = usableProviders(providers).length > 0;
  const member = members.find((item) => item.id === selected) ?? members[0];
  const unnamed = members.find((item) => !item.name.trim());
  const complete = Boolean(folderName.trim()) && members.length > 0 && !unnamed;
  const fallbacks = (plan?.agents ?? []).filter((planned) => planned.fallback && !overrides[planned.agent.id]);
  const changed = () => { setSaved(false); setError(null); };

  const patchMember = (id: string, change: Partial<SquadAgentView>) => {
    changed();
    setMembers((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));
  };
  const addMember = (base: Partial<SquadAgentView>) => {
    changed();
    created.current += 1;
    const next = blankMember(`novo-${Date.now().toString(36)}-${created.current}`, { ...base, talksTo: members.map((item) => item.id) });
    setMembers((list) => [...list.map((item) => ({ ...item, talksTo: [...item.talksTo, next.id] })), next]);
    setSelected(next.id);
  };
  const removeMember = (id: string) => {
    changed();
    setMembers((list) => {
      const rest = list.filter((item) => item.id !== id).map((item) => ({ ...item, talksTo: item.talksTo.filter((peer) => peer !== id) }));
      return rest.some((item) => item.lead) ? rest : rest.map((item, index) => (index === 0 ? { ...item, lead: true, runtimeRole: "orchestrator" } : item));
    });
    setSelected(null);
  };
  const makeLead = (id: string) => {
    changed();
    setMembers((list) => list.map((item) => item.id === id
      ? { ...item, lead: true, runtimeRole: "orchestrator" }
      : { ...item, lead: false, runtimeRole: item.runtimeRole === "orchestrator" ? "worker" : item.runtimeRole }));
  };

  const save = async (): Promise<boolean> => {
    const record = viewToRecord(draft, overrides, squad.custom ? squad.id : copyId.current);
    if (!squad.custom) copyId.current = record.id;
    const previous = useSquadsStore.getState().squads.find((item) => item.id === record.id);
    const result = await useSquadsStore.getState().save(previous ? { ...record, createdAt: previous.createdAt } : record);
    if (!result.ok) setError(t("squads.studio.saveFailed"));
    return result.ok;
  };
  const saveOnly = async () => {
    if (locked || !complete) return;
    setSaving(true);
    try { setSaved(await save()); } catch { setError(t("squads.studio.saveFailed")); } finally { setSaving(false); }
  };
  const run = async () => {
    if (!workspace || busy) return;
    setError(null);
    try {
      // Um time montado do zero fica guardado antes de instalar.
      if (squad.draft && !pending && !(await save())) return;
      const result = await install(draft, workspace, overrides, folderName);
      if (result.created.length === 0) {
        refresh();
        const reason = result.failed[0]?.error;
        setError(result.saved ? `${t("squads.install.savedNoSession")} ${reason ?? ""}` : reason && reason !== "no-provider" ? `${t("squads.install.failed")} ${reason}` : t("squads.install.failed"));
        return;
      }
      onClose();
    } catch (cause) {
      setError(`${t("squads.install.failed")} ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };

  const title = squad.draft ? t("squads.studio.createTitle") : t("squads.install.title", { name: squad.name });
  return (
    <div className="ui-dialog-overlay cb-dialog-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy && !squad.draft) onClose(); }}>
      <section ref={ref} role="dialog" aria-modal="true" aria-labelledby="squad-install-title" aria-describedby="squad-install-description" aria-busy={busy || undefined} className="ui-dialog-content squad-studio" data-category={squad.custom ? "custom" : squad.category}>
        <h2 id="squad-install-title" className="sr-only">{title}</h2>
        <header className="squad-studio-head">
          <label className="squad-studio-title">
            <span className="sr-only">{t("squads.install.folderName")}</span>
            <input spellCheck={false} value={pending?.folderName ?? folderName} maxLength={80} required disabled={locked} data-autofocus={squad.draft ? "" : undefined} placeholder={t("squads.studio.teamPlaceholder")} onChange={(event) => { changed(); setFolderName(event.target.value); }} />
          </label>
          <p id="squad-install-description">{squad.draft ? t("squads.studio.createHint") : squad.description}</p>
          <div className="squad-studio-head-actions">
            {squad.custom && !squad.draft && <Button variant="ghost" size="icon-sm" aria-label={t("squads.studio.deleteSquad")} title={t("squads.studio.deleteSquad")} disabled={busy} onClick={() => setDeleting(true)}><Trash2 aria-hidden /></Button>}
            <Button variant="ghost" size="icon-sm" aria-label={t("squads.install.close")} disabled={busy} onClick={onClose}><X aria-hidden /></Button>
          </div>
        </header>

        <div className="squad-studio-main">
          <nav className="squad-studio-team" aria-label={t("squads.install.team")}>
            <ul>
              {members.map((item) => (
                <li key={item.id}>
                  <button type="button" className="squad-studio-member" aria-current={item.id === member?.id ? "true" : undefined} aria-label={t("squads.studio.edit", { name: item.name || t("squads.studio.unnamed") })} onClick={() => setSelected(item.id)}>
                    <AgentAvatar seed={item.avatarSeed} color={item.avatarColor ?? null} motion="hover" size={40} />
                    <span>
                      <strong>{item.name || t("squads.studio.unnamed")}</strong>
                      <small>{item.title || t("squads.studio.noRole")}</small>
                    </span>
                    {item.lead && <Crown role="img" aria-label={t("squads.install.lead")} />}
                  </button>
                </li>
              ))}
            </ul>
            {members.length < MAX_MEMBERS && !pending && (
              <ActionMenu
                label={t("squads.studio.addAgent")}
                trigger={<button type="button" className="squad-studio-add" disabled={busy}><Plus aria-hidden />{t("squads.studio.addAgent")}</button>}
                items={[
                  { id: "blank", label: t("squads.studio.blankAgent"), onSelect: () => addMember({}) },
                  ...AGENT_TEMPLATES.map((template) => ({
                    id: template.id,
                    label: common(templateKey(template, "name")),
                    icon: <AgentAvatar seed={template.avatarSeed} color={template.color} size={20} motion="hover" />,
                    onSelect: () => addMember({
                      name: common(templateKey(template, "name")),
                      title: common(templateKey(template, "title")),
                      description: common(templateKey(template, "description")),
                      instructions: common(templateKey(template, "instructions")),
                      avatarSeed: template.avatarSeed,
                      avatarColor: template.color,
                    }),
                  })),
                ]}
              />
            )}
          </nav>
          <div className="squad-studio-scroll" key={member?.id}>
            {member && (
              <MemberEditor
                squad={draft}
                member={member}
                skills={skills}
                providers={providers}
                model={modelChoices[member.id] ?? ""}
                autoLabel={t("squads.install.modelAuto", { name: (() => { const planned = plan?.agents.find((item) => item.agent.id === member.id); return planned ? cliName(providers, planned.providerId, planned.model) : ""; })() })}
                disabled={locked}
                patch={(change) => patchMember(member.id, change)}
                onModel={(value) => { changed(); setChoices((current) => ({ ...current, [member.id]: value })); }}
                onLead={() => makeLead(member.id)}
                onRemove={() => removeMember(member.id)}
              />
            )}
          </div>
        </div>

        {(error || pending || !hasModels || fallbacks.length > 0) && (
          <div className="squad-studio-notices">
            {error
              ? <p role="alert"><AlertTriangle aria-hidden />{error}</p>
              : pending && <p role="status"><AlertTriangle aria-hidden />{t("squads.install.savedNoSession")}</p>}
            {!hasModels && (
              <p role="status"><AlertTriangle aria-hidden /><span>{t("squads.install.noModels")}</span>
                <Button variant="link" size="xs" onClick={() => useModalsStore.getState().openProviders?.("list")}>{t("squads.install.openProviders")}</Button>
              </p>
            )}
            {hasModels && fallbacks.length > 0 && (
              <p role="status"><AlertTriangle aria-hidden />{t("squads.install.warning.fallback", { agent: fallbacks.map((planned) => planned.agent.name).join(", "), cli: cliName(providers, fallbacks[0].providerId, fallbacks[0].model) })}</p>
            )}
          </div>
        )}

        <footer className="squad-studio-foot">
          <button type="button" className="squad-studio-project" disabled={busy} data-empty={workspace ? undefined : ""} title={workspace ?? undefined} aria-label={workspace ? `${t("squads.install.project")}: ${pathBase(workspace)}. ${t("squads.install.changeProject")}` : t("squads.install.openProject")} onClick={() => void openProject()}>
            <FolderOpen aria-hidden />
            {workspace
              ? <span><strong>{pathBase(workspace)}</strong><small>{t("squads.install.changeProject")}</small></span>
              : <span><strong>{t("squads.install.openProject")}</strong><small>{t("squads.install.projectNone")}</small></span>}
          </button>
          {!pending && <Button variant="ghost" disabled={busy || !complete || saved} onClick={() => void saveOnly()}>{t(saved ? "squads.studio.saved" : squad.custom ? "squads.studio.save" : "squads.studio.saveCopy")}</Button>}
          <Button disabled={busy || !workspace || !hasModels || !complete} data-autofocus={!squad.draft && workspace && hasModels ? "" : undefined} onClick={() => void run()}>
            {installing ? t("squads.install.pending") : pending ? t("squads.install.reopenSaved") : squad.draft ? t("squads.studio.createAction") : t("squads.install.action")}
          </Button>
        </footer>
      </section>
      <ConfirmDialog
        open={deleting}
        title={t("squads.studio.deleteTitle", { name: squad.name })}
        description={t("squads.studio.deleteText")}
        confirmLabel={t("squads.studio.deleteSquad")}
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          const result = await useSquadsStore.getState().remove(squad.id);
          setDeleting(false);
          if (result.ok) onClose();
          else setError(t("squads.studio.deleteFailed"));
        }}
      />
    </div>
  );
}
