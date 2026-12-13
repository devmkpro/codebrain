import { describe, expect, it, vi } from "vitest";
import { configureAgentAccess } from "./mcp-agent-access";

describe("agent access configuration", () => {
  const host = { id: "h", label: "Test", username: "dev", hostname: "example.test", port: 22 };
  const make = () => ({ getAgent: vi.fn(() => ({ id: "a", name: "Agent", updatedAt: 1, accessHostIds: [] })), listHosts: vi.fn(async () => ({ hosts: [host] })), approve: vi.fn(async () => true), update: vi.fn(() => ({ ok: true })) });
  it("requires approval before granting an authorized host", async () => {
    const ports = make(); ports.approve.mockResolvedValueOnce(false);
    expect((await configureAgentAccess(ports, { agentId: "a", hostId: "h" })).ok).toBe(false);
    expect(ports.update).not.toHaveBeenCalled();
    await configureAgentAccess(ports, { agentId: "a", hostId: "h" });
    expect(ports.update).toHaveBeenCalledWith("a", { accessHostIds: ["h"] });
  });
  it("does not grant an unknown host or modified host", async () => {
    const ports = make(); ports.listHosts.mockResolvedValueOnce({ hosts: [] });
    expect((await configureAgentAccess(ports, { agentId: "a", hostId: "h" })).ok).toBe(false);
    ports.listHosts.mockResolvedValueOnce({ hosts: [host] }).mockResolvedValueOnce({ hosts: [{ ...host, hostname: "changed.test" }] });
    expect((await configureAgentAccess(ports, { agentId: "a", hostId: "h" })).ok).toBe(false);
    expect(ports.update).not.toHaveBeenCalled();
  });
  it("requires approval for folder permission changes", async () => {
    const ports = make(); ports.approve.mockResolvedValue(false);
    await configureAgentAccess(ports, { agentId: "a", folderAccess: { mode: "all", folders: [] } });
    expect(ports.update).not.toHaveBeenCalled();
  });
});
