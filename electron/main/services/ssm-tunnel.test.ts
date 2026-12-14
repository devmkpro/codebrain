// @vitest-environment node
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn(), existsSync: vi.fn(() => false), createServer: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn, execFile: mocks.execFile }));
vi.mock("node:fs", () => ({ existsSync: mocks.existsSync }));
vi.mock("node:net", () => ({ createServer: mocks.createServer }));
import { loginAwsSso, startSsmTunnel } from "./ssm-tunnel";
import { createSsmTunnelManager } from "./ssm-tunnel-manager";
import { createSsoProgress } from "./ssm-login-progress";

const config = { instanceId: "i-0123456789abcdef0", region: "sa-east-1", profile: "fixture", localPort: 2221 };
function child() {
  return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(), pid: undefined });
}
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });
beforeEach(() => {
  mocks.createServer.mockImplementation(() => Object.assign(new EventEmitter(), {
    listen: (_options: unknown, ready: () => void) => ready(),
    close: (closed: () => void) => closed(),
  }));
});
describe("SSM tunnel", () => {
  it("shares the browser login per profile and releases it after failure", async () => {
    const a = loginAwsSso(config.profile);
    const b = loginAwsSso(config.profile);
    expect(mocks.execFile).toHaveBeenCalledOnce();
    mocks.execFile.mock.calls[0][3](new Error("SECRET"));
    for (const request of [a, b]) {
      await expect(request).rejects.toMatchObject({ code: "SSO_LOGIN_FAILED", message: expect.not.stringContaining("SECRET") });
    }
    const retry = loginAwsSso(config.profile);
    expect(mocks.execFile).toHaveBeenCalledTimes(2);
    mocks.execFile.mock.calls[1][3](null);
    await retry;
  });
  it("reports expired AWS credentials before process exit or browser completion, then resumes the same request", async () => {
    vi.useFakeTimers();
    const first = child();
    const second = child();
    mocks.spawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
    let finish!: () => void;
    const login = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const manager = createSsmTunnelManager({ login });
    const run = createSsoProgress();
    const open = vi.fn(async (notify: () => void) => {
      await manager.ensure(config, 22, notify);
      return { ok: true, paneId: "fixture" };
    });
    const pending = run("host", undefined, open);
    await Promise.resolve();
    first.stderr.emit("data", Buffer.from("Token is exp"));
    first.stderr.emit("data", Buffer.from("ired and refresh failed: SECRET"));
    const progress = await pending;
    expect(progress).toMatchObject({ ok: true, connectionState: "auth_required" });
    expect(JSON.stringify(progress)).not.toContain("SECRET");
    expect(first.kill).toHaveBeenCalledOnce();
    expect(login).toHaveBeenCalledOnce();
    expect(manager.status()[0].state).toBe("auth_required");
    if (!("requestId" in progress) || typeof progress.requestId !== "string") throw new Error("Missing request ID");
    const id = progress.requestId;
    expect(await run("host", undefined, open)).toEqual(progress);
    expect(await run("other", id, open)).toMatchObject({ ok: false });
    finish();
    await vi.advanceTimersByTimeAsync(0);
    second.stdout.emit("data", Buffer.from("Port 2221 opened for sessionId fixture"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await run("host", id, open)).toEqual({ ok: true, paneId: "fixture" });
    expect(open).toHaveBeenCalledOnce();
    expect(manager.status()[0].state).toBe("ready");
    manager.stopAll();
  });
  it("leaves an occupied port alone and does not start an AWS session", async () => {
    const net = await vi.importActual<typeof import("node:net")>("node:net");
    const listener = net.createServer();
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    try {
      mocks.createServer.mockImplementationOnce(net.createServer);
      const port = (listener.address() as import("node:net").AddressInfo).port;
      await expect(startSsmTunnel({ ...config, localPort: port }, 22)).rejects.toMatchObject({ code: "SSM_LOCAL_PORT_IN_USE" });
      expect(listener.listening).toBe(true);
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => listener.close(() => resolve()));
    }
  });

  it("waits for the CLI port-forward confirmation and uses argv without a shell", async () => {
    const process = child();
    mocks.spawn.mockReturnValue(process);
    const pending = startSsmTunnel(config, 22);
    await Promise.resolve();
    process.stdout.emit("data", Buffer.from("Port 2221 opened for sessionId test"));
    expect(await pending).toBe(process);
    expect(mocks.spawn.mock.calls[0][1]).toContain("portNumber=22,localPortNumber=2221");
    expect(mocks.spawn.mock.calls[0][2]).toMatchObject({ shell: false, windowsHide: true });
  });
  it("fails closed when the CLI exits instead of reusing an unrelated listener", async () => {
    const process = child();
    mocks.spawn.mockReturnValue(process);
    const pending = startSsmTunnel(config, 22);
    await Promise.resolve();
    process.emit("close", 1);
    await expect(pending).rejects.toMatchObject({ code: "SSM_TUNNEL_FAILED" });
  });

  it("retries a disconnected target and opens the same tunnel when SSM reconnects", async () => {
    vi.useFakeTimers();
    const disconnected = child();
    const recovered = child();
    mocks.spawn.mockReturnValueOnce(disconnected).mockReturnValueOnce(recovered);
    const pending = startSsmTunnel(config, 22);
    await Promise.resolve();
    disconnected.stderr.emit("data", Buffer.from("TargetNot"));
    disconnected.stderr.emit("data", Buffer.from("Connected"));
    disconnected.emit("close", 1);
    await vi.advanceTimersByTimeAsync(2_000);
    recovered.stdout.emit("data", Buffer.from("Port 2221 opened for sessionId ready"));
    await expect(pending).resolves.toBe(recovered);
    expect(mocks.spawn).toHaveBeenCalledTimes(2);
    expect(mocks.spawn.mock.calls[1][1]).toEqual(mocks.spawn.mock.calls[0][1]);
  });

  it.each([
    ["Error loading SSO Token: SECRET", "SSM_AWS_AUTH_REQUIRED"],
    ["AccessDeniedException: SECRET", "SSM_ACCESS_DENIED"],
    ["SessionManagerPlugin is not found: SECRET", "SSM_PLUGIN_UNAVAILABLE"],
    ["bind: Only one usage of each socket address is normally permitted: SECRET", "SSM_LOCAL_PORT_IN_USE"],
  ])("reports a safe error for %s without retrying", async (diagnostic, code) => {
    const process = child();
    mocks.spawn.mockReturnValue(process);
    const pending = startSsmTunnel(config, 22);
    await Promise.resolve();
    process.stderr.emit("data", Buffer.from(diagnostic));
    process.emit("close", 1);
    const result = await pending.catch(error => error);
    expect(result.code).toBe(code);
    expect(result.message).not.toContain("SECRET");
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it("reports a bind failure when the plugin prints it but does not exit", async () => {
    vi.useFakeTimers();
    const process = child();
    mocks.spawn.mockReturnValue(process);
    const failure = expect(startSsmTunnel(config, 22)).rejects.toMatchObject({ code: "SSM_LOCAL_PORT_IN_USE" });
    await Promise.resolve();
    process.stderr.emit("data", Buffer.from("bind: address already in use"));
    await vi.advanceTimersByTimeAsync(25_000);
    await failure;
    expect(process.kill).toHaveBeenCalledOnce();
  });
});
