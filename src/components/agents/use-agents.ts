import React from "react";
import { create } from "zustand";
import { useAgentsStore } from "../../stores/agents-store";
import { usePanesStore } from "../../stores/panes-store";
import type { Agent, AgentStatus } from "../../types/agents";
import { useChatStates } from "../chat/chat-data";
import type { ChatAgentState } from "../../types/chat";

/* Hooks públicos do C2.1: useAgents (lista com status ao vivo) e
   useAgentsUi (diálogo de novo agente, painel de configuração e desfazer). */

type PaneLike = { id: string; status?: string; agentId?: string; kind?: string };

export function liveAgentStatus(agent: Agent, panes: readonly PaneLike[], states: Record<string, ChatAgentState | undefined>): AgentStatus {
  const live = agent.paneIds.filter((id) => panes.some((pane) => pane.id === id && pane.status !== "exited" && pane.status !== "error"));
  if (live.length === 0) return "offline";
  const kinds = live.map((id) => states[id]?.status);
  if (kinds.includes("waiting")) return "waiting";
  if (kinds.includes("working")) return "working";
  if (kinds.every((kind) => kind === "starting" || kind === undefined)) return "starting";
  return "ready";
}

/**
 * Panes do agente: os que o main ligou (attachPane) mais qualquer pane do
 * renderer com o mesmo agentId, inclusive encerrado. Assim registro e pane
 * aparecem como UMA linha na sidebar, mesmo se o attach atrasou ou o app
 * recarregou e o main já não lembra o vínculo.
 */
export function mergedPaneIds(agent: Pick<Agent, "id" | "paneIds">, panes: readonly PaneLike[]): string[] {
  const ids = new Set(agent.paneIds.filter((id) => panes.some((pane) => pane.id === id)));
  for (const pane of panes) if (pane.agentId === agent.id) ids.add(pane.id);
  return [...ids];
}

export interface UseAgentsResult {
  agents: Agent[];
  /** Panes vivos sem agente (agentes rápidos). */
  quick: PaneLike[];
  loaded: boolean;
}

export function useAgents(): UseAgentsResult {
  const agents = useAgentsStore((state) => state.agents);
  const loaded = useAgentsStore((state) => state.loaded);
  const panes = usePanesStore((state: any) => state.panes) as PaneLike[];
  const states = useChatStates();
  React.useEffect(() => {
    if (!useAgentsStore.getState().loaded) void useAgentsStore.getState().load();
  }, []);
  return React.useMemo(() => {
    const merged = agents.map((agent) => {
      const paneIds = mergedPaneIds(agent, panes);
      const withPanes = { ...agent, paneIds };
      return { ...withPanes, status: liveAgentStatus(withPanes, panes, states) };
    });
    const owned = new Set(merged.flatMap((agent) => agent.paneIds));
    return {
      agents: merged,
      quick: panes.filter((pane) => !owned.has(pane.id) && !pane.agentId && (pane.kind ?? "terminal") === "terminal" && pane.status !== "exited"),
      loaded,
    };
  }, [agents, loaded, panes, states]);
}

export type AgentSettingsPage = null | "model" | "instructions" | "folders" | "skills" | "access" | "delete";

interface PendingUndo {
  agent: Agent;
  at: number;
}

export interface PendingConversationUndo {
  agentId: string;
  agentName: string;
  paneId: string;
  title: string;
}

interface AgentsUiState {
  newAgentOpen: boolean;
  /** Modelo pré-escolhido ao abrir (ex.: squads). */
  newAgentTemplate: string | null;
  settingsAgentId: string | null;
  settingsPage: AgentSettingsPage;
  pendingUndo: PendingUndo | null;
  pendingConversation: PendingConversationUndo | null;
  offerConversationUndo: (value: PendingConversationUndo) => void;
  undoConversation: () => Promise<{ ok: boolean; error?: string }>;
  trashOpen: boolean;
  openNewAgent: (templateId?: string | null) => void;
  closeNewAgent: () => void;
  openSettings: (agentId: string, page?: AgentSettingsPage) => void;
  setSettingsPage: (page: AgentSettingsPage) => void;
  closeSettings: () => void;
  /** Exclui (vai para a lixeira) e oferece desfazer. */
  removeWithUndo: (agentId: string) => Promise<{ ok: boolean; error?: string }>;
  undoRemove: () => Promise<{ ok: boolean; error?: string }>;
  dismissUndo: () => void;
  setTrashOpen: (open: boolean) => void;
}

export const useAgentsUi = create<AgentsUiState>((set, get) => ({
  newAgentOpen: false,
  newAgentTemplate: null,
  settingsAgentId: null,
  settingsPage: null,
  pendingUndo: null,
  pendingConversation: null,
  offerConversationUndo: (pendingConversation) => set({ pendingConversation, pendingUndo: null }),
  undoConversation: async () => {
    const pending = get().pendingConversation;
    if (!pending) return { ok: false };
    const result = await useAgentsStore.getState().restoreConversation(pending.agentId, pending.paneId);
    set({ pendingConversation: null });
    return { ok: result.ok, error: result.error };
  },
  trashOpen: false,
  setTrashOpen: (trashOpen) => set({ trashOpen }),
  openNewAgent: (templateId = null) => set({ newAgentOpen: true, newAgentTemplate: templateId }),
  closeNewAgent: () => set({ newAgentOpen: false, newAgentTemplate: null }),
  openSettings: (agentId, page = null) => set({ settingsAgentId: agentId, settingsPage: page }),
  setSettingsPage: (settingsPage) => set({ settingsPage }),
  closeSettings: () => set({ settingsAgentId: null, settingsPage: null }),
  removeWithUndo: async (agentId) => {
    const agent = useAgentsStore.getState().agents.find((item) => item.id === agentId);
    const result = await useAgentsStore.getState().remove(agentId);
    if (!result.ok) return { ok: false, error: result.error };
    set((state) => ({
      pendingConversation: null,
      pendingUndo: { agent: result.agent ?? agent!, at: Date.now() },
      settingsAgentId: state.settingsAgentId === agentId ? null : state.settingsAgentId,
      settingsPage: state.settingsAgentId === agentId ? null : state.settingsPage,
    }));
    return { ok: true };
  },
  undoRemove: async () => {
    const pending = get().pendingUndo;
    if (!pending) return { ok: false };
    const result = await useAgentsStore.getState().restore(pending.agent.id);
    set({ pendingUndo: null });
    return { ok: result.ok, error: result.error };
  },
  dismissUndo: () => set({ pendingUndo: null, pendingConversation: null }),
}));
