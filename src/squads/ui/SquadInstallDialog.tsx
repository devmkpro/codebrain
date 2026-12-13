/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/features/agents/AgentTemplateInstallDialog.tsx e
   AgentTemplateSections.tsx, reescritos em React para um time de agentes. */
import React from "react";
import { AlertTriangle, ChevronRight, Folder, Pencil, X } from "lucide-react";
import { AgentAvatar } from "../../components/ui/ob/AgentAvatar";
import { Badge } from "../../components/ui/ob/Badge";
import { useModalsStore } from "../../stores/modals-store";
import { useText } from "../i18n";
import { pendingSquad, planSquadInstall, type SquadModelOverride } from "../install";
import { recordToDraft, type CustomSquadDraft } from "../custom";
import { useActiveProject, useSquadInstaller } from "../use-squad-installer";
import { usableProviders, type SquadProvider } from "../views";
import type { SquadAgentView, SquadView } from "../types";
import { folderSummary, ModelSelect, modelOptionValue, parseModelOption, pathBase, SquadAvatarStack, useDialogFocus } from "./parts";
import { useSquadUi } from "./squad-ui-store";
import { useSquadsStore } from "../../stores/squads-store";

export interface SquadInstallDialogProps {
  squad: SquadView | null;
  onClose: () => void;
}

function cliName(providers: SquadProvider[], providerId?: string, model?: string): string {
  const provider = providers.find((item) => item.id === providerId);
  const name = provider?.label || provider?.id || providerId || "";
  return model ? `${name} / ${model}` : name;
}

