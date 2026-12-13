import type { Agent } from "../../../src/types/agents";
import { TASK_BRIEF_LIMIT, TASK_TITLE_LIMIT, type StartLocalTask, type StartLocalTaskResult } from "../../../src/types/local-task";
import type { TransportEvent } from "./chat/transports/types";

export const FAILED_LOCAL_TASK_RESULT = "[codebrain:local-task-interrupted]";
export const RESTARTED_LOCAL_TASK_RESULT = "[codebrain:local-task-restarted]";

interface LocalTaskPorts {
  matchesWorkspace: (left: string, right: string) => boolean;
  hasWorkspace: (workspace: string) => boolean;
  agent: (id: string) => Agent | null;
  newPaneId: () => string;
  create: (input: { workspace: string; title: string; description: string; assigned_to: string; column: "assigned" }) => string | undefined;
  open: (agent: Agent, workspace: string, paneId: string) => Promise<"opened" | "unsupported" | "failed">;
  watch: (paneId: string, listener: (event: TransportEvent) => void) => () => void;
  send: (paneId: string, brief: string) => boolean;
  running: (id: string) => void;
  complete: (id: string, report: string) => void;
  remove: (id: string) => boolean;
  close: (paneId: string) => void;
  redact: (text: string) => Promise<string>;
}

export async function startLocalTask(input: StartLocalTask | undefined, ports: LocalTaskPorts): Promise<StartLocalTaskResult> {
  if (!input || [input.title, input.brief, input.workspace, input.agentId].some((value) => typeof value !== "string")) return { ok: false, error: "invalid" };
  const { agentId } = input;
  const [title, brief, workspace] = [input.title.trim(), input.brief.trim(), input.workspace.trim()];
  if (!title || title.length > TASK_TITLE_LIMIT || !brief || brief.length > TASK_BRIEF_LIMIT) return { ok: false, error: "invalid" };
  if (!workspace || !ports.hasWorkspace(workspace)) return { ok: false, error: "workspace" };
  const agent = ports.agent(agentId);
  if (!agent?.workspacePath || !ports.matchesWorkspace(agent.workspacePath, workspace)) return { ok: false, error: "agent" };

  const paneId = ports.newPaneId();
  let taskId: string | undefined;
  let stopWatching: (() => void) | undefined;
  let abandoned = false;
  const rollback = (error: "unsupported" | "start"): StartLocalTaskResult => {
    abandoned = true;
    stopWatching?.();
    let cleanupFailed = false;
    try { ports.close(paneId); } catch { cleanupFailed = true; }
    try { if (taskId && !ports.remove(taskId)) return { ok: false, error: "cleanup" }; }
    catch { return { ok: false, error: "cleanup" }; }
    return { ok: false, error: cleanupFailed ? "cleanup" : error };
  };

  try {
    const id = ports.create({ title, description: brief, workspace, assigned_to: paneId, column: "assigned" });
    if (!id) return { ok: false, error: "start" };
    taskId = id;
    const opened = await ports.open(agent, workspace, paneId);
    if (opened !== "opened") return rollback(opened === "unsupported" ? "unsupported" : "start");

    let turnId: string | undefined;
    let finished = false;
    const messages = new Map<string, string>();
    const finish = (status: "completed" | "interrupted" | "failed") => {
      if (finished || abandoned) return;
      finished = true;
      stopWatching?.();
      const report = [...messages.values()].map((text) => text.trim()).filter(Boolean).join("\n\n");
      const safe = status === "completed" ? Promise.resolve().then(() => ports.redact(report)).then((text) => text.slice(0, 64_000)) : Promise.resolve(FAILED_LOCAL_TASK_RESULT);
      void safe.catch(() => FAILED_LOCAL_TASK_RESULT).then((text) => { if (!abandoned) ports.complete(id, text); }).catch(() => {});
    };
    stopWatching = ports.watch(paneId, (event) => {
      if (event.type === "exit") { finish("interrupted"); return; }
      if (event.type === "turn-started" && !turnId) { turnId = event.turnId; ports.running(id); return; }
      if (!turnId) return;
      if (event.type === "message-delta" && !event.thinking) messages.set(event.itemId, (messages.get(event.itemId) ?? "") + event.text);
      if (event.type === "message" && !event.thinking && !event.replay && event.role !== "user") messages.set(event.itemId, event.text);
      if (event.type === "turn-completed" && event.turnId === turnId) finish(event.status);
    });
    if (!ports.send(paneId, brief)) return rollback("start");
    return { ok: true, taskId: id, paneId };
  } catch {
    return rollback("start");
  }
}
