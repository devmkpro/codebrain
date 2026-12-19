import { agentsBridge, useAgentsStore } from "../../stores/agents-store";
import { openAgent } from "./agent-launch";

/** Abre, sem trocar de tela, o agente parado que outro agente chamou pelo MCP. */
export function listenForAgentWake(): () => void {
  return agentsBridge()?.onWake?.(async ({ requestId, agentId, paneId }) => {
    const reply = (result: { ok: boolean; paneId?: string; error?: string }) => agentsBridge()?.woken?.({ requestId, ok: result.ok, paneId: result.paneId, error: result.error });
    try {
      if (!useAgentsStore.getState().loaded) await useAgentsStore.getState().load();
      const agent = useAgentsStore.getState().agents.find((item) => item.id === agentId);
      reply(agent ? await openAgent(agent, { paneId, background: true, wake: true }) : { ok: false });
    } catch {
      reply({ ok: false });
    }
  }) ?? (() => {});
}
