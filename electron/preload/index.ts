/**
 * Preload script — exposes `window.codeBrainApp` to the renderer via contextBridge.
 * All IPC communication must go through these typed methods.
 */
import { contextBridge, ipcRenderer, webUtils } from "electron";

const PROVIDERS_UPDATED = "providers:updated";

// ── Monitor de desempenho (somente dev) ───────────────────────────────────
// Em dev, cada ipcRenderer.invoke tem a duração registrada e cada mensagem
// vinda do main é contada por canal. O overlay do renderer lê e esvazia esses buffers a
// cada segundo por `codeBrainApp.devPerf`. No app empacotado nada é trocado.
const DEV_PERF = !!process.env.ELECTRON_RENDERER_URL;
const DEV_PERF_MAX_CALLS = 1000;
const rawInvoke = ipcRenderer.invoke.bind(ipcRenderer);
const devIpcCalls: Array<{ channel: string; start: number; ms: number; ok: boolean }> = [];
/** Mensagens main → renderer por canal: quantidade, caracteres de texto e tempo nos handlers. */
const devIncoming = new Map<string, { count: number; chars: number; ms: number }>();

if (DEV_PERF) {
  (ipcRenderer as { invoke: typeof ipcRenderer.invoke }).invoke = (channel: string, ...args: unknown[]) => {
    const start = performance.now();
    const pending = rawInvoke(channel, ...args);
    const record = (ok: boolean) => {
      devIpcCalls.push({ channel, start, ms: performance.now() - start, ok });
      if (devIpcCalls.length > DEV_PERF_MAX_CALLS) devIpcCalls.shift();
    };
    pending.then(() => record(true), () => record(false));
    return pending;
  };

  // O Electron entrega cada mensagem do main chamando ipcRenderer.emit.
  const rawEmit = ipcRenderer.emit.bind(ipcRenderer);
  (ipcRenderer as { emit: typeof ipcRenderer.emit }).emit = (channel: string | symbol, ...args: unknown[]) => {
    const start = performance.now();
    try {
      return rawEmit(channel, ...args);
    } finally {
      const key = String(channel);
      const stat = devIncoming.get(key) ?? { count: 0, chars: 0, ms: 0 };
      stat.count++;
      stat.ms += performance.now() - start;
      for (const arg of args) if (typeof arg === "string") stat.chars += arg.length;
      devIncoming.set(key, stat);
    }
  };
}

// PTY output is high-frequency — use a shared listener + fanout to avoid
// registering N separate ipcRenderer.on handlers.
const ptyOutputCallbacks = new Set<(paneId: string, data: string, echo: boolean, replayId?: string) => void>();
let ptyOutputListenerInstalled = false;

function ensurePtyOutputListener(): void {
  if (ptyOutputListenerInstalled) return;
  ptyOutputListenerInstalled = true;
  ipcRenderer.on("pty:output", (_evt, paneId: string, data: string, echo: boolean, replayId?: string) => {
    for (const callback of ptyOutputCallbacks) {
      try { callback(paneId, data, echo || false, replayId); } catch {}
    }
  });
}

// ── Browser Control IPC Bridge ───────────────────────────────────────────────
// Bridges between Electron IPC (ipcRenderer <-> ipcMain) and DOM CustomEvents
// (window.dispatchEvent <-> window.addEventListener) so that:
//   Main process -> webContents.send("codebrain:browser:cmd") -> ipcRenderer.on
//     -> window.dispatchEvent(CustomEvent) -> BrowserPane picks up
//   BrowserPane -> window.dispatchEvent(CustomEvent "codebrain:browser:result")
//     -> window.addEventListener -> ipcRenderer.send -> ipcMain.on -> main resolves

function installBrowserCommandBridge(): void {
  // Main -> Renderer: forward IPC commands as DOM CustomEvents
  ipcRenderer.on("codebrain:browser:cmd", (_evt, detail: unknown) => {
    window.dispatchEvent(new CustomEvent("codebrain:browser:cmd", { detail }));
  });

  // Renderer -> Main: forward DOM CustomEvent results as IPC messages
  window.addEventListener("codebrain:browser:result", ((e: CustomEvent) => {
    ipcRenderer.send("codebrain:browser:result", e.detail);
  }) as EventListener);

  // Main -> Renderer: forward network entries as DOM events (for BrowserPane store)
  ipcRenderer.on("codebrain:browser:network-entry", (_evt, entry: unknown) => {
    window.dispatchEvent(new CustomEvent("codebrain:browser:network-entry", { detail: entry }));
  });

  // Main -> Renderer: create a new browser pane (from MCP browser_open tool)
  ipcRenderer.on("codebrain:browser:create-pane", (_evt, detail: unknown) => {
    window.dispatchEvent(new CustomEvent("codebrain:browser:create-pane", { detail }));
  });

  // Renderer -> Main: register browser pane ID so MCP can find it
  // Exposed as window.codeBrainApp.browser.registerPane(paneId)
}

// Install the bridge immediately — it must be ready before any BrowserPane mounts
installBrowserCommandBridge();

