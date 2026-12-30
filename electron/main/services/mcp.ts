import { dialog, ipcMain } from "electron";
import { createGlobalSecret } from "./protected-env-create";
import { configureAgentAccess } from "./mcp-agent-access";
import { configurationCatalog } from "./mcp-configuration-catalog";
import { getAgentsService } from "../ipc/register-agents";
import { getGoalService } from "../ipc/register-goals";
import type { GoalReport } from "./goals/goal-service";
import type { GoalInput } from "../../../src/types/goals";
import { getAgentWaker, stoppedAgents } from "./agents/agent-wake";
import { scanAgentSkills } from "./agents/agent-skills";
import { defaultDataDir } from "./agents/agents-store";
import os from "node:os";
import { getTeamLayoutService } from "../ipc/register-teams";
import type { AgentCreateInput, AgentPatch } from "../../../src/types/agents";
import type { TeamAction } from "../../../src/types/teams";
import type { AppContext, McpServerInfo } from "../context";
import { safeSend } from "../context";
import { spawnPaneInternal, type SpawnPaneConfig } from "./pane-spawn";
import { pickAccount } from "./accounts";
import { getAgentInstructions, listAgents, resolveSkillWhitelist, scanCatalog } from "./catalog";
import { deciderCredentials, mediaCredentials, type HarnessProvider } from "./harness-providers";
import { getEnhancedProviders } from "./providers";
import { getCliDecider } from "./cli-decider";
import { commandRuntime, disposeCommands } from "./command-runtime";
import { sendBrowserCmd, saveScreenshot, saveScreenshotElement, getNetworkLog, getConsoleLog, clearBrowserLogs, resolveBrowserPaneId } from "./browser";
import { refreshAllWorkspaces, writeContextFiles } from "./workspace";
import { PROVIDER_REGISTRY } from "./constants";
import { stopDaemon } from "./mcp-runtime";
import { copyGlobalSecretToFile } from "./access-vault-runtime";
import { accessGrantsForPane, accessVaultResult, getAccessVault, copyGlobalSecretToSsh, copyGlobalSecret, compareGlobalSecrets, checkGlobalGithubToken, checkGlobalGitLabToken, requestGlobalProtectedApi, downloadFileFromSsh, uploadFileToSsh, manageGlobalGitLabVariable, generateGlobalSshKey, readGlobalSecret, approvedByYolo, isYolo, yoloAgentForPane } from "./access-vault-runtime";
import type { ProtectedHttpInput } from "./protected-env-http";
import type { GitLabVarInput } from "./protected-gitlab-vars";
import { loginAwsSso } from "./ssm-tunnel";
import { createSsoProgress } from "./ssm-login-progress";
import type { AccessHostInput } from "../../../src/types/access-vault";

// CDP Client for native Chrome browser control
const { CDPClient } = require("../../packages/mcp/bridge/cdp-client.js");

export function writeMcpConfig(ctx: AppContext, info: McpServerInfo): void {
  // Delegate to refreshAllWorkspaces which handles all providers + all workspaces in one pass.
  const { app } = require("electron");
  const projectRoot = app.isPackaged ? process.resourcesPath : app.getAppPath();
  refreshAllWorkspaces(ctx, info, projectRoot);
}

