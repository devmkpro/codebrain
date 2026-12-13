import { ChatWindowView } from "../components/chat/ChatWindowView";
import { useAgentsStore } from "../stores/agents-store";
﻿import React from "react";

// App, FatalScreen, AppErrorBoundary

// Browser-compatible path.basename
import { usePanesStore } from "../stores/panes-store";
import { useWorkspaceStore } from "../stores/workspace-store";
import { useNavStore } from "../stores/nav-store";
import { subscribeTaskUpdates } from "../stores/tasks-store";
import { subscribeProviderUpdates } from "../stores/providers-store";
import { extractUrl, useBrowserStore } from "../stores/browser-store";
import { useTerminalSettings } from "../stores/terminal-settings-store";
import { useSessionRestore } from "../hooks/useSessionRestore";
import { UpdateNotificationBanner } from "../components/navigation/UpdateNotificationBanner";
import { LocalImportNotice } from "../components/settings/LocalImports";
import { AuthGate } from "../components/auth/AuthGate";
import { useNotificationsStore } from "../stores/notifications-store";
// WorkspaceTabs moved into AppShell/AppHeader
import { AppShell } from "../components/ui/AppShell";
import { WhatsNewModal, LATEST_RELEASE_VERSION } from "../components/navigation/WhatsNewModal";
import { useWhatsNewStore } from "../stores/whats-new-store";
import { DetachedPaneView } from "../components/terminal/DetachedPaneView";
import { ingestMissionPane } from "../components/missions/mission-association";
import { reconcileStartupMissions } from "../lib/startup-missions";
import { StartupLoading } from "./StartupLoading";

// Detect detached pane mode from URL search params
const _urlParams = new URLSearchParams(window.location.search);
const CHAT_WINDOW_PANE_ID = _urlParams.get("chatPane");
const DETACHED_PANE_ID = _urlParams.get("detachedPane");
const DETACHED_WORKSPACE = _urlParams.get("workspace") || "";

