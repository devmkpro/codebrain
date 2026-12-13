import React from "react";
import { getLocation, navigate, subscribeRouter } from "../../lib/router";
import { isSameLocation, ROOT, toLocation, type Location } from "../../lib/router-core";
import { useNavStore } from "../../stores/nav-store";
import { usePaneLauncherStore } from "../../stores/pane-launcher-store";
import { useTasksStore } from "../../stores/tasks-store";
import { useCronStore } from "../../stores/cron-store";
import { useMemoryStore } from "../../stores/memory-store";
import { useSessionHistoryStore } from "../../stores/session-history-store";
import { useCostStore } from "../../stores/cost-store";
import { usePanesStore } from "../../stores/panes-store";
import { useChatViewStore } from "../chat/chat-view-store";
import { useRecipeStore } from "../../stores/recipe-store";
import { useRemoteBridgeStore } from "../../stores/remote-bridge-store";
import { useSidebarAgentPreferences } from "../../stores/sidebar-agent-preferences";
import { useAgentsStore } from "../../stores/agents-store";
import { useAgentsUi } from "../agents/use-agents";

export interface ShellNavState {
  tabs: Array<{ workspacePath: string; view: { kind: string; activityId?: string } }>;
  activeTabIndex: number;
  onHome: boolean;
  goHome: () => void;
  openWorkspace: (path: string) => void;
  navigateInActiveTab: (view: { kind: string; activityId?: string }) => void;
}

export const shellNavState = (): ShellNavState => useNavStore.getState() as ShellNavState;

/** Painéis laterais globais (Recipes, Remote): só ficam abertos enquanto o usuário não troca de lugar. */
export function closeGlobalPanels(): void {
  if (useRecipeStore.getState().visible) useRecipeStore.setState({ visible: false });
  if (useRemoteBridgeStore.getState().visible) useRemoteBridgeStore.setState({ visible: false });
}

function dismissShellOverlays(): void {
  closeGlobalPanels();
  usePaneLauncherStore.getState().close();
  useTasksStore.setState({ visible: false });
  useCronStore.setState({ visible: false });
  useMemoryStore.setState({ visible: false });
  useSessionHistoryStore.setState({ visible: false });
  useCostStore.setState({ visible: false });
}

/** Workspace views join the same history as home pages, without unmounting PTYs. */
export function connectShellNavigation(): () => void {
  const initialDeepLink = getLocation().path !== "/";
  let applyingRoute = false;
  let disposed = false;
  let queued = false;
  let lastHome = getLocation().path === "/workspace" ? ROOT : getLocation();

  const applyRoute = () => {
    const location = getLocation();
    const opening = useChatViewStore.getState().openingAgent;
    if (opening && (location.path !== "/workspace" || location.query.path !== opening.workspace)) {
      useChatViewStore.setState({ openingAgent: null });
    }
    applyingRoute = true;
    try {
      dismissShellOverlays();
      const nav = shellNavState();
      if (location.path === "/workspace" && location.query.path) {
        nav.openWorkspace(location.query.path);
        const view = location.query.activity
          ? { kind: "activity", activityId: location.query.activity }
          : { kind: "workspace" };
        shellNavState().navigateInActiveTab(view);
      } else {
        lastHome = location;
        nav.goHome();
      }
    } finally {
      applyingRoute = false;
    }
  };

  const locationForView = (): Location => {
    const nav = shellNavState();
    const tab = nav.tabs[nav.activeTabIndex];
    if (nav.onHome || !tab) return lastHome;
    return toLocation("/workspace", { query: {
      path: tab.workspacePath,
      activity: tab.view.kind === "activity" ? tab.view.activityId : undefined,
    } });
  };

  const recordView = () => {
    queued = false;
    if (disposed) return;
    const next = locationForView();
    if (!isSameLocation(next, getLocation())) navigate(next.path, { query: { ...next.query } });
  };

  const unsubscribeNav = useNavStore.subscribe(() => {
    if (applyingRoute || queued) return;
    queued = true;
    // goHome(); navigate('/settings') is one user action. Let its explicit
    // route win instead of inserting a spurious intermediate home entry.
    queueMicrotask(recordView);
  });
  const unsubscribeRouter = subscribeRouter(applyRoute);
  const unsubscribeHydration = useNavStore.persist.onFinishHydration(() => {
    if (initialDeepLink) applyRoute();
    else recordView();
  });

  if (getLocation().path !== "/") applyRoute();
  else recordView(); // Restore a persisted workspace, with Home behind it.

  return () => {
    disposed = true;
    unsubscribeNav();
    unsubscribeRouter();
    unsubscribeHydration();
  };
}

export function useShellNavigation(): void {
  React.useEffect(connectShellNavigation, []);
}

/** Home is a destination, even when a workspace or spawn selector is visible. */
export function navigateHome(): void {
  dismissShellOverlays();
  useAgentsUi.getState().closeNewAgent();
  useChatViewStore.getState().setSidePanel(null);
  shellNavState().goHome();
  navigate("/");
}

/** Abre a conversa e fecha o painel de SSH ou de arquivos. */
export function navigateToPane(paneId: string): void {
  useAgentsUi.getState().closeNewAgent();
  const chatView = useChatViewStore.getState();
  if (chatView.sidePanel === "ssh" || chatView.sidePanel === "files") chatView.setSidePanel(null);
  openPaneRoute(paneId);
}

export function openAgentWorkspace(workspace: string): void {
  dismissShellOverlays();
  shellNavState().openWorkspace(workspace);
  shellNavState().navigateInActiveTab({ kind: "workspace" });
  navigate("/workspace", { query: { path: workspace } });
}

/** Leva à aba do workspace do pane sem mexer no painel lateral (usado por openWorkspacePanel). */
export function openPaneRoute(paneId: string): void {
  const panes = usePanesStore.getState() as any;
  const pane = panes.panes.find((item: any) => item.id === paneId);
  const agentId = pane?.agentId ?? useAgentsStore.getState().agents.find((agent) => agent.paneIds.includes(paneId) || agent.conversations?.some(chat => chat.paneId === paneId))?.id;
  useSidebarAgentPreferences.getState().clearUnread(agentId ? [agentId, "pane:" + paneId] : ["pane:" + paneId]);
  const workspace = pane?.workspacePath ?? pane?.cwd;
  if (!workspace) return;
  useChatViewStore.setState({ openingAgent: null });
  panes.revealPane(paneId);
  openAgentWorkspace(workspace);
}
