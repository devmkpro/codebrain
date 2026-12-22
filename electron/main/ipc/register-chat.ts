import { ChatWindows, registerChatWindowHandlers } from "../services/chat/chat-windows";
import { createChatWindow } from "../window";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import log from "electron-log/main.js";
import * as path from "node:path";
import { ClaudeHistoryImport } from "../services/chat/claude-history-import";
import { spawn } from "node:child_process";
import type { AppContext } from "../context";
import { safeSend } from "../context";
import { accountEnv } from "../services/accounts";
import { ChatService } from "../services/chat/chat-service";
import { conversationFile, imagePreview, opensSafely } from "../services/chat/chat-attachments";
import { fileLinkAction } from "../services/chat/file-links";
import { protocolRetry } from "../services/chat/protocol-retry";
import { claudeTranscriptFile } from "../services/chat/transcript";
import { ANTIGRAVITY_APP_DATA, API_KEY_TEMPLATE, antigravityGeminiHome, codexHome, geminiCredentialVersion, isAllowedLoginUrl, probeCliLogin, probeKiroCliLogin } from "../services/chat/cli-login";
import { BUILTIN_TEMPLATES } from "../services/constants";
import { buildRegistryView, getHarness } from "../services/spawn/cli-registry";
import { harnessIdForProvider } from "../services/spawn/harness-driver";
import { getAgentsService } from "./register-agents";
import { LoginSessions, loginWorkspace, type LoginPty } from "../services/chat/login-session";
import { resolveCommand } from "../pty-manager";
import { buildPtyEnvironment } from "../pty-environment";
import type { ChatLoginAction, ChatRuntimeChange, ChatRuntimeChangeResult, CliLoginStatus } from "../../../src/types/chat";
import type { StructuredPane } from "../services/chat/structured-pane";
import type { TransportEvent } from "../services/chat/transports/types";
import { loadModelCosts as modelCosts, resolveCost } from "../services/usage-cost";
import { getTokenTracker } from "../services/token-tracker";
import { maskAccessSecrets } from "../services/access-vault-runtime";
import { captureNativeSession } from "../services/native-session-capture";
import { hideTerminalPreview, maskTerminalMessages } from "../services/chat/access-mask";
import { getCustomAcpAgent, isKiroAcpCommand, listEffectiveCustomAcpAgents } from "../services/custom-acp-store";
import { resolveSpawnTarget } from "../services/chat/transports/shared/spawn-target";
import type { ChatAgentState, ChatMessage } from "../../../src/types/chat";

/** C6.1: texto vindo do terminal (fallback do PTY, SSH) passa pela máscara do cofre antes do renderer. */
async function maskMessages(ctx: AppContext, messages: ChatMessage[]): Promise<ChatMessage[]> {
  return maskTerminalMessages(messages, (text) => maskAccessSecrets(ctx, text));
}

async function maskState(ctx: AppContext, state: ChatAgentState): Promise<ChatAgentState> {
  return hideTerminalPreview(state);
}

/** C4: estado de login dos CLIs instalados, sem retornar credenciais. */
export async function cliLoginStatuses(ctx: AppContext): Promise<CliLoginStatus[]> {
  const detected = (await ctx.cliDetector.getAllAsync()) as unknown as Parameters<typeof buildRegistryView>[0];
  const saved = (ctx.providerStore?.listFull?.() ?? []) as Array<{ id: string; env?: Record<string, string> }>;
  const savedKey = (agent: string) => {
    const template = API_KEY_TEMPLATE[agent];
    return Boolean(template && saved.some((provider) => provider.id === template.templateId && provider.env?.[template.envVar]?.trim()));
  };
  const native = buildRegistryView(detected).filter((entry) => entry.found).map((entry) => (
    entry.id === "kiro" && entry.path ? probeKiroCliLogin(entry.path) : probeCliLogin(entry.id, { savedKey })
  ));
  let custom: ReturnType<typeof listEffectiveCustomAcpAgents> = [];
  try { custom = listEffectiveCustomAcpAgents(ctx.DATA_DIR, detected.kiro?.path); } catch { /* unavailable custom registry */ }
  const customKiro = custom.filter(entry => isKiroAcpCommand(entry.command, entry.args)).map(async entry => ({
    ...await probeKiroCliLogin(entry.command), agent: entry.id,
  }));
  return Promise.all([...native, ...customKiro]);
}

