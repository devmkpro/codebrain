import { app, ipcMain, Notification, shell } from "electron";
import type { AppContext } from "../context";
import { getEnhancedProviders } from "../services/providers";
import { getTokenTracker } from "../services/token-tracker";
import { createProcessMemorySampler, summarizeProcessMemory } from "../services/process-memory";
import { createMainPerfMonitor } from "../services/dev-perf";
import { is } from "../platform";

export function registerMiscHandlers(ctx: AppContext): void {
  ipcMain.on("notify", (_event, title: string, body: string) => {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  });

  ipcMain.handle("diagnostics:snapshot", async () => {
    await ctx.cliDetector.getAllAsync();
    const mem = process.memoryUsage();
    const panes = ctx.ptyManager.list();
    const mcpTools = ctx.mcpServerInfo?.listToolNames() ?? [];
    return {
      app: {
        version: require("electron").app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        osRelease: require("node:os").release(),
      },
      workspace: { active: null },
      providers: getEnhancedProviders(ctx),
      backendPanes: panes,
      panes,
      processes: [],
      clis: ctx.cliDetector.getAll(),
      memory: mem,
      mcp: {
        active: !!ctx.mcpServerInfo,
        port: ctx.mcpServerInfo?.port ?? null,
        sseUrl: ctx.mcpServerInfo?.sseUrl ?? null,
        streamableHttpUrl: ctx.mcpServerInfo?.streamableHttpUrl ?? null,
        tools: mcpTools,
        toolCount: mcpTools.length,
      },
    };
  });

  ipcMain.handle("mcp:status", () => ({
    active: !!ctx.mcpServerInfo,
    port: ctx.mcpServerInfo?.port ?? null,
    route: ctx.mcpServerInfo?.streamableHttpUrl ?? null,
    toolCount: ctx.mcpServerInfo?.listToolNames().length ?? 0,
  }));

  const sampleProcessMemory = createProcessMemorySampler();
  ipcMain.handle("diagnostics:perfSnap", async () => {
    const panes = ctx.ptyManager.list().map(pane => ({
      paneId: pane.paneId, agent: pane.agent ?? "agent", model: ctx.paneConfigs.get(pane.paneId)?.model,
      pid: ctx.ptyManager.getPid(pane.paneId) ?? null,
    }));
    const metrics = new Map(app.getAppMetrics().map(metric => [metric.pid, metric.memory.workingSetSize]));
    if (!metrics.has(process.pid)) metrics.set(process.pid, process.memoryUsage().rss / 1024);
    return summarizeProcessMemory(process.pid, metrics, await sampleProcessMemory(), panes);
  });

  // Monitor de FPS e travamentos (overlay dev). Fora do modo dev o canal não existe.
  if (is.dev) {
    const mainPerf = createMainPerfMonitor();
    app.once("will-quit", () => mainPerf.dispose());
    ipcMain.handle("devperf:main", () => mainPerf.sample());
    // O overlay grava o relatório aqui a cada 30 s: userData/devperf/report-latest.json.
    ipcMain.handle("devperf:save", (_event, json: unknown) => {
      if (typeof json !== "string" || json.length > 30 * 1024 * 1024) return { ok: false };
      const dir = require("node:path").join(app.getPath("userData"), "devperf");
      require("node:fs").mkdirSync(dir, { recursive: true });
      require("node:fs").writeFileSync(require("node:path").join(dir, "report-latest.json"), json);
      return { ok: true };
    });
  }

  // Feature 8: Token tracking IPC handlers
  ipcMain.handle("tokens:recordTokens", (_event, args: { paneId: string; input: number; output: number; cacheRead?: number; cacheWrite?: number; costUsd?: number; workspacePath?: string }) => {
    getTokenTracker().recordTokens(args.paneId, args.input, args.output, args.cacheRead ?? 0, args.cacheWrite ?? 0, args.costUsd ?? 0, args.workspacePath ?? "");
    return { ok: true };
  });

  ipcMain.handle("tokens:byPane", (_event, args: { paneId: string }) => {
    return { ok: true, data: getTokenTracker().aggregateByPane(args.paneId) };
  });

  ipcMain.handle("tokens:byWorkspace", (_event, args: { workspacePath: string; sinceMs?: number }) => {
    return { ok: true, data: getTokenTracker().aggregateByWorkspace(args.workspacePath, args.sinceMs ?? 0) };
  });

  ipcMain.handle("tokens:byMission", (_event, args: { paneIds: string[] }) => {
    const totals = { input: 0, output: 0, cache_read: 0, cache_write: 0, cost_usd: 0 };
    for (const paneId of args.paneIds ?? []) {
      const row = getTokenTracker().aggregateByPane(paneId);
      if (!row) continue;
      totals.input += row.inputTokens;
      totals.output += row.outputTokens;
      totals.cache_read += row.cacheRead;
      totals.cache_write += row.cacheWrite;
      totals.cost_usd += row.costUsd;
    }
    return { ok: true, data: totals };
  });

  // Auth stubs
  ipcMain.handle("auth:status", async () => ({ authenticated: true, email: "" }));
  ipcMain.handle("auth:logout", async () => {});
  ipcMain.handle("auth:profile", async () => ({}));
  ipcMain.handle("auth:open-login", async () => shell.openExternal("https://codebrain.sh"));
  ipcMain.handle("auth:open-signup", async () => shell.openExternal("https://codebrain.sh/signup"));
  ipcMain.handle("auth:open-terms", async () => shell.openExternal("https://codebrain.sh/terms"));
  ipcMain.handle("auth:open-privacy", async () => shell.openExternal("https://codebrain.sh/privacy"));
  ipcMain.handle("auth:open-billing", async () => shell.openExternal("https://codebrain.sh/billing"));
}
