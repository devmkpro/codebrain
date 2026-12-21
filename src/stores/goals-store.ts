import { create } from "zustand";
import { t } from "@/i18n";
import { notify } from "../lib/notify";
import type { GoalInput, GoalResult, GoalsBridge, GoalView } from "../types/goals";

/* Metas das conversas, espelho do goals.json do main. Uma assinatura por janela. */

interface GoalsState {
  goals: Record<string, GoalView>;
  load: () => Promise<void>;
  set: (input: GoalInput) => Promise<GoalResult>;
  pause: (paneId: string) => Promise<GoalResult>;
  resume: (paneId: string) => Promise<GoalResult>;
  clear: (paneId: string) => Promise<GoalResult>;
}

export function goalsBridge(): GoalsBridge | null {
  return (typeof window !== "undefined" ? window.codeBrainApp?.goals : undefined) ?? null;
}

let subscribed: GoalsBridge | null = null;

export const useGoalsStore = create<GoalsState>((set, get) => {
  const receive = (list: GoalView[]) => {
    const previous = get().goals;
    set({ goals: Object.fromEntries(list.map((goal) => [goal.paneId, goal])) });
    for (const goal of list) {
      // Só a janela principal avisa; a conversa destacada mostra a barra.
      if (goal.status === "achieved" && previous[goal.paneId]?.status === "active" && !new URLSearchParams(window.location.search).has("chatPane")) {
        notify(t("goal.toast.achieved"), goal.text.split("\n", 1)[0].slice(0, 160), "success");
      }
    }
  };
  const run = async (call: (bridge: GoalsBridge) => Promise<GoalResult>): Promise<GoalResult> => {
    const bridge = goalsBridge();
    if (!bridge) return { ok: false, error: t("goal.error.unavailable") };
    try { return await call(bridge); } catch { return { ok: false, error: t("goal.error.unavailable") }; }
  };
  return {
    goals: {},
    load: async () => {
      const bridge = goalsBridge();
      if (!bridge || subscribed === bridge) return;
      subscribed = bridge;
      let received = false;
      bridge.onChanged((list) => { received = true; receive(list); });
      try {
        const list = await bridge.list();
        if (!received) receive(list);
      } catch { subscribed = null; }
    },
    set: (input) => run((bridge) => bridge.set(input)),
    pause: (paneId) => run((bridge) => bridge.pause({ paneId })),
    resume: (paneId) => run((bridge) => bridge.resume({ paneId })),
    clear: (paneId) => run((bridge) => bridge.clear({ paneId })),
  };
});

export function useGoal(paneId: string): GoalView | undefined {
  return useGoalsStore((state) => state.goals[paneId]);
}