function customKiroCommand(ctx: AppContext, agent: string): string | undefined {
  if (!agent.startsWith("custom-acp:")) return;
  const entry = getCustomAcpAgent(ctx.DATA_DIR, agent, ctx.cliDetector.getAll()?.kiro?.path);
  return entry && isKiroAcpCommand(entry.command, entry.args) ? entry.command : undefined;
}

function saveCliApiKey(ctx: AppContext, agent: string, apiKey: string): { ok: boolean; error?: string } {
  const target = API_KEY_TEMPLATE[agent];
  if (!target) return { ok: false, error: "Este agente não aceita chave de API pelo Codebrain." };
  const template = BUILTIN_TEMPLATES.find((entry) => entry.id === target.templateId) as Record<string, unknown> | undefined;
  if (!template || !ctx.providerStore?.upsert) return { ok: false, error: "Não foi possível guardar a chave." };
  const current = ctx.providerStore.listFull().find((entry: { id: string }) => entry.id === target.templateId) as Record<string, any> | undefined;
  const { tokenEnvVar: _env, signupUrl: _signup, icon: _icon, labelIncludes: _li, idIncludes: _ii, ...base } = template as Record<string, any>;
  const result = ctx.providerStore.upsert({ ...base, ...(current ?? {}), id: target.templateId, templateId: target.templateId, env: { ...(current?.env ?? {}), [target.envVar]: apiKey } });
  return result?.ok === false ? { ok: false, error: result.error ?? "Não foi possível guardar a chave." } : { ok: true };
}

/** Contrato C1 (contracts.md): chat:history, chat:send, chat:cancelQueued, chat:state, chat:states. */
export function structuredPane(ctx: AppContext, paneId: string): StructuredPane | undefined {
  return ctx.ptyManager.structured?.(paneId) as StructuredPane | undefined;
}

export function createChatService(ctx: AppContext, logins?: LoginSessions, chatWindows?: ChatWindows): ChatService {
  const pane = (paneId: string) => {
    const live = ctx.paneConfigs.get(paneId);
    const cfg = live ?? ctx.nativeSessions?.forPane(paneId);
    if (!cfg) return undefined;
    return { agent: cfg.agent, cwd: cfg.cwd, workspacePath: cfg.workspacePath, name: cfg.agentName || live?.label || cfg.role || cfg.agent };
  };
  return new ChatService({
    submit: (paneId, text) => ctx.ptyManager.submit(paneId, text),
    deliver: (paneId, text) => ctx.ptyManager.deliver(paneId, text),
    maskResult: text => maskAccessSecrets(ctx, text),
    autoApprove: (paneId) => getAgentsService(ctx).isYoloPane(paneId),
    isAlive: (paneId) => ctx.ptyManager.hasPane(paneId),
    pane,
    livePaneIds: () => ctx.ptyManager.list().map((info) => info.paneId),
    transcriptFile: (paneId) => {
      const cfg = ctx.paneConfigs.get(paneId) ?? ctx.nativeSessions?.forPane(paneId);
      if (!cfg) return undefined;
      if (cfg.agent === "codex") return ctx.paneTranscriptFiles.get(paneId);
      if (cfg.agent === "claude" || cfg.agent === "openclaude") {
        const env = { ...process.env, ...(cfg.accountId ? accountEnv(cfg.accountId) : {}) };
        return claudeTranscriptFile({ agent: cfg.agent, cwd: cfg.cwd, sessionId: cfg.session?.id, env });
      }
      return undefined;
    },
    saveMessage: (row) => ctx.memoryStore?.saveAgentMessage?.(row),
    conversation: (args) => ctx.memoryStore?.getAgentConversation?.(args),
    beginTurn: (args) => ctx.conversationTurns.begin(args),
    emitUpdated: (paneId, liveOnly) => {
      safeSend(ctx, "chat:updated", paneId, liveOnly);
      chatWindows?.send(paneId, "chat:updated", paneId, liveOnly);
    },
    emitState: (state) => { void maskState(ctx, state).then((masked) => { safeSend(ctx, "chat:state", masked); chatWindows?.send(masked.paneId, "chat:state", masked); }).catch(() => {}); },
    emitLogin: (login) => safeSend(ctx, "chat:loginRequired", login),
    onLoginCleared: () => { void cliLoginStatuses(ctx).then((statuses) => safeSend(ctx, "chat:loginStatus", statuses)).catch(() => {}); },
    openExternal: (url) => { if (isAllowedLoginUrl(url)) void shell.openExternal(url); },
    saveApiKey: (agent, apiKey) => saveCliApiKey(ctx, agent, apiKey),
    pressEnter: (paneId) => ctx.ptyManager.write(paneId, "\r"),
    writeKeys: (paneId, keys) => ctx.ptyManager.write(paneId, keys),
    structured: (paneId) => {
      const pane = structuredPane(ctx, paneId);
      if (!pane) return undefined;
      return {
        kind: pane.kind,
        respondApproval: (id, optionId) => pane.respondApproval(id, optionId),
        restart: () => pane.restart(),
        ...(pane.current.kind === "codex-app-server" && pane.current.loginAction ? { login: (action: ChatLoginAction) => pane.current.loginAction!(action) } : {}),
        ...(pane.current.steer ? { steer: (text: string, messageId: string) => pane.current.steer!({ text, messageId }) } : {}),
        ...(pane.current.capabilities.interrupt ? { interruptTurn: () => pane.interrupt() } : {}),
      };
    },
    ...(logins ? { loginSessions: { start: (agent: string) => logins.start(agent), action: (id: string, action: any) => logins.action(id, action), stop: (id: string) => logins.stop(id) } } : {}),
    recordUsage: (paneId, usage) => {
      const cfg = ctx.paneConfigs.get(paneId);
      const model = usage.model ?? cfg?.model;
      const cost = resolveCost(modelCosts(), model, usage);
      getTokenTracker().recordTokens(paneId, usage.input, usage.output, usage.cacheRead ?? 0, usage.cacheWrite ?? 0, cost.costUsd, cfg?.workspacePath ?? cfg?.cwd ?? "",
        { cli: cfg?.agent, providerId: cfg?.providerId, model, costSource: cost.costSource });
    },
  });
}

