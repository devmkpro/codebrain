/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { FolderOpen } from "lucide-react";
import { useT } from "../../i18n";
import { useAgentsStore, agentsBridge } from "../../stores/agents-store";
import { useProvidersStore } from "../../stores/providers-store";
import { AGENT_LIMITS, type Agent, type AvatarColorId } from "../../types/agents";
import { AgentAvatar, AVATAR_COLOR_CHOICES, avatarCandidateSeeds, avatarColorKey, Button, Field, Input, Select, Textarea } from "../ui/ob";
import { useCliLogin } from "../cli-login/use-cli-login";
import { activeWorkspace, defaultCliChoice, openAgent, type ProviderLike, type RegistryCli } from "./agent-launch";
import { AGENT_TEMPLATES, templateKey, type AgentTemplate } from "./agent-templates";
import { firstSuggestion, ProjectPicker, useProjects } from "../projects";
import { SquadGallery } from "../../squads/ui/SquadGallery";
import { useCustomAcpAgents, useSelectedKiroModels } from "./use-custom-acp";
import "./styles/first-agent-setup.css";
import "./styles/agent-template.css";
import "./agents.css";

/* Criar agente (C2), no desenho do FirstAgentSetup do OpenBot: avatar vivo,
   cor, rosto, nome, para que serve, CLI e modelo já escolhidos pela
   autodetecção, projeto ativo e a galeria de modelos ao lado. */

export const FIRST_AGENT_AVATAR_SEEDS = avatarCandidateSeeds("first-bot", "first-bot", 0).slice(0, 12);

export interface AgentDraft {
  name: string;
  description: string;
  instructions: string;
  title: string;
  avatarSeed: string;
  color: AvatarColorId | null;
  templateId: string | null;
  cli: string | null;
  providerId: string | null;
  model: string | null;
  workspacePath: string | null;
}

export function createAgentDraft(random: () => number = Math.random): AgentDraft {
  const seed = FIRST_AGENT_AVATAR_SEEDS[Math.min(FIRST_AGENT_AVATAR_SEEDS.length - 1, Math.floor(random() * FIRST_AGENT_AVATAR_SEEDS.length))] ?? "first-bot";
  return { name: "", description: "", instructions: "", title: "", avatarSeed: seed, color: null, templateId: null, cli: null, providerId: null, model: null, workspacePath: null };
}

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

export interface FirstAgentSetupProps {
  mode?: "first" | "additional";
  /** Modelo pré-escolhido (galeria ou squads). */
  templateId?: string | null;
  onCancel?: () => void;
  /** Depois de criar. Padrão: abre o agente. */
  onCreated?: (agent: Agent) => void;
  onProjectPick?: (path: string) => void;
}

