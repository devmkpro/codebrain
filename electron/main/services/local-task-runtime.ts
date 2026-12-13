import { randomUUID } from "node:crypto";
import { toFolderAccessPolicy } from "../../../src/types/agents";
import type { StartLocalTask, StartLocalTaskResult } from "../../../src/types/local-task";
import type { AppContext } from "../context";
import { getAgentsService } from "../ipc/register-agents";
import { maskAccessSecrets } from "./access-vault-runtime";
import type { ChatService } from "./chat/chat-service";
import type { TransportEvent } from "./chat/transports/types";
import { startLocalTask } from "./local-task";
import { spawnPaneInternal } from "./pane-spawn";
import { isRegisteredOrActiveWorkspace, workspacePathKey } from "./workspace-list";

export async function launchLocalTask(ctx: AppContext, request?: StartLocalTask): Promise<StartLocalTaskResult> {
  const chat = (ctx as AppContext & { chat?: ChatService }).chat;
  const store = ctx.memoryStore;
  if (!chat || !store) return { ok: false, error: "start" };
  const agents = getAgentsService(ctx);
  const manager = ctx.ptyManager;
  return startLocalTask(request, {
    matchesWorkspace: (left, right) => workspacePathKey(left) === workspacePathKey(right),
    hasWorkspace: (workspace) => isRegisteredOrActiveWorkspace(ctx, workspace),
    agent: (id) => agents.get(id),
    newPaneId: randomUUID,
    create: (input) => {
      const result = store.createKanbanTask({ ...input, local_owner_pid: process.pid });
      return result?.ok ? result.id : undefined;
    },
    open: async (agent, workspace, paneId) => {
      if (agent.cli === "shell") return "unsupported";
      const result = await spawnPaneInternal(ctx, {
        agent: agent.cli, providerId: agent.providerId ?? undefined, model: agent.model ?? undefined,
        paneId, cwd: workspace, workspacePath: workspace, label: agent.name,
        sessionContext: [agent.name, agent.title, agent.description, agent.instructions].filter(Boolean).join("\n\n"),
        folderAccess: toFolderAccessPolicy(agent.folderAccess), allowedSkills: agent.skills, permissionMode: "default",
      });
      if (!result.ok || result.paneId !== paneId) return "failed";
      if (!manager.structured(paneId)) return "unsupported";
      return agents.attachPane(agent.id, paneId).ok ? "opened" : "failed";
    },
    watch: (paneId, listener) => {
      const onEvent = (id: string, event: TransportEvent) => { if (id === paneId) listener(event); };
      const onExit = (id: string) => onEvent(id, { type: "exit", code: null });
      manager.on("structured", onEvent);
      manager.on("exit", onExit);
      return () => { manager.off("structured", onEvent); manager.off("exit", onExit); };
    },
    send: (paneId, brief) => chat.send(paneId, brief).ok,
    running: (id) => { store.moveKanbanTask({ id, column: "in_progress" }); },
    complete: (id, result) => { store.completeKanbanTask({ id, result }); },
    close: (paneId) => { if (manager.hasPane(paneId)) manager.kill(paneId); },
    remove: (id) => Boolean(store.deleteKanbanTask({ id })?.ok),
    redact: (report) => maskAccessSecrets(ctx, report),
  });
}
