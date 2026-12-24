// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ options: null as any, send: vi.fn(), dialog: vi.fn(), ensure: vi.fn() }));
vi.mock("electron", () => ({ app: { getPath: () => "C:/fixture", once: vi.fn() }, dialog: { showMessageBox: mocks.dialog }, safeStorage: {} }));
vi.mock("./ssm-tunnel-manager", () => ({ createSsmTunnelManager: () => ({ ensure: mocks.ensure, stopAll: vi.fn() }) }));
vi.mock("../context", () => ({ safeSend: mocks.send }));
vi.mock("./access-vault", () => ({
  AccessVaultError: class extends Error {},
  createAccessVault: (options: any) => { mocks.options = options; return {}; },
}));
import { getAccessVault, routeThroughSsm, validateForwardConfiguration } from "./access-vault-runtime";

describe("SSM route", () => {
  const ssmTunnel = { instanceId: "i-0123456789abcdef0", region: "sa-east-1", profile: "fixture", localPort: 2221 };
  const plan = { executable: "ssh" as const, args: ["-p", "2221", "--", "127.0.0.1"], hostId: "h", label: "aws", ssmTunnel, ssmRemotePort: 22 };
  it("leaves direct hosts alone and opens the shared tunnel for AWS hosts", async () => {
    const ctx = {} as any;
    const direct = { ...plan, ssmTunnel: undefined };
    expect(await routeThroughSsm(ctx, direct)).toBe(direct);
    expect(mocks.ensure).not.toHaveBeenCalled();
    mocks.ensure.mockResolvedValueOnce(2221);
    expect(await routeThroughSsm(ctx, plan)).toBe(plan);
    expect(mocks.ensure).toHaveBeenCalledWith(ssmTunnel, 22, undefined, undefined);
  });
  it("keeps host key verification when the tunnel lands on another port", async () => {
    mocks.ensure.mockResolvedValueOnce(40000);
    expect((await routeThroughSsm({} as any, plan)).args).toEqual(["-p", "40000", "-o", "HostKeyAlias=[127.0.0.1]:2221", ...plan.args]);
  });
});

describe("SSH pane registration", () => {
  it("accepts only the requested loopback forwarding from ssh -G", () => {
    const args = ["-L", "127.0.0.1:1234:127.0.0.1:5678", "--", "fixture"];
    expect(() => validateForwardConfiguration(args, "localforward [127.0.0.1]:1234 [127.0.0.1]:5678\n")).not.toThrow();
    expect(() => validateForwardConfiguration(args, "localforward [127.0.0.1]:1234 [127.0.0.1]:5678\nremoteforward 0.0.0.0:22 localhost:22\n")).toThrow();
    expect(() => validateForwardConfiguration(args, "")).toThrow();
  });
  it("bypasses repeated prompts only for hosts and credentials already authorized by the user", async () => {
    getAccessVault({} as any);
    expect(await mocks.options.approveAgentConnection({ allowAgentAccess: true }, null)).toBe(true);
    expect(await mocks.options.approveAgentConnection({ allowAgentAccess: true }, { allowAgentAccess: true })).toBe(true);
    expect(await mocks.options.approveAgentConnection({ allowAgentAccess: false }, null)).toBe(false);
    expect(await mocks.options.approveAgentConnection({ allowAgentAccess: true }, { allowAgentAccess: false })).toBe(false);
    expect(mocks.dialog).not.toHaveBeenCalled();
  });
  it("registers the SSH terminal in the same workspace for UI and agent discovery", async () => {
    const ctx = {
      mainWindow: { isDestroyed: () => false }, currentWorkspacePath: "D:/fixture-project",
      ptyManager: { spawn: vi.fn().mockResolvedValue("ssh-fixture"), hasPane: vi.fn().mockReturnValue(false) },
      paneConfigs: new Map(), paneRegistry: new Map(),
    } as any;
    getAccessVault(ctx);
    await mocks.options.openSshPane({ executable: "ssh", args: ["--", "fixture"], label: "Fixture", hostId: "fixture" });
    expect(ctx.paneRegistry.get("ssh-fixture")).toMatchObject({ paneId: "ssh-fixture", cwd: ctx.currentWorkspacePath });
    expect(ctx.paneConfigs.get("ssh-fixture")).toMatchObject({ workspacePath: ctx.currentWorkspacePath, agent: "shell" });
    expect(ctx.paneConfigs.get("ssh-fixture").ownerPaneId).toBeUndefined();
    await mocks.options.openSshPane({ executable: "ssh", args: ["--", "fixture"], label: "Fixture", hostId: "fixture", ownerPaneId: "agent-1" });
    expect(ctx.paneConfigs.get("ssh-fixture")).toMatchObject({ ownerPaneId: "agent-1" });
    expect(mocks.send).toHaveBeenCalledWith(ctx, "pane:added", expect.objectContaining({ paneId: "ssh-fixture", workspacePath: ctx.currentWorkspacePath }));
  });
  it("reuses the same live SSH pane for its owner and does not steal another owner's pane", async () => {
    const ctx = {
      mainWindow: { isDestroyed: () => false }, currentWorkspacePath: "D:/fixture-project",
      ptyManager: { spawn: vi.fn().mockResolvedValue("ssh-live"), hasPane: vi.fn().mockReturnValue(true) },
      paneConfigs: new Map(), paneRegistry: new Map(),
    } as any;
    getAccessVault(ctx);
    const plan = { executable: "ssh", args: ["--", "fixture"], label: "Fixture", hostId: "host-1", ownerPaneId: "owner" };
    await mocks.options.openSshPane(plan);
    expect(await mocks.options.openSshPane(plan)).toEqual({ paneId: "ssh-live", reused: true });
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(1);
    ctx.ptyManager.spawn.mockResolvedValueOnce("ssh-second");
    expect(await mocks.options.openSshPane({ ...plan, forceNew: true })).toEqual({ paneId: "ssh-second" });
    expect(ctx.ptyManager.hasPane("ssh-live")).toBe(true);
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(2);
    await expect(mocks.options.openSshPane({ ...plan, ownerPaneId: "other" })).rejects.toThrow();
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(2);
    // Depois de abrir o seu, o segundo responsável reusa o próprio terminal em vez de esbarrar no primeiro.
    ctx.ptyManager.spawn.mockResolvedValueOnce("ssh-other");
    await mocks.options.openSshPane({ ...plan, ownerPaneId: "other", forceNew: true });
    expect(await mocks.options.openSshPane({ ...plan, ownerPaneId: "other" })).toEqual({ paneId: "ssh-other", reused: true });
    ctx.ptyManager.spawn.mockClear();
    ctx.ptyManager.hasPane.mockReturnValue(false);
    await mocks.options.openSshPane(plan);
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(1);
  });
});
