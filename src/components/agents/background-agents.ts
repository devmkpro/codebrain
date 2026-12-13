import { create } from "zustand";
import { useAgentsStore } from "../../stores/agents-store";
import { usePanesStore } from "../../stores/panes-store";
import type { Agent } from "../../types/agents";
import { openAgent } from "./agent-launch";

type Phase = "queued" | "opening" | "memory" | "failed";
export const useStartupAgents = create<Record<string, Phase>>(() => ({}));

function priority(agent: Agent) {
  if (/central/i.test(agent.title)) return 0;
  return /orquestrad|orchestrat|lead|coordena/i.test(agent.title) || agent.talksTo?.length ? 1 : 2;
}

function available(agent: Agent) {
  if (agent.cli === "shell" || !(agent.conversations?.[0]?.workspacePath || agent.workspacePath)) return false;
  return !usePanesStore.getState().panes.some(pane =>
    (pane.agentId === agent.id || agent.paneIds.includes(pane.id)) && pane.status !== "exited" && pane.status !== "error");
}

export function startBackgroundAgents() {
  let stopped = false;
  let timer: number | undefined;
  let idle: number | undefined;
  const queue = useAgentsStore.getState().agents.filter(available).sort((a, b) =>
    priority(a) - priority(b) || (a.workspacePath ?? "").localeCompare(b.workspacePath ?? ""));
  const ids = queue.map(agent => agent.id);
  useStartupAgents.setState(Object.fromEntries(ids.map(id => [id, "queued" as const])), true);
  const schedule = (delay: number) => {
    if (stopped || !ids.length) return;
    timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(() => void next(), { timeout: 2000 });
      else void next();
    }, delay);
  };
  const next = async () => {
    if (stopped) return;
    const id = ids.shift();
    if (!id) return;
    const agent = useAgentsStore.getState().agents.find(item => item.id === id);
    if (!agent || !available(agent)) {
      useStartupAgents.setState(state => Object.fromEntries(Object.entries(state).filter(([key]) => key !== id)), true);
      schedule(0);
      return;
    }
    useStartupAgents.setState({ [id]: "opening" });
    const result = await openAgent(agent, { background: true }).catch(() => ({ ok: false, reason: "failed" as const }));
    if (stopped) return;
    if (result.reason === "deferred") {
      ids.unshift(id);
      useStartupAgents.setState({ [id]: "memory" });
      schedule(15000);
      return;
    }
    if (!result.ok) useStartupAgents.setState({ [id]: "failed" });
    else useStartupAgents.setState(state => Object.fromEntries(Object.entries(state).filter(([key]) => key !== id)), true);
    schedule(450);
  };
  schedule(0);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    useStartupAgents.setState({}, true);
  };
}
