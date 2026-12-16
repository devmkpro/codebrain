/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { Brain, Copy, Cpu, FolderLock, FolderPlus, KeyRound, Pencil, Plus, Shuffle, Sparkles, Trash2, X } from "lucide-react";
import { AgentAccessPage } from "../../pages/access/AgentAccessPage";
import { useT } from "../../i18n";
import { agentsBridge, useAgentsStore } from "../../stores/agents-store";
import { useProvidersStore } from "../../stores/providers-store";
import { AGENT_LIMITS, type Agent, type AgentFolderMode, type AgentModelChoice, type AgentPatch, type AgentSkillInfo } from "../../types/agents";
import {
  AgentAvatar,
  AgentAvatarChoice,
  AVATAR_COLOR_CHOICES,
  avatarCandidateSeeds,
  avatarColorKey,
  Button,
  Input,
  Select,
  SettingsField,
  SettingsGroup,
  SettingsPanel,
  SettingsRow,
  Switch,
  Textarea,
} from "../ui/ob";
import { cliFolderSupport, type ProviderLike, type RegistryCli } from "./agent-launch";
import { useAgentsUi, type AgentSettingsPage } from "./use-agents";
import { HeatedAgentAvatar } from "./HeatedAgentAvatar";
import { useCustomAcpAgents, useSelectedKiroModels } from "./use-custom-acp";
import "./styles/agent-settings.css";
import "./agents.css";

/* Configurações do agente (C2.1), no padrão AgentSettingsPanel do OpenBot:
   Perfil na raiz (avatar, nome, título, para que serve) e páginas Modelo,
   Instruções, Pastas e acesso, Skills e Excluir. Cada campo salva sozinho. */

const PAGE_TITLE: Record<Exclude<AgentSettingsPage, null>, string> = {
  model: "agents.settings.model.title",
  instructions: "agents.settings.instructions.title",
  folders: "agents.settings.folders.title",
  skills: "agents.settings.skills.title",
  access: "access.agent.title",
  delete: "agents.settings.delete.title",
};

const MODE_KEY: Record<AgentFolderMode, string> = {
  workspace: "folderAccess.mode.workspace",
  "workspace+folders": "folderAccess.mode.workspacePlus",
  all: "folderAccess.mode.full",
};

function useRegistry(): RegistryCli[] | null {
  const [registry, setRegistry] = React.useState<RegistryCli[] | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    window.codeBrainApp?.cli?.registry?.()
      .then((list) => { if (!cancelled) setRegistry(list as RegistryCli[]); })
      .catch(() => { if (!cancelled) setRegistry([]); });
    return () => { cancelled = true; };
  }, []);
  return registry;
}

export interface AgentSettingsPanelProps {
  agentId: string;
  onClose: () => void;
}

export function AgentSettingsPanel({ agentId, onClose }: AgentSettingsPanelProps) {
  const t = useT();
  const agent = useAgentsStore((state) => state.agents.find((item) => item.id === agentId) ?? null);
  const loaded = useAgentsStore((state) => state.loaded);
  const page = useAgentsUi((state) => (state.settingsAgentId === agentId ? state.settingsPage : null));
  const setPage = (next: AgentSettingsPage) => useAgentsUi.setState({ settingsAgentId: agentId, settingsPage: next });
  const [error, setError] = React.useState<string | null>(null);
  const registry = useRegistry();
  const providers = useProvidersStore((state: any) => state.providers) as ProviderLike[];

  React.useEffect(() => {
    if (!loaded) void useAgentsStore.getState().load();
  }, [loaded]);
  React.useEffect(() => {
    if (!(useProvidersStore.getState() as any).loaded) void (useProvidersStore.getState() as any).load?.();
  }, []);

  const save = React.useCallback(async (patch: AgentPatch) => {
    const result = await useAgentsStore.getState().update(agentId, patch);
    setError(result.ok ? null : result.error ?? t("agents.settings.saveFailed"));
    return result.ok;
  }, [agentId, t]);

  if (!agent) {
    return (
      <SettingsPanel id="settings-side-panel" className="cb-agent-settings" title={t("agents.settings.title")} onClose={onClose} closeLabel={t("agents.settings.close")}>
        <p className="agent-settings-runtime-note">{loaded ? t("agents.settings.missing") : t("common.loading")}</p>
      </SettingsPanel>
    );
  }

  return (
    <SettingsPanel
      id="settings-side-panel"
      className="cb-agent-settings"
      aria-label={t("agents.settings.label", { name: agent.name })}
      title={page ? t(PAGE_TITLE[page]) : t("agents.settings.title")}
      onBack={page ? () => setPage(null) : undefined}
      backLabel={t("agents.settings.back")}
      onClose={onClose}
      closeLabel={t("agents.settings.close")}
    >
      <div className="agent-settings-page" data-page={page ?? "profile"}>
        {page === null && <ProfilePage agent={agent} providers={providers} registry={registry} save={save} openPage={setPage} />}
        {page === "model" && <ModelPage agent={agent} providers={providers} registry={registry} save={save} />}
        {page === "instructions" && <InstructionsPage agent={agent} save={save} />}
        {page === "folders" && <FoldersPage agent={agent} registry={registry} save={save} />}
        {page === "skills" && <SkillsPage agent={agent} save={save} />}
        {page === "access" && <AgentAccessPage agent={agent} save={save} />}
        {page === "delete" && <DeletePage agent={agent} onCancel={() => setPage(null)} onError={setError} />}
        {error && <p className="agent-settings-save-error" role="alert">{error}</p>}
      </div>
    </SettingsPanel>
  );
}