export function FirstAgentSetup({ mode = "first", templateId = null, onCancel, onCreated, onProjectPick }: FirstAgentSetupProps) {
  const t = useT();
  const providers = useProvidersStore((state: any) => state.providers) as ProviderLike[];
  const providersLoaded = useProvidersStore((state: any) => state.loaded) as boolean;
  const registry = useRegistry();
  const customAgents = useCustomAcpAgents();
  const { statusFor } = useCliLogin();
  const [draft, setDraft] = React.useState<AgentDraft>(() => ({ ...createAgentDraft(), workspacePath: activeWorkspace() }));
  const kiro = useSelectedKiroModels(customAgents, draft.cli);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const titleId = React.useId();
  const [pickerOpen, setPickerOpen] = React.useState(false);
  // Sem projeto ativo, sugere o recente mais novo (ou o repositório detectado mais recente).
  const projects = useProjects(!draft.workspacePath);
  const [suggested, setSuggested] = React.useState(false);
  React.useEffect(() => {
    if (draft.workspacePath) return;
    const path = firstSuggestion(projects.data);
    if (path) {
      setDraft((d) => (d.workspacePath ? d : { ...d, workspacePath: path }));
      setSuggested(true);
    }
  }, [projects.data, draft.workspacePath]);

  React.useEffect(() => {
    if (!providersLoaded) void (useProvidersStore.getState() as any).load?.();
  }, [providersLoaded]);

  const usable = React.useMemo(() => providers.filter((p) => p.host && (p.models?.length ?? 0) > 0), [providers]);
  const detectedKiro = customAgents.find((agent) => agent.kind === "kiro");

  // CLI e modelo autodetectados: o primeiro CLI instalado e conectado.
  React.useEffect(() => {
    if (!submitting && draft.cli === "kiro" && detectedKiro) {
      setDraft((d) => d.cli === "kiro" ? { ...d, cli: detectedKiro.id, providerId: null, model: null } : d);
      return;
    }
    if (draft.cli || usable.length === 0) return;
    const choice = defaultCliChoice(usable, registry, (cli) => {
      const state = statusFor(cli)?.state;
      return state === "signed-in" ? true : state === "signed-out" ? false : undefined;
    });
    if (choice) setDraft((d) => (d.cli ? d : { ...d, ...choice }));
  }, [usable, registry, statusFor, draft.cli, detectedKiro, submitting]);

  const update = (patch: Partial<AgentDraft>) => {
    if (submitting) return;
    setDraft((d) => {
      const next = { ...d, ...patch };
      const template = AGENT_TEMPLATES.find((item) => item.id === next.templateId);
      const keeps = template && next.name === t(templateKey(template, "name")) && next.description === t(templateKey(template, "description"));
      return { ...next, templateId: keeps ? next.templateId : null };
    });
  };

  const selectTemplate = React.useCallback((template: AgentTemplate) => {
    if (submitting) return;
    setDraft((d) => ({
      ...d,
      name: t(templateKey(template, "name")),
      title: t(templateKey(template, "title")),
      description: t(templateKey(template, "description")),
      instructions: t(templateKey(template, "instructions")),
      avatarSeed: template.avatarSeed,
      color: template.color,
      templateId: template.id,
    }));
  }, [submitting, t]);

  React.useEffect(() => {
    const template = AGENT_TEMPLATES.find((item) => item.id === templateId);
    if (template) selectTemplate(template);
    // só na abertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId]);

  React.useEffect(() => {
    if (mode !== "additional" || !onCancel) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !submitting) {
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mode, onCancel, submitting]);

  const cliOptions = React.useMemo(() => {
    const seen = new Map<string, string>();
    const hasCustomKiro = customAgents.some((agent) => agent.kind === "kiro");
    for (const provider of usable) {
      if (hasCustomKiro && provider.host === "kiro") continue;
      if (!seen.has(provider.host!)) seen.set(provider.host!, registry?.find((entry) => entry.id === provider.host)?.label ?? provider.label ?? provider.host!);
    }
    for (const agent of customAgents) seen.set(agent.id, agent.name);
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [usable, registry, customAgents]);
  const cliProviders = usable.filter((p) => p.host === draft.cli);
  const modelOptions = kiro.selected ? kiro.options : cliProviders.flatMap((p) => (p.models ?? []).map((model) => ({ value: `${p.id}\u0000${model}`, label: cliProviders.length > 1 ? `${model} · ${p.label ?? p.id}` : model })));
  const modelProvider = kiro.selected?.id ?? draft.providerId;
  const modelValue = modelProvider && draft.model ? `${modelProvider}\u0000${draft.model}` : null;

  const name = draft.name.trim();
  const tooLong = draft.description.length > AGENT_LIMITS.description;
  const canSubmit = Boolean(name) && !tooLong && !submitting && Boolean(draft.cli) && Boolean(draft.workspacePath);
  const displayName = name || t("agents.setup.nameFallback");

  const pickProject = () => setPickerOpen(true);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !draft.cli) return;
    setSubmitting(true);
    setError(null);
    const result = await useAgentsStore.getState().create({
      name,
      title: draft.title,
      description: draft.description,
      instructions: draft.instructions,
      avatar: { style: "plush", seed: draft.avatarSeed, color: draft.color },
      cli: draft.cli,
      providerId: draft.providerId,
      model: draft.model,
      workspacePath: draft.workspacePath ?? activeWorkspace(),
      templateId: draft.templateId,
    });
    if (!result.ok || !result.agent) {
      setSubmitting(false);
      setError(result.error ?? t("errors.unknown"));
      return;
    }
    if (onCreated) onCreated(result.agent);
    else {
      const opened = await openAgent(result.agent);
      if (!opened.ok) {
        setSubmitting(false);
        setError(opened.error ?? t("agents.launch.failed"));
        return;
      }
    }
    setSubmitting(false);
    onCancel?.();
  };

  const noCli = providersLoaded && cliOptions.length === 0;

  return (
    <main className="conversation-panel first-agent-setup-panel" aria-labelledby={titleId} data-mode={mode}>
      <header className="window-drag first-agent-setup-header">
        <div className="first-agent-header-identity" data-avatar-seed={draft.avatarSeed}>
          <AgentAvatar seed={draft.avatarSeed} color={draft.color} size={28} motion="idle" />
          <h1 aria-live="polite">{displayName}</h1>
        </div>
        {mode === "additional" && onCancel && (
          <Button type="button" variant="ghost" size="sm" className="first-agent-cancel no-drag" disabled={submitting} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
      </header>

      <div className="first-agent-setup-content">
        <form className="first-agent-editor" onSubmit={(event) => void submit(event)}>
          <h2 id={titleId} className="sr-only">{mode === "additional" ? t("agents.setup.titleAdditional") : t("agents.setup.titleFirst")}</h2>

          <div className="first-agent-live-avatar" data-avatar-seed={draft.avatarSeed}>
            <AgentAvatar seed={draft.avatarSeed} color={draft.color} size={96} motion="idle" glyph />
          </div>

          <fieldset className="first-agent-avatar-fieldset first-agent-color-fieldset" disabled={submitting}>
            <legend className="sr-only">{t("agents.setup.color")}</legend>
            <div className="first-agent-color-options">
              <button
                type="button"
                className="ui-button ui-button-variant-ghost ui-button-size-sm first-agent-color-choice"
                aria-label={t("agents.setup.colorAutomatic")}
                aria-pressed={draft.color === null ? "true" : "false"}
                onClick={() => update({ color: null })}
              >
                <span className="first-agent-color-swatch cb-color-auto" />
              </button>
              {AVATAR_COLOR_CHOICES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="ui-button ui-button-variant-ghost ui-button-size-sm first-agent-color-choice"
                  aria-label={t("agents.setup.colorOption", { color: t(avatarColorKey(option.id)) })}
                  aria-pressed={draft.color === option.id ? "true" : "false"}
                  onClick={() => update({ color: option.id })}
                >
                  <span className="first-agent-color-swatch" style={{ background: option.fallback }} />
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="first-agent-avatar-fieldset first-agent-face-fieldset" disabled={submitting}>
            <legend className="sr-only">{t("agents.setup.face")}</legend>
            <div className="first-agent-face-options">
              {FIRST_AGENT_AVATAR_SEEDS.map((seed, index) => (
                <button
                  key={seed}
                  type="button"
                  className="ui-button ui-button-variant-ghost ui-button-size-sm first-agent-face-choice"
                  aria-label={t("agents.setup.faceOption", { number: index + 1 })}
                  aria-pressed={draft.avatarSeed === seed ? "true" : "false"}
                  onClick={() => update({ avatarSeed: seed })}
                >
                  <AgentAvatar seed={seed} color={draft.color} size={36} motion="idle" />
                </button>
              ))}
            </div>
          </fieldset>

          <div className="first-agent-fields">
            <Field label={t("agents.setup.name")} required>
              <Input
                value={draft.name}
                maxLength={AGENT_LIMITS.name}
                autoComplete="off"
                placeholder={t("agents.setup.namePlaceholder")}
                disabled={submitting}
                onValueChange={(value) => update({ name: value })}
              />
            </Field>
            <Field label={t("agents.setup.purpose")} error={tooLong ? t("agents.setup.tooLong", { max: AGENT_LIMITS.description }) : undefined}>
              <Textarea
                value={draft.description}
                rows={2}
                invalid={tooLong}
                placeholder={t("agents.setup.purposePlaceholder")}
                disabled={submitting}
                onValueChange={(value) => update({ description: value })}
              />
            </Field>
            <div className="cb-agent-setup-row">
              <Field label={t("agents.setup.cli")}>
                <Select
                  options={cliOptions}
                  value={draft.cli}
                  disabled={submitting || cliOptions.length === 0}
                  placeholder={providersLoaded ? t("agents.setup.cliNone") : t("common.loading")}
                  onChange={(cli) => {
                    const provider = usable.find((p) => p.host === cli);
                    update({ cli, providerId: provider?.id ?? null, model: provider?.models?.[0] ?? null });
                  }}
                />
              </Field>
              <Field label={t("agents.setup.model")}>
                <Select
                  options={modelOptions}
                  value={modelValue}
                  disabled={submitting || modelOptions.length === 0}
                  placeholder={t(kiro.loading ? "modelPicker.loadingModels" : "agents.setup.modelNone")}
                  onChange={(value) => {
                    const [providerId, model] = value.split("\u0000");
                    update({ providerId: kiro.selected ? null : providerId, model });
                  }}
                />
                {kiro.failed && <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={kiro.retry}>{t("modelPicker.retryModels")}</Button>}
              </Field>
            </div>
            {noCli && <p className="cb-agent-setup-hint" role="status">{t("agents.setup.noCliHint")}</p>}
            <Field label={t("agents.setup.project")}>
              <div className="cb-agent-project">
                <span className="cb-agent-project-path" title={draft.workspacePath ?? undefined} dir="ltr" data-suggested={suggested ? "" : undefined}>
                  {draft.workspacePath ?? t("agents.setup.projectNone")}
                </span>
                <Button type="button" variant="outline" size="sm" disabled={submitting} onClick={pickProject}>
                  <FolderOpen aria-hidden />
                  {draft.workspacePath ? t("agents.setup.projectChange") : t("agents.setup.projectPick")}
                </Button>
              </div>
              {!draft.workspacePath && <p className="cb-agent-project-hint" role="status">{t("agents.setup.projectRequired")}</p>}
              {draft.workspacePath && suggested && <p className="cb-agent-project-hint">{t("agents.setup.projectSuggested")}</p>}
            </Field>
          </div>

          {error && <p className="first-agent-error" role="alert">{error}</p>}

          <div className="first-agent-submit-actions">
            <Button type="submit" className="first-agent-submit" disabled={!canSubmit} loading={submitting} loadingLabel={t("agents.setup.creating")}>
              {t("agents.setup.create")}
            </Button>
          </div>
        </form>

        <section className="first-agent-suggestions" aria-labelledby={`${titleId}-suggestions`}>
          <h2 id={`${titleId}-suggestions`}>{t("agents.setup.suggestions")}</h2>
          <div className="first-agent-suggestion-viewport">
            <ul className="first-agent-suggestion-list">
              {AGENT_TEMPLATES.map((template) => (
                <li key={template.id} className="first-agent-suggestion-item">
                  <button
                    type="button"
                    className="ui-button ui-button-variant-ghost first-agent-suggestion-card"
                    aria-label={t("agents.setup.suggestionLabel", { name: t(templateKey(template, "name")), description: t(templateKey(template, "description")) })}
                    aria-pressed={draft.templateId === template.id ? "true" : "false"}
                    disabled={submitting}
                    onClick={() => selectTemplate(template)}
                  >
                    <AgentAvatar seed={template.avatarSeed} color={template.color} size={44} motion="hover" />
                    <span>
                      <strong>{t(templateKey(template, "name"))}</strong>
                      <small>{t(templateKey(template, "title"))}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {/* Na primeira abertura o shell já mostra a galeria logo abaixo (ShellV2). */}
          {mode === "additional" && <SquadGallery limit={3} className="cb-first-agent-squads" />}
        </section>
      </div>
      <ProjectPicker
        open={pickerOpen}
        current={draft.workspacePath}
        onClose={() => setPickerOpen(false)}
        onPick={(path) => {
          setSuggested(false);
          update({ workspacePath: path });
          onProjectPick?.(path);
        }}
      />
    </main>
  );
}
