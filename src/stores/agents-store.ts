import { create } from "zustand";
import type { Agent, AgentCreateInput, AgentPatch, AgentResult, AgentSkillInfo, AgentTrashEntry, AgentsBridge } from "../types/agents";

/* Lista de agentes persistentes (C2), espelho do agents.json do main.
   Uma assinatura de `agents:changed` por janela. */

interface AgentsStoreState {
  agents: Agent[];
  loaded: boolean;
  error: string | null;
  skills: AgentSkillInfo[] | null;
  load: () => Promise<void>;
  listTrash: () => Promise<AgentTrashEntry[]>;
  loadSkills: () => Promise<AgentSkillInfo[]>;
  create: (input: AgentCreateInput) => Promise<AgentResult>;
  update: (id: string, patch: AgentPatch) => Promise<AgentResult>;
  setYolo: (id: string, enabled: boolean) => Promise<AgentResult>;
  duplicate: (id: string) => Promise<AgentResult>;
  remove: (id: string) => Promise<AgentResult>;
  restore: (id: string) => Promise<AgentResult>;
  purge: (ids?: string[]) => Promise<{ ok: boolean; error?: string }>;
  renameConversation: (agentId: string, paneId: string, title: string) => Promise<AgentResult>;
  removeConversation: (agentId: string, paneId: string) => Promise<AgentResult>;
  restoreConversation: (agentId: string, paneId: string) => Promise<AgentResult>;
}

export function agentsBridge(): AgentsBridge | null {
  return (typeof window !== "undefined" ? window.codeBrainApp?.agents : undefined) ?? null;
}

const UNAVAILABLE: AgentResult = { ok: false, error: "O Codebrain não respondeu. Reinicie o aplicativo se continuar." };
let unsubscribe: (() => void) | null = null;

function upsert(list: Agent[], agent: Agent | undefined): Agent[] {
  if (!agent) return list;
  const index = list.findIndex((item) => item.id === agent.id);
  if (index < 0) return [...list, agent];
  const next = [...list];
  next[index] = agent;
  return next;
}

export const useAgentsStore = create<AgentsStoreState>((set, get) => {
  const run = async (call: (bridge: AgentsBridge) => Promise<AgentResult>, apply: (result: AgentResult) => void): Promise<AgentResult> => {
    const bridge = agentsBridge();
    if (!bridge) return UNAVAILABLE;
    try {
      const result = await call(bridge);
      if (result?.ok) apply(result);
      return result ?? UNAVAILABLE;
    } catch {
      return UNAVAILABLE;
    }
  };
  return {
    agents: [],
    loaded: false,
    error: null,
    skills: null,
    load: async () => {
      const bridge = agentsBridge();
      if (!bridge) {
        set({ loaded: true, error: UNAVAILABLE.error ?? null });
        return;
      }
      if (!unsubscribe) unsubscribe = bridge.onChanged((agents) => set({ agents, loaded: true }));
      try {
        set({ agents: await bridge.list(), loaded: true, error: null });
      } catch {
        set({ loaded: true, error: UNAVAILABLE.error ?? null });
      }
    },
    loadSkills: async () => {
      const cached = get().skills;
      if (cached) return cached;
      const skills = (await agentsBridge()?.skills().catch(() => [])) ?? [];
      set({ skills });
      return skills;
    },
    listTrash: async () => {
      const reply = await agentsBridge()?.listTrash();
      if (!reply?.ok) throw new Error(UNAVAILABLE.error);
      return reply.items;
    },
    create: (input) => run((b) => b.create(input), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    update: (id, patch) => run((b) => b.update({ id, patch }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    setYolo: (id, enabled) => run((b) => b.setYolo({ id, enabled }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    duplicate: (id) => run((b) => b.duplicate({ id }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    remove: (id) => run((b) => b.remove({ id }), () => set((s) => ({ agents: s.agents.filter((a) => a.id !== id) }))),
    purge: (ids) => run((b) => b.purge({ ids }), () => undefined),
    renameConversation: (agentId, paneId, title) => run((b) => b.renameConversation({ agentId, paneId, title }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    removeConversation: (agentId, paneId) => run((b) => b.removeConversation({ agentId, paneId }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    restoreConversation: (agentId, paneId) => run((b) => b.restoreConversation({ agentId, paneId }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
    restore: (id) => run((b) => b.restore({ id }), (r) => set((s) => ({ agents: upsert(s.agents, r.agent) }))),
  };
});

/** Testes: solta a assinatura e zera a lista. */
export function __resetAgentsStore(): void {
  unsubscribe?.();
  unsubscribe = null;
  useAgentsStore.setState({ agents: [], loaded: false, error: null, skills: null });
}
