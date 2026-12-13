import { BrowserWindow, ipcMain } from "electron";
import { freemem, totalmem } from "node:os";
import { safeSend, type AppContext } from "../context";
import { paneMissionMetadata, spawnPaneInternal } from "../services/pane-spawn";
import { createDetachedPaneWindow } from "../window";
import { getAgentsService } from "./register-agents";
import { conversationHandoff } from "../services/chat/message-format";
import { maskAccessSecrets } from "../services/access-vault-runtime";
import type { StructuredPane } from "../services/chat/structured-pane";

export function registerPaneHandlers(ctx: AppContext): void {
  ipcMain.handle("pty:spawn", async (_event, config) => {
    if (config?.backgroundAgentId) {
      const agent = getAgentsService(ctx).get(config.backgroundAgentId);
      if (!agent || agent.cli === "shell" || config.initialPrompt) return { ok: false };
      const active = agent.paneIds.find(id => ctx.ptyManager.hasPane(id));
      if (active) return { ok: false, deferred: true };
      const reserve = Math.min(4 * 1024 ** 3, Math.max(1024 ** 3, totalmem() * 0.12));
      if (freemem() < reserve) return { ok: false, deferred: true };
    }
    if (!config?.restoreAgentId) return spawnPaneInternal(ctx, config);
    const agent = getAgentsService(ctx).get(config.restoreAgentId);
    if (!agent?.conversations?.some((chat) => chat.paneId === config.paneId)) {
      return { ok: false, error: "Esta conversa não pertence ao agente." };
    }
    const alreadyOpen = ctx.ptyManager.hasPane(config.paneId);
    const history = !alreadyOpen && ctx.chat ? conversationHandoff(ctx.chat.history(config.paneId).messages) : "";
    const context = history ? await maskAccessSecrets(ctx, history).catch(() => "") : "";
    const result = await spawnPaneInternal(ctx, config);
    if (result.ok && result.paneId && !alreadyOpen && context) {
      const transport = (ctx.ptyManager.structured(result.paneId) as StructuredPane | undefined)?.current;
      const resumed = config.session?.id && (!transport || transport.sessionId === config.session.id);
      if (!resumed) ctx.chat?.setContinuation(result.paneId, context);
    }
    return result;
  });

  ipcMain.handle("pty:write", async (_event, paneId: string, data: string) => {
    try { ctx.ptyManager.write(paneId, data); return { ok: true }; }
    catch (err) { return { ok: false, error: String(err) }; }
  });

  ipcMain.handle("pty:read", async (_event, paneId: string, lastN?: number) => {
    try { return { ok: true, lines: ctx.ptyManager.read(paneId, lastN) }; }
    catch (err) { return { ok: false, lines: [], error: String(err) }; }
  });

  ipcMain.handle("pty:readRaw", async (_event, paneId: string, lastN?: number) => {
    try { return { ok: true, lines: ctx.ptyManager.readRaw(paneId, lastN) }; }
    catch (err) { return { ok: false, lines: [], error: String(err) }; }
  });

  ipcMain.handle("pty:readRawText", async (_event, paneId: string) => {
    try { return { ok: true, text: ctx.ptyManager.readRawText(paneId) }; }
    catch (err) { return { ok: false, text: "", error: String(err) }; }
  });

  ipcMain.handle("pty:kill", async (_event, paneId: string) => {
    try {
      const config = ctx.paneConfigs.get(paneId);
      const actor = ctx.memoryStore?.actorGet?.({ paneId })?.actor;
      ctx.ptyManager.kill(paneId);
      // PtyManager.kill removes the in-memory PTY immediately. Do not wait
      // for node-pty's eventual exit callback to reconcile the durable actor
      // registry; otherwise the operations board can keep a closed pane as
      // running until a later restart.
      ctx.memoryStore?.actorUpdateStatus?.({
        paneId,
        status: "idle",
        lastOutcome: "cancelled",
        lastError: undefined,
      });
      ctx.memoryStore?.updateAgentStatus?.({ paneId, status: "exited" });
      ctx.hooksManager.fire("worker_stopped", { agent: actor?.agent || config?.agent, reason: "user_closed" }, paneId);
      ctx.paneConfigs.delete(paneId);
      safeSend(ctx, "operations:updated", { workspace: actor?.workspace || config?.cwd || ctx.currentWorkspacePath, at: Date.now() });
      return { ok: true };
    }
    catch (err) { return { ok: false, error: String(err) }; }
  });

  // pty:list filters out detached panes so the main window doesn't re-add them
  ipcMain.handle("pty:list", async () => {
    const panes = ctx.ptyManager.list().filter(p => !ctx.detachedPaneIds.has(p.paneId)).map(p => ({ ...p }));
    for (const p of panes) {
      const cfg = ctx.paneConfigs.get(p.paneId);
      if (cfg && "sshHostId" in cfg) Object.assign(p, { ssh: true });
      if (cfg) Object.assign(p, { model: cfg.model ?? p.model, label: cfg.label, taskType: cfg.taskType, effort: cfg.effort, accountLabel: cfg.accountLabel, accountId: cfg.accountId, allowedSkills: cfg.allowedSkills, parentPaneId: cfg.parentPaneId });
      const metadata = paneMissionMetadata(ctx, p.paneId);
      Object.assign(p, Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined)));
    }
    return { ok: true, panes };
  });

  ipcMain.handle("pty:resize", async (_event, paneId: string, cols: number, rows: number) => {
    try { ctx.ptyManager.resize(paneId, cols, rows); return { ok: true }; }
    catch (err) { return { ok: false, error: String(err) }; }
  });

  // ── Detach pane into its own window ────────────────────────────────────────
  ipcMain.handle("pty:detach", async (_event, paneId: string) => {
    if (typeof paneId !== "string" || !paneId) return { ok: false, error: "invalid paneId" };

    // Check if already detached
    const existing = BrowserWindow.getAllWindows().find(w => {
      try {
        const url = new URL(w.webContents.getURL());
        return url.searchParams.get("detachedPane") === paneId;
      } catch { return false; }
    });
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return { ok: true };
    }

    // Get workspace path from pane config
    const cfg = ctx.paneConfigs.get(paneId);
    const workspacePath = cfg?.workspacePath ?? cfg?.cwd ?? ctx.currentWorkspacePath;

    const config = ctx.paneConfigs.get(paneId);
    if (!config || !("sshHostId" in config)) return { ok: false, error: "Only SSH terminals can be detached" };

    // Mark as detached so pty:list filters it out of the main window
    ctx.detachedPaneIds.add(paneId);

    const detachedWin = createDetachedPaneWindow(paneId, workspacePath);

    // When the detached window closes, un-mark the pane and notify main window
    detachedWin.once("closed", () => {
      ctx.detachedPaneIds.delete(paneId);
      // Notify main window(s) that the pane is back so they can re-add it if still alive
      BrowserWindow.getAllWindows().forEach(w => {
        try {
          const url = new URL(w.webContents.getURL());
          if (!url.searchParams.has("detachedPane")) {
            w.webContents.send("pane:reattached", paneId);
          }
        } catch { /* ignore */ }
      });
    });

    return { ok: true };
  });

  // ── Get pane role from actor_registry ───────────────────────────────────────
  ipcMain.handle("pane:getRole", async (_event, paneId: string) => {
    try {
      const store = ctx.memoryStore;
      if (store?.getActorRole) {
        const entry = store.getActorRole({ paneId });
        return { ok: true, role: entry?.role ?? null, missionId: entry?.missionId ?? entry?.mission_id ?? null };
      }
      return { ok: true, role: null, missionId: null };
    } catch (err) {
      return { ok: false, role: null, missionId: null, error: String(err) };
    }
  });

  ipcMain.handle("conversation:list", async (_event, args: { paneId?: string; workspace?: string; limit?: number }) => {
    try {
      if (!ctx.memoryStore?.getAgentConversation) return { ok: false, error: "memory store not available" };
      return ctx.memoryStore.getAgentConversation(args ?? {});
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });

  ipcMain.handle("conversation:send", async (_event, args: { toPane?: string; content?: string; workspace?: string; parentId?: string }) => {
    const toPane = args?.toPane?.trim();
    const content = args?.content?.trim();
    if (!toPane || !content) return { ok: false, error: "toPane and content are required" };
    if (content.length > 20_000) return { ok: false, error: "message exceeds 20000 characters" };
    try {
      const saved = ctx.memoryStore?.saveAgentMessage?.({
        fromPane: "operator",
        toPane,
        content,
        type: "question",
        parentId: args?.parentId,
        workspace: args?.workspace,
      });
      if (saved && !saved.ok) return saved;
      ctx.conversationTurns.begin({
        paneId: toPane,
        parentId: saved?.id,
        workspace: args?.workspace,
      });
      ctx.ptyManager.submit(toPane, content);
      return { ok: true, id: saved?.id };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });

  // ── Hibernate pane (kill PTY but keep config for revival) ──────────────────
  ipcMain.handle("pty:hibernate", async (_event, paneId: string) => {
    try {
      const cfg = ctx.paneConfigs.get(paneId);
      if (!cfg) return { ok: false, error: "pane not found" };
      ctx.hibernatedPanes.set(paneId, { ...cfg, hibernatedAt: Date.now() });
      ctx.ptyManager.kill(paneId);
      return { ok: true };
    } catch (err) { return { ok: false, error: String(err) }; }
  });

  // ── Wake hibernated pane (re-spawn with saved config) ──────────────────────
  ipcMain.handle("pty:wake", async (_event, paneId: string) => {
    try {
      const cfg = ctx.hibernatedPanes.get(paneId);
      if (!cfg) return { ok: false, error: "pane not hibernated" };
      ctx.hibernatedPanes.delete(paneId);
      await spawnPaneInternal(ctx, { ...cfg, paneId });
      return { ok: true };
    } catch (err) { return { ok: false, error: String(err) }; }
  });
}
