import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TeamLayoutService } from "../../electron/main/services/teams/team-layout";
import { createCodebrainMCPServer } from "./index.js";

describe("sidebar folder MCP tools", () => {
  it("creates a team with agents atomically and rejects invalid assignments", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "codebrain-team-test-"));
    const teams = new TeamLayoutService(dir, () => [{ id: "a" }, { id: "b" }] as any);
    const server = createCodebrainMCPServer({ teamLayoutMutate: (action: any) => teams.mutate(action) });
    const tool = server._registeredTools.team_create_with_agents;
    try {
      expect(tool.inputSchema.safeParse({ name: "Team", agentIds: [] }).success).toBe(false);
      const result = await tool.handler({ name: "Team", agentIds: ["a", "b"] }, {});
      const layout = JSON.parse(result.content[0].text);
      const id = layout.sections[0].id;
      expect(layout.agentAssignments).toMatchObject({ a: id, b: id });
      const rejected = await tool.handler({ name: "Other", agentIds: ["a", "missing"] }, {});
      expect(rejected.isError).toBe(true);
      expect(new TeamLayoutService(dir, () => [{ id: "a" }, { id: "b" }] as any).get()).toMatchObject(layout);
    } finally { await server.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it("creates nested folders, moves and renames them using the shared persistent service", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "codebrain-folders-test-"));
    const teams = new TeamLayoutService(dir, () => []);
    const server = createCodebrainMCPServer({ teamLayoutMutate: (action: any) => teams.mutate(action) });
    const invoke = async (name: string, args: any) => JSON.parse((await server._registeredTools[name].handler(args, {})).content[0].text);
    try {
      expect(server._registeredTools.folder_create.enabled).toBe(true);
      let layout = await invoke("folder_create", { name: "Parent" });
      const parentId = layout.sections[0].id;
      layout = await invoke("folder_create", { name: "Child", parentId });
      const childId = layout.sections.find((s: any) => s.name === "Child").id;
      layout = await invoke("folder_move", { id: childId, parentId: null });
      expect(layout.sections.find((s: any) => s.id === childId).parentId).toBeNull();
      await invoke("folder_rename", { id: childId, name: "Renamed" });
      await invoke("folder_set_collapsed", { id: childId, collapsed: true });
      const reread = new TeamLayoutService(dir, () => []).get();
      expect(reread.sections.find((s) => s.id === childId)).toMatchObject({ name: "Renamed", collapsed: true });
    } finally { await server.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
