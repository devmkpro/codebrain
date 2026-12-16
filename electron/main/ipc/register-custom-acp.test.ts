// @vitest-environment node
import { expect, it, vi } from "vitest";
import { registerCustomAcpHandlers } from "./register-custom-acp";
import type { AppContext } from "../context";

const fixture = vi.hoisted(() => ({
  handle: vi.fn(),
  start: vi.fn(async () => {}),
  dispose: vi.fn(async () => {}),
  transport: vi.fn(),
  agent: { id: "custom-acp:kiro-fixture", name: "Kiro CLI", command: "kiro-cli", args: ["acp"] },
}));

vi.mock("electron", () => ({ ipcMain: { handle: fixture.handle, removeHandler: vi.fn() } }));
vi.mock("../services/custom-acp-store", () => ({
  getCustomAcpAgent: (_dir: string, id: string) => id === fixture.agent.id ? fixture.agent : null,
  isKiroAcpCommand: () => true,
}));
vi.mock("../services/custom-acp-check", () => ({ checkCustomAcp: vi.fn() }));
vi.mock("../services/chat/transports/acp/acp-transport", () => ({
  AcpTransport: class {
    constructor(options: unknown) { fixture.transport(options); }
    start = fixture.start;
    dispose = fixture.dispose;
    listModels() { return ["auto", "fixture-kiro-model"]; }
  },
}));

it("discovers the Kiro catalog without a terminal and shares the temporary session", async () => {
  const structured = vi.fn();
  const ctx = {
    DATA_DIR: "/dev/profile",
    cliDetector: { getAllAsync: async () => ({ kiro: { path: "kiro-cli" } }) },
    ptyManager: { structured },
  } as unknown as AppContext;
  registerCustomAcpHandlers(ctx);
  const handler = fixture.handle.mock.calls.find(([channel]) => channel === "customAcp:models")?.[1];
  expect(handler).toBeTypeOf("function");
  const models = { id: fixture.agent.id };
  expect(await Promise.all([handler({}, models), handler({}, models)])).toEqual([
    ["auto", "fixture-kiro-model"], ["auto", "fixture-kiro-model"],
  ]);
  expect(await handler({}, models)).toEqual(["auto", "fixture-kiro-model"]);
  expect(structured).not.toHaveBeenCalled();
  expect(fixture.transport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    paneId: expect.stringMatching(/^catalog-/), cwd: "/dev/profile", customAcp: fixture.agent,
  }));
  expect(fixture.dispose).toHaveBeenCalledOnce();
});
