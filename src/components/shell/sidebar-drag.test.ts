import { describe, expect, it } from "vitest";
import type { Agent } from "../../types/agents";
import type { TeamLayout } from "../../types/teams";
import { dropSide, planDrop } from "./sidebar-drag";

const folder = (id: string, parentId: string | null = null) => ({ id, name: id, parentId, collapsed: false });
const agent = (id: string, workspacePath = "D:/a") => ({ id, name: id, workspacePath, paneIds: [] }) as unknown as Agent;
const layout: TeamLayout = {
  revision: 1,
  sections: [folder("ia"), folder("x", "ia"), folder("y", "ia"), folder("z"), folder("fundo", "x")],
  agentAssignments: { a: "x", b: "x", c: "x" },
  agentOrder: ["a", "b", "c", "d", "e"],
};
const agents = [agent("a"), agent("b"), agent("c"), agent("d"), agent("e"), agent("f", "D:/outro")];
const section = (id: string) => layout.sections.find((item) => item.id === id)!;
const plan = (drag: Parameters<typeof planDrop>[2], target: Parameters<typeof planDrop>[3]) => planDrop(layout, agents, drag, target);
const move = (id: string) => ({ kind: "folder" as const, id });
const person = (id: string) => ({ kind: "agent" as const, id });

describe("arrastar na barra lateral", () => {
  it("separa ordenar de pôr dentro pela altura do cabeçalho", () => {
    expect([dropSide(2, 32), dropSide(16, 32), dropSide(30, 32)]).toEqual(["before", "into", "after"]);
  });

  it("põe pasta dentro, ordena entre irmãs e devolve ao nível principal", () => {
    expect(plan(move("z"), { kind: "folder", section: section("ia"), side: "into" })).toEqual({ type: "move", id: "z", parentId: "ia", beforeId: null });
    expect(plan(move("z"), { kind: "folder", section: section("y"), side: "before" })).toEqual({ type: "move", id: "z", parentId: "ia", beforeId: "y" });
    expect(plan(move("y"), { kind: "folder", section: section("x"), side: "before" })).toEqual({ type: "move", id: "y", parentId: "ia", beforeId: "x" });
    expect(plan(move("x"), { kind: "folder", section: section("y"), side: "after" })).toEqual({ type: "move", id: "x", parentId: "ia", beforeId: null });
    expect(plan(move("y"), { kind: "root" })).toEqual({ type: "move", id: "y", parentId: null, beforeId: null });
  });

  it("recusa ciclo, mais de três níveis e soltura que não muda nada", () => {
    expect(plan(move("ia"), { kind: "folder", section: section("x"), side: "into" })).toBeNull();
    expect(plan(move("z"), { kind: "folder", section: section("fundo"), side: "into" })).toBeNull();
    expect(plan(move("x"), { kind: "folder", section: section("ia"), side: "into" })).toBeNull();
    expect(plan(move("x"), { kind: "folder", section: section("y"), side: "before" })).toBeNull();
    expect(plan(move("z"), { kind: "root" })).toBeNull();
  });

  it("move agente para pasta, para uma posição e para fora", () => {
    expect(plan(person("d"), { kind: "folder", section: section("y"), side: "into" })).toEqual({ type: "assign", agentId: "d", sectionId: "y", beforeAgentId: null });
    expect(plan(person("d"), { kind: "agent", agent: agents[1], side: "before" })).toEqual({ type: "assign", agentId: "d", sectionId: "x", beforeAgentId: "b" });
    expect(plan(person("d"), { kind: "agent", agent: agents[1], side: "after" })).toEqual({ type: "assign", agentId: "d", sectionId: "x", beforeAgentId: "c" });
    expect(plan(person("a"), { kind: "agent", agent: agents[2], side: "after" })).toEqual({ type: "assign", agentId: "a", sectionId: "x", beforeAgentId: null });
    expect(plan(person("a"), { kind: "root" })).toEqual({ type: "assign", agentId: "a", sectionId: null, beforeAgentId: null });
    expect(plan(person("a"), { kind: "folder", section: section("x"), side: "into" })).toBeNull();
  });

  it("fora das pastas só ordena agentes do mesmo projeto", () => {
    expect(plan(person("e"), { kind: "agent", agent: agents[3], side: "before" })).toEqual({ type: "assign", agentId: "e", sectionId: null, beforeAgentId: "d" });
    expect(plan(person("f"), { kind: "agent", agent: agents[3], side: "before" })).toBeNull();
  });

  it("projeto solto numa pasta vira subpasta com os agentes dele", () => {
    const drag = { kind: "project" as const, name: "Kiro", agentIds: ["d"] };
    expect(plan(drag, { kind: "folder", section: section("ia"), side: "into" })).toEqual({ type: "create-with-agents", name: "Kiro", agentIds: ["d"], parentId: "ia" });
    expect(plan(drag, { kind: "folder", section: section("fundo"), side: "into" })).toBeNull();
  });
});
