/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { RouterProvider, navigate, useRouter } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useShellStore } from "../../stores/shell-store";
import { ChatView, type ChatPane } from "../chat/ChatView";
import { AgentDeleteUndoToast, FirstAgentSetup, useAgentsUi } from "../agents";
import { SquadGallery } from "../../squads";
import { useChatState } from "../chat/chat-data";
import { useChatViewStore } from "../chat/chat-view-store";
import { AgentTrashDialog } from "../agents/AgentTrashDialog";
import { useAgentsStore } from "../../stores/agents-store";
import { ClarifyPrompt } from "../clarify/ClarifyPrompt";
import { CommandPalette } from "../palette/CommandPalette";
import { SessionHistoryPanel } from "../session/SessionHistoryPanel";
import { SshTerminalPanel } from "../terminal/SshTerminalPanel";
import { GlobalModalsHost } from "../ui/AppHeader";
import { SquadDialogsHost, SquadsPage } from "../../squads";
import { PageRoutes, PagesHost } from "../../pages";
import { useShellNavigation } from "./shell-navigation";
import { useT } from "@/i18n";
import { PanelWidthResizer, WorkspaceFrame, useNarrowWindow } from "./WorkspaceFrame";
import { HOME_PAGES, WorkspacePageRail } from "./WorkspacePageRail";
import { openProjectFolder, sameWorkspace, WorkspaceSidebar } from "./WorkspaceSidebar";
import "./openbot-shell.css";
import "../../views/layout/pages-modern.css";
import { LinkMenu } from "../chat/LinkMenu";

// Telas pesadas só entram na memória quando abertas.
const UsagePage = React.lazy(() => import("../../views/usage/UsagePage").then((page) => ({ default: page.UsagePage })));
const SettingsPage = React.lazy(() => import("../../views/home/SettingsPage").then((page) => ({ default: page.SettingsPage })));

function HomePages() {
  const { route, query } = useRouter();
  return (
    <div className="cb-window-page">
      {route === "/settings" && <React.Suspense fallback={null}><SettingsPage key={query.s ?? ""} /></React.Suspense>}
      {route === "/uso" && <React.Suspense fallback={null}><UsagePage /></React.Suspense>}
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
      <AgentDeleteUndoToast />
      <AgentTrashDialog />
      <LinkMenu />
      <GlobalModalsHost />
      <SquadDialogsHost />
    </RouterProvider>
  );
}

function ShellLayout({ appVersion }: Props) {
  const t = useT();
  const { route } = useRouter();
  React.useEffect(() => {
    if (route === "/central") navigate("/", { replace: true });
  }, [route]);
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
  const savedSshWidth = useShellStore((state) => state.sshPanelWidth);
  const setSavedSshWidth = useShellStore((state) => state.setSshPanelWidth);
  const sidePanel = useChatViewStore((state) => state.sidePanel);
  const maximized = useChatViewStore((state) => state.maximized);
  const sshPaneIds = useChatViewStore((state) => state.sshPaneIds);
  const removeSshTerminal = useChatViewStore((state) => state.removeSshTerminal);
  const compact = useNarrowWindow();
  const shellMain = React.useRef<HTMLElement>(null);
  const [shellWidth, setShellWidth] = React.useState(0);
  const [draggedSshWidth, setDraggedSshWidth] = React.useState<number | null>(null);

  React.useEffect(() => {
    for (const id of sshPaneIds) {
      if (!panes.some((pane) => pane.id === id && pane.ssh)) removeSshTerminal(id);
    }
  }, [panes, sshPaneIds, removeSshTerminal]);

  const onPage = onHome && (HOME_PAGES as readonly string[]).includes(route);
  const workspace = !onHome ? tabs[activeTabIndex]?.workspacePath ?? null : null;
  const showChat = !onPage;
  // Listas estáveis enquanto os panes não mudam: filhos memorizados não renderizam à toa.
  const agents = React.useMemo(() => panes.filter((pane) => !pane.ssh), [panes]);
  const sshPanes = React.useMemo(() => panes.filter((pane) => pane.ssh === true), [panes]);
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
  const workspacePanel = showChat && !newAgentOpen && !!chatPane && sidePanel === "ssh";
  // Só o estado do chat aberto: o mapa inteiro mudava a cada evento de qualquer agente.
  const chatState = useChatState(chatPane?.id);
  React.useLayoutEffect(() => {
    const element = shellMain.current;
    if (!workspacePanel || !element) return;
    const measure = () => setShellWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [workspacePanel]);
  const half = Math.floor(shellWidth / 2);
  const minSshWidth = Math.min(240, half);
  const maxSshWidth = Math.max(minSshWidth, shellWidth - Math.min(300, half));
  const defaultSshWidth = Math.min(820, Math.round(shellWidth * 0.56));
  const sshWidth = Math.max(minSshWidth, Math.min(maxSshWidth, draggedSshWidth ?? savedSshWidth ?? defaultSshWidth));
  const panelWidth = sidePanel === "browser" ? "min(56%, 820px)" : "340px";
  // Em Configurações, a navegação da página ocupa o lugar da barra lateral (SettingsPageFrame do OpenBot).
  const settingsPage = onPage && route === "/settings";

  return (
    <div className="app-window cb-app-window">
      <WorkspacePageRail appVersion={appVersion} showExpand={sidebarClosed && !settingsPage && (onPage || newAgentOpen || !chatPane)} />
      <WorkspaceFrame
        sidebar={<WorkspaceSidebar appVersion={appVersion} compact={compact} />}
        compact={compact}
        sidebarClosed={sidebarClosed || settingsPage}
        pageKind={onPage ? "page" : "agents"}
      >
        <main ref={shellMain} className="cb-shell-main" style={{
          "--side-panel-width": panelWidth,
          "--browser-panel-width": panelWidth,
          "--settings-panel-width": panelWidth,
          "--cb-ssh-panel-width": workspacePanel && shellWidth > 0 ? `${sshWidth}px` : undefined,
        } as React.CSSProperties}>
          <div className="cb-shell-layer" style={{ display: onPage ? "flex" : "none" }}>
            {onPage && <HomePages />}
          </div>

          <div className="cb-shell-layer" style={{ display: showChat ? "flex" : "none" }}>
            {showChat &&
              (newAgentOpen ? (
                <FirstAgentSetup mode="additional" templateId={newAgentTemplate} onCancel={closeNewAgent} />
              ) : chatPane ? (
                <ChatView key={chatPane.id} pane={chatPane} state={chatState} panes={agents} sshPanes={sshPanes} />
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
            <SshTerminalPanel panes={sshPanes} onOpenAccesses={() => {
              useNavStore.getState().goHome();
              navigate("/acessos");
            }} />
          )}
          {workspacePanel && !maximized && minSshWidth < maxSshWidth && (
            <PanelWidthResizer
              className="cb-ssh-panel-resizer"
              label={t("sidePanel.ssh.resize")}
              width={sshWidth}
              min={minSshWidth}
              max={maxSshWidth}
              defaultWidth={defaultSshWidth}
              growsTo="left"
              onWidth={setDraggedSshWidth}
              onCommit={(width) => { setSavedSshWidth(width); setDraggedSshWidth(null); }}
              onCancel={() => setDraggedSshWidth(null)}
            />
          )}

          <SessionHistoryPanel />
      <PagesHost />
        </main>
      </WorkspaceFrame>
    </div>
  );
}
