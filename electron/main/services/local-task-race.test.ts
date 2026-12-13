// @vitest-environment node
import { expect, it, vi } from "vitest";
import { FAILED_LOCAL_TASK_RESULT, startLocalTask } from "./local-task";
import type { TransportEvent } from "./chat/transports/types";

it("does not complete a rolled-back task when a synchronous turn finishes before delivery fails", async () => {
  let listener: (event: TransportEvent) => void = () => {};
  const complete = vi.fn();
  const remove = vi.fn(() => true);
  const ports = {
    matchesWorkspace: () => true, hasWorkspace: () => true,
    agent: () => ({ workspacePath: "fixture" }) as never,
    newPaneId: () => "pane", create: () => "task",
    open: async () => "opened" as const,
    watch: (_id: string, callback: typeof listener) => { listener = callback; return () => {}; },
    send: () => {
      listener({ type: "turn-started", turnId: "turn" });
      listener({ type: "turn-completed", turnId: "turn", status: "completed" });
      return false;
    },
    running: vi.fn(), complete, remove, close: vi.fn(), redact: async (text: string) => text,
  };
  const result = await startLocalTask({ title: "Teste", brief: "Teste", workspace: "fixture", agentId: "agent" }, ports);
  await Promise.resolve();
  expect(result).toEqual({ ok: false, error: "start" });
  expect(remove).toHaveBeenCalledWith("task");
  expect(complete).not.toHaveBeenCalled();
});

it("marks the task failed without saving the report if redaction throws synchronously", async () => {
  let listener: (event: TransportEvent) => void = () => {};
  const complete = vi.fn();
  const ports = {
    matchesWorkspace: () => true, hasWorkspace: () => true,
    agent: () => ({ workspacePath: "fixture" }) as never,
    newPaneId: () => "pane", create: () => "task",
    open: async () => "opened" as const,
    watch: (_id: string, callback: typeof listener) => { listener = callback; return () => {}; },
    send: () => true, running: vi.fn(), complete, remove: () => true, close: vi.fn(),
    redact: (_text: string): Promise<string> => { throw new Error("redaction unavailable"); },
  };
  await startLocalTask({ title: "Teste", brief: "Teste", workspace: "fixture", agentId: "agent" }, ports);
  listener({ type: "turn-started", turnId: "turn" });
  listener({ type: "message", itemId: "report", text: "fixture-sensitive" });
  expect(() => listener({ type: "turn-completed", turnId: "turn", status: "completed" })).not.toThrow();
  await vi.waitFor(() => expect(complete).toHaveBeenCalledWith("task", FAILED_LOCAL_TASK_RESULT));
  expect(complete).toHaveBeenCalledTimes(1);
});
