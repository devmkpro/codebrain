// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AgentsService } from "../agents/agents-store";
import { TeamLayoutService } from "./team-layout";
import { exportTeam, importTeam } from "./team-package";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
it("exports a nested team and remaps links when imported without grants", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-package-")); dirs.push(dir);
  const agents = new AgentsService({ dataDir: dir });
  const teams = new TeamLayoutService(dir, () => agents.list());
  const a = agents.create({ name: "A", workspacePath: dir, accessHostIds: ["host-1"] }).agent!;
  const b = agents.create({ name: "B", workspacePath: dir }).agent!;
  agents.update(a.id, { talksTo: [b.id] });
  const root = teams.mutate({ type: "create", name: "Equipe", parentId: null }).sections[0];
  const child = teams.mutate({ type: "create", name: "Sub", parentId: root.id }).sections[1];
  teams.mutate({ type: "assign", agentId: a.id, sectionId: root.id, beforeAgentId: null });
  teams.mutate({ type: "assign", agentId: b.id, sectionId: child.id, beforeAgentId: null });
  const text = exportTeam(teams.get(), agents.list(), root.id);
  expect(text).not.toContain("host-1");
  const result = importTeam(text, teams, agents, dir);
  const copyA = agents.get(result.agentIds[0])!;
  const copyB = agents.get(result.agentIds[1])!;
  const layout = teams.get();
  expect(copyA.talksTo).toEqual([copyB.id]);
  expect(copyA.accessHostIds).toEqual([]);
  expect(layout.sections.find(s => s.id === result.rootId)?.name).toBe("Equipe (2)");
  const sub = layout.sections.find(s => s.parentId === result.rootId)!;
  expect(sub.name).toBe("Sub");
  expect(layout.agentAssignments[copyB.id]).toBe(sub.id);
  expect(new AgentsService({ dataDir: dir }).get(copyA.id)?.talksTo).toEqual([copyB.id]);
});
it("rejects a package with an external link before creating anything", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-package-")); dirs.push(dir);
  const agents = new AgentsService({ dataDir: dir }); const teams = new TeamLayoutService(dir, () => agents.list());
  const text = JSON.stringify({ kind: "codebrain.team", version: 1, sections: [{ id: "s", parentId: null, name: "Time" }], agents: [{ id: "a", sectionId: "s", agent: { name: "A" }, talksTo: ["missing"] }] });
  expect(() => importTeam(text, teams, agents, dir)).toThrow();
  expect(agents.list()).toHaveLength(0); expect(teams.get().sections).toHaveLength(0);
});

it("copies project-relative folders and reports external folders", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-copy-")); dirs.push(dir);
  const src = path.join(dir, "source"), dst = path.join(dir, "target"), outside = path.join(dir, "external");
  const agents = new AgentsService({ dataDir: dir }); const teams = new TeamLayoutService(dir, () => agents.list());
  const a = agents.create({ name: "A", workspacePath: src, folderAccess: { mode: "workspace+folders", folders: [{ path: path.join(src, "lib"), write: true }, { path: outside, write: false }] } }).agent!;
  const root = teams.mutate({ type: "create-with-agents", name: "Time", agentIds: [a.id] }).sections[0];
  const originals = agents.list();
  const copy = importTeam(exportTeam(teams.get(), originals, root.id), teams, agents, dst, originals);
  expect(agents.get(copy.agentIds[0])?.folderAccess.folders).toEqual([{ path: path.join(dst, "lib"), write: true }, { path: outside, write: false }]);
  expect(copy.externalFolders).toEqual([outside]);
});

it("rolls back a failed import and a retry creates only one copy", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-retry-")); dirs.push(dir);
  const agents = new AgentsService({ dataDir: dir }); const teams = new TeamLayoutService(dir, () => agents.list());
  const a = agents.create({ name: "A" }).agent!; const b = agents.create({ name: "B" }).agent!;
  agents.update(a.id, { talksTo: [b.id] });
  const root = teams.mutate({ type: "create-with-agents", name: "Equipe", agentIds: [a.id, b.id] }).sections[0];
  const text = exportTeam(teams.get(), agents.list(), root.id);
  let firstUpdate = true;
  const port = {
    list: () => agents.list(),
    create: (input: Parameters<AgentsService["create"]>[0]) => agents.create(input),
    update: (id: string, patch: Parameters<AgentsService["update"]>[1]) => {
      if (!firstUpdate) return { ok: false, error: "falha simulada" };
      firstUpdate = false;
      return agents.update(id, patch);
    },
    remove: (id: string) => agents.remove(id),
  };
  expect(() => importTeam(text, teams, port, dir)).toThrow("falha simulada");
  expect(teams.get().sections).toHaveLength(1); expect(agents.list()).toHaveLength(2);
  const copy = importTeam(text, teams, agents, dir);
  expect(teams.get().sections).toHaveLength(2); expect(agents.list()).toHaveLength(4);
  expect(teams.get().sections.find(s => s.id === copy.rootId)?.name).toBe("Equipe (2)");
});
it("preserves a foreign child created during a failed import", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-concurrent-")); dirs.push(dir);
  const agents = new AgentsService({ dataDir: dir }); const teams = new TeamLayoutService(dir, () => agents.list());
  const text = JSON.stringify({ kind: "codebrain.team", version: 1, sections: [{ id: "s", parentId: null, name: "Time" }], agents: [{ id: "a", sectionId: "s", agent: { name: "A" }, talksTo: [] }] });
  const port = { list: () => agents.list(), create: (input: any) => agents.create(input), update: () => {
    const root = teams.get().sections[0]; teams.mutate({ type: "create", name: "Outro fluxo", parentId: root.id });
    return { ok: false, error: "falha simulada" };
  }, remove: (id: string) => agents.remove(id) };
  expect(() => importTeam(text, teams, port, dir)).toThrow(/limpeza incompleta/);
  expect(teams.get().sections.map(s => s.name)).toEqual(["Time", "Outro fluxo"]);
  expect(agents.list()).toHaveLength(0);
});
