import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TeamLayoutService } from "./team-layout";
import type { Agent } from "../../../../src/types/agents";

const dirs: string[] = [];
const fixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-teams-")); dirs.push(dir);
  const agents = [{ id: "a", section: "Squad" }, { id: "b", section: null }] as Agent[];
  return { dir, agents, service: new TeamLayoutService(dir, () => agents) };
};
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
describe("team layout", () => {
  it("creates a distinct team and assigns every member in one persisted operation", () => {
    const { service, dir, agents } = fixture(); service.get();
    const state = service.mutate({ type: "create-with-agents", name: "Squad", agentIds: ["b"] });
    const team = state.sections.find((s) => s.name === "Squad (2)")!;
    expect(state.agentAssignments.b).toBe(team.id);
    expect(new TeamLayoutService(dir, () => agents).get().agentAssignments.b).toBe(team.id);
    expect(() => service.mutate({ type: "create-with-agents", name: "Squad", agentIds: ["b"] })).toThrow();
    expect(() => service.mutate({ type: "create-with-agents", name: "Other", agentIds: ["missing"] })).toThrow();
    expect(service.get()).toEqual(state);
  });
  it("migrates legacy sections once, persists nesting, ordering and unassigns on removal", () => {
    const { service, dir, agents } = fixture();
    const squad = service.get().sections[0];
    expect(service.get().agentAssignments.a).toBe(squad.id);
    const created = service.mutate({ type: "create", name: " Child ", parentId: squad.id });
    const child = created.sections.find((s) => s.name === "Child")!;
    service.mutate({ type: "assign", agentId: "b", sectionId: child.id, beforeAgentId: null });
    service.mutate({ type: "collapse", id: child.id, collapsed: true });
    service.mutate({ type: "rename", id: child.id, name: "New" });
    expect(new TeamLayoutService(dir, () => agents).get().sections[1]).toMatchObject({ name: "New", collapsed: true });
    const removed = service.mutate({ type: "remove", id: squad.id });
    expect(removed.sections).toEqual([]); expect(removed.agentAssignments).toEqual({});
    expect(agents).toHaveLength(2);
  });
  it("rejects cycles, excessive depth and unknown agents without changing saved state", () => {
    const { service } = fixture(); const root = service.get().sections[0];
    let state = service.mutate({ type: "create", name: "two", parentId: root.id }); const two = state.sections[1];
    state = service.mutate({ type: "create", name: "three", parentId: two.id });
    expect(() => service.mutate({ type: "create", name: "four", parentId: state.sections[2].id })).toThrow();
    expect(() => service.mutate({ type: "move", id: root.id, parentId: two.id, beforeId: null })).toThrow();
    expect(() => service.mutate({ type: "assign", agentId: "missing", sectionId: root.id, beforeAgentId: null })).toThrow();
    expect(service.get()).toEqual(state);
  });
  it("recovers the backup when the main file is missing", () => {
    const { service, dir, agents } = fixture();
    const root = service.get().sections[0];
    service.mutate({ type: "rename", id: root.id, name: "Updated" });
    const file = path.join(dir, "team-layout.json");
    fs.unlinkSync(file);
    const recovered = new TeamLayoutService(dir, () => agents);
    expect(recovered.get().sections[0].name).toBe("Squad");
    recovered.mutate({ type: "rename", id: root.id, name: "Recovered" });
    expect(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")).sections[0].name).toBe("Squad");
  });
  it("recovers the backup without overwriting it with corrupt data", () => {
    const { service, dir, agents } = fixture(); const root = service.get().sections[0];
    service.mutate({ type: "rename", id: root.id, name: "Updated" });
    const file = path.join(dir, "team-layout.json"); fs.writeFileSync(file, "broken");
    const recovered = new TeamLayoutService(dir, () => agents); expect(recovered.get().sections[0].name).toBe("Squad");
    recovered.mutate({ type: "rename", id: root.id, name: "Recovered" });
    expect(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")).sections[0].name).toBe("Squad");
  });
});