function MemberRow({
  squad,
  agent,
  providers,
  autoLabel,
  value,
  onModel,
}: {
  squad: SquadView;
  agent: SquadAgentView;
  providers: SquadProvider[];
  autoLabel: string;
  value: string;
  onModel: (value: string) => void;
}) {
  const text = useText();
  const { t } = text;
  const [open, setOpen] = React.useState(false);
  const bodyId = React.useId();
  const names = agent.talksTo
    .map((id) => squad.agents.find((other) => other.id === id)?.name)
    .filter(Boolean)
    .join(", ");
  return (
    <li className="squad-member" data-agent={agent.id}>
      <button
        type="button"
        className="ui-button ui-button-variant-ghost squad-member-head"
        aria-expanded={open}
        aria-controls={bodyId}
        aria-label={t(open ? "squads.install.collapse" : "squads.install.expand", { name: agent.name })}
        onClick={() => setOpen(!open)}
      >
        <AgentAvatar seed={agent.avatarSeed} motion="hover" size={36} />
        <span className="squad-member-copy">
          <span className="squad-member-name">{agent.name}</span>
          <span className="squad-member-title">{agent.title}</span>
        </span>
        {agent.lead ? <Badge variant="info-light">{t("squads.install.lead")}</Badge> : <span />}
        <ChevronRight aria-hidden="true" />
      </button>
      {open && (
        <div id={bodyId} className="squad-member-body">
          <section className="agent-template-section">
            <span className="squad-install-muted">{agent.description}</span>
            {names && <span className="squad-install-muted">{t("squads.install.talksTo", { names })}</span>}
          </section>
          <section className="agent-template-section" aria-label={t("squads.install.instructions")}>
            <strong className="squad-install-label">{t("squads.install.instructions")}</strong>
            <pre className="squad-member-prose">{agent.instructions}</pre>
          </section>
          <section className="agent-template-section" aria-label={t("squads.install.skills")}>
            <strong className="squad-install-label">{t("squads.install.skills")}</strong>
            {agent.skills.length > 0 ? (
              <ul className="squad-chip-list">
                {agent.skills.map((skill) => (
                  <li key={skill} className="squad-chip">
                    {skill}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="squad-install-muted">{t("squads.install.noSkills")}</span>
            )}
          </section>
          <section className="agent-template-section" aria-label={t("squads.install.folders")}>
            <strong className="squad-install-label">{t("squads.install.folders")}</strong>
            <span className="squad-install-muted">{folderSummary(text, agent.folders)}</span>
          </section>
          {usableProviders(providers).length > 0 && (
            <label className="squad-field">
              <strong className="squad-install-label">{t("squads.install.model")}</strong>
              <ModelSelect
                providers={providers}
                value={value}
                onChange={onModel}
                label={t("squads.install.modelPick", { name: agent.name })}
                autoLabel={autoLabel}
              />
            </label>
          )}
        </div>
      )}
    </li>
  );
}

export function SquadInstallDialog({ squad, onClose }: SquadInstallDialogProps) {
  const text = useText();
  const { t } = text;
  const ref = React.useRef<HTMLElement | null>(null);
  const { workspace, openProject } = useActiveProject();
  const { install, installing, providers } = useSquadInstaller();
  const openBuilder = useSquadUi((state) => state.openBuilder);
  const savedSquads = useSquadsStore((state) => state.squads);
  const [choices, setChoices] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [folderName, setFolderName] = React.useState(squad?.name ?? "");
  const [recoveryTick, setRecoveryTick] = React.useState(0);
  const busy = installing !== null;
  useDialogFocus(ref, Boolean(squad), onClose, busy);

  React.useEffect(() => {
    setChoices({});
    setError(null);
    setFolderName(squad?.name ?? "");
  }, [squad?.id]);

  const overrides = React.useMemo(() => {
    const entries = Object.entries(choices)
      .map(([agentId, value]) => [agentId, parseModelOption(value)] as const)
      .filter((entry): entry is readonly [string, SquadModelOverride] => entry[1] !== null);
    return Object.fromEntries(entries) as Record<string, SquadModelOverride>;
  }, [choices]);

  const plan = React.useMemo(
    () => (squad ? planSquadInstall({ squad, workspace: workspace ?? "", providers, overrides }, () => "plan") : null),
    [squad, workspace, providers, overrides],
  );

  if (!squad) return null;
  const pending = workspace ? pendingSquad(squad.id, workspace) : null;
  void recoveryTick;
  const hasModels = usableProviders(providers).length > 0;
  const fallbacks = (plan?.agents ?? []).filter((planned) => planned.fallback && !overrides[planned.agent.id]);

  const run = async () => {
    if (!workspace || busy) return;
    setError(null);
    try {
      const result = await install(squad, workspace, overrides, folderName);
      if (result.created.length === 0) {
        setRecoveryTick((n) => n + 1);
        setError(result.saved ? `${t("squads.install.savedNoSession")} ${result.failed[0]?.error ?? ""}` : result.failed[0]?.error && result.failed[0].error !== "no-provider" ? `${t("squads.install.failed")} ${result.failed[0].error}` : t("squads.install.failed"));
        return;
      }
      onClose();
    } catch (cause) {
      setError(`${t("squads.install.failed")} ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };

  const customize = () => {
    const record = squad.custom ? savedSquads.find((item) => item.id === squad.id) : undefined;
    const draft: CustomSquadDraft = record
      ? recordToDraft(record)
      : {
          id: `custom-${Date.now().toString(36)}`,
          name: squad.name,
          description: squad.tagline,
          createdAt: Date.now(),
          members: squad.agents.map((agent) => ({
            id: agent.id,
            name: agent.name,
            title: agent.title,
            instructions: agent.instructions,
            runtimeRole: agent.runtimeRole,
            tier: agent.tier,
            lead: Boolean(agent.lead),
            avatarSeed: agent.avatarSeed,
            skills: [...agent.skills],
            folders: { ...agent.folders },
            talksTo: [...agent.talksTo],
            ...(overrides[agent.id] ? { model: overrides[agent.id] } : {}),
          })),
        };
    openBuilder(draft);
  };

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
        aria-labelledby="squad-install-title"
        aria-describedby="squad-install-description"
        aria-busy={busy ? "true" : undefined}
        className="ui-dialog-content agent-template-dialog squad-install-dialog"
      >
        <h2 id="squad-install-title" className="sr-only">
          {t("squads.install.title", { name: squad.name })}
        </h2>
        <p id="squad-install-description" className="sr-only">
          {t("squads.install.description")}
        </p>
        <div className="agent-template-corner-actions">
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("squads.install.close")} disabled={busy} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="agent-template-body agent-template-scroll">
          <header className="agent-template-identity">
            <SquadAvatarStack squad={squad} size="xl" />
            <h3 className="agent-template-name squad-card-name">{squad.name}</h3>
            <p className="squad-install-tagline">{squad.description}</p>
          </header>

          <section className="agent-template-section" aria-label={t("squads.install.project")}>
            <strong className="squad-install-label">{t("squads.install.project")}</strong>
            {workspace ? (
              <div className="squad-install-project">
                <Folder aria-hidden="true" />
                <span className="squad-install-project-copy">
                  <span className="squad-install-project-name">{pathBase(workspace)}</span>
                  <span className="squad-install-project-path" title={workspace}>
                    <bdi>{workspace}</bdi>
                  </span>
                </span>
                <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={busy} onClick={() => void openProject()}>
                  {t("squads.install.changeProject")}
                </button>
              </div>
            ) : (
              <div className="squad-install-project">
                <Folder aria-hidden="true" />
                <span className="squad-install-project-copy">
                  <span className="squad-install-muted">{t("squads.install.projectNone")}</span>
                </span>
                <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" data-autofocus onClick={() => void openProject()}>
                  {t("squads.install.openProject")}
                </button>
              </div>
            )}
          </section>

          <label className="squad-field">
            <span className="squad-install-label">{t("squads.install.folderName")}</span>
            <input className="ui-input" value={pending?.folderName ?? folderName} maxLength={80} required disabled={busy || Boolean(pending)} onChange={(event) => setFolderName(event.target.value)} />
          </label>
          {pending && <p className="squad-install-notice" role="status">{t("squads.install.savedNoSession")}</p>}
          <section className="agent-template-section" aria-label={t("squads.install.team")}>
            <strong className="squad-install-label">{t("squads.install.team")}</strong>
            <ul className="squad-member-list">
              {squad.agents.map((agent) => {
                const planned = plan?.agents.find((item) => item.agent.id === agent.id);
                return (
                  <MemberRow
                    key={agent.id}
                    squad={squad}
                    agent={agent}
                    providers={providers}
                    value={choices[agent.id] ?? ""}
                    autoLabel={t("squads.install.modelAuto", { name: planned ? cliName(providers, planned.providerId, planned.model) : "" })}
                    onModel={(value) => setChoices((current) => ({ ...current, [agent.id]: value }))}
                  />
                );
              })}
            </ul>
          </section>

          {!hasModels && (
            <p className="squad-install-notice" role="status">
              <AlertTriangle aria-hidden="true" />
              <span>
                {t("squads.install.noModels")}{" "}
                <button type="button" className="ui-button ui-button-variant-link ui-button-size-xs" onClick={() => useModalsStore.getState().openProviders?.("list")}>
                  {t("squads.install.openProviders")}
                </button>
              </span>
            </p>
          )}
          {hasModels &&
            fallbacks.map((planned) => (
              <p key={planned.agent.id} className="squad-install-notice" role="status">
                <AlertTriangle aria-hidden="true" />
                <span>{t("squads.install.warning.fallback", { agent: planned.agent.name, cli: cliName(providers, planned.providerId, planned.model) })}</span>
              </p>
            ))}
          {error && (
            <p className="squad-install-notice" role="alert">
              <AlertTriangle aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
        </div>
        <footer className="agent-template-actions">
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-default agent-template-copy" disabled={busy} onClick={customize}>
            <Pencil aria-hidden="true" />
            {t("squads.install.edit")}
          </button>
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-default" disabled={busy} onClick={onClose}>
            {t("squads.install.cancel")}
          </button>
          <button
            type="button"
            className="ui-button ui-button-variant-default ui-button-size-default"
            disabled={busy || !workspace || !hasModels || !folderName.trim()}
            data-autofocus={workspace && hasModels ? "" : undefined}
            onClick={() => void run()}
          >
            {busy ? t("squads.install.pending") : pending ? t("squads.install.reopenSaved") : t("squads.install.action")}
          </button>
        </footer>
      </section>
    </div>
  );
}
