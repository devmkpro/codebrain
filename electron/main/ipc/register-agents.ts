import { dialog, ipcMain } from "electron";
import os from "node:os";
import type { AppContext } from "../context";
import { safeSend } from "../context";
import { AgentsService, defaultDataDir } from "../services/agents/agents-store";
import { scanAgentSkills } from "../services/agents/agent-skills";
import { accountEnv } from "../services/accounts";
import { claudeTranscriptFile } from "../services/chat/transcript";
import type { AgentCreateInput, AgentPatch, AgentTrashResult } from "../../../src/types/agents";

/* Agentes persistentes (contrato C2). Canais `agents:*`; o renderer recebe a
   lista nova em `agents:changed` depois de cada mudança. */

let service: AgentsService | null = null;

export function getAgentsService(ctx: AppContext): AgentsService {
  if (!service) service = new AgentsService({ dataDir: defaultDataDir(), onChanged: (agents) => safeSend(ctx, "agents:changed", agents) });
  return service;
}

const id = (args: unknown, key = "id"): string => {
  const value = (args as Record<string, unknown> | null)?.[key];
  return typeof value === "string" ? value : "";
};

export function registerAgentsHandlers(ctx: AppContext): void {
  const agents = getAgentsService(ctx);
  const guard = <T>(run: () => T, fallback: T): T => {
    try {
      return run();
    } catch (error) {
      console.error("[agents]", error);
      return fallback;
    }
  };
  const failed = { ok: false, error: "Não foi possível salvar o agente. Tente de novo." };

  ipcMain.handle("agents:list", () => guard(() => agents.list(), []));
  ipcMain.handle("agents:listTrash", () => guard<AgentTrashResult>(() => ({ ok: true, items: agents.listTrash() }), { ok: false }));
  ipcMain.handle("agents:get", (_event, args) => guard(() => agents.get(id(args)), null));
  ipcMain.handle("agents:create", (_event, input: AgentCreateInput) => guard(() => agents.create(input), failed));
  ipcMain.handle("agents:update", (_event, args: { id: string; patch: AgentPatch }) => guard(() => agents.update(id(args), args?.patch ?? {}), failed));
  ipcMain.handle("agents:setYolo", async (event, args: { id?: unknown; enabled?: unknown }) => {
    const agentId = id(args);
    const agent = agents.get(agentId);
    if (!agent) return { ok: false, error: "Este agente não existe mais." };
    if (args?.enabled !== true) return guard(() => agents.setYolo(agentId, false), failed);
    const window = ctx.mainWindow;
    if (!window || window.isDestroyed() || event.sender !== window.webContents) return { ok: false, error: "Ative o modo YOLO na janela principal." };
    const decision = await dialog.showMessageBox(window, {
      type: "warning", title: "Modo YOLO",
      message: `Ativar o modo YOLO para ${agent.name}?`,
      detail: "O Codebrain vai aprovar sozinho todos os pedidos de permissão deste agente: comandos e arquivos no chat, máquinas SSH, variáveis protegidas e variáveis de CI do GitLab, inclusive exclusões.\n\nEle também usa e lê todas as credenciais do cofre em texto puro: senhas, tokens e chaves, mesmo as não liberadas para agentes. O que ele ler vai para o provedor do modelo e pode ficar no histórico da conversa.\n\nCada uso fica na auditoria, sem o valor. Desative pelo mesmo menu.",
      buttons: ["Cancelar", "Ativar modo YOLO"], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (decision.response !== 1 || window.isDestroyed()) return { ok: false, error: "Modo YOLO não ativado." };
    return guard(() => agents.setYolo(agentId, true), failed);
  });
  ipcMain.handle("agents:duplicate", (_event, args) => guard(() => agents.duplicate(id(args)), failed));
  ipcMain.handle("agents:remove", (_event, args) => guard(() => agents.remove(id(args)), failed));
  ipcMain.handle("agents:restore", (_event, args) => guard(() => agents.restore(id(args)), failed));
  ipcMain.handle("agents:purge", (_event, args) => guard(() => agents.purge(Array.isArray(args?.ids) ? args.ids.filter((value: unknown): value is string => typeof value === "string") : undefined), { ok: false }));
  ipcMain.handle("agents:renameConversation", (_event, args) => guard(() => agents.renameConversation(id(args, "agentId"), id(args, "paneId"), id(args, "title")), failed));
  ipcMain.handle("agents:removeConversation", (_event, args) => guard(() => agents.removeConversation(id(args, "agentId"), id(args, "paneId")), failed));
  ipcMain.handle("agents:restoreConversation", (_event, args) => guard(() => agents.restoreConversation(id(args, "agentId"), id(args, "paneId")), failed));
  ipcMain.handle("agents:attachPane", (_event, args) => guard(() => {
    const paneId = id(args, "paneId");
    const pane = ctx.paneConfigs.get(paneId);
    if (!pane || !ctx.ptyManager.hasPane(paneId)) return { ok: false, error: "A conversa não está aberta." };
    return agents.attachPane(id(args, "agentId"), paneId, pane.workspacePath ?? pane.cwd);
  }, { ok: false }));
  ipcMain.handle("agents:conversationSession", (_event, args) => guard(() => {
    const paneId = id(args, "paneId");
    const agent = agents.get(id(args, "agentId"));
    if (!agent?.conversations?.some((conversation) => conversation.paneId === paneId)) return null;
    const saved = ctx.nativeSessions.forPane(paneId);
    if (saved && (saved.agent === "claude" || saved.agent === "openclaude")) {
      const env = { ...process.env, ...(saved.accountId ? accountEnv(saved.accountId) : {}) };
      // A preallocated Claude ID remains empty until its first turn is recorded.
      if (!claudeTranscriptFile({ agent: saved.agent, cwd: saved.cwd, sessionId: saved.session.id, env })) return null;
    }
    return saved;
  }, null));
  ipcMain.handle("agents:detachPane", (_event, args) => guard(() => agents.detachPane(id(args, "paneId")), { ok: false }));
  ipcMain.handle("agents:skills", () => guard(() => scanAgentSkills(os.homedir(), defaultDataDir()), []));
  ipcMain.handle("agents:pickFolder", async (_event, args) => {
    const title = typeof args?.title === "string" ? args.title.slice(0, 120) : undefined;
    const options = { title, properties: ["openDirectory" as const, "createDirectory" as const] };
    const window = ctx.mainWindow && !ctx.mainWindow.isDestroyed() ? ctx.mainWindow : null;
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  // O main solta o pane sozinho quando o PTY termina.
  ctx.ptyManager.on("exit", (paneId: string) => agents.detachPane(paneId));
}
