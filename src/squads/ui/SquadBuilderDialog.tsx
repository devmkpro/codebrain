/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Assistente de squad personalizado. Moldura e rodapé do
   AgentTemplateInstallDialog; campos com as primitivas `.ui-*` e o
   vocabulário do AgentSettingsPanel/AgentFolders do OpenBot. Substitui o
   SquadWizard/SquadModal e o LibreWizard antigos. */
import React from "react";
import { ArrowDown, ArrowUp, ChevronRight, Dices, FolderPlus, Plus, Trash2, X } from "lucide-react";
import { ActionMenu, type ActionMenuItem } from "../../components/ui/ob/ActionMenu";
import { AgentAvatar } from "../../components/ui/ob/AgentAvatar";
import { Badge } from "../../components/ui/ob/Badge";
import { avatarCandidateSeeds } from "../../components/ui/ob/agent-avatar";
import { notify } from "../../lib/notify";
import { useSquadsStore } from "../../stores/squads-store";
import { catalogSkills } from "../catalog";
import {
  blankMember,
  draftOverrides,
  draftToRecord,
  draftToView,
  memberFromTemplate,
  roleTemplates,
  validateDraft,
  withSingleLead,
  type CustomSquadAgent,
  type CustomSquadDraft,
} from "../custom";
import { useText } from "../i18n";
import { useActiveProject, useSquadInstaller } from "../use-squad-installer";
import { pendingSquad } from "../install";
import type { SquadFolderMode, SquadModelTier, SquadRuntimeRole } from "../types";
import { ModelSelect, modelOptionValue, parseModelOption, useDialogFocus } from "./parts";

const ROLES: SquadRuntimeRole[] = ["orchestrator", "worker", "ui-tester"];
const TIERS: SquadModelTier[] = ["plan", "build", "review"];
const FOLDER_MODES: SquadFolderMode[] = ["workspace", "workspace+folders", "all"];
const FOLDER_LABEL: Record<SquadFolderMode, string> = {
  workspace: "squads.folders.workspace",
  "workspace+folders": "squads.folders.workspacePlus",
  all: "squads.folders.all",
};

function emptyDraft(): CustomSquadDraft {
  return { id: `custom-${Date.now().toString(36)}`, name: "", description: "", members: [], createdAt: Date.now() };
}

