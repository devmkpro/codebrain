// @vitest-environment node
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppContext } from "../context";
import { launchLocalTask } from "./local-task-runtime";
import { listTasks, watchTaskMutations } from "./todo-manager";

const { getAgent, attachPane, spawnPane } = vi.hoisted(() => ({ getAgent: vi.fn(), attachPane: vi.fn(), spawnPane: vi.fn() }));
vi.mock("../ipc/register-agents", () => ({ getAgentsService: () => ({ get: getAgent, attachPane }) }));
vi.mock("./pane-spawn", () => ({ spawnPaneInternal: spawnPane }));
vi.mock("./access-vault-runtime", () => ({ maskAccessSecrets: async (_ctx: unknown, report: string) => report.replaceAll("fixture-key", "[redacted]") }));

const { createMemoryStore } = require("../../../packages/memory/store.js");
const workspace = process.cwd();
const request = { workspace, agentId: "saved-agent", title: "Revisar fixture", brief: "Confira o resultado sintético." };
let store: ReturnType<typeof createMemoryStore>;
let manager: EventEmitter & { structured: ReturnType<typeof vi.fn>; hasPane: ReturnType<typeof vi.fn>; kill: ReturnType<typeof vi.fn> };
let send: ReturnType<typeof vi.fn>;
let broadcast: ReturnType<typeof vi.fn>;
let ctx: AppContext;

beforeEach(() => {
  vi.resetAllMocks();
  store = createMemoryStore(":memory:");
  manager = Object.assign(new EventEmitter(), { structured: vi.fn(() => ({})), hasPane: vi.fn(() => true), kill: vi.fn() });
  send = vi.fn((_paneId: string, _brief: string) => ({ ok: true }));
  broadcast = vi.fn();
  ctx = {
    currentWorkspacePath: workspace, memoryStore: store, ptyManager: manager, chat: { send },
    mainWindow: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: broadcast } },
  } as unknown as AppContext;
  getAgent.mockReturnValue({ id: request.agentId, cli: "codex", workspacePath: workspace, name: "QA", skills: [], folderAccess: { mode: "workspace", folders: [] } });
  attachPane.mockReturnValue({ ok: true });
  spawnPane.mockImplementation(async (_ctx, config) => ({ ok: true, paneId: config.paneId }));
  watchTaskMutations(ctx);
});

afterEach(() => store.close());

it("saves the briefing, updates the task through the structured turn, and stores the masked report", async () => {
  const start = await launchLocalTask(ctx, request);
  expect(start.ok).toBe(true);
  if (start.ok === false) throw Error(start.error);
  expect(send).toHaveBeenCalledWith(start.paneId, request.brief);
  expect(store.listUnfinishedLocalTaskOwners()).toEqual([process.pid]);
  expect(attachPane).toHaveBeenCalledWith(request.agentId, start.paneId);
  expect(listTasks(ctx, { workspace }).tasks).toMatchObject([{ id: start.taskId, description: request.brief, status: "pending" }]);
  manager.emit("structured", start.paneId, { type: "turn-started", turnId: "turn" });
  expect(listTasks(ctx, { workspace }).tasks).toMatchObject([{ status: "running" }]);
  manager.emit("structured", start.paneId, { type: "message", itemId: "report", text: "Validado. fixture-key" });
  manager.emit("structured", start.paneId, { type: "turn-completed", turnId: "turn", status: "completed" });
  await vi.waitFor(() => expect(listTasks(ctx, { workspace }).tasks).toMatchObject([{ status: "done", result: "Validado. [redacted]" }]));
  expect(broadcast.mock.calls.filter(([channel]) => channel === "tasks:updated")).toHaveLength(3);
  expect(manager.listenerCount("structured")).toBe(0);
});

it("rejects another project's agent and removes the task and conversation when delivery fails", async () => {
  getAgent.mockReturnValueOnce({ workspacePath: `${workspace}/other` });
  expect(await launchLocalTask(ctx, request)).toEqual({ ok: false, error: "agent" });
  expect(spawnPane).not.toHaveBeenCalled();

  send.mockReturnValueOnce({ ok: false });
  expect(await launchLocalTask(ctx, request)).toEqual({ ok: false, error: "start" });
  expect(manager.kill).toHaveBeenCalledWith(send.mock.calls[0]![0]);
  expect(manager.listenerCount("structured")).toBe(0);
  expect(listTasks(ctx, { workspace }).tasks).toEqual([]);
});

it("shows an error if the separate conversation exits before the report", async () => {
  const start = await launchLocalTask(ctx, request);
  if (start.ok === false) throw Error(start.error);
  manager.emit("exit", start.paneId);
  await vi.waitFor(() => expect(listTasks(ctx, { workspace }).tasks).toMatchObject([{ status: "error" }]));
  expect(listTasks(ctx, { workspace }).tasks[0]?.result).toBeUndefined();
});

it("settles orphaned local tasks after reopening the database without redoing the work", () => {
  const directory = mkdtempSync(join(tmpdir(), "codebrain-task-recovery-"));
  const database = join(directory, "tasks.db");
  const exitedPid = 2_147_483_647;
  let persistentStore = createMemoryStore(database);
  const seed = (title: string, column: string, local_owner_pid?: number) =>
    persistentStore.createKanbanTask({ title, column, workspace, description: "Original briefing", local_owner_pid }).id;
  try {
    const assigned = seed("Waiting for the provider", "assigned", exitedPid);
    const running = seed("Waiting for the report", "in_progress", exitedPid);
    const live = seed("Still running", "in_progress", process.pid);
    const legacy = seed("Existing board task", "in_progress");
    const done = seed("Already completed", "in_progress", exitedPid);
    persistentStore.completeKanbanTask({ id: done, result: "Confirmed report" });
    persistentStore.close();

    persistentStore = createMemoryStore(database);
    const restarted = { ...ctx, memoryStore: persistentStore };
    watchTaskMutations(restarted);
    const tasks = listTasks(restarted, { workspace }).tasks;
    expect(tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: assigned, status: "error", interruptedByRestart: true, description: "Original briefing" }),
      expect.objectContaining({ id: running, status: "error", interruptedByRestart: true, result: undefined }),
      expect.objectContaining({ id: live, status: "running" }),
      expect.objectContaining({ id: legacy, status: "running" }),
      expect.objectContaining({ id: done, status: "done", result: "Confirmed report" }),
    ]));
    expect(tasks).toHaveLength(5);
    expect(persistentStore.listUnfinishedLocalTaskOwners()).toEqual([process.pid]);
    expect(send).not.toHaveBeenCalled();
    expect(spawnPane).not.toHaveBeenCalled();
  } finally {
    persistentStore.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});
