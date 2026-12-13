/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { RouterProvider, navigate, useRouter } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useShellStore } from "../../stores/shell-store";
import { UsagePage } from "../../views/usage/UsagePage";
import { SettingsPage } from "../../views/home/SettingsPage";
import { ChatView, type ChatPane } from "../chat/ChatView";
import { AgentDeleteUndoToast, FirstAgentSetup, useAgentsUi } from "../agents";
import { SquadGallery } from "../../squads";
import { useChatStates } from "../chat/chat-data";
import { useChatViewStore } from "../chat/chat-view-store";
import { useAgentsStore } from "../../stores/agents-store";
import { Maximize2, Minimize2, X } from "lucide-react";
import { ClarifyPrompt } from "../clarify/ClarifyPrompt";
import { PaneLauncher } from "../panes/PaneLauncher";
import { CommandPalette } from "../palette/CommandPalette";
import RecipeSuggestionPanel from "../recipe/RecipeSuggestionPanel";
import { RemotePlaybackPanel } from "../remote/RemotePlaybackPanel";
import { SessionHistoryPanel } from "../session/SessionHistoryPanel";
import { TerminalPane } from "../terminal/TerminalPane";
import { GlobalModalsHost } from "../ui/AppHeader";
import { SquadDialogsHost, SquadsPage } from "../../squads";
import { PageRoutes, PagesHost } from "../../pages";
import { closeGlobalPanels, useShellNavigation } from "./shell-navigation";
import { useRecipeStore } from "../../stores/recipe-store";
import { useRemoteBridgeStore } from "../../stores/remote-bridge-store";
import { useT } from "@/i18n";
import { WorkspaceFrame, useNarrowWindow } from "./WorkspaceFrame";
import { HOME_PAGES, WorkspacePageRail } from "./WorkspacePageRail";
import { openProjectFolder, sameWorkspace, WorkspaceSidebar } from "./WorkspaceSidebar";
import "./openbot-shell.css";

function HomePages() {
  const { route, query } = useRouter();
  React.useEffect(() => {
    if (route === "/central") navigate("/", { replace: true });
  }, [route]);
  return (
    <div className="cb-window-page">
      {route === "/settings" && <SettingsPage key={query.s ?? ""} />}
      {route === "/uso" && <UsagePage />}
      {route === "/squads" && <SquadsPage />}
      <PageRoutes route={route} />
    </div>
  );
}

/** Conversa mostrada: o pane ativo; sem ele, o primeiro do projeto ativo; sem projeto, o primeiro. */
export function chatPaneFor(panes: ChatPane[], activePaneId: string | null, workspace: string | null): ChatPane | null {
  return (
    panes.find((pane) => pane.id === activePaneId) ??
    (workspace ? panes.find((pane) => sameWorkspace(pane.workspacePath ?? pane.cwd, workspace)) : undefined) ??
    panes[0] ??
    null
  );
}

interface Props {
  appVersion: string | null;
}

export function ShellV2({ appVersion }: Props) {
  useShellNavigation();
  return (
    <RouterProvider>
      <ShellLayout appVersion={appVersion} />
      <CommandPalette />
      <ClarifyPrompt />
      <PaneLauncher />
      <AgentDeleteUndoToast />
      <GlobalModalsHost />
      <SquadDialogsHost />
    </RouterProvider>
  );
}

