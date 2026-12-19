/**
 * Electron Main Process — Entry Point
 *
 * Bootstrap only: creates window, registers IPC handlers, wires up PTY events,
 * and starts the MCP server. All domain logic lives in services/ and ipc/.
 */
import { app, ipcMain, session } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import log from "electron-log/main.js";
import { guardConsoleOutput } from "./logging";

import { platform } from "./platform";
import { enrichShellPath } from "./shell-path";
import { setupAutoUpdater, teardownAutoUpdater, isUpdateInstallRequested } from "./auto-updater";
import { createAppContext, safeSend } from "./context";
import { createWindow, getDetachedPaneWindow } from "./window";
import { installAppMenu } from "./app-menu";
import { registerAllIpcHandlers } from "./ipc/register-all";
import { startMcpServer } from "./services/mcp";
import { disposeCommands, hasRunningCommands } from "./services/command-runtime";
import { syncProviderModels } from "./services/providers";
import { attachNetworkTracking } from "./services/network";
import { setupHooks } from "./services/hooks";
import { setupClaudeIntegration } from "./services/setup-claude";
import { refreshAllWorkspaces, clearCodexGlobalConfig } from "./services/workspace";
import { ensureClaudeSettings } from "./services/pane-spawn";
import { setupDiscordRPC, teardownDiscordRPC } from "./discord-rpc";
import { createSessionWatchers } from "./services/session-watchers";
import { parseTokenUsage, type TokenUsage } from "./token-parser";
import { loadModelCosts, resolveCost } from "./services/usage-cost";
import { structuredPane } from "./ipc/register-chat";
import { getTokenTracker } from "./services/token-tracker";
import { installRoleSkills } from "./services/role-skills";
import { startUsageRefresh } from "./services/accounts";
import { closeSharedMcpHub } from "./services/shared-mcp";
import { runShutdownSteps, stopInstallDirProcesses } from "./services/update-shutdown";
import { chatProcessPids } from "./services/chat/transports/shared/process";

guardConsoleOutput(log.transports.console);
log.initialize();

let appContext: ReturnType<typeof createAppContext> | undefined;
const HEADLESS_MCP = process.argv.includes("--mcp-server") || process.argv.includes("--mcp-daemon");

// As animações vêm ligadas mesmo com o Windows sem efeitos; quem quiser desliga em Configurações, Reduzir animações.
app.commandLine.appendSwitch("force-prefers-no-reduced-motion");

// Medição de desempenho: a janela continua desenhando mesmo coberta por outras. Só em dev.
if (!app.isPackaged && process.env.CODEBRAIN_PROFILE_MAIN) {
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
}
// Perfil separado para o teste de carga (scripts/dev-stress/run.ps1). Só em dev.
if (!app.isPackaged && process.env.CODEBRAIN_DEV_USER_DATA) app.setPath("userData", path.resolve(process.env.CODEBRAIN_DEV_USER_DATA));