async function spawnLoginPty(agent: string, args: string[], cwd: string, kiroExecutable?: string): Promise<LoginPty | null> {
  const antigravity = agent === "antigravity";
  const loginArgs = antigravity ? [...args, `--gemini-dir=${antigravityGeminiHome(process.env)}`, `--app-data-dir=${ANTIGRAVITY_APP_DATA}`] : args;
  const target = kiroExecutable ? resolveSpawnTarget(kiroExecutable, loginArgs, { allowShell: false }) : undefined;
  if (kiroExecutable && !target) return null;
  const command = target ? { binary: target.command, args: target.args, unavailable: false } : resolveCommand(agent as never, loginArgs, "command");
  if (command.unavailable) return null;
  const env = buildPtyEnvironment(process.env);
  if (agent === "codex") env.CODEX_HOME = codexHome(process.env);
  if (agent === "kiro" || kiroExecutable) {
    for (const key of ["KIRO_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"] as const) {
      const value = process.env[key];
      if (value) env[key] = value;
    }
  }
  if (agent === "gemini" || agent === "gemini-cli") env.NO_BROWSER = "true";
  if (antigravity) {
    Object.assign(env, { WSL_DISTRO_NAME: "OpenBot", AGY_CLI_DISABLE_AUTO_UPDATE: "true", SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" });
    const child = spawn(command.binary, command.args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    child.on("error", () => {});
    child.stdin.on("error", () => {});
    return {
      write: (data) => child.stdin.write(data),
      kill: () => child.kill(),
      onData: (callback) => {
        child.stdout.setEncoding("utf8").on("data", callback);
        child.stderr.setEncoding("utf8").on("data", callback);
      },
      onExit: (callback) => child.once("close", (code) => callback(code ?? 1)),
    };
  }
  const pty = await import("@lydell/node-pty");
  const child = pty.spawn(command.binary, command.args, { name: "xterm-256color", cols: 120, rows: 30, cwd, env });
  return {
    write: (data) => child.write(data),
    kill: () => child.kill(),
    onData: (callback) => { child.onData(callback); },
    onExit: (callback) => { child.onExit(({ exitCode }) => callback(exitCode)); },
  };
}

export function registerChatHandlers(ctx: AppContext): void {
  const imports = new ClaudeHistoryImport(path.join(app.getPath("userData"), "imported-chat-history"));
  ipcMain.handle("chat:imported-list", () => imports.list());
  ipcMain.handle("chat:imported-read", (_event, args: { id?: string }) => imports.read(typeof args?.id === "string" ? args.id : ""));
  ipcMain.handle("chat:imported-choose", async (event, args: { provider?: string }) => {
    if (args?.provider !== "claude" && args?.provider !== "openclaude" && args?.provider !== "codex") throw new Error("Unsupported provider.");
    const options = { properties: ["openFile"] as Array<"openFile">, filters: [{ name: "JSONL", extensions: ["jsonl"] }] };
    const parent = BrowserWindow.fromWebContents(event.sender);
    const selection = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (selection.canceled || !selection.filePaths[0]) return { cancelled: true as const };
    return { cancelled: false as const, conversation: imports.importFile(selection.filePaths[0], args.provider) };
  });
  let chatRef: ChatService | undefined;
  const logins = new LoginSessions({
    loginCommand: (agent) => customKiroCommand(ctx, agent) ? "kiro-cli login" : getHarness(agent === "gemini-cli" ? "gemini" : agent)?.loginCommand ?? null,
    spawn: (agent, args, cwd) => spawnLoginPty(agent, args, cwd, customKiroCommand(ctx, agent)),
    reuseExisting: (agent) => agent === "kiro" || Boolean(customKiroCommand(ctx, agent)),
    cwd: loginWorkspace(app.getPath("userData")),
    isSignedIn: async (agent) => agent === "gemini" || agent === "gemini-cli"
      ? probeCliLogin("gemini").state === "signed-in"
      : (await cliLoginStatuses(ctx)).some((status) => status.agent === agent && status.state === "signed-in"),
    credentialVersion: (agent) => agent === "gemini" || agent === "gemini-cli" ? geminiCredentialVersion() : null,
    openExternal: (url) => { if (isAllowedLoginUrl(url)) void shell.openExternal(url); },
    saveApiKey: (agent, apiKey) => saveCliApiKey(ctx, agent, apiKey),
    emit: (session) => {
      safeSend(ctx, "chat:loginSession", session);
      chatRef?.onLoginSession(session);
      if (session.status !== "running") void cliLoginStatuses(ctx).then((statuses) => safeSend(ctx, "chat:loginStatus", statuses)).catch(() => {});
    },
  });
  const chatWindows = new ChatWindows(createChatWindow);
  const chat = createChatService(ctx, logins, chatWindows);
  registerChatWindowHandlers(ipcMain, chatWindows, (id) => {
    const cfg = ctx.paneConfigs.get(id);
    return cfg && !("sshHostId" in cfg) && ctx.ptyManager.hasPane(id) ? cfg : null;
  });
  chatRef = chat;
  ctx.chat = chat;

  function fallbackCandidates(paneId: string): ChatRuntimeChange[] {
    const current = ctx.paneConfigs.get(paneId);
    if (!current) return [];
    const agents = getAgentsService(ctx);
    const visited = new Set<string>();
    let id: string | undefined = paneId;
    while (id && !visited.has(id)) {
      visited.add(id);
      const config = ctx.paneConfigs.get(id);
      if (!config || (config.workspacePath ?? config.cwd) !== (current.workspacePath ?? current.cwd)) return [];
      const owner = agents.agentForPane(id);
      if (!owner) {
        id = config.parentPaneId;
        continue;
      }
      const profile = agents.get(owner);
      if (!profile?.backupModels.length) return [];
      const candidates: ChatRuntimeChange[] = [];
      for (const { providerId, model } of [...profile.backupModels, profile]) {
        if (!providerId || !model) continue;
        const agent = harnessIdForProvider(providerId);
        if (!agent || !["codex", "claude", "antigravity"].includes(agent)) continue;
        candidates.push({ paneId, agent, providerId, model });
      }
      return candidates;
    }
    return [];
  }

  function enableFallback(paneId: string, pane?: StructuredPane) {
    if (!pane || pane.fallback) return;
    pane.fallback = {
      candidates: () => fallbackCandidates(paneId),
      mask: (text) => maskAccessSecrets(ctx, text),
      switchTo: (candidate, signal) => structuredPane(ctx, paneId) === pane
        ? changeRuntime(candidate, signal)
        : Promise.resolve({ ok: false }),
    };
  }

  ctx.ptyManager.on("output", (paneId: string, data: string) => chat.onOutput(paneId, data));
  // O rastreador de turnos (hooks.ts) grava a resposta no mesmo evento de
  // ocioso; a próxima da fila só sai depois disso.
  ctx.ptyManager.on("idle", ({ paneId }: { paneId: string }) => {
    const pane = structuredPane(ctx, paneId);
    enableFallback(paneId, pane);
    setImmediate(() => {
      if (structuredPane(ctx, paneId) === pane && !pane?.isRecovering && !pane?.current.busy) chat.onIdle(paneId);
    });
  });
  ctx.ptyManager.on("exit", (paneId: string) => chat.onExit(paneId));
  // C1.6: eventos tipados dos panes com transporte estruturado.
  ctx.ptyManager.on("structured", (paneId: string, event: TransportEvent) => {
    if (event.type === "session" || event.type === "turn-started") enableFallback(paneId, structuredPane(ctx, paneId));
    if (event.type === "session") {
      const cfg = ctx.paneConfigs.get(paneId);
      if (cfg && cfg.session?.id !== event.sessionId) {
        try {
          captureNativeSession(ctx, paneId, { provider: cfg.agent, id: event.sessionId, capturedAt: Date.now(), confidence: "high", source: "structured-transport" }, !event.resumed);
        } catch (error) { log.warn("[chat] Could not save the provider session", error); }
      }
    }
    chat.onStructured(paneId, event);
  });
  ipcMain.handle("chat:respondApproval", (_event, args: { paneId?: string; id?: string; optionId?: string }) =>
    chat.respondApproval(String(args?.paneId ?? ""), String(args?.id ?? ""), String(args?.optionId ?? "")),
  );

  ipcMain.handle("chat:history", async (_event, args: { paneId?: string; limit?: number; liveOnly?: boolean }) => {
    const paneId = typeof args?.paneId === "string" ? args.paneId : "";
    if (!paneId) return { ok: false, messages: [], transcript: "none", error: "paneId é obrigatório" };
    try {
      if (args.liveOnly === true) return { ok: true, liveOnly: true, transcript: "none", messages: chat.liveHistory(paneId) };
      const result = chat.history(paneId, args?.limit);
      return { ok: true, ...result, messages: await maskMessages(ctx, result.messages) };
    } catch (error) {
      return { ok: false, messages: [], transcript: "none", error: String(error) };
    }
  });

  ipcMain.handle("chat:send", (_event, args: { paneId?: string; text?: string; replyTo?: string }) =>
    chat.send(typeof args?.paneId === "string" ? args.paneId : "", typeof args?.text === "string" ? args.text : "", typeof args?.replyTo === "string" ? args.replyTo : undefined),
  );

  const attachedFile = (args: { paneId?: string; path?: string }) =>
    conversationFile(chat.history(String(args?.paneId ?? ""), 500).messages, String(args?.path ?? ""));
  ipcMain.handle("chat:attachmentPreview", async (_event, args: { paneId?: string; path?: string }) => {
    const file = attachedFile(args);
    if (!file) return { ok: false, error: "missing" };
    try {
      return await imagePreview(file);
    } catch {
      return { ok: false, error: "missing" };
    }
  });
  ipcMain.handle("chat:attachmentAction", async (_event, args: { paneId?: string; path?: string; action?: string }) => {
    const file = attachedFile(args);
    if (!file) return { ok: false, error: "missing" };
    if (args.action !== "open" || !opensSafely(file)) {
      shell.showItemInFolder(file);
      return { ok: true };
    }
    const error = await shell.openPath(file);
    return error ? { ok: false, error } : { ok: true };
  });

  ipcMain.handle("chat:openFileLink", async (_event, args: { paneId?: string; path?: string; line?: number }) => {
    const paneId = String(args?.paneId ?? "");
    const pane = ctx.paneConfigs.get(paneId) ?? ctx.nativeSessions?.forPane(paneId);
    const line = Number.isInteger(args?.line) && Number(args.line) > 0 ? Number(args.line) : undefined;
    const editor = ["vscode", "cursor"].find((scheme) => app.getApplicationNameForProtocol(`${scheme}://`)) ?? null;
    const action = fileLinkAction({ path: String(args?.path ?? ""), line }, [pane?.cwd, pane?.workspacePath], editor);
    if (action.kind === "missing") return { ok: false, error: "missing" };
    if (action.kind === "editor") {
      try {
        await shell.openExternal(action.url);
        return { ok: true };
      } catch { /* Editor desinstalado: mostra na pasta. */ }
    }
    if (action.kind === "reveal" || action.kind === "editor") {
      shell.showItemInFolder(action.file);
      return { ok: true };
    }
    const error = await shell.openPath(action.file);
    return error ? { ok: false, error } : { ok: true };
  });

  ipcMain.handle("chat:cancelQueued", (_event, args: { paneId?: string; id?: string }) =>
    chat.cancelQueued(String(args?.paneId ?? ""), String(args?.id ?? "")),
  );
  ipcMain.handle("chat:sendQueuedNow", (_event, args: { paneId?: string; id?: string; action?: string }) => {
    if (args?.action !== "steer" && args?.action !== "interrupt") return { ok: false, error: "Ação inválida." };
    return chat.sendQueuedNow(String(args.paneId ?? ""), String(args.id ?? ""), args.action);
  });

  async function changeRuntime(args: Partial<ChatRuntimeChange>, recovery?: AbortSignal): Promise<ChatRuntimeChangeResult> {
    const { paneId, agent, providerId, model: rawModel } = args ?? {};
    const model = typeof rawModel === "string" ? rawModel.trim() : "";
    const customDefault = typeof agent === "string" && agent.startsWith("custom-acp:") && providerId === agent && rawModel === "";
    if (typeof paneId !== "string" || (!model && !customDefault) || model.length > 256 || /[\x00-\x1f]/.test(model)) return { ok: false, error: "Modelo inválido." };
    const config = ctx.paneConfigs.get(paneId);
    const pane = structuredPane(ctx, paneId);
    if (!config || !pane) return { ok: false, error: "Esta conversa não permite trocar de modelo." };
    if (!recovery && pane.isRecovering) return { ok: false, error: "Já existe uma troca em andamento." };
    const publishChange = () => {
      const current = ctx.paneConfigs.get(paneId);
      if (!current) return;
      const info = { paneId, agent: current.agent, cwd: current.cwd, workspacePath: current.workspacePath, providerId: current.providerId ?? null, model: current.model ?? null };
      safeSend(ctx, "pane:added", info);
      chatWindows.send(paneId, "pane:added", info);
    };
    if (recovery || agent !== config.agent || providerId !== (config.providerId ?? "")) {
      if (typeof agent !== "string" || typeof providerId !== "string" || !providerId) return { ok: false, error: "Provedor inválido." };
      return new Promise<ChatRuntimeChangeResult>((resolve) => {
        let identity: Awaited<ReturnType<typeof import("../services/pane-spawn").prepareRuntimeChange>>["identity"];
        const outcome = pane.queueRuntimeHandover({
          allowLogin: !recovery,
          prepare: async () => {
            const { prepareRuntimeChange } = await import("../services/pane-spawn");
            const history = chat.history(paneId, 60).messages;
            const agents = getAgentsService(ctx);
            const owner = agents.agentForPane(paneId);
            const profile = owner ? agents.get(owner) : null;
            const instructions = profile ? [profile.name, profile.title, profile.description, profile.instructions].filter(Boolean).join("\n\n") : undefined;
            const candidate = await prepareRuntimeChange(ctx, paneId, { agent, providerId, model: model || undefined }, history, instructions);
            recovery?.throwIfAborted();
            identity = candidate.identity;
            return candidate.create;
          },
          commit: () => {
            recovery?.throwIfAborted();
            const current = ctx.paneConfigs.get(paneId);
            if (!current || structuredPane(ctx, paneId) !== pane) throw new Error("A conversa foi encerrada.");
            chat.preserveRuntimeHistory(paneId);
            ctx.sessionWatchers?.unregisterPane(paneId);
            ctx.paneTranscriptFiles.delete(paneId);
            ctx.ptyManager.updateStructuredRuntime(paneId, identity);
            ctx.paneConfigs.set(paneId, { ...current, ...identity, session: undefined, accountId: undefined, accountLabel: undefined });
          },
          finished: (result) => {
            resolve("error" in result ? { ok: false, error: result.error } : { ok: true, pending: false });
            if (result.ok) {
              const current = ctx.paneConfigs.get(paneId);
              const sessionId = pane.current.sessionId;
              if (current) {
                if (sessionId) {
                  try { captureNativeSession(ctx, paneId, { provider: current.agent, id: sessionId, capturedAt: Date.now(), confidence: "high", source: "structured-transport" }); }
                  catch { /* CLI sem identificador nativo compatível com retomada */ }
                }
                ctx.sessionWatchers?.registerPane({ paneId, agent: current.agent, cwd: current.cwd, workspacePath: current.workspacePath, spawnedAt: Date.now() });
              }
              publishChange();
            }
          },
        });
        if (!outcome.ok) resolve({ ok: false, error: outcome.error });
      });
    }
    if (!pane.current.capabilities.modelSwitch) return { ok: false, error: "Este provedor não permite trocar o modelo nesta conversa." };
    try {
      await pane.setModel(model);
      const currentConfig = ctx.paneConfigs.get(paneId);
      if (!currentConfig || structuredPane(ctx, paneId) !== pane) return { ok: false, error: "A conversa foi encerrada." };
      ctx.paneConfigs.set(paneId, { ...currentConfig, model });
      ctx.ptyManager.updateStructuredRuntime(paneId, { model });
      publishChange();
      return { ok: true, pending: false };
    } catch {
      return { ok: false, error: "O provedor não aplicou o modelo escolhido." };
    }
  }
  ipcMain.handle("chat:request-runtime-change", (_event, args: Partial<ChatRuntimeChange>) => changeRuntime(args));

  ipcMain.handle("chat:loginAction", (_event, args: { paneId?: string; action?: any }) => {
    if (!args?.action || typeof args.action.kind !== "string") return { ok: false, error: "Ação de login inválida." };
    const paneId = String(args.paneId ?? "");
    return chat.isStructured(paneId) ? chat.structuredLoginAction(paneId, args.action) : chat.loginAction(paneId, args.action);
  });
  ipcMain.handle("chat:promptAction", (_event, args: { paneId?: string; action?: any }) => {
    if (!args?.action || typeof args.action.kind !== "string") return { ok: false, error: "Ação inválida." };
    return chat.promptAction(String(args.paneId ?? ""), args.action);
  });
  app.on("before-quit", () => logins.stopAll());
  ipcMain.handle("chat:startLogin", (_event, args: { agent?: string }) => logins.start(String(args?.agent ?? "")));
  ipcMain.handle("chat:loginSessionAction", (_event, args: { id?: string; action?: any }) => {
    if (!args?.action || typeof args.action.kind !== "string") return { ok: false, error: "Ação de login inválida." };
    return logins.action(String(args.id ?? ""), args.action);
  });
  ipcMain.handle("chat:stopLogin", (_event, args: { id?: string }) => { logins.stop(String(args?.id ?? "")); return { ok: true }; });
  ipcMain.handle("chat:loginStatus", () => cliLoginStatuses(ctx).catch(() => []));
  // C1.6: "Tentar de novo" do aviso de protocolo. Fecha o terminal do pane e
  // reabre o mesmo agente, com o mesmo id, pelo protocolo.
  ipcMain.handle("chat:retryProtocol", async (_event, args: { paneId?: string }) => {
    const paneId = String(args?.paneId ?? "");
    const entry = protocolRetry.take<Record<string, unknown>>(paneId);
    if (!entry) return { ok: false, error: "Este agente não está esperando uma nova tentativa." };
    try {
      chat.onExit(paneId);
      ctx.ptyManager.kill(paneId);
      const { spawnPaneInternal } = await import("../services/pane-spawn");
      const result = await spawnPaneInternal(ctx, entry.config as never);
      return result?.ok ? { ok: true, paneId: result.paneId } : { ok: false, error: result?.error ?? "Não foi possível reabrir o agente." };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle("chat:interrupt", (_event, args: { paneId?: string }) => chat.interrupt(String(args?.paneId ?? "")));
  ipcMain.handle("chat:state", (_event, args: { paneId?: string }) => maskState(ctx, chat.state(String(args?.paneId ?? ""))));
  ipcMain.handle("chat:states", () => Promise.all(chat.states().map((state) => maskState(ctx, state))));
}