function basename(p: string): string {
  return p.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ?? p;
}
export function App() {
  if (CHAT_WINDOW_PANE_ID) return <AuthGate><ChatWindowView paneId={CHAT_WINDOW_PANE_ID} /></AuthGate>;
  // Detached pane mode: render a single terminal in its own window
  if (DETACHED_PANE_ID) {
    return <AuthGate>
      <DetachedPaneView paneId={DETACHED_PANE_ID} workspacePath={DETACHED_WORKSPACE} />
    </AuthGate>;
  }

  const panes = usePanesStore(s => s.panes);
  const addPane = usePanesStore(s => s.addPane);
  const removePane = usePanesStore(s => s.removePane);
  const setActive = usePanesStore(s => s.setActive);
  const activePaneId = usePanesStore(s => s.activePaneId);
  const workspace = useWorkspaceStore(s => s.path);
  const tabs = useNavStore(s => s.tabs);
  const activeTabIndex = useNavStore(s => s.activeTabIndex);
  const onHome = useNavStore(s => s.onHome);
  const activeTab = tabs[activeTabIndex];
  const [navHydrated, setNavHydrated] = React.useState(false);
  const [workspaceToast, setWorkspaceToast] = React.useState(null);
  const toastTimeout = React.useRef(null);

  React.useEffect(() => {
    useNavStore.persist.rehydrate();
    setNavHydrated(true);

  }, []);
  React.useEffect(() => {
    const handler = () => {
      const s = useNavStore.getState();
      const tab = s.tabs[s.activeTabIndex];
      const label = tab ? basename(tab.workspacePath) || tab.workspacePath : "Home";
      setWorkspaceToast(label);
      if (toastTimeout.current) clearTimeout(toastTimeout.current);
      toastTimeout.current = setTimeout(() => setWorkspaceToast(null), 800);
    };
    window.addEventListener("workspace-switched", handler);
    return () => window.removeEventListener("workspace-switched", handler);
  }, []);
  React.useEffect(() => {
    if (workspace) {
      window.codeBrainApp?.workspace?.set?.(workspace);
    }
  }, [workspace]);
  React.useEffect(() => {
    if (!onHome && activeTab?.workspacePath) {
      window.codeBrainApp?.workspace?.set?.(activeTab.workspacePath);
    }
  }, [onHome, activeTab?.workspacePath]);
  React.useEffect(() => {
    return subscribeTaskUpdates();
  }, []);
  React.useEffect(() => {
    return subscribeProviderUpdates();
  }, []);
  React.useEffect(() => {
    const refreshNotifications = () => {
      void useNotificationsStore.getState().fetchFromDB();
    };
    refreshNotifications();
    const interval = window.setInterval(refreshNotifications, 30_000);
    return () => window.clearInterval(interval);
  }, []);
  React.useEffect(() => {
    const off = window.codeBrainApp?.pty.onOutput?.((_paneId, data, _echo) => {
      const livePane = usePanesStore.getState().panes.find((pane: any) => pane.id === _paneId);
      if (livePane && ["booting", "idle"].includes(livePane.status)) {
        usePanesStore.getState().updatePane(_paneId, { status: "running" });
      }
      const url = extractUrl(data);
      if (url) {
        const current = useBrowserStore.getState().detectedUrl;
        if (current !== url) useBrowserStore.getState().setDetected(url);
      }
    });
    const offExit = window.codeBrainApp?.pty.onExit?.((_paneId, exitCode) => {
      const pane = usePanesStore.getState().panes.find((item: any) => item.id === _paneId);
      if (!pane) return;
      usePanesStore.getState().updatePane(_paneId, { status: "exited", exitCode, endedAt: Date.now() });
      const agent = useAgentsStore.getState().agents.find(item => item.id === pane.agentId);
      if (agent?.notificationsMuted) return;
      const workspaceName = basename(pane.workspacePath || pane.cwd || "workspace");
      useNotificationsStore.getState().push(
        "Sessão finalizada",
        `${pane.agent || "agente"} · ${workspaceName}${typeof exitCode === "number" ? ` · código ${exitCode}` : ""}`,
        exitCode === 0 ? "success" : "warning",
      );
    });
    return () => { off?.(); offExit?.(); };
  }, []);
  const startupMissionsReconciled = React.useRef(false);
  const reconcileLivePanes = React.useCallback(async () => {
    const result: any = await window.codeBrainApp?.pty.list?.();
    const livePanes = Array.isArray(result) ? result : result?.panes;
    if (!Array.isArray(livePanes)) return;
    for (const livePane of livePanes) {
      ingestMissionPane(livePane);
    }
    if (!startupMissionsReconciled.current && window.codeBrainApp?.session?.loadSnapshot) {
      startupMissionsReconciled.current = true;
      await reconcileStartupMissions(livePanes, ws => window.codeBrainApp!.session.loadSnapshot(ws));
    }
  }, [addPane]);
  React.useEffect(() => {
    reconcileLivePanes().catch(() => {});
    const timers = [500, 1500].map(ms => window.setTimeout(() => {
      reconcileLivePanes().catch(() => {});
    }, ms));
    return () => timers.forEach(window.clearTimeout);
  }, [reconcileLivePanes]);
  useSessionRestore(workspace, addPane);

  // When a detached window closes, re-add the pane to the main window
  React.useEffect(() => {
    const off = window.codeBrainApp?.pty.onPaneReattached?.((paneId: string) => {
      // Fetch live pane info and re-add it
      window.codeBrainApp?.pty.list?.().then((result: any) => {
        const list = Array.isArray(result) ? result : result?.panes;
        const found = list?.find?.((p: any) => p.paneId === paneId);
        if (found) {
          ingestMissionPane(found);
        }
      }).catch(() => {});
    });
    return () => off?.();
  }, [addPane]);

  React.useEffect(() => {
    const off = window.codeBrainApp?.pty.onPaneAdded?.(info => {
      ingestMissionPane(info);
    });
    return () => off?.();
  }, [addPane]);
  React.useEffect(() => {
    const off = window.codeBrainApp?.pty.onPaneRemoved?.(({ paneId }) => {
      usePanesStore.getState().removePane(paneId);
    });
    return () => off?.();
  }, []);
  React.useEffect(() => {
    const off = window.codeBrainApp?.pty.onPaneSession?.(info => {
      usePanesStore.getState().updatePane(info.paneId, {
        session: info.session,
        claudeSessionId: info.claudeSessionId
      });
    });
    return () => off?.();
  }, []);
  React.useEffect(() => {
    return window.codeBrainApp?.app.onReloadShortcut(() => {
      const state = usePanesStore.getState();
      const activePane = state.panes.find(pane => pane.id === state.activePaneId);
      if (activePane?.kind === "browser") {
        window.dispatchEvent(new CustomEvent("codebrain:browser-reload", {
          detail: {
            paneId: activePane.id
          }
        }));
        return;
      }
      window.codeBrainApp?.app.reloadShell().catch(() => {});
    });
  }, []);

  // Listen for MCP-driven browser pane creation requests from main process
  React.useEffect(() => {
    const onCreatePane = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const url = detail?.url || "about:blank";
      const pane = addPane({
        kind: "browser",
        cwd: workspace,
        url
      });
      // Register the browser pane ID with main so MCP tools can find it
      if (pane?.id) {
        window.codeBrainApp?.browser?.registerPane?.(pane.id, workspace);
      }
    };
    window.addEventListener("codebrain:browser:create-pane", onCreatePane);
    return () => window.removeEventListener("codebrain:browser:create-pane", onCreatePane);
  }, [addPane, workspace]);
  const increaseFontSize = useTerminalSettings(s => s.increaseFontSize);
  const decreaseFontSize = useTerminalSettings(s => s.decreaseFontSize);
  const resetFontSize = useTerminalSettings(s => s.resetFontSize);
  const appZoom = useTerminalSettings(s => s.appZoom);
  const increaseAppZoom = useTerminalSettings(s => s.increaseAppZoom);
  const decreaseAppZoom = useTerminalSettings(s => s.decreaseAppZoom);
  const resetAppZoom = useTerminalSettings(s => s.resetAppZoom);
  const theme = useTerminalSettings(s => s.theme);
  const reducedAnimations = useTerminalSettings(s => (s as any).reducedAnimations ?? false);
  const disableBackdropBlur = useTerminalSettings(s => (s as any).disableBackdropBlur ?? false);
  const whatsNewShown = useWhatsNewStore(s => s.shown);
  const whatsNewShow = useWhatsNewStore(s => s.show);
  const whatsNewDismiss = useWhatsNewStore(s => s.dismiss);
  const whatsNewShouldShow = useWhatsNewStore(s => s.shouldShow);
  const [appVersion, setAppVersion] = React.useState(null);
  React.useEffect(() => {
    const root2 = document.documentElement;
    if (theme === "light") root2.classList.add("light"); else root2.classList.remove("light");
    void window.codeBrainApp?.app?.setWindowTheme(theme).catch(() => {});
    // Performance CSS classes applied at root level
    if (reducedAnimations) root2.classList.add("reduced-motion"); else root2.classList.remove("reduced-motion");
    if (disableBackdropBlur) root2.classList.add("no-backdrop-blur"); else root2.classList.remove("no-backdrop-blur");
  }, [theme, reducedAnimations, disableBackdropBlur]);
  React.useEffect(() => {
    // Clamp zoom to sane range — guard against bad persisted values
    const safeZoom = Math.max(0.5, Math.min(2, appZoom));
    if (safeZoom !== appZoom) {
      useTerminalSettings.setState({ appZoom: 1 });
      window.codeBrainApp?.app?.setZoomFactor(1);
      return;
    }
    // Native Electron zoom — scales the whole page without breaking
    // CSS coordinate math (unlike document.body.style.zoom which
    // causes getBoundingClientRect and clientX to use different scales).
    window.codeBrainApp?.app?.setZoomFactor(safeZoom);
  }, [appZoom]);
  React.useEffect(() => {
    window.codeBrainApp?.app?.version().then(v2 => {
      setAppVersion(v2);
      if (whatsNewShouldShow(LATEST_RELEASE_VERSION)) {
        whatsNewShow();
      }
    }).catch(() => {});
  }, []);
  const closeWhatsNew = React.useCallback(() => {
    whatsNewDismiss(LATEST_RELEASE_VERSION);
  }, []);
  const activeWorkspacePath = activeTab?.workspacePath ?? workspace ?? undefined;
  const handleAddPane = React.useCallback(() => {
    addPane({
      agent: "openclaude",
      cwd: activeWorkspacePath,
      workspacePath: activeWorkspacePath,
    });
  }, [addPane, activeWorkspacePath]);
  React.useEffect(() => {
    const handler = e => {
      const meta = e.metaKey || e.ctrlKey;
      const cmd = e.metaKey;
      // Ctrl+T, Ctrl+W e os atalhos de zoom saíram daqui: agora são declarados
      // pelas próprias ações (src/actions/core-actions.ts) e executados por
      // useGlobalShortcuts. Fonte única — antes o atalho exibido na UI e o
      // atalho que funcionava eram declarados em lugares diferentes e podiam
      // divergir sem ninguém notar.
      if (cmd && !e.shiftKey && !e.ctrlKey && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        const idx = parseInt(e.key, 10) - 1;
        useNavStore.getState().switchByIndex(idx);
        window.dispatchEvent(new CustomEvent("workspace-switched", {
          detail: {
            index: idx
          }
        }));
        return;
      }
      if (cmd && e.shiftKey && !e.ctrlKey && e.key === "]") {
        e.preventDefault();
        useNavStore.getState().cycleNext();
        window.dispatchEvent(new CustomEvent("workspace-switched", {
          detail: {
            direction: "next"
          }
        }));
        return;
      }
      if (cmd && e.shiftKey && !e.ctrlKey && e.key === "[") {
        e.preventDefault();
        useNavStore.getState().cyclePrev();
        window.dispatchEvent(new CustomEvent("workspace-switched", {
          detail: {
            direction: "prev"
          }
        }));
        return;
      }
      if (e.ctrlKey && !e.metaKey && e.key === "Tab") {
        e.preventDefault();
        if (e.shiftKey) {
          useNavStore.getState().cyclePrev();
          window.dispatchEvent(new CustomEvent("workspace-switched", {
            detail: {
              direction: "prev"
            }
          }));
        } else {
          useNavStore.getState().cycleNext();
          window.dispatchEvent(new CustomEvent("workspace-switched", {
            detail: {
              direction: "next"
            }
          }));
        }
        return;
      }
      if (e.ctrlKey && !e.shiftKey && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        const pane = panes[parseInt(e.key, 10) - 1];
        if (pane) setActive(pane.id);
        return;
      }
      // Os atalhos de zoom também saíram daqui — as variantes de layout
      // ("=" / "+" / "_") agora são tratadas por SHORTCUT_ALIASES no
      // matcher de atalhos, em vez de espalhadas neste handler.
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [panes, activePaneId, handleAddPane, removePane, setActive, increaseAppZoom, decreaseAppZoom, resetAppZoom, resetFontSize]);
  if (!navHydrated) {
    return <React.Fragment>
        <AuthGate>
          <StartupLoading />
        </AuthGate>
      </React.Fragment>;
  }
  return <React.Fragment>
      <AuthGate>
        <UpdateNotificationBanner />
        <LocalImportNotice />
        <AppShell
          whatsNewOpen={whatsNewShown}
          closeWhatsNew={closeWhatsNew}
          appVersion={appVersion}
          workspaceToast={workspaceToast}
        />
      </AuthGate>
    </React.Fragment>;
}
function normalizeFatal(title, error) {
  if (error instanceof Error) {
    return {
      title,
      message: error.message || title,
      stack: error.stack ?? null
    };
  }
  if (typeof error === "string") {
    return {
      title,
      message: error
    };
  }
  return {
    title,
    message: title
  };
}
export function FatalScreen({
  title,
  message,
  stack
}) {
  return <div className="h-full w-full bg-black text-gray-200 flex items-center justify-center p-6">
      <div className="w-full max-w-3xl rounded-xl border border-indigo-500/20 bg-[#070707] shadow-2xl p-6 flex flex-col gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-red-400/80">
            Renderer Error
          </p>
          <h1 className="text-xl font-semibold text-white mt-2">{title}</h1>
          <p className="font-mono text-[11px] text-gray-400 mt-3 whitespace-pre-wrap break-words">
            {message}
          </p>
        </div>
        {stack && <pre className="overflow-auto rounded-lg border border-white/10 bg-black/60 p-4 font-mono text-[10px] leading-5 text-gray-500 whitespace-pre-wrap break-words">
            {stack}
          </pre>}
        <div className="flex items-center gap-3">
          <button onClick={() => window.location.reload()} className="px-3 py-2 rounded-lg border border-indigo-500/20 hover:border-indigo-500/40 hover:bg-indigo-500/5 transition-all font-mono text-[11px] text-indigo-300">
            Reload
          </button>
        </div>
      </div>
    </div>;
}
export class AppErrorBoundary extends React.Component<React.PropsWithChildren> {
  state = {
    fatal: null
  };
  static getDerivedStateFromError(error) {
    return {
      fatal: normalizeFatal("React render failure", error)
    };
  }
  componentDidCatch(error) {
    console.error("[renderer] uncaught react error", error);
  }
  render() {
    if (this.state.fatal) return <FatalScreen {...this.state.fatal} />;
    return this.props.children;
  }
}
export default App;
