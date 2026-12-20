/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Skills no padrão de MarketplaceSkillLibrary/MarketplaceSkills do
   OpenBot: abas Instaladas e Marketplace, busca, linhas com estado e o
   painel da skill. Substitui o SkillsPanel e a seção Catálogo da Central.
   Dados: `codeBrainApp.agentCatalog` (scan, setMeta, copyTo) para as skills
   instaladas nos CLIs e `codeBrainApp.skill` (registryIndex,
   installFromRegistry, uninstallSkill, sync) para o marketplace. */
import React from "react";
import { Blocks, Check, Download, LoaderCircle, Package, Palette, Rocket, ScanSearch, Sparkles, Users } from "lucide-react";
import { SlidingTabs } from "../../components/ui/ob/SlidingTabs";
import { Switch } from "../../components/ui/ob/Switch";
import { notify } from "../../lib/notify";
import { useSkillInstalls } from "../../stores/skill-installs-store";
import { Select } from "../../components/ui/ob/Select";
import {
  DetailPanel,
  EmptyState,
  ErrorLine,
  matchesQuery,
  ObPage,
  PageScroll,
  RefreshButton,
  SearchField,
  useActiveProject,
  useResource,
  useText,
} from "../parts";

type Tab = "installed" | "marketplace";

export interface CatalogSkill {
  kind: "skill" | "agent";
  name: string;
  description?: string | null;
  installedIn?: { cli: string; path: string }[] | null;
  disabled?: boolean;
  category?: string | null;
  builtin?: boolean;
}

interface MarketSkill {
  id: string;
  name: string;
  description: string;
  author?: string;
  version?: string;
  installed?: boolean;
  localId?: string;
}

const app = () => (window as any).codeBrainApp;
const CLI_NAMES: Record<string, string> = {
  codebrain: "Codebrain",
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini CLI",
  openclaude: "OpenClaude",
  antigravity: "Antigravity",
  kiro: "Kiro CLI",
  copilot: "GitHub Copilot",
  kimi: "Kimi",
  cursor: "Cursor",
  opencode: "OpenCode",
  agents: "~/.agents",
};
const cliName = (id: string) => CLI_NAMES[id] ?? id;

export function isBuiltinSkill(skill: CatalogSkill): boolean {
  return Boolean(skill.builtin) || skill.name.startsWith("cb-");
}

const MARKS: Array<[RegExp, React.ComponentType<{ "aria-hidden"?: boolean }>]> = [
  [/design|showcase|site|ui|front|image|brand|copy/i, Palette], [/deploy|publish|release|ssh|server|safe/i, Rocket],
  [/finding|bug|cause|review|evidence|test|qa/i, ScanSearch], [/pilot|worker|agent|squad|team/i, Users],
  [/mcp|ipc|tool|api|pane|build|cli/i, Blocks],
];

/** Figura da skill: o assunto escolhe o ícone, o nome escolhe a cor. */
function SkillMark({ name }: { name: string }) {
  const Icon = MARKS.find(([pattern]) => pattern.test(name))?.[1] ?? Sparkles;
  const hue = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 6, 0);
  return <span className="cb-skill-mark" data-hue={hue} aria-hidden="true"><Icon aria-hidden /></span>;
}

