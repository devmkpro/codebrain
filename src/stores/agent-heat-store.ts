import React from "react";
import { create } from "zustand";
import type { AgentHeatLevel, AgentHeatReport } from "../types/usage";

/* Calor do avatar (fogo da "coroa de chamas"): nível 0–4 por agente salvo e
   por pane, calculado no main a partir do token-tracker. Uma busca por
   janela, repetida a cada poucos minutos e quando a janela volta ao foco. */

const REFRESH_MS = 2 * 60_000;

interface AgentHeatState {
  agents: AgentHeatReport["agents"];
  panes: AgentHeatReport["panes"];
  loaded: boolean;
  refresh: () => Promise<void>;
}

let inFlight: Promise<void> | null = null;
let subscribers = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let onFocus: (() => void) | null = null;

export const useAgentHeatStore = create<AgentHeatState>((set) => ({
  agents: {},
  panes: {},
  loaded: false,
  refresh: () => {
    if (inFlight) return inFlight;
    const bridge = typeof window !== "undefined" ? window.codeBrainApp?.usage?.heat : undefined;
    if (!bridge) return Promise.resolve();
    inFlight = bridge()
      .then((result) => {
        if (result?.ok && result.data) set({ agents: result.data.agents ?? {}, panes: result.data.panes ?? {}, loaded: true });
      })
      .catch(() => undefined)
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
}));

function start(): void {
  subscribers += 1;
  if (subscribers > 1) return;
  const refresh = () => void useAgentHeatStore.getState().refresh();
  refresh();
  timer = setInterval(refresh, REFRESH_MS);
  onFocus = refresh;
  window.addEventListener("focus", onFocus);
}

function stop(): void {
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers > 0) return;
  if (timer) clearInterval(timer);
  timer = null;
  if (onFocus) window.removeEventListener("focus", onFocus);
  onFocus = null;
}

/** Nível de calor de um pane ou de um agente salvo. Frio (0) sem dados. */
export function heatFor(state: Pick<AgentHeatState, "agents" | "panes">, target: { paneId?: string | null; agentId?: string | null }): AgentHeatLevel {
  const byPane = target.paneId ? state.panes[target.paneId] : undefined;
  const byAgent = target.agentId ? state.agents[target.agentId] : undefined;
  return Math.max(byPane ?? 0, byAgent ?? 0) as AgentHeatLevel;
}

/** Assina o calor enquanto o componente estiver montado. */
export function useAvatarHeat(target: { paneId?: string | null; agentId?: string | null }): AgentHeatLevel {
  React.useEffect(() => {
    if (typeof window === "undefined") return undefined;
    start();
    return stop;
  }, []);
  return useAgentHeatStore((state) => heatFor(state, target));
}

/** Testes: zera o estado e as assinaturas. */
export function __resetAgentHeatStore(): void {
  subscribers = 1;
  stop();
  inFlight = null;
  useAgentHeatStore.setState({ agents: {}, panes: {}, loaded: false });
}