function MemberEditor({
  member,
  index,
  total,
  open,
  onToggle,
  onChange,
  onRemove,
  onMove,
  onLead,
}: {
  member: CustomSquadAgent;
  index: number;
  total: number;
  open: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<CustomSquadAgent>) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
  onLead: () => void;
}) {
  const { t } = useText();
  const { providers } = useSquadInstaller();
  const baseId = React.useId();
  const [batch, setBatch] = React.useState(0);
  const [folderPath, setFolderPath] = React.useState("");
  const [folderAccess, setFolderAccess] = React.useState<"read" | "write">("read");
  const skills = React.useMemo(() => [...new Set([...catalogSkills(), ...member.skills])].sort(), [member.skills]);
  const name = member.name || t("squads.builder.blankName", { count: index + 1 });
  const extra = member.folders.extra ?? [];

  const shuffle = () => {
    const next = batch + 1;
    const candidates = avatarCandidateSeeds(member.id, member.avatarSeed, next);
    setBatch(next);
    onChange({ avatarSeed: candidates[1] ?? `${member.avatarSeed}:${next}` });
  };

  const addFolder = () => {
    const path = folderPath.trim();
    if (!path || extra.some((grant) => grant.path === path)) return;
    onChange({ folders: { mode: "workspace+folders", extra: [...extra, { path, access: folderAccess }] } });
    setFolderPath("");
  };

  return (
    <li className="squad-member">
      <div className="squad-builder-member-head">
        <AgentAvatar seed={member.avatarSeed} motion="hover" size={36} />
        <button
          type="button"
          className="ui-button ui-button-variant-ghost squad-member-head squad-builder-member-toggle"
          aria-expanded={open}
          aria-label={t(open ? "squads.install.collapse" : "squads.install.expand", { name })}
          onClick={onToggle}
        >
          <span className="squad-member-copy">
            <span className="squad-member-name">{name}</span>
            <span className="squad-member-title">{member.title || t(`squads.role.${member.runtimeRole}`)}</span>
          </span>
          {member.lead ? <Badge variant="info-light">{t("squads.builder.isLead")}</Badge> : <span />}
          <ChevronRight aria-hidden="true" />
        </button>
        <span className="squad-builder-member-tools">
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("squads.builder.moveUp", { name })} disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowUp aria-hidden="true" />
          </button>
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("squads.builder.moveDown", { name })} disabled={index === total - 1} onClick={() => onMove(1)}>
            <ArrowDown aria-hidden="true" />
          </button>
          <button type="button" className="ui-button ui-button-variant-destructive-ghost ui-button-size-icon-sm" aria-label={t("squads.builder.remove", { name })} onClick={onRemove}>
            <Trash2 aria-hidden="true" />
          </button>
        </span>
      </div>
      {open && (
        <div className="squad-builder-member-body">
          <div className="squad-builder-grid">
            <label className="squad-field">
              <span className="ui-label">{t("squads.builder.agentName")}</span>
              <span className="squad-builder-inline">
                <input className="ui-input" data-size="sm" value={member.name} onChange={(event) => onChange({ name: event.target.value })} />
                <button type="button" className="ui-button ui-button-variant-outline ui-button-size-icon-sm" aria-label={t("squads.builder.shuffleAvatar", { name })} onClick={shuffle}>
                  <Dices aria-hidden="true" />
                </button>
              </span>
            </label>
            <label className="squad-field">
              <span className="ui-label">{t("squads.builder.agentTitle")}</span>
              <input
                className="ui-input"
                data-size="sm"
                value={member.title}
                placeholder={t("squads.builder.agentTitlePlaceholder")}
                onChange={(event) => onChange({ title: event.target.value })}
              />
            </label>
            <label className="squad-field">
              <span className="ui-label">{t("squads.builder.agentRole")}</span>
              <select className="ui-native-select" data-size="sm" value={member.runtimeRole} onChange={(event) => onChange({ runtimeRole: event.target.value as SquadRuntimeRole })}>
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {t(`squads.role.${role}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="squad-field">
              <span className="ui-label">{t("squads.builder.agentTier")}</span>
              <select className="ui-native-select" data-size="sm" value={member.tier} onChange={(event) => onChange({ tier: event.target.value as SquadModelTier })}>
                {TIERS.map((tier) => (
                  <option key={tier} value={tier}>
                    {t(`squads.tier.${tier}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="squad-builder-check">
            <input type="radio" name={`${baseId}-lead`} checked={member.lead} onChange={onLead} />
            {t("squads.builder.makeLead")}
          </label>
          <label className="squad-field">
            <span className="ui-label">{t("squads.install.model")}</span>
            <ModelSelect
              providers={providers}
              value={member.model ? modelOptionValue(member.model.providerId, member.model.model) : ""}
              onChange={(value) => {
                const parsed = parseModelOption(value);
                onChange({ model: parsed ?? undefined });
              }}
              label={t("squads.install.modelPick", { name })}
              autoLabel={t("squads.install.modelAuto", { name: t(`squads.tier.${member.tier}`) })}
            />
          </label>
          <label className="squad-field">
            <span className="ui-label">{t("squads.builder.agentInstructions")}</span>
            <textarea
              className="ui-textarea"
              data-size="sm"
              rows={6}
              value={member.instructions}
              placeholder={t("squads.builder.agentInstructionsPlaceholder")}
              onChange={(event) => onChange({ instructions: event.target.value })}
            />
          </label>
          <fieldset className="squad-field squad-fieldset">
            <legend className="ui-label">{t("squads.builder.agentSkills")}</legend>
            <div className="squad-builder-checks">
              {skills.map((skill) => (
                <label key={skill} className="squad-builder-check">
                  <input
                    type="checkbox"
                    checked={member.skills.includes(skill)}
                    onChange={(event) =>
                      onChange({ skills: event.target.checked ? [...member.skills, skill] : member.skills.filter((item) => item !== skill) })
                    }
                  />
                  {skill}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="squad-field squad-fieldset">
            <legend className="ui-label">{t("squads.builder.agentFolders")}</legend>
            <select
              className="ui-native-select"
              data-size="sm"
              aria-label={t("squads.builder.agentFolders")}
              value={member.folders.mode}
              onChange={(event) => onChange({ folders: { mode: event.target.value as SquadFolderMode, extra } })}
            >
              {FOLDER_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(FOLDER_LABEL[mode], mode === "workspace+folders" ? { count: Math.max(extra.length, 1) } : undefined)}
                </option>
              ))}
            </select>
            {member.folders.mode === "workspace+folders" && (
              <>
                {extra.length === 0 && <span className="squad-install-muted">{t("squads.builder.foldersNone")}</span>}
                {extra.map((grant) => (
                  <div key={grant.path} className="squad-builder-folder">
                    <span title={grant.path}>
                      <bdi>{grant.path}</bdi>
                    </span>
                    <select
                      className="ui-native-select"
                      data-size="sm"
                      aria-label={grant.path}
                      value={grant.access}
                      onChange={(event) =>
                        onChange({
                          folders: {
                            mode: "workspace+folders",
                            extra: extra.map((item) => (item.path === grant.path ? { ...item, access: event.target.value as "read" | "write" } : item)),
                          },
                        })
                      }
                    >
                      <option value="read">{t("squads.folders.read")}</option>
                      <option value="write">{t("squads.folders.write")}</option>
                    </select>
                    <button
                      type="button"
                      className="ui-button ui-button-variant-ghost ui-button-size-icon-sm"
                      aria-label={t("squads.builder.foldersRemove", { path: grant.path })}
                      onClick={() => onChange({ folders: { mode: "workspace+folders", extra: extra.filter((item) => item.path !== grant.path) } })}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <div className="squad-builder-folder">
                  <input
                    className="ui-input"
                    data-size="sm"
                    aria-label={t("squads.builder.foldersAdd")}
                    placeholder={t("squads.builder.foldersPlaceholder")}
                    value={folderPath}
                    onChange={(event) => setFolderPath(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addFolder();
                      }
                    }}
                  />
                  <select className="ui-native-select" data-size="sm" aria-label={t("squads.builder.agentFolders")} value={folderAccess} onChange={(event) => setFolderAccess(event.target.value as "read" | "write")}>
                    <option value="read">{t("squads.folders.read")}</option>
                    <option value="write">{t("squads.folders.write")}</option>
                  </select>
                  <button type="button" className="ui-button ui-button-variant-outline ui-button-size-icon-sm" aria-label={t("squads.builder.foldersAdd")} disabled={!folderPath.trim()} onClick={addFolder}>
                    <FolderPlus aria-hidden="true" />
                  </button>
                </div>
              </>
            )}
          </fieldset>
        </div>
      )}
    </li>
  );
}

export function SquadBuilderDialog({ initial, onClose }: { initial: CustomSquadDraft | "new" | null; onClose: () => void }) {
  const text = useText();
  const { t } = text;
  const ref = React.useRef<HTMLElement | null>(null);
  const saveSquad = useSquadsStore((state) => state.save);
  const removeSquad = useSquadsStore((state) => state.remove);
  const savedSquads = useSquadsStore((state) => state.squads);
  const { install } = useSquadInstaller();
  const { workspace } = useActiveProject();
  const [draft, setDraft] = React.useState<CustomSquadDraft>(() => (initial && initial !== "new" ? initial : emptyDraft()));
  const [folderName, setFolderName] = React.useState<string | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  useDialogFocus(ref, initial !== null, onClose, busy);

  React.useEffect(() => {
    setDraft(initial && initial !== "new" ? initial : emptyDraft());
    setOpenId(null);
    setError(null);
    setConfirmDelete(false);
  }, [initial]);

  const exists = savedSquads.some((squad) => squad.id === draft.id);
  const templates = React.useMemo(() => roleTemplates(text), [text]);

  if (initial === null) return null;

  const update = (id: string, patch: Partial<CustomSquadAgent>) =>
    setDraft((current) => ({ ...current, members: current.members.map((member) => (member.id === id ? { ...member, ...patch } : member)) }));

  const add = (member: CustomSquadAgent) => {
    setDraft((current) => ({ ...current, members: withSingleLead([...current.members, member], current.members.find((item) => item.lead)?.id ?? member.id) }));
    setOpenId(member.id);
  };

  const move = (index: number, delta: number) =>
    setDraft((current) => {
      const members = [...current.members];
      const target = index + delta;
      if (target < 0 || target >= members.length) return current;
      [members[index], members[target]] = [members[target]!, members[index]!];
      return { ...current, members };
    });

  const addItems: ActionMenuItem[] = [
    {
      id: "blank",
      label: t("squads.builder.blank"),
      icon: <Plus aria-hidden="true" />,
      onSelect: () => add(blankMember(t("squads.builder.blankName", { count: draft.members.length + 1 }), draft.members.map((member) => member.id))),
    },
    ...templates.map((template) => ({
      id: template.key,
      label: `${template.agent.name} · ${template.squadName}`,
      icon: <AgentAvatar seed={template.agent.avatarSeed} size={18} />,
      onSelect: () => add(memberFromTemplate(template.agent, draft.members.map((member) => member.id))),
    })),
  ];

  const save = async (andInstall: boolean) => {
    if (andInstall && !(folderName ?? draft.name).trim()) { setError(t("squads.install.folderRequired")); return; }
    const problem = validateDraft(draft);
    if (problem) {
      setError(t(problem.key, "name" in problem ? { name: problem.name } : undefined));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const record = draftToRecord(draft);
      const result = await saveSquad(record);
      if (!result.ok) {
        setError(result.error ? `${t("squads.builder.saveFailed")} ${result.error}` : t("squads.builder.saveFailed"));
        return;
      }
      notify(t("squads.builder.saved", { name: record.name }), undefined, "success");
      if (andInstall && workspace) {
        const installed = await install(draftToView(draft, text), workspace, draftOverrides(draft), (folderName ?? draft.name).trim());
        if (!installed.ok) { setError(`${t(installed.saved && !installed.created.length ? "squads.install.savedNoSession" : "squads.install.failed")} ${installed.failed[0]?.error ?? ""}`); return; }
      }
      onClose();
    } catch (cause) {
      setError(`${t("squads.builder.saveFailed")} ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    const result = await removeSquad(draft.id);
    setBusy(false);
    if (result.ok) {
      notify(t("squads.builder.deleted", { name: draft.name }), undefined, "info");
      onClose();
    } else setError(t("squads.builder.saveFailed"));
  };

  const title = exists ? t("squads.builder.titleEdit", { name: draft.name }) : t("squads.builder.title");

  return (
    <div
      className="ui-dialog-overlay cb-dialog-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="squad-builder-title"
        aria-busy={busy ? "true" : undefined}
        className="ui-dialog-content agent-template-dialog squad-builder-dialog"
      >
        <div className="agent-template-corner-actions">
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("squads.install.close")} disabled={busy} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="agent-template-body agent-template-scroll">
          <header className="squad-builder-head">
            <h2 id="squad-builder-title">{title}</h2>
            <p className="squad-install-muted">{t("squads.builder.description")}</p>
          </header>
          <div className="squad-builder-grid">
            <label className="squad-field">
              <span className="ui-label">{t("squads.builder.name")}</span>
              <input
                className="ui-input"
                data-size="sm"
                data-autofocus
                value={draft.name}
                placeholder={t("squads.builder.namePlaceholder")}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label className="squad-field">
              <span className="ui-label">{t("squads.builder.about")}</span>
              <input
                className="ui-input"
                data-size="sm"
                value={draft.description}
                placeholder={t("squads.builder.aboutPlaceholder")}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
          </div>
          <label className="squad-field">
            <span className="ui-label">{t("squads.install.folderName")}</span>
            <input className="ui-input" value={folderName ?? draft.name} maxLength={80} onChange={(event) => setFolderName(event.target.value)} />
          </label>
          <section className="agent-template-section" aria-labelledby="squad-builder-agents">
            <div className="squad-builder-section-head">
              <strong id="squad-builder-agents" className="squad-install-label">
                {t("squads.builder.agents")}
              </strong>
              <ActionMenu
                label={t("squads.builder.addFrom")}
                align="end"
                className="squad-template-menu"
                items={addItems}
                trigger={
                  <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm">
                    <Plus aria-hidden="true" />
                    {t("squads.builder.addAgent")}
                  </button>
                }
              />
            </div>
            {draft.members.length === 0 ? (
              <div className="squad-builder-empty">{t("squads.builder.empty")}</div>
            ) : (
              <ul className="squad-member-list">
                {draft.members.map((member, index) => (
                  <MemberEditor
                    key={member.id}
                    member={member}
                    index={index}
                    total={draft.members.length}
                    open={openId === member.id}
                    onToggle={() => setOpenId(openId === member.id ? null : member.id)}
                    onChange={(patch) => update(member.id, patch)}
                    onRemove={() =>
                      setDraft((current) => ({ ...current, members: withSingleLead(current.members.filter((item) => item.id !== member.id)) }))
                    }
                    onMove={(delta) => move(index, delta)}
                    onLead={() => setDraft((current) => ({ ...current, members: withSingleLead(current.members, member.id) }))}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
        <footer className="agent-template-actions">
          {error ? (
            <p className="squad-builder-error" role="alert">
              {error}
            </p>
          ) : exists ? (
            <button
              type="button"
              className="ui-button ui-button-variant-destructive-ghost ui-button-size-default agent-template-copy"
              disabled={busy}
              onClick={() => void remove()}
            >
              <Trash2 aria-hidden="true" />
              {confirmDelete ? t("squads.builder.deleteConfirm", { name: draft.name }) : t("squads.builder.delete")}
            </button>
          ) : null}
          <button type="button" className="ui-button ui-button-variant-outline ui-button-size-default" disabled={busy} onClick={() => void save(false)}>
            {busy ? t("squads.builder.saving") : t("squads.builder.save")}
          </button>
          <button
            type="button"
            className="ui-button ui-button-variant-default ui-button-size-default"
            disabled={busy || !workspace || !(folderName ?? draft.name).trim()}
            title={workspace ? undefined : t("squads.install.projectNone")}
            onClick={() => void save(true)}
          >
            {workspace && pendingSquad(draft.id, workspace) ? t("squads.install.reopenSaved") : t("squads.builder.saveInstall")}
          </button>
        </footer>
      </section>
    </div>
  );
}
