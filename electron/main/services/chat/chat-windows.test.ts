// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { ChatWindows, registerChatWindowHandlers, type ChatWindow } from "./chat-windows";

function mockWindow() {
  let close: () => void = () => {};
  const win = {
    isDestroyed: vi.fn(() => false), isMinimized: vi.fn(() => true), restore: vi.fn(), show: vi.fn(), focus: vi.fn(),
    once: vi.fn((_event: string, cb: () => void) => { close = cb; }),
    webContents: { isDestroyed: vi.fn(() => false), send: vi.fn() },
  };
  return { win, close: () => close() };
}
describe("chat windows", () => {
  it("registers IPC, rejects missing panes, and returns only safe pane metadata", () => {
    const callbacks = new Map<string, Function>();
    const ipc = { handle: (channel: string, fn: Function) => { callbacks.set(channel, fn); } };
    const a = mockWindow();
    const windows = new ChatWindows(() => a.win);
    registerChatWindowHandlers(ipc, windows, id => id === "one" ? { agent: "claude", cwd: "/project", label: "Agent", secret: "hidden" } as any : null);
    expect(callbacks.get("chat:openWindow")!({}, { paneId: "bad" })).toMatchObject({ ok: false });
    expect(callbacks.get("chat:openWindow")!({}, { paneId: "one" })).toEqual({ ok: true });
    expect(callbacks.get("chat:windowInfo")!({}, { paneId: "one" })).toEqual({ id: "one", agent: "claude", cwd: "/project", label: "Agent", workspacePath: undefined, providerId: undefined, model: undefined });
  });
  it("routes only to the associated pane, focuses the existing window, and does not end the session on close", () => {
    const a = mockWindow(), b = mockWindow(), c = mockWindow();
    const create = vi.fn().mockReturnValueOnce(a.win).mockReturnValueOnce(b.win).mockReturnValueOnce(c.win);
    const windows = new ChatWindows(create as (pane: string) => ChatWindow);
    windows.open("one"); windows.open("two"); windows.open("one");
    expect(create).toHaveBeenCalledTimes(2); expect(a.win.restore).toHaveBeenCalledOnce(); expect(a.win.focus).toHaveBeenCalledOnce();
    windows.send("one", "chat:state", { paneId: "one", preview: "masked" });
    expect(a.win.webContents.send).toHaveBeenCalledWith("chat:state", { paneId: "one", preview: "masked" });
    expect(b.win.webContents.send).not.toHaveBeenCalled();
    a.close(); windows.send("one", "chat:updated", "one"); expect(a.win.webContents.send).toHaveBeenCalledTimes(1);
    windows.open("one"); expect(create).toHaveBeenCalledTimes(3);
  });
});
