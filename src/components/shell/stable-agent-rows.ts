import type { Agent } from "../../types/agents";
import type { TeamLayout } from "../../types/teams";
import { groupPanesForRail, type RailPane } from "../panes/pane-identity";

type AgentRow<T> = { pane: T; depth: number; agent?: undefined } | { agent: Agent; depth: 0; pane?: undefined };

export function stableAgentRows<T extends RailPane & { agentId?: string }>(
  panes: T[], offline: Agent[], layout: TeamLayout | null | undefined, agents: Agent[],
): AgentRow<T>[] {
  const order = new Map<string, number>();
  for (const id of layout?.agentOrder ?? []) order.set(id, order.size);
  const owners = new Map<string, string>();
  for (const agent of agents) {
    if (!order.has(agent.id)) order.set(agent.id, order.size);
    for (const id of agent.paneIds ?? []) owners.set(id, agent.id);
  }
  const groups: { rank: number; rows: AgentRow<T>[] }[] = [];
  const live = new Set<string>();
  for (const { pane, depth } of groupPanesForRail(panes)) {
    const owner = pane.agentId ?? owners.get(pane.id);
    if (owner) live.add(owner);
    if (!depth) groups.push({ rank: order.get(owner ?? "") ?? Number.MAX_SAFE_INTEGER, rows: [] });
    groups[groups.length - 1].rows.push({ pane, depth });
  }
  for (const agent of offline) {
    if (!live.has(agent.id)) groups.push({ rank: order.get(agent.id) ?? Number.MAX_SAFE_INTEGER, rows: [{ agent, depth: 0 }] });
  }
  return groups.sort((a, b) => a.rank - b.rank).flatMap(group => group.rows);
}
