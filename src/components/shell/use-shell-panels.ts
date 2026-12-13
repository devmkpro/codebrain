import React from "react";
import { useCostStore } from "../../stores/cost-store";
import { useCronStore } from "../../stores/cron-store";
import { useMemoryStore } from "../../stores/memory-store";
import { useRecipeStore } from "../../stores/recipe-store";
import { useRemoteBridgeStore } from "../../stores/remote-bridge-store";
import { useSessionHistoryStore } from "../../stores/session-history-store";
import { useTasksStore } from "../../stores/tasks-store";

/* Painéis laterais do shell.

   Tarefas, Cron, Memória e Histórico dividem o mesmo lugar na tela e têm
   z-index fixo, então abrir um fecha os outros (mesmo mutex da antiga
   NavRail). Spec, Remoto e Receitas sempre abriram de forma
   independente pelo palette e continuam assim. A conversa deixou de ser
   painel: ela é o centro da janela (components/chat). */

export type ShellPanel =
  | "tasks"
  | "cron"
  | "memory"
  | "sessions"
  | "remote"
  | "recipes";

type ExclusivePanel = "tasks" | "cron" | "memory" | "sessions" | "cost";

type PanelStore = { getState: () => { visible: boolean; toggle: () => void } };

const EXCLUSIVE: Record<ExclusivePanel, PanelStore> = {
  tasks: useTasksStore as unknown as PanelStore,
  cron: useCronStore,
  memory: useMemoryStore,
  sessions: useSessionHistoryStore,
  cost: useCostStore,
};

function isExclusive(panel: string): panel is ExclusivePanel {
  return Object.prototype.hasOwnProperty.call(EXCLUSIVE, panel);
}

/** Fecha os painéis exclusivos, menos `except`. */
export function closeExclusivePanels(except?: ExclusivePanel): void {
  for (const [name, store] of Object.entries(EXCLUSIVE) as [ExclusivePanel, PanelStore][]) {
    if (name !== except && store.getState().visible) store.getState().toggle();
  }
}

/** Abre ou fecha um painel com a mesma regra da NavRail. */
export function toggleShellPanel(panel: ShellPanel): void {
  if (isExclusive(panel)) {
    const store = EXCLUSIVE[panel].getState();
    if (!store.visible) closeExclusivePanels(panel);
    store.toggle();
    return;
  }
  if (panel === "recipes") useRecipeStore.getState().toggle();
  else if (panel === "remote") useRemoteBridgeStore.getState().toggle();
}

export function useShellPanels(): Record<ShellPanel, boolean> & { any: boolean } {
  const tasks = useTasksStore((state: any) => Boolean(state.visible));
  const cron = useCronStore((state) => state.visible);
  const memory = useMemoryStore((state) => state.visible);
  const sessions = useSessionHistoryStore((state) => state.visible);
  const remote = useRemoteBridgeStore((state) => state.visible);
  const recipes = useRecipeStore((state) => state.visible);
  return React.useMemo(
    () => ({
      tasks,
      cron,
      memory,
      sessions,
      remote,
      recipes,
      any: tasks || cron || memory || sessions,
    }),
    [tasks, cron, memory, sessions, remote, recipes],
  );
}
