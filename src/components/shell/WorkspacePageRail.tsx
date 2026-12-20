/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import {
  Bot,
  Bug,
  Brain,
  ChartLine,
  CheckSquare,
  CircleHelp,
  Command,
  Ellipsis,
  FolderOpen,
  FolderPlus,
  Gift,
  PanelLeft, Rows3,
  Server,
  Settings,
  Sparkles,
  Store,
  Timer,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";
import { useT } from "@/i18n";
import { navigate, useRouter } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { DENSITIES, applyDensity, useShellStore,  } from "../../stores/shell-store";
import { useChatViewStore } from "../chat/chat-view-store";
import { CodebrainMark } from "../ui/AppLogo";
import { ActionMenu, type ActionMenuItem } from "../ui/ob/ActionMenu";
import { Tooltip } from "../ui/ob/Tooltip";
import { AgentAvatar } from "../ui/ob/AgentAvatar";
import { usePaletteStore } from "../../stores/palette-store";
import { useTourStore } from "../../stores/tour-store";
import { pathBasename } from "../panes/pane-identity";
import { McpRouteStatus } from "./McpRouteStatus";
import { RailUsage } from "./RailUsage";
import { openProjectFolder, sameWorkspace } from "./WorkspaceSidebar";
import { closeExclusivePanels, useShellPanels } from "./use-shell-panels";
import { unlockedIds, useAgentProgressStore } from "../../stores/agent-progress-store";
import { navigateHome } from "./shell-navigation";
import { useAgentsUi } from "../agents/use-agents";

/* Trilho de páginas à esquerda, no desenho do PageRail do OpenBot: logo,
   Agentes, Terminais, Tarefas, Uso, Biblioteca e "Mais"; embaixo, MCP e
   Configurações. Cada botão abre uma página ou um painel que já existia. */

export const HOME_PAGES = ["/settings", "/uso", "/squads", "/memoria", "/tarefas", "/rotinas", "/skills", "/findings", "/acessos", "/progresso"] as const;

export function goPage(path: string, query?: Record<string, string>) {
  closeExclusivePanels();
  useAgentsUi.getState().closeNewAgent();
  (useNavStore.getState() as any).goHome();
  navigate(path, query ? { query } : undefined);
}

/** Volta para a conversa do agente ativo (sai das páginas). */
export function showAgents() {
  closeExclusivePanels();
  useAgentsUi.getState().closeNewAgent();
  const nav = useNavStore.getState() as any;
  if (nav.tabs.length > 0) nav.setActiveTab(Math.min(nav.activeTabIndex, nav.tabs.length - 1));
  else navigate("/");
}

function RailButton({
  label,
  current,
  disabled,
  onClick,
  children,
}: {
  label: string;
  current?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={label} placement="right">
      <button
        type="button"
        className="ui-button ui-button-variant-ghost window-rail-button"
        aria-label={label}
        aria-current={current ? "page" : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Configurações lê a seção pedida ao montar; o `s` da rota remonta a página se ela já estiver aberta. */
function openMarketplace() {
  try {
    localStorage.setItem("codebrain.settings.openSection", "marketplace");
  } catch {
    // Armazenamento indisponível: abre na primeira seção.
  }
  goPage("/settings", { s: "marketplace" });
}

const MENU_BUTTON = "ui-button ui-button-variant-ghost window-rail-button";

function RailHelp() {
  const t = useT();
  const items: ActionMenuItem[] = [
    { id: "news", label: t("shell.help.whatsNew"), icon: <Gift aria-hidden />, onSelect: () => useTourStore.getState().show("news") },
    { id: "tour", label: t("shell.help.tour"), icon: <Sparkles aria-hidden />, onSelect: () => useTourStore.getState().show("welcome") },
    { id: "commands", label: t("shell.help.commands"), icon: <Command aria-hidden />, onSelect: () => usePaletteStore.getState().openPalette() },
  ];
  return (
    <ActionMenu
      label={t("shell.rail.help")}
      placement="right-end"
      items={items}
      trigger={
        <button type="button" className={MENU_BUTTON} aria-label={t("shell.rail.help")} title={t("shell.rail.help")}>
          <CircleHelp aria-hidden />
        </button>
      }
    />
  );
}

/** Projeto atual no pé do trilho, no lugar do menu de servidores do OpenBot: troca entre os abertos. */
function RailProject() {
  const t = useT();
  const tabs = useNavStore((state: any) => state.tabs) as { workspacePath: string }[];
  const activeTabIndex = useNavStore((state: any) => state.activeTabIndex) as number;
  const current = tabs[activeTabIndex]?.workspacePath ?? tabs[0]?.workspacePath ?? null;
  const paths = tabs.map((tab) => tab.workspacePath).filter((path, index, all) => all.findIndex((other) => sameWorkspace(other, path)) === index);
  const label = current ? t("shell.rail.project", { name: pathBasename(current) || current }) : t("shell.rail.noProject");
  const items: ActionMenuItem[] = [
    ...paths.map((path) => ({
      id: path,
      label: pathBasename(path) || path,
      icon: <FolderOpen aria-hidden />,
      checked: sameWorkspace(path, current) || undefined,
      onSelect: () => void openProjectFolder(path),
    })),
    { id: "open", label: t("shell.project.open"), icon: <FolderPlus aria-hidden />, onSelect: () => void openProjectFolder() },
    { id: "all", label: t("shell.project.all"), icon: <Rows3 aria-hidden />, onSelect: () => goPage("/workspaces") },
  ];
  return (
    <div className="window-rail-server-slot">
      <ActionMenu
        label={t("shell.project.menu")}
        placement="right-end"
        items={items}
        trigger={
          <button type="button" className={`${MENU_BUTTON} window-rail-server`} aria-label={label} title={current ?? label}>
            {current ? <AgentAvatar seed={current} size={24} motion="idle" /> : <FolderPlus aria-hidden />}
          </button>
        }
      />
    </div>
  );
}

/** Troféu com ponto quando há conquista ainda não vista. */
function RailProgress({ current }: { current: boolean }) {
  const t = useT();
  const fresh = useAgentProgressStore((state) => unlockedIds(state).some((id) => !state.seen.includes(id)));
  return (
    <RailButton label={t(fresh ? "shell.rail.progressNew" : "progress.title")} current={current} onClick={() => goPage("/progresso")}>
      <Trophy aria-hidden />
      {fresh && <span className="window-rail-dot" aria-hidden />}
    </RailButton>
  );
}

function WorkspacePageRailView({ appVersion, showExpand = false }: { appVersion?: string | null; /** Barra recolhida e sem o botão do cabeçalho da conversa à vista. */ showExpand?: boolean }) {
  const t = useT();
  const { route, query } = useRouter();
  const onHome = useNavStore((state: any) => state.onHome) as boolean;
  const sidePanel = useChatViewStore((state) => state.sidePanel);
  const panels = useShellPanels();
  const density = useShellStore((state) => state.density);
  const setDensity = useShellStore((state) => state.setDensity);
  React.useEffect(() => applyDensity(density), [density]);

  const onPage = onHome && (HOME_PAGES as readonly string[]).includes(route);
  const page = (path: string) => onPage && route === path && !panels.any;
  const agentsCurrent = !onPage && !panels.any;

  // `checked` só nos itens abertos: undefined não desenha a marca vazia.
  const more: ActionMenuItem[] = [
    { id: "cron", label: t("shell.more.routines"), icon: <Timer aria-hidden />, checked: page("/rotinas") || undefined, onSelect: () => goPage("/rotinas") },
    { id: "memory", label: t("shell.more.memory"), icon: <Brain aria-hidden />, checked: page("/memoria") || undefined, onSelect: () => goPage("/memoria") },
    { id: "skills", label: t("shell.more.skills"), icon: <Sparkles aria-hidden />, checked: page("/skills") || undefined, onSelect: () => goPage("/skills") },
    { id: "findings", label: t("findings.title"), icon: <Bug aria-hidden />, checked: page("/findings") || undefined, onSelect: () => goPage("/findings") },
    { id: "ssh", label: t("shell.more.ssh"), icon: <Server aria-hidden />, checked: page("/acessos") || undefined, onSelect: () => goPage("/acessos") },
    { id: "agent-trash", label: t("agents.trash.title"), icon: <Trash2 aria-hidden />, onSelect: () => useAgentsUi.getState().setTrashOpen(true) },
    { id: "workspaces", label: t("shell.more.projects"), icon: <FolderOpen aria-hidden />, checked: page("/workspaces") || undefined, onSelect: () => goPage("/workspaces") },
    ...DENSITIES.map((value): ActionMenuItem => ({
      id: `density-${value}`,
      label: t("shell.more.density", { value: t(`shell.density.${value}`) }),
      icon: <Rows3 aria-hidden />,
      checked: density === value || undefined,
      onSelect: () => setDensity(value),
    })),
  ];

  return (
    <nav className="window-rail" aria-label={t("shell.rail.label")}>
      <button type="button" className="window-rail-logo" aria-label={t("shell.rail.home")} title={t("shell.rail.home")} onClick={navigateHome}>
        <CodebrainMark size={20} title="Codebrain" />
      </button>
      <div className="window-rail-group">
        {showExpand && (
          <RailButton label={t("chat.header.showSidebar")} onClick={() => useShellStore.getState().setRailCollapsed(false)}>
            <PanelLeft aria-hidden />
          </RailButton>
        )}
        <RailButton label={t("shell.rail.agents")} current={agentsCurrent && sidePanel !== "ssh" && sidePanel !== "files"} onClick={() => showAgents()}>
          <Bot aria-hidden />
        </RailButton>
        <RailButton label={t("shell.more.squads")} current={page("/squads")} onClick={() => goPage("/squads")}>
          <Users aria-hidden />
        </RailButton>
        <RailButton label={t("shell.rail.tasks")} current={page("/tarefas")} onClick={() => goPage("/tarefas")}>
          <CheckSquare aria-hidden />
        </RailButton>
        <RailButton label={t("shell.rail.usage")} current={page("/uso")} onClick={() => goPage("/uso")}>
          <ChartLine aria-hidden />
        </RailButton>
        <RailProgress current={page("/progresso")} />
        <ActionMenu
          label={t("shell.rail.more")}
          align="start"
          items={more}
          trigger={
            <button type="button" className="ui-button ui-button-variant-ghost window-rail-button" aria-label={t("shell.rail.more")} title={t("shell.rail.more")}>
              <Ellipsis aria-hidden />
            </button>
          }
        />
      </div>
      <div className="window-rail-end">
        <div className="window-rail-group">
          <RailUsage onOpenUsage={() => goPage("/uso")} />
          <McpRouteStatus variant="rail" />
          <RailButton label={t("shell.rail.marketplace")} onClick={openMarketplace}>
            <Store aria-hidden />
          </RailButton>
          <RailHelp />
          <RailButton label={appVersion ? t("shell.rail.settingsVersion", { version: appVersion }) : t("shell.rail.settings")} current={page("/settings")} onClick={() => goPage("/settings")}>
            <Settings aria-hidden />
          </RailButton>
        </div>
        <RailProject />
      </div>
    </nav>
  );
}

/** Só depende de appVersion e dos próprios stores: não acompanha cada renderização do shell. */
export const WorkspacePageRail = React.memo(WorkspacePageRailView);