function buildMcpBridge(ctx: AppContext) {
  const ssoProgress = createSsoProgress();
  const desktopApprovals = new Map<string, Promise<boolean>>();
  ctx.ptyManager.on("exit", (paneId: string) => desktopApprovals.delete(paneId));
  // Create CDP client for native Chrome browser control
  const cdpClient = new CDPClient({ log: console.log, debug: false });
  const commands = commandRuntime(ctx);
  const waker = getAgentWaker(ctx, getAgentsService(ctx), (channel, payload) => safeSend(ctx, channel, payload));

  return {
    approveNativeDesktop: async (paneId: string) => {
      const window = ctx.mainWindow;
      if (!ctx.ptyManager.hasPane(paneId) || !window || window.isDestroyed()) return false;
      let approval = desktopApprovals.get(paneId);
      if (!approval) {
        const config = ctx.paneConfigs.get(paneId);
        approval = dialog.showMessageBox(window, {
          type: "warning", title: "Controle de aplicativos do computador",
          message: "Permitir que este agente interaja com os aplicativos desta sessão do computador?",
          detail: `Agente: ${config?.label || config?.agent || paneId}\nO agente poderá ler a interface, clicar e digitar até ser encerrado.`,
          buttons: ["Cancelar", "Permitir até encerrar o agente"], defaultId: 0, cancelId: 0, noLink: true,
        }).then(result => result.response === 1 && !window.isDestroyed(), () => false);
        desktopApprovals.set(paneId, approval);
      }
      const allowed = await approval;
      if (!allowed && desktopApprovals.get(paneId) === approval) desktopApprovals.delete(paneId);
      return allowed && desktopApprovals.get(paneId) === approval && ctx.ptyManager.hasPane(paneId);
    },
    cdpClient,
    configurationCatalog: () => configurationCatalog(ctx.cliDetector.getAll(), getEnhancedProviders(ctx)),
    // Agente parado: aparece para os outros e abre quando um deles escreve.
    stoppedAgents: () => stoppedAgents(getAgentsService(ctx).list(), (paneId) => ctx.ptyManager.hasPane(paneId)),
    wakeAgent: (paneId: string) => waker.wake(paneId),
    // Meta da conversa: guardada pelo app, com lembretes. A pessoa encerra; o agente só prova que atingiu.
    goals: {
      get: (paneId: string) => getGoalService(ctx).get(paneId),
      set: (input: GoalInput) => getGoalService(ctx).set(input),
      report: (paneId: string, report: GoalReport) => getGoalService(ctx).report(paneId, report),
    },
    savedAgentsList: () => getAgentsService(ctx).list(),
    savedAgentSkillsList: () => scanAgentSkills(os.homedir(), defaultDataDir()),
    savedAgentCreate: (input: AgentCreateInput) => getAgentsService(ctx).create(input),
    savedAgentUpdate: (id: string, patch: AgentPatch) => getAgentsService(ctx).update(id, patch),
    teamLayoutGet: () => getTeamLayoutService(ctx).get(),
    teamLayoutMutate: (action: TeamAction) => getTeamLayoutService(ctx).mutate(action),
    configureAgentAccess: (request: Parameters<typeof configureAgentAccess>[1], trustedPaneId?: string) => configureAgentAccess({
      getAgent: (id) => getAgentsService(ctx).get(id),
      listHosts: async () => getAccessVault(ctx).list({ source: "agent", fullAccess: await isYolo(ctx, trustedPaneId) }),
      update: (id, patch) => getAgentsService(ctx).update(id, patch),
      approve: async (detail) => {
        // YOLO vale para o próprio agente; mudar as permissões de outro continua pedindo aprovação.
        if ((await yoloAgentForPane(ctx, trustedPaneId))?.id === request.agentId
          && await approvedByYolo(ctx, trustedPaneId, "configure_access", request.hostId ? { target: request.hostId } : {})) return true;
        if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return false;
        const result = await dialog.showMessageBox(ctx.mainWindow, { type: "warning", title: "Permitir acesso ao agente?", message: "Um agente pediu para alterar permissões.", detail, buttons: ["Cancelar", "Permitir"], defaultId: 0, cancelId: 0, noLink: true });
        return result.response === 1;
      },
    }, request),
    runCommand: commands.runCommand,
    approveCommand: commands.approveCommand,
    disposeCommands: () => disposeCommands(ctx),
    // C6.1: com callerPaneId, cada host diz se já foi concedido a este agente; os outros pedem aprovação ao conectar.
    accessHostList: (input?: { callerPaneId?: string }, trustedPaneId?: string) =>
      accessVaultResult(async () => {
        const fullAccess = await isYolo(ctx, trustedPaneId);
        const inventory = await getAccessVault(ctx).list({ source: "agent", fullAccess });
        if (fullAccess) return { ...inventory, yolo: true, hosts: inventory.hosts.map((host) => ({ ...host, grantedToYou: true })) };
        const granted = await accessGrantsForPane(ctx, input?.callerPaneId);
        return granted ? { ...inventory, hosts: inventory.hosts.map((host) => ({ ...host, grantedToYou: granted.includes(host.id) })) } : inventory;
      }),
    accessHostSave: (input: AccessHostInput, trustedPaneId?: string) => accessVaultResult(async () => ({ host: await getAccessVault(ctx).upsertHost(input, { source: "agent", fullAccess: await isYolo(ctx, trustedPaneId) }) })),
    accessSecretRead: (input: { name?: string; credentialId?: string }, trustedPaneId?: string) => accessVaultResult(() => readGlobalSecret(ctx, input, trustedPaneId)),
    accessSecretList: () => accessVaultResult(async () => {
      const names = ctx.configStore.getProtectedEnvironmentNames();
      if (names === null || ctx.configStore.getPublic().globalEnvProtected !== true) throw new Error("Protected environment unavailable");
      return { names: names.sort() };
    }),
    accessSecretCreate: (input: { name: string }) => accessVaultResult(() => createGlobalSecret(ctx, input.name)),
    accessSecretCopyLocal: (input: Parameters<typeof copyGlobalSecretToFile>[1], trustedPaneId?: string) =>
      accessVaultResult(() => copyGlobalSecretToFile(ctx, input, trustedPaneId)),
    accessSecretCopyEnv: (input: { hostId: string; name: string; remotePath: string; sudo?: boolean }, trustedPaneId?: string) => accessVaultResult(() => copyGlobalSecretToSsh(ctx, input, trustedPaneId)),
    accessSshDownload: (input: { hostId: string; remotePath: string; localPath: string; overwrite?: boolean; sudo?: boolean }, trustedPaneId?: string) => accessVaultResult(() => downloadFileFromSsh(ctx, input, trustedPaneId)),
    accessSshUpload: (input: { hostId: string; localPath: string; remotePath: string; overwrite?: boolean; sudo?: boolean }, trustedPaneId?: string) => accessVaultResult(() => uploadFileToSsh(ctx, input, trustedPaneId)),
    accessSecretCopyProtected: (input: { source: string; destination: string }, trustedPaneId?: string) => accessVaultResult(() => copyGlobalSecret(ctx, input, trustedPaneId)),
    accessSecretCompare: (input: { left: string; right: string }, trustedPaneId?: string) => accessVaultResult(() => compareGlobalSecrets(ctx, input, trustedPaneId)),
    accessSecretCheckGitlab: (input: { name: string; urlName: string }, trustedPaneId?: string) => accessVaultResult(() => checkGlobalGitLabToken(ctx, input, trustedPaneId)),
    accessSecretCheckGithub: (input: { name: string }, trustedPaneId?: string) => accessVaultResult(() => checkGlobalGithubToken(ctx, input, trustedPaneId)),
    accessSecretHttpGet: (input: ProtectedHttpInput, trustedPaneId?: string) => accessVaultResult(() => requestGlobalProtectedApi(ctx, input, trustedPaneId)),
    accessGitlabCiVar: (input: GitLabVarInput, trustedPaneId?: string) => accessVaultResult(() => manageGlobalGitLabVariable(ctx, input, trustedPaneId)),
    accessSshKeygen: (input: { name: string; comment?: string }, trustedPaneId?: string) => accessVaultResult(() => generateGlobalSshKey(ctx, input, trustedPaneId)),
    accessSshOpen: (input: { hostId: string; callerPaneId?: string; newSession?: boolean; requestId?: string }, trustedPaneId?: string) =>
      ssoProgress(JSON.stringify(["ssh", input.hostId, trustedPaneId ?? input.callerPaneId, !!input.newSession]), input.requestId, onLogin =>
        accessVaultResult(async () => getAccessVault(ctx).openSsh(input.hostId, { source: "agent", fullAccess: await isYolo(ctx, trustedPaneId), ownerPaneId: trustedPaneId ?? input.callerPaneId, trustedOwner: Boolean(trustedPaneId), forceNew: input.newSession, onLogin }))),
    accessSshTunnelOpen: (input: { hostId: string; callerPaneId?: string; direction: "local" | "remote"; listenPort: number; targetPort: number; requestId?: string }, trustedPaneId?: string) =>
      ssoProgress(JSON.stringify(["tunnel", input.hostId, trustedPaneId ?? input.callerPaneId, input.direction, input.listenPort, input.targetPort]), input.requestId, onLogin =>
        accessVaultResult(async () => getAccessVault(ctx).openSsh(input.hostId, { source: "agent", fullAccess: await isYolo(ctx, trustedPaneId), ownerPaneId: trustedPaneId ?? input.callerPaneId, trustedOwner: Boolean(trustedPaneId), onLogin, forward: { direction: input.direction, listenPort: input.listenPort, targetPort: input.targetPort } }))),
    accessAwsSsoLogin: (input: { profile: string; requestId?: string }) =>
      ssoProgress(JSON.stringify(["sso", input.profile]), input.requestId, notify => accessVaultResult(async () => {
        const login = loginAwsSso(input.profile);
        const timer = setTimeout(notify, 1000);
        try { await login; return {}; }
        finally { clearTimeout(timer); }
      }), false),
    spawnPaneFn: (req: SpawnPaneConfig) => spawnPaneInternal(ctx, req),
    // Conversa entre agentes: entra no turno em andamento, e cada um vê o que o outro faz.
    deliverToAgent: (paneId: string, text: string) => ctx.chat ? ctx.chat.deliverFromAgent(paneId, text) : ctx.ptyManager.deliver(paneId, text),
    agentActivity: (paneId: string) => ctx.chat?.activity(paneId),
    onPaneCreated: (info: { paneId: string; agent: string; cwd?: string; providerId?: string; model?: string; label?: string; taskType?: string; effort?: string; accountLabel?: string }) => {
      safeSend(ctx, "pane:added", info);
    },
    getAvailableClis: () =>
      new Set(
        Object.entries(ctx.cliDetector.getAll())
          .filter(([name, info]) => name !== "shell" && (info as { found?: boolean }).found)
          .map(([name]) => name),
      ),
    pickAccount,
    listAgents: () => listAgents(ctx.currentWorkspacePath),
    getAgentInstructions: (name: string) => getAgentInstructions(name, ctx.currentWorkspacePath),
    resolveSkills: resolveSkillWhitelist,
    scanCatalog: () => scanCatalog(ctx.currentWorkspacePath),
    getDeciderCredentials: (config: { providerId?: string | null }) =>
      deciderCredentials(getEnhancedProviders(ctx) as HarnessProvider[], config?.providerId),
    runCliDecider: (args: Parameters<ReturnType<typeof getCliDecider>["run"]>[0]) => getCliDecider(ctx).run(args),
    getMediaCredentials: () => mediaCredentials(getEnhancedProviders(ctx) as HarnessProvider[]),
    sendBrowserCmd: (paneId: string, cmd: Record<string, unknown>) => sendBrowserCmd(ctx, paneId, cmd),
    saveScreenshot: (paneId?: string, fullPage?: boolean) => saveScreenshot(ctx, paneId, fullPage),
    saveScreenshotElement: (selector: string, paneId?: string) => saveScreenshotElement(ctx, selector, paneId),
    getNetworkLog: (paneId?: string, urlFilter?: string, method?: string, status?: string, sinceMs?: number, limit?: number) =>
      getNetworkLog(ctx, paneId, urlFilter, method, status, sinceMs, limit),
    getConsoleLog: (paneId?: string, level?: string, sinceMs?: number, limit?: number) =>
      getConsoleLog(ctx, paneId, level, sinceMs, limit),
    clearBrowserLogs: () => clearBrowserLogs(ctx),
    resolveBrowserPaneId: (paneId?: string) => resolveBrowserPaneId(ctx, paneId, ctx.currentWorkspacePath),
    createBrowserPane: (url: string) => {
      return new Promise<{ ok: boolean; paneId: string; error?: string }>((resolve, reject) => {
        const workspacePath = ctx.currentWorkspacePath;
        const timer = setTimeout(() => reject(new Error("timeout creating browser pane")), 10000);
        const handler = (_evt: unknown, createdPaneId: string) => {
          clearTimeout(timer);
          ipcMain.off("codebrain:browser:pane-created", handler);
          ctx.browserPaneIds.add(createdPaneId);
          ctx.browserPaneWorkspace.set(createdPaneId, workspacePath);
          setTimeout(async () => {
            try {
              const navResult = await sendBrowserCmd(ctx, createdPaneId, { type: "navigate", url });
              resolve({ ...navResult, paneId: createdPaneId } as any);
            } catch (err) { resolve({ ok: false, error: String(err), paneId: createdPaneId }); }
          }, 1000);
        };
        ipcMain.on("codebrain:browser:pane-created", handler);
        safeSend(ctx, "codebrain:browser:create-pane", { url });
      });
    },
    getCurrentWorkspacePath: () => ctx.currentWorkspacePath,
    setCurrentWorkspacePath: (ws: string) => { ctx.currentWorkspacePath = ws; },
    memoryStore: ctx.memoryStore,
    providerStore: ctx.providerStore,
    providerRegistry: PROVIDER_REGISTRY,
    paneConfigs: ctx.paneConfigs,
    providerHealth: ctx.providerHealth,
    hooksManager: ctx.hooksManager,
    configStore: ctx.configStore, // For notification settings
    workspaceConfigStore: ctx.workspaceConfigStore, // For workspace access mode sandbox
    updateContextFiles: (wsPath: string) => writeContextFiles(ctx, wsPath),
    emitNotification: (data: { type: string; title: string; body?: string; level?: string; provider?: string }) => {
      try {
        const store = ctx.memoryStore;
        if (!store) return;
        store.createNotification(data);
      } catch {}
    },
    getGoogleKey: () => {
      try {
        const providers = ctx.providerStore?.listFull?.() || [];
        for (const p of providers) {
          if (p.id && p.id.startsWith("gemini-") && p.env?.GEMINI_API_KEY) return p.env.GEMINI_API_KEY;
          if ((p as any).compat === "gemini-compat" && p.env?.GEMINI_API_KEY) return p.env.GEMINI_API_KEY;
        }
        return null;
      } catch { return null; }
    },
    emitToRenderer: (channel: string, data: any) => { safeSend(ctx, channel, data); },
    roleMap: undefined as any, // Will be set by pane-handlers via bridge composition
  };
}

