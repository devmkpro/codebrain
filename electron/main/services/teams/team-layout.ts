import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Agent } from "../../../../src/types/agents";
import type { TeamAction, TeamLayout, TeamSection } from "../../../../src/types/teams";

const empty = (): TeamLayout => ({ revision: 0, sections: [], agentAssignments: {}, agentOrder: [] });
const validName = (name: unknown): string => {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) throw new Error("Invalid team name");
  return name.trim();
};
const section = (layout: TeamLayout, id: string): TeamSection => {
  const result = layout.sections.find((s) => s.id === id);
  if (!result) throw new Error("Unknown team");
  return result;
};
function depth(layout: TeamLayout, id: string | null): number {
  let count = 0;
  const seen = new Set<string>();
  while (id !== null) {
    if (seen.has(id)) throw new Error("Team cycle");
    seen.add(id); count++; id = section(layout, id).parentId;
  }
  return count;
}
function validate(layout: TeamLayout): void {
  if (!Number.isSafeInteger(layout.revision) || layout.revision < 0 || !Array.isArray(layout.sections) || !Array.isArray(layout.agentOrder) || !layout.agentAssignments || typeof layout.agentAssignments !== "object" || Array.isArray(layout.agentAssignments)) throw new Error("Invalid team layout");
  const ids = new Set<string>();
  for (const s of layout.sections) {
    if (!s || typeof s.id !== "string" || !s.id || ids.has(s.id) || typeof s.collapsed !== "boolean" || (s.parentId !== null && typeof s.parentId !== "string")) throw new Error("Invalid team");
    validName(s.name); ids.add(s.id);
  }
  for (const s of layout.sections) if (depth(layout, s.id) > 3) throw new Error("Maximum team depth exceeded");
  if (layout.agentOrder.some((id) => typeof id !== "string" || !id) || new Set(layout.agentOrder).size !== layout.agentOrder.length) throw new Error("Invalid agent order");
  for (const [id, teamId] of Object.entries(layout.agentAssignments)) if (!id || typeof teamId !== "string" || !ids.has(teamId)) throw new Error("Invalid assignment");
}

