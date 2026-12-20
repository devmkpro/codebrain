import type { Agent } from "../../types/agents";
import type { TeamAction, TeamLayout, TeamSection } from "../../types/teams";
import { folderDestinations } from "./folder-destinations";

/* Regras de arrastar na barra lateral: o que cada soltura faz, ou null quando ela não vale. */

export type SidebarDrag =
  | { kind: "folder"; id: string }
  | { kind: "agent"; id: string }
  /** Seção automática de projeto: vira uma pasta com os agentes dela. */
  | { kind: "project"; name: string; agentIds: string[] };

export type DropSide = "before" | "after" | "into";
export type DropTarget =
  | { kind: "folder"; section: TeamSection; side: DropSide }
  | { kind: "agent"; agent: Agent; side: "before" | "after" }
  | { kind: "root" };

/** Terço de cima e de baixo do cabeçalho ordenam; o meio põe dentro. */
export function dropSide(offset: number, height: number): DropSide {
  const part = height > 0 ? offset / height : 0.5;
  return part < 0.28 ? "before" : part > 0.72 ? "after" : "into";
}

const sameFolder = (a?: string | null, b?: string | null) => {
  const norm = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(a ?? "") === norm(b ?? "");
};

function moveFolder(layout: TeamLayout, id: string, parentId: string | null, beforeId: string | null): TeamAction | null {
  const current = layout.sections.find((item) => item.id === id);
  if (!current || !folderDestinations(layout, id).some((item) => item.id === parentId)) return null;
  if (current.parentId === parentId) {
    const siblings = layout.sections.filter((item) => item.parentId === parentId);
    if ((siblings[siblings.indexOf(current) + 1]?.id ?? null) === beforeId) return null;
  }
  return { type: "move", id, parentId, beforeId };
}

export function planDrop(layout: TeamLayout, agents: Agent[], drag: SidebarDrag, target: DropTarget): TeamAction | null {
  if (drag.kind === "folder") {
    if (target.kind === "agent") return null;
    if (target.kind === "root") return layout.sections.find((item) => item.id === drag.id)?.parentId ? moveFolder(layout, drag.id, null, null) : null;
    const { section, side } = target;
    if (section.id === drag.id) return null;
    if (side === "into") {
      return layout.sections.find((item) => item.id === drag.id)?.parentId === section.id ? null : moveFolder(layout, drag.id, section.id, null);
    }
    const siblings = layout.sections.filter((item) => item.parentId === section.parentId && item.id !== drag.id);
    const before = side === "before" ? section.id : siblings[siblings.findIndex((item) => item.id === section.id) + 1]?.id ?? null;
    return moveFolder(layout, drag.id, section.parentId, before);
  }
  if (drag.kind === "project") {
    if (target.kind !== "folder" || !drag.agentIds.length || !folderDestinations(layout).some((item) => item.id === target.section.id)) return null;
    return { type: "create-with-agents", name: drag.name.slice(0, 80), agentIds: drag.agentIds, parentId: target.section.id };
  }
  const current = layout.agentAssignments[drag.id] ?? null;
  if (target.kind === "root") return current ? { type: "assign", agentId: drag.id, sectionId: null, beforeAgentId: null } : null;
  if (target.kind === "folder") return current === target.section.id ? null : { type: "assign", agentId: drag.id, sectionId: target.section.id, beforeAgentId: null };
  if (target.agent.id === drag.id) return null;
  const sectionId = layout.agentAssignments[target.agent.id] ?? null;
  const moving = agents.find((agent) => agent.id === drag.id);
  // Fora das pastas, o agente aparece no projeto dele: só ordena entre os do mesmo projeto.
  if (!moving || (!sectionId && !sameFolder(moving.workspacePath, target.agent.workspacePath))) return null;
  const order = new Map(layout.agentOrder.map((id, index) => [id, index]));
  const rank = (agent: Agent) => order.get(agent.id) ?? layout.agentOrder.length + agents.indexOf(agent);
  const peers = agents
    .filter((agent) => agent.id !== drag.id && (layout.agentAssignments[agent.id] ?? null) === sectionId && (sectionId || sameFolder(agent.workspacePath, target.agent.workspacePath)))
    .sort((a, b) => rank(a) - rank(b));
  const beforeAgentId = target.side === "before" ? target.agent.id : peers[peers.findIndex((agent) => agent.id === target.agent.id) + 1]?.id ?? null;
  return { type: "assign", agentId: drag.id, sectionId, beforeAgentId };
}
