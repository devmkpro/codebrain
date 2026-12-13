import { afterEach, describe, expect, it, vi } from "vitest";
import { useRemoteBridgeStore } from "./remote-bridge-store";

describe("remote bridge status", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useRemoteBridgeStore.setState({ status: null, error: null });
  });

  it("marks the status unknown when the bridge cannot be reached, then recovers", async () => {
    const status = { running: true, port: 8789, bindAddr: "127.0.0.1", connectedClients: 0, authenticatedClients: 0, pairCode: { code: "123456", expiresAt: 1 }, tokenCount: 0 };
    const read = vi.fn().mockResolvedValueOnce({ ok: true, data: status }).mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, data: status });
    vi.stubGlobal("window", { codeBrainApp: { remoteBridge: { status: read } } });
    await useRemoteBridgeStore.getState().fetchStatus();
    expect(useRemoteBridgeStore.getState().status?.running).toBe(true);
    await useRemoteBridgeStore.getState().fetchStatus();
    expect(useRemoteBridgeStore.getState()).toMatchObject({ status: null, error: "status-unavailable" });
    await useRemoteBridgeStore.getState().fetchStatus();
    expect(useRemoteBridgeStore.getState()).toMatchObject({ status, error: null });
  });
});