function ShellLayout({ appVersion }: Props) {
  const t = useT();
  const { route } = useRouter();
  const onHome = useNavStore((state: any) => state.onHome) as boolean;
  const newAgentOpen = useAgentsUi((state) => state.newAgentOpen);
  const newAgentTemplate = useAgentsUi((state) => state.newAgentTemplate);
  const closeNewAgent = useAgentsUi((state) => state.closeNewAgent);
  const tabs = useNavStore((state: any) => state.tabs) as { id?: string; workspacePath: string; view: unknown }[];
  const activeTabIndex = useNavStore((state: any) => state.activeTabIndex) as number;
  const panes = usePanesStore((state: any) => state.panes) as ChatPane[];
  const activePaneId = usePanesStore((state: any) => state.activePaneId) as string | null;
  const opening = useChatViewStore((state) => state.openingAgent);
  const openingAgent = useAgentsStore((state) => opening ? state.agents.find((agent) => agent.id === opening.agentId) : undefined);
  const sidebarClosed = useShellStore((state) => state.railCollapsed);
  const sidePanel = useChatViewStore((state) => state.sidePanel);
  const sshPaneId = useChatViewStore((state) => state.sshPaneId);
  const maximized = useChatViewStore((state) => state.maximized);
  const setSidePanel = useChatViewStore((state) => state.setSidePanel);
  const setMaximized = useChatViewStore((state) => state.setMaximized);
  const states = useChatStates();
  const compact = useNarrowWindow();
  const recipesOpen = useRecipeStore((state) => state.visible);
  const remoteOpen = useRemoteBridgeStore((state) => state.visible);
  const sidePanelOverPage = (recipesOpen || remoteOpen);

  const onPage = onHome && (HOME_PAGES as readonly string[]).includes(route);
  const workspace = !onHome ? tabs[activeTabIndex]?.workspacePath ?? null : null;
  const showChat = !onPage;
  const agents = panes.filter((pane) => !pane.ssh);
  const sshPanes = panes.filter((pane) => pane.ssh === true);
  const openingPane: ChatPane | null = opening && openingAgent && sameWorkspace(opening.workspace, workspace) ? {
    id: opening.paneId,
    agentId: openingAgent.id,
    agent: openingAgent.cli,
    label: openingAgent.name,
    workspacePath: opening.workspace,
    providerId: openingAgent.providerId ?? undefined,
    model: openingAgent.model ?? undefined,
    status: "booting",
    opening: true,
  } : null;
  const chatPane = onHome && route === "/" ? null : openingPane ?? chatPaneFor(agents, activePaneId, workspace);
  const sshPane = sidePanel === "ssh" ? panes.find((pane) => pane.id === sshPaneId && pane.ssh === true) : undefined;
  const workspacePanel = showChat && !newAgentOpen && chatPane && sshPane;
  const title = t(sshPane ? "sidePanel.pane.ssh" : "sidePanel.pane.files");
  const panelWidth = sidePanel === "browser" ? "min(56%, 820px)" : "340px";
  // Em Configurações, a navegação da página ocupa o lugar da barra lateral (SettingsPageFrame do OpenBot).
  const settingsPage = onPage && route === "/settings";

  return (
    <div className="app-window cb-app-window">
      <WorkspacePageRail appVersion={appVersion} />
      <WorkspaceFrame
        sidebar={<WorkspaceSidebar appVersion={appVersion} compact={compact} />}
        compact={compact}
        sidebarClosed={sidebarClosed || settingsPage}
        pageKind={onPage ? "page" : "agents"}
      >
        <main className="cb-shell-main" style={{ "--side-panel-width": panelWidth, "--browser-panel-width": panelWidth, "--settings-panel-width": panelWidth } as React.CSSProperties}>
          <div className="cb-shell-layer" style={{ display: onPage ? "flex" : "none" }}>
            {onPage && <HomePages />}
          </div>

          <div className="cb-shell-layer" style={{ display: showChat ? "flex" : "none" }}>
            {showChat &&
              (newAgentOpen ? (
                <FirstAgentSetup mode="additional" templateId={newAgentTemplate} onCancel={closeNewAgent} />
              ) : chatPane ? (
                <ChatView key={chatPane.id} pane={chatPane} state={states[chatPane.id]} panes={agents} sshPanes={sshPanes} />
              ) : (
                <div className="cb-first-run">
                  <FirstAgentSetup mode="first" onProjectPick={(path) => void openProjectFolder(path)} />
                  <section className="cb-first-run-squads" aria-label={t("shell.firstRun.squads")}>
                    <SquadGallery
                      onSeeAll={() => {
                        (useNavStore.getState() as any).goHome();
                        navigate("/squads");
                      }}
                    />
                  </section>
                </div>
              ))}
          </div>

          {workspacePanel && (
            <aside
              className="browser-panel cb-workspace-panel"
              data-maximized={maximized ? "" : undefined}
              aria-label={title}
              data-shown=""
            >
              <header className="file-preview-header side-panel-pane-header">
                <h2>{title}</h2>
                <button
                  type="button"
                  className="browser-toolbar-button"
                  aria-label={maximized ? t("sidePanel.restore") : t("sidePanel.maximize")}
                  title={maximized ? t("sidePanel.restore") : t("sidePanel.maximize")}
                  onClick={() => setMaximized(!maximized)}
                >
                  {maximized ? <Minimize2 className="browser-toolbar-icon" aria-hidden /> : <Maximize2 className="browser-toolbar-icon" aria-hidden />}
                </button>
                <button type="button" className="browser-toolbar-button side-panel-pane-close" aria-label={t("sidePanel.close", { name: title })} onClick={() => setSidePanel(null)}>
                  <X className="browser-toolbar-icon" aria-hidden />
                </button>
              </header>
              <div className="cb-workspace-panel-body">
                {sshPane && <TerminalPane key={sshPane.id} pane={sshPane} isActive onClick={() => {}} />}
              </div>
            </aside>
          )}

          {/* Painéis globais. Tarefas, Rotinas (antigo Cron) e Memória viraram
              páginas (src/pages); o PagesHost leva os pedidos antigos até elas
              e desenha o painel Spec. */}
          {sidePanelOverPage && <div className="side-panel-scrim cb-global-scrim" aria-hidden onClick={closeGlobalPanels} />}
          <RemotePlaybackPanel />
          <RecipeSuggestionPanel />
          <SessionHistoryPanel />
          <PagesHost />
        </main>
      </WorkspaceFrame>
    </div>
  );
}