function InstalledTab() {
  const text = useText();
  const { t } = text;
  const { workspace } = useActiveProject();
  const [query, setQuery] = React.useState("");
  const [openName, setOpenName] = React.useState<string | null>(null);
  const list = useResource<CatalogSkill[]>(
    async () => {
      const result = await app()?.agentCatalog?.scan?.({ workspace: workspace ?? undefined });
      if (result && result.ok === false) throw new Error(result.error);
      return ((result?.items ?? []) as CatalogSkill[]).filter((item) => item.kind === "skill");
    },
    [workspace],
    [],
  );
  const clis = useResource<string[]>(
    async () => {
      const raw = await app()?.cli?.registry?.();
      const entries = Array.isArray(raw) ? raw : (raw?.registry ?? raw?.clis ?? raw?.items ?? []);
      return (entries as { id: string; found?: boolean }[]).filter((entry) => entry?.id && entry.found !== false && entry.id !== "shell").map((entry) => entry.id);
    },
    [],
    [],
  );
  const shown = list.data.filter((skill) => matchesQuery(query, skill.name, skill.description, skill.category));
  const current = list.data.find((skill) => skill.name === openName) ?? null;
  const empty = !list.loading && !list.error && list.data.length === 0;

  const setEnabled = async (skill: CatalogSkill, enabled: boolean) => {
    await app()?.agentCatalog?.setMeta?.({ kind: "skill", name: skill.name, disabled: !enabled });
    await list.reload();
  };

  return (
    <>
      <PageScroll>
        {empty ? (
          <EmptyState icon={<Sparkles />} title={t("skills.empty.title")} body={t("skills.empty.body")} />
        ) : (
          <>
            <div className="ob-page-toolbar">
              <SearchField label={t("skills.search")} value={query} onChange={setQuery} />
              <RefreshButton onClick={() => void list.reload()} busy={list.loading} />
            </div>
            {list.error && <ErrorLine message={t("skills.loadFailed")} onRetry={() => void list.reload()} />}
            {list.loading && list.data.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
            {[
              { id: "mine", skills: shown.filter((skill) => !isBuiltinSkill(skill)) },
              { id: "builtin", skills: shown.filter(isBuiltinSkill) },
            ].map((group) => group.skills.length > 0 && (
              <section key={group.id} className="ob-group" aria-labelledby={`skills-${group.id}`}>
                <h2 id={`skills-${group.id}`} className="ob-group-title">
                  {t(`skills.group.${group.id}`)}
                  <span className="ob-group-count">{group.skills.length}</span>
                </h2>
                <ul className="cb-skill-grid">
                  {group.skills.map((skill) => (
                    <li key={skill.name}>
                      <button type="button" className="cb-skill-card" data-off={skill.disabled ? "" : undefined} aria-pressed={openName === skill.name} onClick={() => setOpenName(skill.name)}>
                        <SkillMark name={skill.name} />
                        <strong>{skill.name}</strong>
                        {skill.description && <p>{skill.description}</p>}
                        <small>{skill.disabled ? t("skills.off") : [...new Set((skill.installedIn ?? []).map((install) => cliName(install.cli)))].join(" · ")}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {!list.loading && list.data.length > 0 && shown.length === 0 && (
              <div className="ob-empty" role="status">
                <p className="ob-empty-body">{t("pages.noMatch")}</p>
                <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => setQuery("")}>
                  {t("pages.clearSearch")}
                </button>
              </div>
            )}
          </>
        )}
      </PageScroll>
      {current && <SkillDetail skill={current} clis={clis.data} workspace={workspace} onClose={() => setOpenName(null)} onEnabled={setEnabled} onChanged={() => void list.reload()} />}
    </>
  );
}

function SkillDetail({
  skill,
  clis,
  workspace,
  onClose,
  onEnabled,
  onChanged,
}: {
  skill: CatalogSkill;
  clis: string[];
  workspace: string | null;
  onClose: () => void;
  onEnabled: (skill: CatalogSkill, enabled: boolean) => Promise<void>;
  onChanged: () => void;
}) {
  const { t } = useText();
  const installedIn = new Set((skill.installedIn ?? []).map((install) => install.cli));
  const targets = ["codebrain", ...clis].filter((cli, index, all) => all.indexOf(cli) === index && !installedIn.has(cli));
  const [target, setTarget] = React.useState(targets[0] ?? "");
  const [busy, setBusy] = React.useState(false);
  const copy = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await app()?.agentCatalog?.copyTo?.({ name: skill.name, kind: "skill", cli: target, workspace: workspace ?? undefined });
      notify(t("skills.detail.copied", { cli: cliName(target) }), undefined, "success");
      onChanged();
    } catch (error) {
      notify(t("skills.loadFailed"), error instanceof Error ? error.message : undefined, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <DetailPanel title={skill.name} onClose={onClose}>
      <div className="ob-detail">
        {skill.description && <p className="ob-detail-text">{skill.description}</p>}
        <div className="agent-settings-switch-row">
          <span className="settings-link-label">{t("skills.enable", { name: skill.name })}</span>
          <Switch aria-label={t("skills.enable", { name: skill.name })} checked={!skill.disabled} onCheckedChange={(checked: boolean) => void onEnabled(skill, checked)} size="sm" />
        </div>
        {isBuiltinSkill(skill) && <p className="ob-notice">{t("skills.detail.readonly")}</p>}
        <section className="ob-detail-section">
          <p className="ob-detail-label">{t("skills.detail.where")}</p>
          {(skill.installedIn ?? []).length > 0 ? (
            <ul className="ob-chips">
              {(skill.installedIn ?? []).map((install) => (
                <li key={`${install.cli}:${install.path}`} className="ob-chip" title={install.path}>
                  {cliName(install.cli)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="ob-detail-meta">{t("skills.detail.nowhere")}</p>
          )}
        </section>
        {targets.length > 0 && (
          <section className="ob-detail-section">
            <p className="ob-detail-label">{t("skills.detail.copyTo")}</p>
            <div className="ob-page-toolbar">
              <Select<string>
                size="sm"
                aria-label={t("skills.detail.copyTo")}
                value={target}
                onChange={(value) => setTarget(value)}
                options={targets.map((cli) => ({ value: cli, label: cliName(cli) }))}
              />
              <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" disabled={busy || !target} onClick={() => void copy()}>
                {t("skills.detail.copy")}
              </button>
            </div>
          </section>
        )}
      </div>
    </DetailPanel>
  );
}

/** Linha memorizada: instalar uma skill redesenha só a linha dela, não o catálogo inteiro. */
const MarketRow = React.memo(function MarketRow({ id, name, description, state, onInstall }: {
  id: string;
  name: string;
  description: string;
  state: "available" | "installing" | "installed";
  onInstall: (id: string) => void;
}) {
  const { t } = useText();
  return (
    <li className="marketplace-app-row cb-market-row">
      <span className="ob-row-icon">
        <Package aria-hidden="true" />
      </span>
      <span className="marketplace-app-row-copy">
        <span className="marketplace-app-row-name">{name}</span>
        <span className="marketplace-app-row-tagline">{description}</span>
      </span>
      <span className="marketplace-app-row-status">
        {state === "installed" ? (
          <span className="cb-market-installed">
            <Check aria-hidden="true" />
            {t("skills.market.installed")}
          </span>
        ) : (
          <button
            type="button"
            className="ui-button ui-button-variant-secondary ui-button-size-sm"
            aria-label={t(state === "installing" ? "skills.market.installingNamed" : "skills.market.installNamed", { name })}
            aria-busy={state === "installing"}
            disabled={state === "installing"}
            onClick={() => onInstall(id)}
          >
            {state === "installing" && <LoaderCircle className="cb-market-spinner" aria-hidden="true" />}
            {t(state === "installing" ? "skills.market.installing" : "skills.market.install")}
          </button>
        )}
      </span>
    </li>
  );
});

function MarketplaceTab() {
  const { t } = useText();
  const [query, setQuery] = React.useState("");
  const search = React.useDeferredValue(query);
  const [syncing, setSyncing] = React.useState(false);
  const running = useSkillInstalls((state) => state.running);
  const done = useSkillInstalls((state) => state.done);
  const index = useResource<MarketSkill[] | null>(
    async () => {
      const settled = Object.keys(useSkillInstalls.getState().done);
      const result = await app()?.skill?.registryIndex?.();
      if (!result?.ok) return null;
      useSkillInstalls.getState().forget(settled);
      const installed = new Set(((result.installed ?? []) as MarketSkill[]).map((skill) => skill.id));
      return ((result.index?.skills ?? []) as MarketSkill[]).map((skill) => ({ ...skill, installed: skill.installed || installed.has(skill.id) }));
    },
    [],
    null,
  );
  const skills = index.data ?? [];
  const names = React.useRef(new Map<string, string>());
  names.current = React.useMemo(() => new Map(skills.map((skill) => [skill.id, skill.name])), [index.data]);
  const install = React.useCallback(async (id: string) => {
    const name = names.current.get(id) ?? id;
    const result = await useSkillInstalls.getState().install(id);
    if (!result.ok) notify(t("skills.market.installFailed", { name }), result.error, "error");
  }, [t]);
  const sync = async () => {
    setSyncing(true);
    try {
      const result = await app()?.skill?.sync?.({ direction: "pull" });
      if (!result?.ok) throw new Error(result?.error);
      notify(t("skills.sync.done"), undefined, "success");
      await index.reload();
    } catch (error) {
      notify(t("skills.loadFailed"), error instanceof Error ? error.message : undefined, "error");
    } finally {
      setSyncing(false);
    }
  };
  const shown = skills.filter((skill) => matchesQuery(search, skill.name, skill.description, skill.author));
  return (
    <PageScroll>
      <div className="ob-page-toolbar">
        <SearchField label={t("skills.search")} value={query} onChange={setQuery} />
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={syncing || Object.keys(running).length > 0} onClick={() => void sync()}>
          <Download aria-hidden="true" />
          {t("skills.sync.pull")}
        </button>
      </div>
      {index.loading && skills.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
      {!index.loading && index.data === null && (
        <EmptyState
          icon={<Package />}
          title={t("skills.tab.marketplace")}
          body={t("skills.market.empty")}
          actions={
            <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => void index.reload()}>
              {t("pages.retry")}
            </button>
          }
        />
      )}
      {shown.length > 0 && (
        <ul className="marketplace-app-list">
          {shown.map((skill) => (
            <MarketRow
              key={skill.id}
              id={skill.id}
              name={skill.name}
              description={skill.description}
              state={running[skill.id] ? "installing" : skill.installed || done[skill.id] ? "installed" : "available"}
              onInstall={install}
            />
          ))}
        </ul>
      )}
      {!index.loading && skills.length > 0 && shown.length === 0 && <p className="ob-state">{t("pages.noMatch")}</p>}
    </PageScroll>
  );
}

export function SkillsPage({ initialTab = "installed" }: { initialTab?: Tab }) {
  const { t } = useText();
  const [tab, setTab] = React.useState<Tab>(initialTab);
  return (
    <ObPage title={t("skills.title")} headingId="skills-page-title">
      <div className="ob-tabbed">
        <div className="ob-tabbed-tabs">
          <SlidingTabs
            label={t("skills.tabs.label")}
            value={tab}
            onChange={(value) => setTab(value as Tab)}
            items={[
              { value: "installed", label: t("skills.tab.installed") },
              { value: "marketplace", label: t("skills.tab.marketplace") },
            ]}
          />
        </div>
        <div className="ob-page-body">{tab === "installed" ? <InstalledTab /> : <MarketplaceTab />}</div>
      </div>
    </ObPage>
  );
}
