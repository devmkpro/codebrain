import React from "react";
import { deterministicRestore, SessionSnapshot } from "../lib/session-restore";
import { usePanesStore } from "../stores/panes-store";
import { useAgentsStore } from "../stores/agents-store";
import { startBackgroundAgents } from "../components/agents/background-agents";
import { listenForAgentWake } from "../components/agents/wake-agents";

/**
 * Hook that auto-restores a session snapshot on startup.
 * Fires 2s after mount (after reconcileLivePanes settles) if:
 *  1. A snapshot exists for the workspace
 *  2. No live panes were found
 *  3. The workspace hasn't been auto-restored yet this session
 *  4. The autoRestore config is not disabled
 */
export function useSessionRestore(
  workspace: string | undefined,
  addPane: (p: any) => void
) {
  const [restoring, setRestoring] = React.useState(false);
  const [restored, setRestored] = React.useState(false);
  const restoredRef = React.useRef<Set<string>>(new Set());
  const [ready, setReady] = React.useState(false);
  const openAgentsRef = React.useRef(true);

  React.useEffect(() => {
    if (ready && openAgentsRef.current) return startBackgroundAgents();
  }, [ready]);

  React.useEffect(() => listenForAgentWake(), []);

  React.useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      if (!workspace || restoredRef.current.has(workspace) || cancelled) return;
      // Condition: no live panes
      const currentPanes = usePanesStore.getState().panes;
      if (currentPanes.length > 0) return;

      const result = await (window as any).codeBrainApp?.session?.loadSnapshot(workspace);
      if (cancelled || !result?.ok || !result.snapshot?.panes?.length) return;

      restoredRef.current.add(workspace);
      setRestoring(true);

      try {
        const snapshot: SessionSnapshot = result.snapshot;
        const saved = new Set(useAgentsStore.getState().agents.flatMap(agent => [...(agent.conversations ?? []), ...(agent.removedConversations ?? [])].map(chat => chat.paneId)));
        const restoreResult = await deterministicRestore({ ...snapshot, panes: snapshot.panes.filter(pane => !saved.has(pane.id)) }, addPane, undefined, !openAgentsRef.current);

        if (restoreResult.restored > 0) {
          setRestored(true);
          // Set active pane to the first one (usually orchestrator)
          const panes = usePanesStore.getState().panes;
          if (panes.length > 0 && !usePanesStore.getState().activePaneId) {
            usePanesStore.getState().setActive(panes[0].id);
          }
          window.codeBrainApp?.notify?.(
            "Sessão restaurada",
            `${restoreResult.restored} pane(s) restaurado(s).` +
              (restoreResult.skipped > 0 ? ` ${restoreResult.skipped} pulado(s).` : "")
          );
        }
      } catch (err) {
        console.error("Auto-restore failed:", err);
      } finally {
        setRestoring(false);
      }
    };
    const timer = setTimeout(async () => {
      if (!window.codeBrainApp?.pty?.spawn) return;
      const cfg = await window.codeBrainApp.appConfig?.get?.().catch(() => undefined);
      if (cancelled || cfg?.autoRestore === false) return;
      openAgentsRef.current = cfg?.openAgentsOnStart !== false;
      if (!useAgentsStore.getState().loaded) await useAgentsStore.getState().load();
      try {
        await restore();
      } catch {
        setRestoring(false);
      } finally {
        if (!cancelled) setReady(true);
      }
    }, 2000);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [workspace, addPane]);

  return { restoring, restored };
}