export class TeamLayoutService {
  private layout: TeamLayout | null = null;
  private recovered = false;
  readonly file: string;
  constructor(dataDir: string, private readonly agents: () => Agent[], private readonly onChanged?: (layout: TeamLayout) => void) { this.file = path.join(dataDir, "team-layout.json"); }
  get(): TeamLayout {
    if (!this.layout) {
      if (fs.existsSync(this.file) || fs.existsSync(`${this.file}.bak`)) {
        const read = (file: string) => { const stored = JSON.parse(fs.readFileSync(file, "utf8")); if (stored.schemaVersion !== 1) throw new Error("Unsupported team layout version"); validate(stored); return stored as TeamLayout; };
        try { this.layout = read(this.file); } catch { this.layout = read(`${this.file}.bak`); this.recovered = true; }
      } else {
        this.layout = empty();
        // Migrate legacy section names once, when no layout exists.
        for (const agent of this.agents()) if (agent.section?.trim()) {
          const name = validName(agent.section); let target = this.layout.sections.find((s) => s.name === name);
          if (!target) { target = { id: randomUUID(), name, parentId: null, collapsed: false }; this.layout.sections.push(target); }
          this.layout.agentAssignments[agent.id] = target.id;
        }
        this.layout.agentOrder = this.agents().map((a) => a.id);
        this.persist(this.layout);
      }
    }
    return structuredClone(this.layout);
  }
  private persist(layout: TeamLayout): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ ...layout, schemaVersion: 1 }, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
      if (!this.recovered && fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
      fs.renameSync(tmp, this.file);
      this.recovered = false;
    } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  }
  mutate(action: TeamAction): TeamLayout {
    const next = this.get();
    switch (action.type) {
      case "create-with-agents": {
        const base = validName(action.name);
        if (!Array.isArray(action.agentIds) || !action.agentIds.length || action.agentIds.length > 100 || new Set(action.agentIds).size !== action.agentIds.length) throw new Error("Invalid agents");
        const agents = new Set(this.agents().map((a) => a.id));
        if (action.agentIds.some((id) => typeof id !== "string" || !agents.has(id) || next.agentAssignments[id])) throw new Error("Unknown or assigned agent");
        const parentId = action.parentId ?? null;
        if (parentId !== null) section(next, parentId);
        const names = new Set(next.sections.filter((s) => s.parentId === parentId).map((s) => s.name.toLocaleLowerCase()));
        let name = base; let n = 2;
        while (names.has(name.toLocaleLowerCase())) { const suffix = ` (${n++})`; name = base.slice(0, 80 - suffix.length) + suffix; }
        const id = randomUUID(); next.sections.push({ id, name, parentId, collapsed: false });
        for (const agentId of action.agentIds) { next.agentAssignments[agentId] = id; if (!next.agentOrder.includes(agentId)) next.agentOrder.push(agentId); }
        break;
      }
      case "create": {
        const name = validName(action.name); if (action.parentId !== null) section(next, action.parentId);
        next.sections.push({ id: randomUUID(), name, parentId: action.parentId, collapsed: false }); break;
      }
      case "rename": section(next, action.id).name = validName(action.name); break;
      case "collapse": if (typeof action.collapsed !== "boolean") throw new Error("Invalid collapse state"); section(next, action.id).collapsed = action.collapsed; break;
      case "move": {
        const moving = section(next, action.id); if (action.parentId !== null) section(next, action.parentId);
        if (action.beforeId === action.id) throw new Error("Invalid position");
        const before = action.beforeId === null ? null : section(next, action.beforeId);
        if (before && before.parentId !== action.parentId) throw new Error("Invalid position");
        moving.parentId = action.parentId; next.sections = next.sections.filter((s) => s.id !== moving.id);
        const index = before ? next.sections.findIndex((s) => s.id === before.id) : next.sections.length;
        next.sections.splice(index, 0, moving); break;
      }
      case "remove": {
        section(next, action.id); const removed = new Set([action.id]);
        let size = 0; while (size !== removed.size) { size = removed.size; for (const s of next.sections) if (s.parentId && removed.has(s.parentId)) removed.add(s.id); }
        next.sections = next.sections.filter((s) => !removed.has(s.id));
        for (const [agentId, teamId] of Object.entries(next.agentAssignments)) if (removed.has(teamId)) delete next.agentAssignments[agentId]; break;
      }
      case "assign": {
        const agentIds = new Set(this.agents().map((a) => a.id)); if (!agentIds.has(action.agentId)) throw new Error("Unknown agent");
        if (action.sectionId !== null) section(next, action.sectionId);
        if (action.beforeAgentId !== null && (!agentIds.has(action.beforeAgentId) || action.beforeAgentId === action.agentId || (next.agentAssignments[action.beforeAgentId] ?? null) !== action.sectionId)) throw new Error("Invalid agent position");
        if (action.sectionId === null) delete next.agentAssignments[action.agentId]; else next.agentAssignments[action.agentId] = action.sectionId;
        next.agentOrder = next.agentOrder.filter((id) => id !== action.agentId);
        if (action.beforeAgentId !== null && !next.agentOrder.includes(action.beforeAgentId)) next.agentOrder.push(action.beforeAgentId);
        const index = action.beforeAgentId === null ? next.agentOrder.length : next.agentOrder.indexOf(action.beforeAgentId);
        next.agentOrder.splice(index, 0, action.agentId); break;
      }
      default: throw new Error("Unknown team action");
    }
    next.revision++; validate(next); this.persist(next); this.layout = next;
    const result = structuredClone(next);
    // A failed notification must not turn a committed change into a reported failure.
    try { this.onChanged?.(structuredClone(result)); } catch (error) { console.error("[teams] notification failed", error); }
    return result;
  }
}