type Save = (patch: AgentPatch) => Promise<boolean>;

function cliLabel(cli: string, registry: RegistryCli[] | null, providers: ProviderLike[]): string {
  return registry?.find((entry) => entry.id === cli)?.label ?? providers.find((p) => p.host === cli)?.label ?? cli;
}

// ── Perfil (raiz) ────────────────────────────────────────────────────────────

function useField(value: string, onCommit: (value: string) => void) {
  const [draft, setDraft] = React.useState(value);
  const dirty = React.useRef(false);
  React.useEffect(() => {
    if (!dirty.current) setDraft(value);
  }, [value]);
  return {
    value: draft,
    onValueChange: (next: string) => { dirty.current = true; setDraft(next); },
    onBlur: () => {
      if (dirty.current && draft !== value) onCommit(draft);
      dirty.current = false;
    },
  };
}

function ProfilePage({ agent, providers, registry, save, openPage }: { agent: Agent; providers: ProviderLike[]; registry: RegistryCli[] | null; save: Save; openPage: (page: AgentSettingsPage) => void }) {
  const t = useT();
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [batch, setBatch] = React.useState(0);
  const name = useField(agent.name, (value) => { if (value.trim()) void save({ name: value }); });
  const title = useField(agent.title, (value) => void save({ title: value }));
  const description = useField(agent.description, (value) => void save({ description: value }));
  const seeds = React.useMemo(() => avatarCandidateSeeds(agent.id, agent.avatar.seed, batch).slice(0, 12), [agent.id, agent.avatar.seed, batch]);
  const support = cliFolderSupport(agent.cli, registry);
  const skillsValue = agent.skills.length === 0 ? t("agents.settings.skills.all") : t("agents.settings.skills.count", { count: agent.skills.length });
  const modelValue = [cliLabel(agent.cli, registry, providers), agent.model].filter(Boolean).join(" · ");
  const duplicate = async () => {
    const result = await useAgentsStore.getState().duplicate(agent.id);
    if (result.ok && result.agent) useAgentsUi.getState().openSettings(result.agent.id);
  };

  return (
    <>
      <div className="agent-settings-avatar-picker">
        <button
          type="button"
          className="agent-settings-avatar"
          aria-label={t("agents.settings.avatar.edit")}
          aria-expanded={editorOpen ? "true" : "false"}
          onClick={() => setEditorOpen((open) => !open)}
        >
          <HeatedAgentAvatar agentId={agent.id} seed={agent.avatar.seed} color={agent.avatar.color} size={88} motion="always" glyph />
          <span className="agent-settings-avatar-badge" aria-hidden="true">
            <Pencil className="agent-settings-avatar-badge-icon" />
          </span>
        </button>
        {editorOpen && (
          <div className="avatar-editor cb-avatar-editor-inline" role="group" aria-label={t("agents.settings.avatar.editor")}>
            <div className="avatar-editor-heading">
              <span>{t("agents.settings.avatar.face")}</span>
              <div className="avatar-editor-actions">
                <button type="button" className="ui-button ui-button-variant-outline ui-button-size-icon-sm" aria-label={t("agents.settings.avatar.shuffle")} title={t("agents.settings.avatar.shuffle")} onClick={() => setBatch((b) => b + 1)}>
                  <Shuffle aria-hidden />
                </button>
              </div>
            </div>
            <div className="avatar-face-grid avatar-shape-grid" role="group" aria-label={t("agents.settings.avatar.faces")}>
              {seeds.map((seed, index) => (
                <AgentAvatarChoice
                  key={seed}
                  seed={seed}
                  color={agent.avatar.color}
                  size={40}
                  selected={seed === agent.avatar.seed}
                  label={t("agents.setup.faceOption", { number: index + 1 })}
                  onSelect={(next) => void save({ avatar: { ...agent.avatar, seed: next } })}
                />
              ))}
            </div>
            <div className="avatar-editor-divider" />
            <div className="avatar-editor-heading"><span>{t("agents.setup.color")}</span></div>
            <div className="avatar-color-grid" role="group" aria-label={t("agents.setup.color")}>
              <button
                type="button"
                className="avatar-color-swatch avatar-color-swatch-auto cb-color-auto"
                aria-label={t("agents.setup.colorAutomatic")}
                aria-pressed={agent.avatar.color === null ? "true" : "false"}
                onClick={() => void save({ avatar: { ...agent.avatar, color: null } })}
              />
              {AVATAR_COLOR_CHOICES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="avatar-color-swatch"
                  style={{ background: option.fallback }}
                  aria-label={t("agents.setup.colorOption", { color: t(avatarColorKey(option.id)) })}
                  aria-pressed={agent.avatar.color === option.id ? "true" : "false"}
                  onClick={() => void save({ avatar: { ...agent.avatar, color: option.id } })}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <SettingsField label={t("agents.settings.name")}>
        <Input {...name} maxLength={AGENT_LIMITS.name} aria-label={t("agents.settings.name")} invalid={!name.value.trim()} />
      </SettingsField>
      <SettingsField label={t("agents.settings.agentTitle")}>
        <Input {...title} maxLength={AGENT_LIMITS.title} placeholder={t("agents.settings.agentTitlePlaceholder")} aria-label={t("agents.settings.agentTitle")} />
      </SettingsField>
      <SettingsField label={t("agents.settings.description")}>
        <Textarea {...description} rows={3} className="settings-instructions-input settings-description-input" maxLength={AGENT_LIMITS.description} placeholder={t("agents.setup.purposePlaceholder")} aria-label={t("agents.settings.description")} />
      </SettingsField>

      <SettingsGroup inset title={t("agents.settings.groups.brain")} className="agent-settings-runtime-rows">
        <SettingsRow icon={<Cpu />} label={t("agents.settings.model.title")} value={<span className="cb-row-value">{modelValue}</span>} onClick={() => openPage("model")} />
        <SettingsRow icon={<Brain />} label={t("agents.settings.instructions.title")} value={agent.instructions.trim() ? t("agents.settings.instructions.set") : t("agents.settings.instructions.empty")} onClick={() => openPage("instructions")} />
      </SettingsGroup>
      <SettingsGroup inset title={t("agents.settings.groups.rules")}>
        <SettingsRow
          icon={<FolderLock />}
          label={t("agents.settings.folders.title")}
          value={<span className="cb-row-value">{t(MODE_KEY[agent.folderAccess.mode])}</span>}
          onClick={() => openPage("folders")}
          data-level={support.level}
        />
        <SettingsRow icon={<Sparkles />} label={t("agents.settings.skills.title")} value={skillsValue} onClick={() => openPage("skills")} />
          {/* C6.1 (FAZ TUDO 2): máquinas do cofre concedidas a este agente. */}
          <SettingsRow icon={<KeyRound />} label={t("access.agent.title")} value={t("access.agent.count", { count: agent.accessHostIds?.length ?? 0 })} onClick={() => openPage("access")} />
      </SettingsGroup>
      <SettingsGroup inset>
        <SettingsRow icon={<Copy />} label={t("agents.settings.duplicate")} chevron={false} onClick={() => void duplicate()} />
        <SettingsRow icon={<Trash2 />} className="cb-danger-row" label={t("agents.settings.delete.title")} onClick={() => openPage("delete")} />
      </SettingsGroup>
    </>
  );
}

// ── Modelo e reservas ────────────────────────────────────────────────────────

function ModelPage({ agent, providers, registry, save }: { agent: Agent; providers: ProviderLike[]; registry: RegistryCli[] | null; save: Save }) {
  const t = useT();
  const customAgents = useCustomAcpAgents();
  const kiro = useSelectedKiroModels(customAgents, agent.cli, agent.paneIds.at(-1));
  const usable = providers.filter((p) => p.host && (p.models?.length ?? 0) > 0);
  const hasCustomKiro = customAgents.some((entry) => entry.kind === "kiro");
  const hosts = [...new Set([...usable.filter((p) => !hasCustomKiro || p.host !== "kiro").map((p) => p.host!), ...customAgents.map((item) => item.id)])];
  if (!hosts.includes(agent.cli)) hosts.unshift(agent.cli);
  const cliOptions = hosts.map((host) => {
    const entry = registry?.find((item) => item.id === host);
    const custom = customAgents.find((item) => item.id === host);
    const missing = !custom && (entry ? !entry.found : !usable.some((p) => p.host === host));
    return { value: host, label: custom?.name ?? cliLabel(host, registry, providers), disabled: missing && host !== agent.cli, reason: missing ? t("agents.settings.model.notInstalled") : undefined };
  });
  const modelOptionsFor = (cli: string) => {
    const list = usable.filter((p) => p.host === cli);
    return list.flatMap((p) => (p.models ?? []).map((model) => ({ value: `${p.id}\u0000${model}`, label: list.length > 1 ? `${model} · ${p.label ?? p.id}` : model })));
  };
  const modelOptions = kiro.selected ? kiro.options : modelOptionsFor(agent.cli);
  const allModels = usable.flatMap((p) => (p.models ?? []).map((model) => ({ value: `${p.id}\u0000${model}`, label: `${model} · ${cliLabel(p.host!, registry, providers)}` })));
  const modelProvider = kiro.selected?.id ?? agent.providerId;
  const current = modelProvider && agent.model ? `${modelProvider}\u0000${agent.model}` : null;
  const backups = agent.backupModels;
  const setBackups = (next: AgentModelChoice[]) => void save({ backupModels: next });
  const [adding, setAdding] = React.useState(false);

  return (
    <>
      <SettingsGroup inset className="agent-settings-runtime-rows">
        <SettingsRow
          label={t("agents.setup.cli")}
          control={
            <Select
              className="agent-settings-runtime-select"
              options={cliOptions}
              value={agent.cli}
              onChange={(cli) => {
                const provider = usable.find((p) => p.host === cli);
                void save({ cli, providerId: provider?.id ?? null, model: provider?.models?.[0] ?? null });
              }}
            />
          }
        />
        <SettingsRow
          label={t("agents.setup.model")}
          control={
            <Select
              className="agent-settings-runtime-select"
              options={modelOptions}
              value={current}
              disabled={modelOptions.length === 0}
              placeholder={t(kiro.loading ? "modelPicker.loadingModels" : "agents.setup.modelNone")}
              onChange={(value) => {
                const [providerId, model] = value.split("\u0000");
                void save({ providerId: kiro.selected ? null : providerId, model });
              }}
            />
          }
        />
      </SettingsGroup>
      {kiro.failed && <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={kiro.retry}>{t("modelPicker.retryModels")}</button>}
      {agent.cli === "codex" && <SettingsRow label={t("agents.effort")} control={
        <Select className="agent-settings-runtime-select" value={agent.effort ?? (agent.model === "gpt-6.2-sol" ? "medium" : "default")}
          options={["default", "low", "medium", "high"].map(value => ({ value, label: t(`agents.effort.${value}`) }))}
          onChange={value => void save({ effort: value === "low" || value === "medium" || value === "high" ? value : null })} />
      } />}
      <p className="agent-settings-runtime-note">{t("agents.settings.model.restartNote")}</p>

      <SettingsGroup inset title={t("agents.settings.model.backups")}>
        {backups.length === 0 && <p className="agent-settings-runtime-note cb-group-empty">{t("agents.settings.model.backupsEmpty")}</p>}
        {backups.map((backup, index) => (
          <SettingsRow
            key={`${backup.providerId}:${backup.model}`}
            label={<span className="cb-row-value">{index + 1}. {backup.model}</span>}
            control={
              <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("agents.settings.model.backupRemove", { model: backup.model })} title={t("common.delete")} onClick={() => setBackups(backups.filter((_, i) => i !== index))}>
                <X aria-hidden />
              </button>
            }
          />
        ))}
        {adding ? (
          <SettingsRow
            label={t("agents.settings.model.backupAdd")}
            control={
              <Select
                className="agent-settings-runtime-select"
                options={allModels.filter((option) => option.value !== current && !backups.some((b) => `${b.providerId}\u0000${b.model}` === option.value))}
                value={null}
                placeholder={t("agents.settings.model.backupChoose")}
                onChange={(value) => {
                  const [providerId, model] = value.split("\u0000");
                  setAdding(false);
                  setBackups([...backups, { providerId, model }]);
                }}
              />
            }
          />
        ) : (
          backups.length < AGENT_LIMITS.backupModels && (
            <SettingsRow icon={<Plus />} label={t("agents.settings.model.backupAdd")} chevron={false} disabled={allModels.length === 0} onClick={() => setAdding(true)} />
          )
        )}
      </SettingsGroup>
      <p className="agent-settings-runtime-note">{t("agents.settings.model.backupsNote", { max: AGENT_LIMITS.backupModels })}</p>
    </>
  );
}

// ── Instruções ───────────────────────────────────────────────────────────────

function InstructionsPage({ agent, save }: { agent: Agent; save: Save }) {
  const t = useT();
  const field = useField(agent.instructions, (value) => void save({ instructions: value }));
  const tooLong = field.value.length > AGENT_LIMITS.instructions;
  return (
    <>
      <p className="agent-settings-runtime-note">{t("agents.settings.instructions.note")}</p>
      <SettingsField label={t("agents.settings.instructions.label")}>
        <Textarea {...field} rows={16} invalid={tooLong} className="settings-instructions-input cb-instructions-input" placeholder={t("agents.settings.instructions.placeholder")} aria-label={t("agents.settings.instructions.label")} />
      </SettingsField>
      <p className={`agent-settings-runtime-note${tooLong ? " cb-text-danger" : ""}`} aria-live="polite">
        {t("agents.settings.instructions.counter", { count: field.value.length.toLocaleString(), max: AGENT_LIMITS.instructions.toLocaleString() })}
      </p>
    </>
  );
}

// ── Pastas e acesso (C5) ─────────────────────────────────────────────────────

function FoldersPage({ agent, registry, save }: { agent: Agent; registry: RegistryCli[] | null; save: Save }) {
  const t = useT();
  const support = cliFolderSupport(agent.cli, registry);
  const access = agent.folderAccess;
  const setMode = (mode: AgentFolderMode) => void save({ folderAccess: { ...access, mode } });
  const add = async () => {
    const folder = await agentsBridge()?.pickFolder({ title: t("agents.settings.folders.pick") }).catch(() => null);
    if (!folder || access.folders.some((item) => item.path.toLowerCase() === folder.toLowerCase())) return;
    void save({ folderAccess: { mode: "workspace+folders", folders: [...access.folders, { path: folder, write: !support.readOnlyFolders }] } });
  };
  const modes: AgentFolderMode[] = ["workspace", "workspace+folders", "all"];
  return (
    <>
      <div className="cb-folder-modes" role="radiogroup" aria-label={t("agents.settings.folders.title")}>
        {modes.map((mode) => (
          <label key={mode} className="cb-folder-mode" data-checked={access.mode === mode ? "" : undefined}>
            <input type="radio" name={`folder-mode-${agent.id}`} checked={access.mode === mode} onChange={() => setMode(mode)} />
            <span>
              <strong>{t(MODE_KEY[mode])}</strong>
              <small>{t(`agents.settings.folders.modeHint.${mode === "workspace+folders" ? "workspacePlus" : mode}`)}</small>
            </span>
          </label>
        ))}
      </div>

      {access.mode !== "all" && support.level !== "enforced" && (
        <p className="agent-settings-runtime-note cb-folder-note" data-level={support.level} role="note">{t(support.noteKey) || support.note}</p>
      )}

      {access.mode === "workspace+folders" && (
        <SettingsGroup inset title={t("agents.settings.folders.extra")}>
          {access.folders.length === 0 && <p className="agent-settings-runtime-note cb-group-empty">{t("agents.settings.folders.empty")}</p>}
          {access.folders.map((folder, index) => (
            <SettingsRow
              key={folder.path}
              label={<span className="cb-row-value cb-path" dir="ltr" title={folder.path}>{folder.path}</span>}
              control={
                <span className="cb-folder-controls">
                  <Select
                    size="sm"
                    className="agent-settings-runtime-select"
                    options={[
                      { value: "read", label: t("folderAccess.access.read"), disabled: !support.readOnlyFolders, reason: support.readOnlyFolders ? undefined : t(support.noteKey) },
                      { value: "write", label: t("folderAccess.access.write") },
                    ]}
                    value={folder.write || !support.readOnlyFolders ? "write" : "read"}
                    onChange={(value) => {
                      const folders = access.folders.map((item, i) => (i === index ? { ...item, write: value === "write" } : item));
                      void save({ folderAccess: { ...access, folders } });
                    }}
                  />
                  <button
                    type="button"
                    className="ui-button ui-button-variant-ghost ui-button-size-icon-sm"
                    aria-label={t("agents.settings.folders.remove", { path: folder.path })}
                    title={t("common.delete")}
                    onClick={() => void save({ folderAccess: { ...access, folders: access.folders.filter((_, i) => i !== index) } })}
                  >
                    <X aria-hidden />
                  </button>
                </span>
              }
            />
          ))}
          <SettingsRow icon={<FolderPlus />} label={t("agents.settings.folders.add")} chevron={false} disabled={access.folders.length >= AGENT_LIMITS.folders} onClick={() => void add()} />
        </SettingsGroup>
      )}
      <p className="agent-settings-runtime-note">{t("agents.settings.folders.restartNote")}</p>
    </>
  );
}

// ── Skills ───────────────────────────────────────────────────────────────────

function SkillsPage({ agent, save }: { agent: Agent; save: Save }) {
  const t = useT();
  const [skills, setSkills] = React.useState<AgentSkillInfo[] | null>(useAgentsStore.getState().skills);
  React.useEffect(() => {
    let cancelled = false;
    void useAgentsStore.getState().loadSkills().then((list) => { if (!cancelled) setSkills(list); });
    return () => { cancelled = true; };
  }, []);
  const all = agent.skills.length === 0;
  const toggle = (id: string, on: boolean) => {
    const base = all ? (skills ?? []).map((skill) => skill.id) : agent.skills;
    const next = on ? [...new Set([...base, id])] : base.filter((item) => item !== id);
    if (next.length === 0) return; // sem nenhuma skill liberada, "todas" voltaria a valer: mantém ao menos uma.
    void save({ skills: next });
  };
  return (
    <>
      <SettingsGroup inset>
        <SettingsRow
          label={t("agents.settings.skills.allLabel")}
          control={
            <Switch
              size="sm"
              aria-label={t("agents.settings.skills.allLabel")}
              checked={all}
              disabled={!skills || skills.length === 0}
              onCheckedChange={(checked) => void save({ skills: checked ? [] : (skills ?? []).map((skill) => skill.id) })}
            />
          }
        />
      </SettingsGroup>
      <p className="agent-settings-runtime-note">{t("agents.settings.skills.note")}</p>
      {skills === null && <p className="agent-settings-runtime-note">{t("common.loading")}</p>}
      {skills?.length === 0 && <p className="agent-settings-runtime-note cb-group-empty">{t("agents.settings.skills.none")}</p>}
      {skills && skills.length > 0 && (
        <SettingsGroup inset title={t("agents.settings.skills.installed", { count: skills.length })}>
          {skills.map((skill) => (
            <SettingsRow
              key={skill.id}
              label={
                <span className="cb-skill-label">
                  <strong>{skill.name}</strong>
                  {skill.description && <small title={skill.description}>{skill.description}</small>}
                </span>
              }
              control={
                <Switch
                  size="sm"
                  aria-label={skill.name}
                  checked={all || agent.skills.includes(skill.id)}
                  disabled={all}
                  onCheckedChange={(checked) => toggle(skill.id, checked)}
                />
              }
            />
          ))}
        </SettingsGroup>
      )}
    </>
  );
}

// ── Excluir ──────────────────────────────────────────────────────────────────

function DeletePage({ agent, onCancel, onError }: { agent: Agent; onCancel: () => void; onError: (error: string | null) => void }) {
  const t = useT();
  const [pending, setPending] = React.useState(false);
  const remove = async () => {
    setPending(true);
    const result = await useAgentsUi.getState().removeWithUndo(agent.id);
    setPending(false);
    if (!result.ok) onError(result.error ?? t("errors.unknown"));
  };
  return (
    <div className="cb-agent-delete">
      <AgentAvatar seed={agent.avatar.seed} color={agent.avatar.color} size={56} mood="asleep" motion="idle" />
      <p><strong>{t("agents.settings.delete.question", { name: agent.name })}</strong></p>
      <p className="agent-settings-runtime-note">{agent.paneIds.length > 0 ? t("agents.settings.delete.noteLive") : t("agents.settings.delete.note")}</p>
      <div className="cb-agent-delete-actions">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>{t("common.cancel")}</Button>
        <Button type="button" variant="destructive" onClick={() => void remove()} loading={pending} loadingLabel={t("agents.settings.delete.pending")}>
          {t("agents.settings.delete.confirm")}
        </Button>
      </div>
    </div>
  );
}
