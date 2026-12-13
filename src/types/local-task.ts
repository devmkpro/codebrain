export const TASK_TITLE_LIMIT = 160;
export const TASK_BRIEF_LIMIT = 12_000;

export interface StartLocalTask {
  workspace: string;
  agentId: string;
  title: string;
  brief: string;
}

export type StartLocalTaskResult =
  | { ok: true; taskId: string; paneId: string }
  | { ok: false; error: "invalid" | "workspace" | "agent" | "unsupported" | "start" | "cleanup" };
