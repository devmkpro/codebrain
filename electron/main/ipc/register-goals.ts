import path from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import type { AppContext } from "../context";
import { safeSend } from "../context";
import { getAgentWaker } from "../services/agents/agent-wake";
import { defaultDataDir } from "../services/agents/agents-store";
import { GoalService } from "../services/goals/goal-service";
import { GoalStore } from "../services/goals/goal-store";
import { isUpdateInstalling } from "../services/update-state";
import type { GoalInput, GoalView } from "../../../src/types/goals";
import { getAgentsService } from "./register-agents";

/* Metas das conversas: canais `goals:*`; toda janela recebe a lista em `goals:changed`. */

const services = new WeakMap<AppContext, GoalService>();
let quitting = false;

export function getGoalService(ctx: AppContext): GoalService {
  let service = services.get(ctx);
  if (service) return service;
  const store = new GoalStore(path.join(defaultDataDir(), "goals.json"));
  const waker = getAgentWaker(ctx, getAgentsService(ctx), (channel, payload) => safeSend(ctx, channel, payload));
  service = new GoalService({
    load: () => store.read(),
    save: (goals) => store.write(goals),
    snapshot: (paneId) => ctx.chat?.goalSnapshot(paneId, [...ctx.paneConfigs].filter(([, config]) => config.parentPaneId === paneId).map(([id]) => id)),
    remind: (paneId, text) => ctx.chat?.remind(paneId, text) ?? { ok: false },
    wake: (paneId) => waker.wake(paneId),
    suspended: () => quitting || isUpdateInstalling() || !ctx.chat,
    changed: broadcast,
  });
  services.set(ctx, service);
  return service;
}

function broadcast(goals: GoalView[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) continue;
    try { window.webContents.send("goals:changed", goals); } catch { /* janela fechou agora */ }
  }
}

export function registerGoalsHandlers(ctx: AppContext): void {
  const goals = getGoalService(ctx);
  const pane = (args: unknown) => String((args as { paneId?: unknown } | null)?.paneId ?? "");
  ipcMain.handle("goals:list", () => goals.list());
  ipcMain.handle("goals:set", (_event, input: GoalInput) => goals.set(input));
  ipcMain.handle("goals:pause", (_event, args) => goals.pause(pane(args)));
  ipcMain.handle("goals:resume", (_event, args) => goals.resume(pane(args)));
  ipcMain.handle("goals:clear", (_event, args) => goals.clear(pane(args)));

  // Parar o turno ou encerrar o agente é decisão da pessoa: a meta espera por ela.
  if (ctx.chat) {
    ctx.chat.onUserInterrupt = (paneId) => { goals.pause(paneId, "interrupted"); };
    ctx.chat.onStateChange = () => goals.touch();
  }
  ctx.hooksManager.on("worker_stopped", (event: { paneId?: string; data?: { reason?: string } }) => {
    if (event?.paneId && event.data?.reason === "user_closed") goals.pause(event.paneId, "closed");
  });
  app.on("before-quit", () => { quitting = true; goals.stop(); });
  goals.start();
}
