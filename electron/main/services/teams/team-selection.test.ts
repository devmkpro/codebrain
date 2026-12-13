// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { AgentsService } from "../agents/agents-store";
import { TeamLayoutService } from "./team-layout";
import { importTeam } from "./team-package";
import { exportSelectedTeam } from "./team-selection";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
it("copies only selected members from a nested tree and remaps only their links", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-selected-")); dirs.push(dir);
  const agents = new AgentsService({ dataDir: dir }); const teams = new TeamLayoutService(dir, () => agents.list());
  const a = agents.create({ name: "A" }).agent!; const b = agents.create({ name: "B" }).agent!; const c = agents.create({ name: "C" }).agent!;
  agents.update(a.id, { talksTo: [b.id, c.id] }); agents.update(b.id, { talksTo: [a.id, c.id] });
  const root = teams.mutate({ type: "create", name: "Equipe", parentId: null }).sections[0];
  const child = teams.mutate({ type: "create", name: "Sub", parentId: root.id }).sections[1];
  teams.mutate({ type: "assign", agentId: a.id, sectionId: root.id, beforeAgentId: null });
  for (const member of [b, c]) teams.mutate({ type: "assign", agentId: member.id, sectionId: child.id, beforeAgentId: null });
  const source = agents.list();
  const result = importTeam(exportSelectedTeam(teams.get(), source, root.id, [a.id, b.id]), teams, agents, dir, source);
  expect(result.agentIds).toHaveLength(2);
  const [newA, newB] = result.agentIds.map(id => agents.get(id)!);
  expect(newA.talksTo).toEqual([newB.id]); expect(newB.talksTo).toEqual([newA.id]);
  const sub = teams.get().sections.find(section => section.parentId === result.rootId)!;
  expect(sub.name).toBe("Sub"); expect(teams.get().agentAssignments[newB.id]).toBe(sub.id);
  expect(newA.id).not.toBe(a.id);
});
it("rejects empty, duplicate or outside selections before any mutation", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-invalid-")); dirs.push(dir);
  const agents = new AgentsService({ dataDir: dir }); const teams = new TeamLayoutService(dir, () => agents.list());
  const member = agents.create({ name: "A" }).agent!; const outsider = agents.create({ name: "Outro" }).agent!;
  const root = teams.mutate({ type: "create-with-agents", name: "Equipe", agentIds: [member.id] }).sections[0];
  const before = teams.get();
  for (const selection of [[], [member.id, member.id], [outsider.id]]) expect(() => exportSelectedTeam(before, agents.list(), root.id, selection)).toThrow();
  expect(teams.get()).toEqual(before); expect(agents.list()).toHaveLength(2);
  expect(JSON.parse(exportSelectedTeam(before, agents.list(), root.id)).agents).toHaveLength(1);
});
