import { describe, expect, it, vi } from "vitest";
import { createCodebrainMCPServer } from "./index.js";

describe("organization MCP tools", () => {
  it("routes agent configuration and team assignment to the desktop bridge", async () => {
    const savedAgentCreate = vi.fn(async (input) => ({ ok: true, agent: { id: "a", ...input } }));
    const teamLayoutMutate = vi.fn(async (input) => ({ revision: 1, action: input }));
    const server = createCodebrainMCPServer({ savedAgentCreate, teamLayoutMutate });
    try {
      const create = server._registeredTools.saved_agent_create;
      expect(create.enabled).toBe(true);
      expect(server._registeredTools.team_create.enabled).toBe(true);
      await create.handler({ name: "Example", cli: "gemini", model: "test-model" }, {});
      expect(savedAgentCreate).toHaveBeenCalledWith({ name: "Example", cli: "gemini", model: "test-model" });
      await server._registeredTools.team_assign_agent.handler({ agentId: "a", sectionId: "t" }, {});
      expect(teamLayoutMutate).toHaveBeenCalledWith({ type: "assign", agentId: "a", sectionId: "t", beforeAgentId: null });
      expect(server._registeredTools.saved_agent_update.inputSchema.safeParse({ id: "a", patch: { accessHostIds: ["host"] } }).success).toBe(false);
    } finally { await server.close(); }
  });
  it("does not return unexpected backend error details", async () => {
    const server = createCodebrainMCPServer({ savedAgentsList: () => { throw new Error("sensitive-example"); } });
    try {
      const response = await server._registeredTools.saved_agents_list.handler({}, {});
      expect(response.isError).toBe(true);
      expect(JSON.stringify(response)).not.toContain("sensitive-example");
    } finally { await server.close(); }
  });
  it("discovers skills and accepts valid avatar settings without permitting access changes", async () => {
    const savedAgentSkillsList = vi.fn(() => [{ id: "review", name: "Review", description: "Review code" }]);
    const savedAgentUpdate = vi.fn(() => ({ ok: true }));
    const server = createCodebrainMCPServer({ savedAgentSkillsList, savedAgentUpdate });
    try {
      const skills = await server._registeredTools.saved_agent_skills_list.handler({}, {});
      expect(JSON.parse(skills.content[0].text)[0].id).toBe("review");
      const update = server._registeredTools.saved_agent_update;
      const patch = { avatar: { style: "flat", seed: "example", color: "blue" }, skills: ["review"] };
      expect(update.inputSchema.safeParse({ id: "a", patch }).success).toBe(true);
      expect(update.inputSchema.safeParse({ id: "a", patch: { ...patch, accessHostIds: ["host"] } }).success).toBe(false);
      await update.handler({ id: "a", patch }, {});
      expect(savedAgentUpdate).toHaveBeenCalledWith("a", patch);
    } finally { await server.close(); }
  });
});