contextBridge.exposeInMainWorld("codeBrainApp", {
  app: {
    version: () => ipcRenderer.invoke("app:version"),
    copyToClipboard: (text: string) => ipcRenderer.invoke("app:copy-to-clipboard", text),
    readFromClipboard: (): Promise<string> => ipcRenderer.invoke("app:read-from-clipboard"),
    onReloadShortcut: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on("app:reload-shortcut", handler);
      return () => ipcRenderer.off("app:reload-shortcut", handler);
    },
    reloadShell: () => ipcRenderer.invoke("app:reload-shell"),
    setZoomFactor: (factor: number) => ipcRenderer.invoke("app:set-zoom", factor),
    setWindowTheme: (theme: "dark" | "light") => ipcRenderer.invoke("app:set-window-theme", theme),
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke("app:open-external", url),
  },

  // Idioma da interface (C3): o renderer avisa o main para os textos dele saírem no mesmo idioma.
  i18n: {
    setLocale: (code: string): Promise<string> => ipcRenderer.invoke("i18n:setLocale", code),
    getLocale: (): Promise<{ locale: string; available: string[] }> => ipcRenderer.invoke("i18n:getLocale"),
  },

  auth: {
    status: () => ipcRenderer.invoke("auth:status"),
    profile: () => ipcRenderer.invoke("auth:profile"),
    logout: () => ipcRenderer.invoke("auth:logout"),
    openLogin: () => ipcRenderer.invoke("auth:open-login"),
    openSignup: () => ipcRenderer.invoke("auth:open-signup"),
    openTerms: () => ipcRenderer.invoke("auth:open-terms"),
    openPrivacy: () => ipcRenderer.invoke("auth:open-privacy"),
    openBilling: () => ipcRenderer.invoke("auth:open-billing"),
    onAuthSuccess: (callback: (data: { email: string }) => void) => {
      const handler = (_evt: unknown, data: { email: string }) => callback(data);
      ipcRenderer.on("auth:success", handler);
      return () => ipcRenderer.off("auth:success", handler);
    },
    onAuthState: (callback: (state: unknown) => void) => {
      const handler = (_evt: unknown, state: unknown) => callback(state);
      ipcRenderer.on("auth:state", handler);
      return () => ipcRenderer.off("auth:state", handler);
    },
    onAuthenticating: (callback: (data: { email: string }) => void) => {
      const handler = (_evt: unknown, data: { email: string }) => callback(data);
      ipcRenderer.on("auth:authenticating", handler);
      return () => ipcRenderer.off("auth:authenticating", handler);
    },
  },

  workspaces: {
    recent: () => ipcRenderer.invoke("workspaces:recent"),
    touch: (path: string) => ipcRenderer.invoke("workspaces:touch", path),
    remove: (path: string) => ipcRenderer.invoke("workspaces:remove", path),
  },

  pty: {
    spawn: (config: unknown) => ipcRenderer.invoke("pty:spawn", config),
    write: (paneId: string, data: string) => ipcRenderer.invoke("pty:write", paneId, data),
    read: (paneId: string, lastN?: number) => ipcRenderer.invoke("pty:read", paneId, lastN),
    readRaw: (paneId: string, lastN?: number) => ipcRenderer.invoke("pty:readRaw", paneId, lastN),
    readRawText: (paneId: string) => ipcRenderer.invoke("pty:readRawText", paneId),
    replaySshOutput: (paneId: string, requestId: string) => ipcRenderer.invoke("pty:replaySshOutput", paneId, requestId),
    kill: (paneId: string) => ipcRenderer.invoke("pty:kill", paneId),
    hibernate: (paneId: string) => ipcRenderer.invoke("pty:hibernate", paneId),
    wake: (paneId: string) => ipcRenderer.invoke("pty:wake", paneId),
    detach: (paneId: string) => ipcRenderer.invoke("pty:detach", paneId),
    list: () => ipcRenderer.invoke("pty:list"),
    resize: (paneId: string, cols: number, rows: number) => ipcRenderer.invoke("pty:resize", paneId, cols, rows),
    getRole: (paneId: string) => ipcRenderer.invoke("pane:getRole", paneId),
    onOutput: (callback: (paneId: string, data: string, echo?: boolean, replayId?: string) => void, expectedReplayId?: string) => {
      ensurePtyOutputListener();
      const listener: typeof callback = (paneId, data, echo, replayId) => {
        if (!replayId || replayId === expectedReplayId) callback(paneId, data, echo, replayId);
      };
      ptyOutputCallbacks.add(listener);
      return () => { ptyOutputCallbacks.delete(listener); };
    },
    onExit: (callback: (paneId: string, exitCode: number) => void) => {
      const handler = (_evt: unknown, paneId: string, exitCode: number) => callback(paneId, exitCode);
      ipcRenderer.on("pty:exit", handler);
      return () => ipcRenderer.off("pty:exit", handler);
    },
    onPaneAdded: (callback: (info: unknown) => void) => {
      const handler = (_evt: unknown, info: unknown) => callback(info);
      ipcRenderer.on("pane:added", handler);
      return () => ipcRenderer.off("pane:added", handler);
    },
    onPaneRemoved: (callback: (info: { paneId: string }) => void) => {
      const handler = (_evt: unknown, info: { paneId: string }) => callback(info);
      ipcRenderer.on("pane:removed", handler);
      return () => ipcRenderer.off("pane:removed", handler);
    },
    onPaneReattached: (callback: (paneId: string) => void) => {
      const handler = (_evt: unknown, paneId: string) => callback(paneId);
      ipcRenderer.on("pane:reattached", handler);
      return () => ipcRenderer.off("pane:reattached", handler);
    },
    onPaneSession: (callback: (info: unknown) => void) => {
      const handler = (_evt: unknown, info: unknown) => callback(info);
      ipcRenderer.on("pane:session", handler);
      return () => ipcRenderer.off("pane:session", handler);
    },
  },

  pane: {
    onMeta: (callback: (meta: unknown) => void) => {
      const handler = (_evt: unknown, meta: unknown) => callback(meta);
      ipcRenderer.on("pane:meta", handler);
      return () => ipcRenderer.off("pane:meta", handler);
    },
  },

  harness: {
    getTable: () => ipcRenderer.invoke("harness:getTable"),
    saveTable: (table: unknown) => ipcRenderer.invoke("harness:saveTable", table),
    receipts: (args: unknown) => ipcRenderer.invoke("harness:receipts", args),
    deciderProviders: () => ipcRenderer.invoke("harness:deciderProviders"),
    testDecider: (args: unknown) => ipcRenderer.invoke("harness:testDecider", args),
  },

  findings: {
    list: (args: unknown) => ipcRenderer.invoke("findings:list", args),
    update: (args: unknown) => ipcRenderer.invoke("findings:update", args),
    stats: (args: unknown) => ipcRenderer.invoke("findings:stats", args),
  },

  agentCatalog: {
    scan: (args?: unknown) => ipcRenderer.invoke("agentCatalog:scan", args),
    setMeta: (args: unknown) => ipcRenderer.invoke("agentCatalog:setMeta", args),
    copyTo: (args: unknown) => ipcRenderer.invoke("agentCatalog:copyTo", args),
  },

  accounts: {
    list: () => ipcRenderer.invoke("accounts:list"),
    add: (args: unknown) => ipcRenderer.invoke("accounts:add", args),
    remove: (args: unknown) => ipcRenderer.invoke("accounts:remove", args),
    lock: (args: unknown) => ipcRenderer.invoke("accounts:lock", args),
    login: (args: unknown) => ipcRenderer.invoke("accounts:login", args),
  },

  media: {
    providers: () => ipcRenderer.invoke("media:providers"),
    list: (args: unknown) => ipcRenderer.invoke("media:list", args),
    generate: (args: unknown) => ipcRenderer.invoke("media:generate", args),
  },

  gitDigest: {
    getConfig: () => ipcRenderer.invoke("gitDigest:getConfig"),
    saveSettings: (args: unknown) => ipcRenderer.invoke("gitDigest:saveSettings", args),
    upsertConnection: (args: unknown) => ipcRenderer.invoke("gitDigest:upsertConnection", args),
    removeConnection: (args: { id: string }) => ipcRenderer.invoke("gitDigest:removeConnection", args),
    testConnection: (args: { id: string }) => ipcRenderer.invoke("gitDigest:testConnection", args),
    list: () => ipcRenderer.invoke("gitDigest:list"),
    get: (args: { date: string }) => ipcRenderer.invoke("gitDigest:get", args),
    generate: (args?: { date?: string }) => ipcRenderer.invoke("gitDigest:generate", args ?? {}),
    providers: () => ipcRenderer.invoke("gitDigest:providers"),
    onUpdated: (callback: (date: string) => void) => {
      const handler = (_evt: unknown, date: string) => callback(date);
      ipcRenderer.on("gitDigest:updated", handler);
      return () => ipcRenderer.off("gitDigest:updated", handler);
    },
  },

  // "Abrir projeto" (AUTO.md): recentes + repositórios git detectados, só leitura.
  projects: {
    detect: (args?: { refresh?: boolean }) => ipcRenderer.invoke("projects:detect", args),
  },

  // Agentes persistentes (C2): criar, editar, duplicar, excluir com desfazer.
  mcpSettings: { run: (request: import("../../src/types/mcp-settings").McpRequest) => ipcRenderer.invoke("mcp-settings:run", request) },
  gitBranches: { run: (request: import("../../src/types/git-branches").BranchRequest) => ipcRenderer.invoke("git-branches:run", request) },
  localImports: {
    scan: (folder?: string | null) => ipcRenderer.invoke("local-imports:scan", folder),
    apply: (ids: string[], folder?: string | null) => ipcRenderer.invoke("local-imports:apply", ids, folder),
  },
  teams: {
    get: () => ipcRenderer.invoke("teams:get"),
    export: (args: { sectionId: string }) => ipcRenderer.invoke("teams:export", args),
    import: (args: { text: string; workspacePath: string }) => ipcRenderer.invoke("teams:import", args),
    copy: (args: { sectionId: string; workspacePath: string }) => ipcRenderer.invoke("teams:copy", args),
    mutate: (action: unknown) => ipcRenderer.invoke("teams:mutate", action),
    onChanged: (callback: (layout: unknown) => void) => {
      const handler = (_event: unknown, layout: unknown) => callback(layout);
      ipcRenderer.on("teams:changed", handler);
      return () => ipcRenderer.off("teams:changed", handler);
    },
  },
  agents: {
    list: () => ipcRenderer.invoke("agents:list"),
    get: (args: { id: string }) => ipcRenderer.invoke("agents:get", args),
    create: (input: Record<string, unknown>) => ipcRenderer.invoke("agents:create", input),
    update: (args: { id: string; patch: Record<string, unknown> }) => ipcRenderer.invoke("agents:update", args),
    setYolo: (args: { id: string; enabled: boolean }) => ipcRenderer.invoke("agents:setYolo", args),
    duplicate: (args: { id: string }) => ipcRenderer.invoke("agents:duplicate", args),
    remove: (args: { id: string }) => ipcRenderer.invoke("agents:remove", args),
    restore: (args: { id: string }) => ipcRenderer.invoke("agents:restore", args),
    listTrash: () => ipcRenderer.invoke("agents:listTrash"),
    purge: (args: { ids?: string[] }) => ipcRenderer.invoke("agents:purge", args),
    renameConversation: (args: { agentId: string; paneId: string; title: string }) => ipcRenderer.invoke("agents:renameConversation", args),
    removeConversation: (args: { agentId: string; paneId: string }) => ipcRenderer.invoke("agents:removeConversation", args),
    restoreConversation: (args: { agentId: string; paneId: string }) => ipcRenderer.invoke("agents:restoreConversation", args),
    attachPane: (args: { agentId: string; paneId: string }) => ipcRenderer.invoke("agents:attachPane", args),
    conversationSession: (args: { agentId: string; paneId: string }) => ipcRenderer.invoke("agents:conversationSession", args),
    detachPane: (args: { paneId: string }) => ipcRenderer.invoke("agents:detachPane", args),
    skills: () => ipcRenderer.invoke("agents:skills"),
    pickFolder: (args?: { title?: string }) => ipcRenderer.invoke("agents:pickFolder", args),
    onWake: (callback: (request: { requestId: string; agentId: string; paneId?: string }) => void) => {
      const handler = (_evt: unknown, request: { requestId: string; agentId: string; paneId?: string }) => callback(request);
      ipcRenderer.on("agents:wake", handler);
      return () => ipcRenderer.off("agents:wake", handler);
    },
    woken: (args: { requestId: string; ok: boolean; paneId?: string; error?: string }) => ipcRenderer.send("agents:woken", args),
    onChanged: (callback: (agents: unknown[]) => void) => {
      const handler = (_evt: unknown, agents: unknown[]) => callback(agents);
      ipcRenderer.on("agents:changed", handler);
      return () => ipcRenderer.off("agents:changed", handler);
    },
  },
  usage: {
    report: (args: { days: number | null }) => ipcRenderer.invoke("usage:report", args),
    heat: () => ipcRenderer.invoke("usage:heat"),
  },
  chat: {
    listImportedHistory: () => ipcRenderer.invoke("chat:imported-list"),
    readImportedHistory: (args: { id: string }) => ipcRenderer.invoke("chat:imported-read", args),
    chooseClaudeHistory: (args: { provider: "claude" | "openclaude" | "codex" }) => ipcRenderer.invoke("chat:imported-choose", args),
    history: (args: { paneId: string; limit?: number; liveOnly?: boolean }) => ipcRenderer.invoke("chat:history", args),
    send: (args: { paneId: string; text: string; replyTo?: string }) => ipcRenderer.invoke("chat:send", args),
    attachmentPreview: (args: { paneId: string; path: string }) => ipcRenderer.invoke("chat:attachmentPreview", args),
    attachmentAction: (args: { paneId: string; path: string; action: "open" | "reveal" }) => ipcRenderer.invoke("chat:attachmentAction", args),
    openFileLink: (args: { paneId: string; path: string; line?: number }) => ipcRenderer.invoke("chat:openFileLink", args),
    cancelQueued: (args: { paneId: string; id: string }) => ipcRenderer.invoke("chat:cancelQueued", args),
    sendQueuedNow: (args: { paneId: string; id: string; action: "steer" | "interrupt" }) => ipcRenderer.invoke("chat:sendQueuedNow", args),
    interrupt: (args: { paneId: string }) => ipcRenderer.invoke("chat:interrupt", args),
    loginAction: (args: { paneId: string; action: unknown }) => ipcRenderer.invoke("chat:loginAction", args),
    promptAction: (args: { paneId: string; action: unknown }) => ipcRenderer.invoke("chat:promptAction", args),
    requestRuntimeChange: (args: { paneId: string; agent: string; providerId: string; model: string }) => ipcRenderer.invoke("chat:request-runtime-change", args),
    respondApproval: (args: { paneId: string; id: string; optionId: string }) => ipcRenderer.invoke("chat:respondApproval", args),
    retryProtocol: (args: { paneId: string }) => ipcRenderer.invoke("chat:retryProtocol", args),
    startLogin: (args: { agent: string }) => ipcRenderer.invoke("chat:startLogin", args),
    loginSessionAction: (args: { id: string; action: unknown }) => ipcRenderer.invoke("chat:loginSessionAction", args),
    stopLogin: (args: { id: string }) => ipcRenderer.invoke("chat:stopLogin", args),
    onLoginSession: (callback: (session: unknown) => void) => {
      const handler = (_evt: unknown, session: unknown) => callback(session);
      ipcRenderer.on("chat:loginSession", handler);
      return () => ipcRenderer.off("chat:loginSession", handler);
    },
    loginStatus: () => ipcRenderer.invoke("chat:loginStatus"),
    onLoginStatus: (callback: (statuses: unknown) => void) => {
      const handler = (_evt: unknown, statuses: unknown) => callback(statuses);
      ipcRenderer.on("chat:loginStatus", handler);
      return () => ipcRenderer.off("chat:loginStatus", handler);
    },
    openWindow: (args: { paneId: string }) => ipcRenderer.invoke("chat:openWindow", args),
    windowInfo: (args: { paneId: string }) => ipcRenderer.invoke("chat:windowInfo", args),
    state: (args: { paneId: string }) => ipcRenderer.invoke("chat:state", args),
    states: () => ipcRenderer.invoke("chat:states"),
    onUpdated: (callback: (paneId: string, liveOnly?: boolean) => void) => {
      const handler = (_evt: unknown, paneId: string, liveOnly?: boolean) => callback(paneId, liveOnly);
      ipcRenderer.on("chat:updated", handler);
      return () => ipcRenderer.off("chat:updated", handler);
    },
    onState: (callback: (state: unknown) => void) => {
      const handler = (_evt: unknown, state: unknown) => callback(state);
      ipcRenderer.on("chat:state", handler);
      return () => ipcRenderer.off("chat:state", handler);
    },
    onLoginRequired: (callback: (login: unknown) => void) => {
      const handler = (_evt: unknown, login: unknown) => callback(login);
      ipcRenderer.on("chat:loginRequired", handler);
      return () => ipcRenderer.off("chat:loginRequired", handler);
    },
  },
  goals: {
    list: () => ipcRenderer.invoke("goals:list"),
    set: (input: { paneId: string; text: string; intervalMinutes: number }) => ipcRenderer.invoke("goals:set", input),
    pause: (args: { paneId: string }) => ipcRenderer.invoke("goals:pause", args),
    resume: (args: { paneId: string }) => ipcRenderer.invoke("goals:resume", args),
    clear: (args: { paneId: string }) => ipcRenderer.invoke("goals:clear", args),
    onChanged: (callback: (goals: unknown[]) => void) => {
      const handler = (_evt: unknown, goals: unknown[]) => callback(goals);
      ipcRenderer.on("goals:changed", handler);
      return () => ipcRenderer.off("goals:changed", handler);
    },
  },
  conversation: {
    list: (args: { paneId: string; workspace?: string; limit?: number }) => ipcRenderer.invoke("conversation:list", args),
    send: (args: { toPane: string; content: string; workspace?: string; parentId?: string }) => ipcRenderer.invoke("conversation:send", args),
    onUpdated: (callback: (paneId: string) => void) => {
      const handler = (_evt: unknown, paneId: string) => callback(paneId);
      ipcRenderer.on("conversation:updated", handler);
      return () => ipcRenderer.off("conversation:updated", handler);
    },
  },

  operations: {
    snapshot: (args?: { workspace?: string; limit?: number }) => ipcRenderer.invoke("operations:snapshot", args ?? {}),
    archive: (args: { workspace: string; missionId: string; confirmedActive?: boolean }) => ipcRenderer.invoke("operations:archive", args),
    onUpdated: (callback: (info: { workspace?: string; at: number }) => void) => {
      const handler = (_evt: unknown, info: { workspace?: string; at: number }) => callback(info);
      ipcRenderer.on("operations:updated", handler);
      return () => ipcRenderer.off("operations:updated", handler);
    },
  },


  access: {
    detect: (args?: { fresh?: boolean }) => ipcRenderer.invoke("access:detect", args),
    test: (args: { id: string; connect?: boolean }) => ipcRenderer.invoke("access:test", args),
    approvals: () => ipcRenderer.invoke("access:approvals"),
    respondApproval: (args: { id: string; decision: "once" | "always" | "deny" }) => ipcRenderer.invoke("access:approval-respond", args),
    audit: (args?: { hostId?: string; agentId?: string; limit?: number }) => ipcRenderer.invoke("access:audit", args),
    onApproval: (cb: (request: unknown) => void) => {
      const handler = (_evt: unknown, request: unknown) => cb(request);
      ipcRenderer.on("access:approval", handler);
      return () => ipcRenderer.off("access:approval", handler);
    },
  },

  accessVault: {
    status: () => ipcRenderer.invoke("accessVault:status"),
    list: () => ipcRenderer.invoke("accessVault:list"),
    saveCredential: (input: unknown) => ipcRenderer.invoke("accessVault:saveCredential", input),
    deleteCredential: (input: { id: string; confirmed: true }) => ipcRenderer.invoke("accessVault:deleteCredential", input),
    saveHost: (input: unknown) => ipcRenderer.invoke("accessVault:saveHost", input),
    deleteHost: (input: { id: string; confirmed: true }) => ipcRenderer.invoke("accessVault:deleteHost", input),
    openSsh: (input: { hostId: string }) => ipcRenderer.invoke("accessVault:openSsh", input),
    loginSso: (input: { profile: string }) => ipcRenderer.invoke("accessVault:loginSso", input),
    importSsmLauncher: (input: { contents: string }) => ipcRenderer.invoke("accessVault:importSsmLauncher", input),
  },

  workspace: {
    open: () => ipcRenderer.invoke("workspace:open"),
    set: (dir: string) => ipcRenderer.invoke("workspace:set", dir),
    save: (config: unknown) => ipcRenderer.invoke("workspace:save", config),
    preparationStatus: (workspace: string) => ipcRenderer.invoke("workspace:preparation-status", workspace),
    prepare: (args: { workspace: string; createCommit?: boolean }) => ipcRenderer.invoke("workspace:prepare", args),
    scan: (path: string) => ipcRenderer.invoke("workspace:scan", path),
    detect: (dir?: string) => ipcRenderer.invoke("workspace:detect", dir),
  },

  session: {
    resumeHarnesses: () => ipcRenderer.invoke("session:resumeHarnesses"),
    load: (workspacePath: string) => ipcRenderer.invoke("session:load", workspacePath),
    loadAll: (workspacePath: string) => ipcRenderer.invoke("session:loadAll", workspacePath),
    clear: (workspacePath: string) => ipcRenderer.invoke("session:clear", workspacePath),
    deleteOne: (workspacePath: string, sessionId: string) =>
      ipcRenderer.invoke("session:deleteOne", workspacePath, sessionId),
    saveSnapshot: (workspacePath: string) => ipcRenderer.invoke("session:saveSnapshot", workspacePath),
    loadSnapshot: (workspacePath: string) => ipcRenderer.invoke("session:loadSnapshot", workspacePath),
    export: (opts: { paneId?: string; format: "markdown" | "json"; includeAll?: boolean }) =>
      ipcRenderer.invoke("session:export", opts),
  },

  claude: {
    summary: (sessionId: string) => ipcRenderer.invoke("claude:summary", sessionId),
    sessions: (workspacePath: string) => ipcRenderer.invoke("claude:sessions", workspacePath),
  },

  files: {
    list: (workspacePath: string, subPath?: string) =>
      ipcRenderer.invoke("files:list", workspacePath, subPath ?? ""),
    read: (workspacePath: string, relPath: string) =>
      ipcRenderer.invoke("files:read", workspacePath, relPath),
    write: (workspacePath: string, relPath: string, content: string) =>
      ipcRenderer.invoke("files:write", workspacePath, relPath, content),
    pathForFile: (file: File) => webUtils.getPathForFile(file),
    saveDropped: (name: string, bytes: ArrayBuffer) =>
      ipcRenderer.invoke("files:saveDropped", name, bytes),
  },

  customAcp: {
    list: () => ipcRenderer.invoke("customAcp:list"),
    models: (id: string, paneId?: string) => ipcRenderer.invoke("customAcp:models", { id, paneId }),
    save: (draft: unknown) => ipcRenderer.invoke("customAcp:save", draft),
    delete: (id: string) => ipcRenderer.invoke("customAcp:delete", id),
  },
  providers: {
    list: () => ipcRenderer.invoke("providers:list"),
    templates: () => ipcRenderer.invoke("providers:templates"),
    save: (provider: unknown) => ipcRenderer.invoke("providers:save", provider),
    delete: (id: string) => ipcRenderer.invoke("providers:delete", id),
    testToken: (args: unknown) => ipcRenderer.invoke("providers:testToken", args),
    listModels: (args: unknown) => ipcRenderer.invoke("providers:listModels", args),
    listOpenRouterModels: () => ipcRenderer.invoke("providers:listOpenRouterModels"),
    listClaudeOAuthModels: () => ipcRenderer.invoke("providers:listClaudeOAuthModels"),
    syncModels: (args?: { providerIds?: string[]; force?: boolean; resetManual?: boolean }) => ipcRenderer.invoke("providers:syncModels", args),
    healthCheck: (args: unknown) => ipcRenderer.invoke("providers:healthCheck", args),
    onUpdated: (callback: (providers: unknown[]) => void) => {
      const handler = (_evt: unknown, providers: unknown[]) => callback(providers);
      ipcRenderer.on(PROVIDERS_UPDATED, handler);
      return () => ipcRenderer.off(PROVIDERS_UPDATED, handler);
    },
  },

  diagnostics: {
    snapshot: () => ipcRenderer.invoke("diagnostics:snapshot"),
    perfSnap: () => ipcRenderer.invoke("diagnostics:perfSnap"),
  },

  tokens: {
    byPane: (args: { paneId: string }) => ipcRenderer.invoke("tokens:byPane", args),
    byMission: (args: { missionId?: string; paneIds: string[] }) => ipcRenderer.invoke("tokens:byMission", args),
    byWorkspace: (args: { workspacePath: string; sinceMs?: number }) => ipcRenderer.invoke("tokens:byWorkspace", args),
  },

  mcp: {
    status: () => ipcRenderer.invoke("mcp:status"),
  },

  audio: {
    getConfig: () => ipcRenderer.invoke("audio:getConfig"),
    saveConfig: (patch: unknown) => ipcRenderer.invoke("audio:saveConfig", patch),
    transcribe: (args: unknown) => ipcRenderer.invoke("audio:transcribe", args),
    hardwareInfo: () => ipcRenderer.invoke("audio:hardwareInfo"),
    installWhisper: (args: unknown) => ipcRenderer.invoke("audio:installWhisper", args),
    onInstallProgress: (cb: (line: string) => void) => {
      const handler = (_e: unknown, line: string) => cb(line);
      ipcRenderer.on("audio:installProgress", handler);
      return () => ipcRenderer.removeListener("audio:installProgress", handler);
    },
  },

  workspaceConfig: {
    get: (wsPath: string) => ipcRenderer.invoke("workspaceConfig:get", wsPath),
    set: (wsPath: string, cfg: unknown) => ipcRenderer.invoke("workspaceConfig:set", wsPath, cfg),
  },

  appConfig: {
    get: () => ipcRenderer.invoke("appConfig:get"),
    set: (patch: unknown) => ipcRenderer.invoke("appConfig:set", patch),
    onEnvironmentChanged: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on("appConfig:environmentChanged", handler);
      return () => ipcRenderer.removeListener("appConfig:environmentChanged", handler);
    },
  },

  shells: {
    list: () => ipcRenderer.invoke("shells:list"),
  },

  skill: {
    status: () => ipcRenderer.invoke("skill:status"),
    list: () => ipcRenderer.invoke("skill:list"),
    openFolder: () => ipcRenderer.invoke("skill:openFolder"),
    install: () => ipcRenderer.invoke("skill:installCodebrain"),
    uninstall: () => ipcRenderer.invoke("skill:uninstallCodebrain"),
    listInstalled: (args?: { type?: string }) => ipcRenderer.invoke("skill:listInstalled", args),
    get: (args: { id: string }) => ipcRenderer.invoke("skill:get", args),
    installFromRegistry: (args: { id: string; targets?: Array<"codebrain" | "claude" | "agents"> }) => ipcRenderer.invoke("skill:installFromRegistry", args),
    uninstallSkill: (args: { id: string }) => ipcRenderer.invoke("skill:uninstall", args),
    sync: (args: { direction: "pull" | "push" }) => ipcRenderer.invoke("skill:sync", args),
    registryIndex: (args?: { query?: string; refresh?: boolean }) => ipcRenderer.invoke("skill:registryIndex", args),
    details: (args: { id: string }) => ipcRenderer.invoke("skill:details", args),
    claudeConfigStatus: () => ipcRenderer.invoke("skill:claudeConfigStatus"),
    installClaudeConfig: () => ipcRenderer.invoke("skill:installClaudeConfig"),
    uninstallClaudeConfig: () => ipcRenderer.invoke("skill:uninstallClaudeConfig"),
    openClaudeConfigFolder: () => ipcRenderer.invoke("skill:openClaudeConfigFolder"),
  },

  recipe: {
    enrichCatalog: (args?: { model?: string; force?: boolean }) =>
      ipcRenderer.invoke("recipe:enrich-catalog", args),
    propose: (args?: { model?: string; agents?: string[]; skills?: string[]; llms?: string[] }) =>
      ipcRenderer.invoke("recipe:propose", args),
    getCatalog: () => ipcRenderer.invoke("recipe:get-catalog"),
    save: (args: { recipe: any }) => ipcRenderer.invoke("recipe:save", args),
    list: () => ipcRenderer.invoke("recipe:list"),
    delete: (args: { name: string }) => ipcRenderer.invoke("recipe:delete", args),
    ingredients: () => ipcRenderer.invoke("recipe:ingredients"),
  },

  cron: {
    create: (args: { name: string; schedule: string; task_prompt: string; agent?: string; model?: string; label?: string; workspace?: string }) =>
      ipcRenderer.invoke("cron:create", args),
    list: (args?: { workspace?: string; status?: string }) =>
      ipcRenderer.invoke("cron:list", args),
    delete: (args: { id: string }) =>
      ipcRenderer.invoke("cron:delete", args),
    update: (args: { id: string; name?: string; schedule?: string; status?: string; task_prompt?: string; agent?: string; model?: string; label?: string }) =>
      ipcRenderer.invoke("cron:update", args),
  },

  cli: {
    detect: () => ipcRenderer.invoke("cli:detect"),
    redetect: () => ipcRenderer.invoke("cli:redetect"),
    install: () => ipcRenderer.invoke("cli:install"),
    installCli: (cli: string, options?: { elevated?: boolean }) => ipcRenderer.invoke("cli:install-cli", cli, options),
    installTool: (tool: "gh" | "glab" | "gcloud" | "aws", options?: { elevated?: boolean }) => ipcRenderer.invoke("cli:install-tool", tool, options),
    registry: () => ipcRenderer.invoke("cli:registry"),
    ping9Router: (baseUrl?: string) => ipcRenderer.invoke("cli:ping-9router", baseUrl),
  },

  remoteBridge: {
    start: (args?: { port?: number }) => ipcRenderer.invoke("remote-bridge:start", args),
    stop: () => ipcRenderer.invoke("remote-bridge:stop"),
    status: () => ipcRenderer.invoke("remote-bridge:status"),
    pairCode: () => ipcRenderer.invoke("remote-bridge:pairCode"),
    revokeTokens: () => ipcRenderer.invoke("remote-bridge:revokeTokens"),
  },

  discord: {
    updatePresence: (args: { details: string; state?: string }) =>
      ipcRenderer.invoke("discord:updatePresence", args),
    status: () => ipcRenderer.invoke("discord:status"),
    setClientId: (clientId: string) => ipcRenderer.invoke("discord:setClientId", clientId),
  },

  office: {
    onMessage: (callback: (event: { id: string; from: string; to: string; type: string; timestamp: number }) => void) => {
      const handler = (_evt: unknown, event: { id: string; from: string; to: string; type: string; timestamp: number }) => callback(event);
      ipcRenderer.on("office:message", handler);
      return () => ipcRenderer.off("office:message", handler);
    },
  },

  tasks: {
    start: (args: import("../../src/types/local-task").StartLocalTask) => ipcRenderer.invoke("tasks:start", args),
    list: (opts: { workspace: string; mission_id?: string }) => ipcRenderer.invoke("tasks:list", opts),
    clear: (args: { workspace: string; scope: "done" | "all"; ids: string[] }) => ipcRenderer.invoke("tasks:clear", args),
    onUpdated: (cb: (state: { workspace?: string | null; at: number }) => void) => {
      const handler = (_evt: unknown, state: { workspace?: string | null; at: number }) => cb(state);
      ipcRenderer.on("tasks:updated", handler);
      return () => ipcRenderer.off("tasks:updated", handler);
    },
  },

  squads: {
    list: () => ipcRenderer.invoke("squads:list"),
    save: (squad: unknown) => ipcRenderer.invoke("squads:save", squad),
    delete: (id: string) => ipcRenderer.invoke("squads:delete", id),
    onUpdated: (cb: (squads: unknown[]) => void) => {
      const handler = (_evt: unknown, squads: unknown[]) => cb(squads);
      ipcRenderer.on("squads:updated", handler);
      return () => ipcRenderer.off("squads:updated", handler);
    },
  },

  browser: {
    // Navigation
    navigate: (url: string, paneId?: string) => ipcRenderer.invoke("browser:navigate", url, paneId),
    open: (url: string) => ipcRenderer.invoke("browser:open", url),
    back: (paneId?: string) => ipcRenderer.invoke("browser:back", paneId),
    forward: (paneId?: string) => ipcRenderer.invoke("browser:forward", paneId),
    reload: (hard?: boolean, paneId?: string) => ipcRenderer.invoke("browser:reload", hard, paneId),
    // DOM reading
    getHtml: (selector?: string, paneId?: string) => ipcRenderer.invoke("browser:get-html", selector, paneId),
    getText: (selector?: string, paneId?: string) => ipcRenderer.invoke("browser:get-text", selector, paneId),
    getA11yTree: (maxDepth?: number, maxNodes?: number, paneId?: string) => ipcRenderer.invoke("browser:get-a11y-tree", maxDepth, maxNodes, paneId),
    findByText: (text: string, role?: string, exact?: boolean, paneId?: string) => ipcRenderer.invoke("browser:find-by-text", text, role, exact, paneId),
    getElement: (selector: string, paneId?: string) => ipcRenderer.invoke("browser:get-element", selector, paneId),
    getUrl: (paneId?: string) => ipcRenderer.invoke("browser:get-url", paneId),
    // DOM interaction
    click: (selector: string, paneId?: string) => ipcRenderer.invoke("browser:click", selector, paneId),
    fill: (selector: string, value: string, clearFirst?: boolean, paneId?: string) => ipcRenderer.invoke("browser:fill", selector, value, clearFirst, paneId),
    select: (selector: string, valueOrText: string, paneId?: string) => ipcRenderer.invoke("browser:select", selector, valueOrText, paneId),
    check: (selector: string, checked?: boolean, paneId?: string) => ipcRenderer.invoke("browser:check", selector, checked, paneId),
    clear: (selector: string, paneId?: string) => ipcRenderer.invoke("browser:clear", selector, paneId),
    focus: (selector: string, paneId?: string) => ipcRenderer.invoke("browser:focus", selector, paneId),
    hover: (selector: string, paneId?: string) => ipcRenderer.invoke("browser:hover", selector, paneId),
    // Coordinate interaction
    clickAt: (x: number, y: number, button?: string, paneId?: string) => ipcRenderer.invoke("browser:click-at", x, y, button, paneId),
    hoverAt: (x: number, y: number, paneId?: string) => ipcRenderer.invoke("browser:hover-at", x, y, paneId),
    drag: (x1: number, y1: number, x2: number, y2: number, steps?: number, paneId?: string) => ipcRenderer.invoke("browser:drag", x1, y1, x2, y2, steps, paneId),
    scroll: (selector: string | undefined, direction: string, amount: number, paneId?: string) => ipcRenderer.invoke("browser:scroll", selector, direction, amount, paneId),
    // Keyboard
    type: (text: string, delayMs?: number, paneId?: string) => ipcRenderer.invoke("browser:type", text, delayMs, paneId),
    key: (key: string, paneId?: string) => ipcRenderer.invoke("browser:key", key, paneId),
    shortcut: (keys: string, paneId?: string) => ipcRenderer.invoke("browser:shortcut", keys, paneId),
    // Wait
    waitFor: (selector: string, timeoutMs?: number, paneId?: string) => ipcRenderer.invoke("browser:wait-for", selector, timeoutMs, paneId),
    waitForText: (text: string, selector?: string, timeoutMs?: number, paneId?: string) => ipcRenderer.invoke("browser:wait-for-text", text, selector, timeoutMs, paneId),
    waitForUrl: (pattern: string, timeoutMs?: number, paneId?: string) => ipcRenderer.invoke("browser:wait-for-url", pattern, timeoutMs, paneId),
    waitForLoad: (timeoutMs?: number, paneId?: string) => ipcRenderer.invoke("browser:wait-for-load", timeoutMs, paneId),
    // Screenshots
    screenshot: (fullPage?: boolean, paneId?: string) => ipcRenderer.invoke("browser:screenshot", fullPage, paneId),
    screenshotElement: (selector: string, paneId?: string) => ipcRenderer.invoke("browser:screenshot-el", selector, paneId),
    annotate: (screenshotPath: string, annotations: unknown[]) => ipcRenderer.invoke("browser:annotate", screenshotPath, annotations),
    // Eval
    eval: (js: string, paneId?: string) => ipcRenderer.invoke("browser:eval", js, paneId),
    // Logs
    consoleLog: (level?: string, sinceMs?: number, limit?: number, paneId?: string) => ipcRenderer.invoke("browser:console-log", level, sinceMs, limit, paneId),
    clearConsole: () => ipcRenderer.invoke("browser:clear-console"),
    networkLog: (urlFilter?: string, method?: string, status?: string, sinceMs?: number, limit?: number, paneId?: string) => ipcRenderer.invoke("browser:network-log", urlFilter, method, status, sinceMs, limit, paneId),
    networkWait: (pattern: string, method?: string, timeoutMs?: number) => ipcRenderer.invoke("browser:network-wait", pattern, method, timeoutMs),
    clearNetwork: () => ipcRenderer.invoke("browser:clear-network"),
    // Send console entry from renderer to main (for MCP tool access)
    reportConsoleEntry: (entry: unknown) => ipcRenderer.send("codebrain:browser:console-entry", entry),
    // Send network entry from JS interceptor to main (for MCP tool access)
    reportNetworkEntry: (entry: unknown) => ipcRenderer.send("codebrain:browser:network-entry-js", entry),
    // Register a browser pane ID with main process so MCP tools can find it
    registerPane: (paneId: string, workspacePath?: string) => ipcRenderer.send("codebrain:browser:pane-created", paneId, workspacePath),
    // Unregister a browser pane ID
    unregisterPane: (paneId: string) => ipcRenderer.send("codebrain:browser:pane-destroyed", paneId),
    // Events
    onNetworkEntry: (cb: (entry: unknown) => void) => {
      const handler = (_evt: unknown, entry: unknown) => cb(entry);
      ipcRenderer.on("codebrain:browser:network-entry", handler);
      return () => ipcRenderer.off("codebrain:browser:network-entry", handler);
    },
    onConsoleEntry: (cb: (entry: unknown) => void) => {
      const handler = (_evt: unknown, entry: unknown) => cb(entry);
      ipcRenderer.on("codebrain:browser:console-entry", handler);
      return () => ipcRenderer.off("codebrain:browser:console-entry", handler);
    },
  },

  notifications: {
    list: (opts?: { limit?: number }) => ipcRenderer.invoke("notifications:list", opts),
    count: () => ipcRenderer.invoke("notifications:count"),
    markRead: (args: { id: string }) => ipcRenderer.invoke("notifications:mark-read", args),
    markAllRead: () => ipcRenderer.invoke("notifications:mark-all-read"),
    dismiss: (args: { id: string }) => ipcRenderer.invoke("notifications:dismiss", args),
    clear: () => ipcRenderer.invoke("notifications:clear"),
  },

  notify: (title: string, body: string) => ipcRenderer.send("notify", title, body),

  memory: {
    list: (opts?: Record<string, unknown>) => ipcRenderer.invoke("memory:list", opts ?? {}),
    search: (opts: Record<string, unknown>) => ipcRenderer.invoke("memory:search", opts),
    read: (opts: Record<string, unknown>) => ipcRenderer.invoke("memory:read", opts),
    delete: (opts: Record<string, unknown>) => ipcRenderer.invoke("memory:delete", opts),
    stats: () => ipcRenderer.invoke("memory:stats"),
    maintain: (opts?: { maxWorkingAgeDays?: number; maxWorkingCount?: number; optimize?: boolean }) => ipcRenderer.invoke("memory:maintain", opts ?? {}),
    listPatterns: (opts?: Record<string, unknown>) => ipcRenderer.invoke("memory:listPatterns", opts ?? {}),
    deletePattern: (opts: Record<string, unknown>) => ipcRenderer.invoke("memory:deletePattern", opts),
  },

  cost: {
    summary: () => Promise.resolve({ ok: true, data: {} }),
    taskSummary: () => Promise.resolve({ ok: true, data: { tasks: [] } }),
    setBudget: () => Promise.resolve({ ok: true }),
    getBudget: () => Promise.resolve({ ok: true, data: {} }),
    getAlerts: () => Promise.resolve({ ok: true, data: [] }),
    listModels: () => ipcRenderer.invoke("cost:listModels"),
    estimate: () => Promise.resolve({ ok: true, data: { cost: 0 } }),
    reset: () => Promise.resolve({ ok: true }),
    setModelCost: () => Promise.resolve({ ok: true }),
    deleteModelCost: () => Promise.resolve({ ok: true }),
  },

  update: {
    check: () => ipcRenderer.invoke("update:check"),
    install: () => ipcRenderer.invoke("update:install"),
    onChecking: (cb: () => void) => {
      const handler = () => cb();
      ipcRenderer.on("update:checking", handler);
      return () => ipcRenderer.off("update:checking", handler);
    },
    onAvailable: (cb: (data: unknown) => void) => {
      const handler = (_evt: unknown, data: unknown) => cb(data);
      ipcRenderer.on("update:available", handler);
      return () => ipcRenderer.off("update:available", handler);
    },
    onNone: (cb: () => void) => {
      const handler = () => cb();
      ipcRenderer.on("update:none", handler);
      return () => ipcRenderer.off("update:none", handler);
    },
    onProgress: (cb: (data: unknown) => void) => {
      const handler = (_evt: unknown, data: unknown) => cb(data);
      ipcRenderer.on("update:progress", handler);
      return () => ipcRenderer.off("update:progress", handler);
    },
    onDownloaded: (cb: (data: unknown) => void) => {
      const handler = (_evt: unknown, data: unknown) => cb(data);
      ipcRenderer.on("update:downloaded", handler);
      return () => ipcRenderer.off("update:downloaded", handler);
    },
    onError: (cb: (data: unknown) => void) => {
      const handler = (_evt: unknown, data: unknown) => cb(data);
      ipcRenderer.on("update:error", handler);
      return () => ipcRenderer.off("update:error", handler);
    },
    onInstalling: (cb: () => void) => {
      const handler = () => cb();
      ipcRenderer.on("update:installing", handler);
      return () => ipcRenderer.off("update:installing", handler);
    },
  },

  devPerf: DEV_PERF
    ? {
        drain: () => {
          const calls = devIpcCalls.splice(0, devIpcCalls.length);
          const incoming = [...devIncoming].map(([channel, stat]) => ({ channel, ...stat }));
          devIncoming.clear();
          return { calls, incoming };
        },
        main: () => rawInvoke("devperf:main"),
        save: (json: string) => rawInvoke("devperf:save", json),
      }
    : undefined,
});
