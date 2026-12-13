import { exportTeam, parseTeam } from "./team-package";
import type { Agent } from "../../../../src/types/agents";
import type { TeamLayout } from "../../../../src/types/teams";

/** Omitted selection copies all members; an explicit selection must belong to the source tree. */
export function exportSelectedTeam(layout: TeamLayout, agents: Agent[], sectionId: string, agentIds?: unknown): string {
  const text = exportTeam(layout, agents, sectionId);
  if (agentIds === undefined) return text;
  if (!Array.isArray(agentIds) || agentIds.length === 0 || agentIds.some(id => typeof id !== "string") || new Set(agentIds).size !== agentIds.length) {
    throw new Error("Selecione ao menos um membro válido do time.");
  }
  const team = parseTeam(text);
  const available = new Set(team.agents.map(agent => agent.id));
  if (agentIds.some(id => !available.has(id))) throw new Error("Um dos membros selecionados não pertence ao time.");
  const selected = new Set<string>(agentIds);
  team.agents = team.agents.filter(agent => selected.has(agent.id)).map(agent => ({ ...agent, talksTo: agent.talksTo.filter(id => selected.has(id)) }));
  return JSON.stringify(team, null, 2);
}
