import React from "react";
import { useCostStore } from "../../stores/cost-store";
import { useCronStore } from "../../stores/cron-store";
import { useMemoryStore } from "../../stores/memory-store";
import { useSessionHistoryStore } from "../../stores/session-history-store";
import { useTasksStore } from "../../stores/tasks-store";

type ExclusivePanel = "tasks" | "cron" | "memory" | "sessions" | "cost";

type PanelStore = { getState: () => { visible: boolean; toggle: () => void } };

const EXCLUSIVE: Record<ExclusivePanel, PanelStore> = {
  tasks: useTasksStore as unknown as PanelStore,
  cron: useCronStore,
  memory: useMemoryStore,
  sessions: useSessionHistoryStore,
  cost: useCostStore,
};

export function closeExclusivePanels(): void {
  for (const store of Object.values(EXCLUSIVE)) {
    if (store.getState().visible) store.getState().toggle();
  }
}

export function useShellPanels(): { any: boolean } {
  const tasks = useTasksStore((state: any) => Boolean(state.visible));
  const cron = useCronStore((state) => state.visible);
  const memory = useMemoryStore((state) => state.visible);
  const sessions = useSessionHistoryStore((state) => state.visible);
  return React.useMemo(
    () => ({
      any: tasks || cron || memory || sessions,
    }),
    [tasks, cron, memory, sessions],
  );
}