export async function startMcpServer(ctx: AppContext): Promise<void> {
  const { startMCPServer } = require("../../packages/mcp/server.js");

  // A daemon may have been started by VS Code/Claude while the desktop app
  // was closed. Stop that owner before opening the same MCP port and SQLite
  // store in the desktop process.
  await stopDaemon();
  const bridge = buildMcpBridge(ctx);

  // Store bridge reference on ctx so IPC handlers (e.g. register-recipe.ts)
  // can access handler methods. This gets ENRICHED once startMCPServer calls createMCPBridge.
  (ctx as any)._mcpBridge = bridge;

  // Callback: startMCPServer → createMCPBridge produces a NEW enriched object.
  // We must update ctx._mcpBridge to the enriched version so IPC handlers find cron, recipes, etc.
  // `_exposeBridge` é um canal de retorno instalado em runtime, fora do tipo
  // que buildMcpBridge declara.
  (bridge as any)._exposeBridge = (enriched: any) => {
    (ctx as any)._mcpBridge = enriched;
    console.log("[MCP] Enriched bridge stored on ctx._mcpBridge (cron, recipes, etc. available)");
  };

  // Wire clarify_broadcast hook → IPC to renderer
  // When a worker submits awaiting_clarification with suggestions, push to the UI.
  if (ctx.hooksManager) {
    ctx.hooksManager.on("clarify_broadcast", (payload: any) => {
      safeSend(ctx, "clarify:request", payload);
    });
  }

  // startMCPServer also starts the HTTP server asynchronously. We need mcpServerReady to
  // resolve once the server is listening so pane-spawn can get the port.
  // Use a deferred promise that resolves after the HTTP server starts.
  let resolveReady: (info: McpServerInfo) => void;
  let rejectReady: (err: any) => void;
  ctx.mcpServerReady = new Promise<McpServerInfo>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  console.log("[MCP] mcpServerReady deferred promise created");

  const tryStart = async () => {
    const info: McpServerInfo = await startMCPServer(ctx.ptyManager, bridge);
    ctx.mcpServerInfo = info;
    writeMcpConfig(ctx, info);
    console.log(`[MCP] Server started on port ${info.port}`);
    console.log(`[MCP] SSE: ${info.sseUrl}`);
    console.log(`[MCP] Streamable HTTP: ${info.streamableHttpUrl}`);
    notifyActivePanesMcpRestart(ctx, info);
    return info;
  };

  try {
    const info = await tryStart();
    resolveReady!(info);
  } catch (err) {
    console.error("[MCP] Failed to start server:", err);
    setTimeout(async () => {
      console.log("[MCP] Retrying server start...");
      try {
        const info = await tryStart();
        resolveReady!(info);
        console.log(`[MCP] Server started on retry`);
      } catch (err2) {
        console.error("[MCP] Retry also failed:", err2);
        rejectReady!(err2);
      }
    }, 2000);
  }
}

/**
 * Send a silent hint to all active PTY panes about the MCP server port.
 * This helps agents that lost MCP context (e.g. after server restart)
 * to re-initialize their MCP connection.
 *
 * Uses writeSilent() so the message doesn't appear in the terminal output.
 */
function notifyActivePanesMcpRestart(ctx: AppContext, info: McpServerInfo): void {
  try {
    const panes = ctx.ptyManager?.list?.() ?? [];
    if (panes.length === 0) return;

    const hint = `\n[MCP] Server restarted on port ${info.port}. If MCP tools are unavailable, re-initialize your MCP connection.\n`;
    for (const pane of panes) {
      const agent = ctx.paneConfigs.get(pane.paneId)?.agent ?? pane.agent;
      if (!agent || agent === "shell" || agent === "browser") continue;
      try {
        ctx.ptyManager.writeSilent(pane.paneId, hint);
      } catch {}
    }
    console.log(`[MCP] Notified ${panes.length} active panes about restart`);
  } catch (err) {
    console.warn("[MCP] Failed to notify panes about restart:", err);
  }
}