app.whenReady().then(async () => {
  // ConfigStore needs safeStorage to be available when it loads encrypted variables.
  const ctx = createAppContext();
  appContext = ctx;
  // Enrich PATH on Linux/macOS — GUI-launched Electron has a minimal PATH
  // that doesn't include NVM/FNM/bun/node paths. Must run before any
  // service that spawns child processes (PTY, MCP, CLI detector).
  enrichShellPath();

  // Start one bounded async inventory before providers or MCP can request it.
  // Their readers await the same promise instead of running synchronous probes.
  void ctx.cliDetector.getAllAsync().catch(err => log.warn("[cli] Detection failed:", err));

  fs.mkdirSync(ctx.DATA_DIR, { recursive: true });

  // Auto-install Claude Code integration (statusline, .mcp.json, helpers)
  setupClaudeIntegration();

  // Fora do caminho de abertura da janela: nenhum dos dois é pré-requisito do boot.
  void installRoleSkills().catch(err => log.warn("[role-skills] install failed:", err));
  startUsageRefresh();

  // `codebrain --mcp-server` is the user-facing Linux/macOS entry point for
  // the server-only mode. It runs the same MCP + PTY stack but deliberately
  // skips BrowserWindow, renderer, updater, Discord and session UI wiring.
  if (HEADLESS_MCP) {
    clearCodexGlobalConfig();
    refreshAllWorkspaces(ctx, undefined, app.isPackaged ? process.resourcesPath : app.getAppPath());
    void syncProviderModels(ctx)
      .then(summary => log.info(`[models] Startup sync: ${summary.updated.length} updated, ${summary.failed.length} preserved`))
      .catch(err => log.warn("[models] Startup sync failed:", err));
    try {
      await startMcpServer(ctx);
      log.info("[MCP] Headless server mode is ready; Codebrain UI was not opened");
    } catch (err) {
      log.error("[MCP] Headless startup failed:", err);
      app.exit(1);
    }
    return;
  }

  // Ensure workspace .claude/settings.json has correct version + tool count on startup.
  // Previously this only ran when spawning a pane — now it runs every app start.
  const codebrainRoot = app.isPackaged ? process.resourcesPath : app.getAppPath();
  ensureClaudeSettings(codebrainRoot);

  // Clean up any stale codebrain MCP entry in ~/.codex/config.toml from a previous
  // crashed session. MCP is injected via -c flag at spawn time,
  // never via config.toml — so any leftover entry there causes Codex to error on startup.
  clearCodexGlobalConfig();

  // Refresh all workspace provider files (pre-MCP, uses fixed port default)
  refreshAllWorkspaces(ctx, undefined, codebrainRoot);

  installAppMenu();
  ctx.mainWindow = createWindow();
  registerAllIpcHandlers(ctx);
  void syncProviderModels(ctx)
    .then(summary => log.info(`[models] Startup sync: ${summary.updated.length} updated, ${summary.failed.length} preserved`))
    .catch(err => log.warn("[models] Startup sync failed:", err));
  setupAutoUpdater(ctx.mainWindow, async () => {
    // NSIS starts before Electron emits before-quit. Release terminal process
    // trees first so the installer cannot race CLI children holding app files.
    await runShutdownSteps({
      comandos: () => disposeCommands(ctx),
      agentes: () => ctx.ptyManager.killAllForUpdate(chatProcessPids()),
      mcps: () => closeSharedMcpHub(),
      instalacao: () => app.isPackaged ? stopInstallDirProcesses(path.dirname(process.execPath), app.getAppMetrics().map(metric => metric.pid)) : Promise.resolve(),
    });
  });

  // Discord Rich Presence (fire-and-forget, silent if Discord not running)
  const discordClientId = ctx.configStore.get().discordClientId as string | undefined;
  setupDiscordRPC(discordClientId);

  // PTY token accounting — parse the usage summary once per completed turn.
  // Some CLIs report cumulative totals, so only the delta since the previous
  // observation is persisted. This wires the existing tracker to real pane
  // output instead of waiting for a renderer caller that may never arrive.
  const lastPaneUsage = new Map<string, TokenUsage>();
  const recordPaneUsage = (paneId: string) => {
    try {
      // Pane em protocolo estruturado já grava o uso em register-chat: ler a tela somaria duas vezes.
      if (structuredPane(ctx, paneId)) return;
      const usage = parseTokenUsage(ctx.ptyManager.read(paneId, 200));
      if (!usage) return;

      const current = {
        input: usage.inputTokens || 0,
        output: usage.outputTokens || 0,
        cacheRead: usage.cacheReadTokens || 0,
        cacheWrite: usage.cacheWriteTokens || 0,
      };
      const previous = lastPaneUsage.get(paneId);
      if (previous && previous.inputTokens === current.input && previous.outputTokens === current.output &&
          (previous.cacheReadTokens || 0) === current.cacheRead && (previous.cacheWriteTokens || 0) === current.cacheWrite) return;

      // JSONL Claude usage is per response; only CLIs that explicitly expose
      // total_tokens are treated as cumulative snapshots.
      const isCumulative = previous && usage.totalTokens !== undefined && previous.totalTokens !== undefined &&
        usage.totalTokens >= previous.totalTokens;
      const delta = isCumulative
        ? {
            input: Math.max(0, current.input - previous.inputTokens),
            output: Math.max(0, current.output - previous.outputTokens),
            cacheRead: Math.max(0, current.cacheRead - (previous.cacheReadTokens || 0)),
            cacheWrite: Math.max(0, current.cacheWrite - (previous.cacheWriteTokens || 0)),
          }
        : current;
      if (delta.input || delta.output || delta.cacheRead || delta.cacheWrite) {
        const paneModel = usage.model || ctx.paneConfigs.get(paneId)?.model;
        const cost = resolveCost(loadModelCosts(), paneModel, delta);
        getTokenTracker().recordTokens(
          paneId,
          delta.input,
          delta.output,
          delta.cacheRead,
          delta.cacheWrite,
          cost.costUsd,
          ctx.paneConfigs.get(paneId)?.cwd || ctx.currentWorkspacePath,
          { cli: ctx.paneConfigs.get(paneId)?.agent, providerId: ctx.paneConfigs.get(paneId)?.providerId, model: paneModel, costSource: cost.costSource },
        );
      }
      lastPaneUsage.set(paneId, {
        inputTokens: current.input,
        outputTokens: current.output,
        cacheReadTokens: current.cacheRead,
        cacheWriteTokens: current.cacheWrite,
        model: usage.model,
        totalTokens: usage.totalTokens,
      });
    } catch (err) {
      log.debug?.("[token-tracker] pane usage parse skipped", err);
    }
  };

  // PTY event forwarding — batched at 16ms to reduce IPC overhead during heavy output
  const PTY_OUTPUT_FLUSH_MS = 16;
  const ptyOutputBatches = new Map<string, string[]>();
  const ptyEchoBatches = new Map<string, string[]>();
  let ptyOutputTimer: ReturnType<typeof setTimeout> | null = null;

  function sendPtyEvent(channel: "pty:output" | "pty:exit", paneId: string, ...payload: unknown[]) {
    safeSend(ctx, channel, paneId, ...payload);
    const detached = getDetachedPaneWindow(paneId);
    if (detached && !detached.isDestroyed() && !detached.webContents.isDestroyed()) {
      detached.webContents.send(channel, paneId, ...payload);
    }
  }

  function flushPtyOutput() {
    if (ptyOutputTimer) { clearTimeout(ptyOutputTimer); ptyOutputTimer = null; }
    for (const [id, chunks] of ptyOutputBatches) {
      if (chunks.length === 0) continue;
      ptyOutputBatches.delete(id);
      sendPtyEvent("pty:output", id, chunks.join(""), false);
    }
    for (const [id, chunks] of ptyEchoBatches) {
      if (chunks.length === 0) continue;
      ptyEchoBatches.delete(id);
      sendPtyEvent("pty:output", id, chunks.join(""), true);
    }
  }

  function enqueuePtyOutput(paneId: string, data: string, isEcho: boolean) {
    if (!data) return;
    const batch = isEcho ? ptyEchoBatches : ptyOutputBatches;
    const chunks = batch.get(paneId);
    if (chunks) chunks.push(data);
    else batch.set(paneId, [data]);
    if (ptyOutputTimer) return;
    ptyOutputTimer = setTimeout(() => flushPtyOutput(), PTY_OUTPUT_FLUSH_MS);
    ptyOutputTimer.unref?.();
  }

  ipcMain.handle("pty:replaySshOutput", (event, paneId: string, requestId: string) => {
    const config = ctx.paneConfigs.get(paneId);
    if (!config || !("sshHostId" in config)) return false;
    if (event.sender !== ctx.mainWindow?.webContents && event.sender !== getDetachedPaneWindow(paneId)?.webContents) return false;
    // Use the live stream so earlier batches arrive before the replay marker.
    flushPtyOutput();
    event.sender.send("pty:output", paneId, ctx.ptyManager.readRawText(paneId), false, requestId);
    return true;
  });

  ctx.ptyManager.on("output", (paneId: string, data: string) => {
    enqueuePtyOutput(paneId, data, false);
  });
  ctx.ptyManager.on("output-echo", (paneId: string, data: string) => {
    enqueuePtyOutput(paneId, data, true);
  });
  ctx.ptyManager.on("idle", ({ paneId }: { paneId: string }) => {
    recordPaneUsage(paneId);
  });
  ctx.ptyManager.on("exit", (paneId: string, exitCode: number) => {
    recordPaneUsage(paneId);
    if (getDetachedPaneWindow(paneId)) flushPtyOutput();
    sendPtyEvent("pty:exit", paneId, exitCode);

    // Auto-save to session history BEFORE deleting config/registry
    try {
      const cfg = ctx.paneConfigs.get(paneId);
      const registry = ctx.paneRegistry.get(paneId);
      const now = Date.now();
      const output = ctx.ptyManager.read(paneId, 200);
      ctx.memoryStore.saveSessionHistory({
        pane_id: paneId,
        label: cfg?.role || cfg?.agent || "unknown",
        agent: cfg?.agent,
        model: cfg?.model,
        provider_id: cfg?.providerId,
        workspace: cfg?.workspacePath ?? cfg?.cwd ?? ctx.currentWorkspacePath,
        started_at: registry?.spawnedAt,
        ended_at: now,
        duration_ms: registry?.spawnedAt ? now - registry.spawnedAt : undefined,
        exit_code: exitCode,
        output_preview: output.slice(-5).join("\n").slice(0, 500),
      });
    } catch (err) {
      log.error("[session] auto-save history failed:", err);
    }

    ctx.sessionWatchers?.unregisterPane(paneId);
    ctx.conversationTurns.discard(paneId);
    lastPaneUsage.delete(paneId);
    // An exited SSH process may still have a visible terminal that the user or
    // an agent must be able to find and close explicitly.
    if (!(ctx.paneConfigs.get(paneId) as any)?.sshHostId) ctx.paneConfigs.delete(paneId);
    ctx.paneRegistry.delete(paneId);
  });

  // Wire lifecycle hooks system
  setupHooks(ctx.hooksManager, ctx.ptyManager, ctx);

  // Session watchers — capture CLI transcripts from Kimi, Antigravity, Cursor, Copilot, Codex, Gemini
  ctx.sessionWatchers = createSessionWatchers(ctx);
  ctx.sessionWatchers.start();
  ctx.hooksManager.on("pane_spawned", (event: any) => {
    const { paneId, data } = event;
    if (!paneId || !data) return;
    ctx.sessionWatchers?.registerPane({
      paneId,
      agent: data.agent || "unknown",
      cwd: data.cwd || ctx.currentWorkspacePath,
      workspacePath: ctx.paneConfigs.get(paneId)?.workspacePath,
      spawnedAt: Date.now(),
    });
  });

  // Network tracking
  attachNetworkTracking(ctx, session.defaultSession);
  attachNetworkTracking(ctx, session.fromPartition("persist:codebrain-browser"));

  // Start MCP server (non-blocking)
  startMcpServer(ctx).catch((err) => log.error("[MCP] startup error:", err));

  // Detect CLI tools
  await ctx.cliDetector.redetectAsync();

  // Teste de carga com agentes e terminais falsos (CODEBRAIN_STRESS). Só em dev.
  if (!app.isPackaged && process.env.CODEBRAIN_PROFILE_MAIN) {
    const { scheduleMainProfile } = await import("./services/dev-profile");
    scheduleMainProfile(process.env.CODEBRAIN_PROFILE_MAIN, () => ctx.mainWindow?.webContents, () => ctx.mainWindow);
  }
  if (!app.isPackaged && process.env.CODEBRAIN_STRESS) {
    const { parseStressSpec, startDevStress } = await import("./services/dev-stress");
    const spec = parseStressSpec(process.env.CODEBRAIN_STRESS);
    if (spec) setTimeout(() => void startDevStress(ctx, spec).catch(err => log.error("[dev-stress]", err)), 5_000);
  }

  app.on("activate", () => {
    const { BrowserWindow } = require("electron");
    if (BrowserWindow.getAllWindows().length === 0) {
      ctx.mainWindow = createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (!platform.isMacOS) {
    teardownAutoUpdater();
    app.quit();
  }
});

// Encerra os processos únicos dos MCPs compartilhados entre agentes.
app.on("will-quit", () => { void closeSharedMcpHub().catch(() => {}); });

let commandQuitDrain: Promise<void> | null = null;
app.on("before-quit", async (event) => {
  const ctx = appContext;
  if (!ctx) return;
  // O instalador já está aberto esperando o app sair: adiar a saída faz a atualização falhar.
  if (hasRunningCommands(ctx) && !isUpdateInstallRequested()) {
    event.preventDefault();
    if (!commandQuitDrain) {
      commandQuitDrain = disposeCommands(ctx).finally(() => { app.quit(); });
    }
    return;
  }
  teardownDiscordRPC();
  if (ctx.mcpServerInfo) {
    ctx.mcpServerInfo.close();
    ctx.mcpServerInfo = null;
  }
  ctx.ptyManager.killAll();
  // Remove codebrain from ~/.codex/config.toml so Codex doesn't error on a dead server
  clearCodexGlobalConfig();
  if (isUpdateInstallRequested()) return;
  teardownAutoUpdater();
});
