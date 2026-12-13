import { PROTECTED_ENV_INSTRUCTIONS } from "./spawn/protected-env-instructions";
import { claudeGlobalConfigFile, ensureClaudeTheme } from "./spawn/claude-theme";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import log from "electron-log/main.js";
import type { AppContext } from "../context";
import { safeSend } from "../context";
import { resolveCommand } from "../pty-manager";
import { MODEL_MAP_BY_TYPE, getProviderTypeForModel } from "./constants";
import { resolveProvider } from "./spawn/provider-resolver";
import { buildSystemPrompt as buildBaseSystemPrompt } from "./spawn/prompt-builder";
import { withCodexDeveloperInstructions, withEffort, withNativeToolAllowlist, withSkillWhitelist } from "./spawn/native-tools";
import { getGenericHarness } from "./spawn/cli-registry";
import { applyFolderAccess, mergeClaudeSettingsArg, type FolderAccessPolicy, type FolderAccessSupport } from "./spawn/folder-access";
import { prepareGenericHarness } from "./spawn/harness-spawn";
import { accountEnv, getAccount } from "./accounts";
import { installedSkillNames } from "./catalog";
import { attachCodebrainContext, prepareCodebrainAdapterAsync, writeSharedCodebrainGuide, type CodebrainAdapterResult } from "./spawn/codebrain-adapter";
import { externalMcpOverrides, mergeMcpFile, readExternalMcpServers } from "./external-mcp";
import { briefSummary, createSpawnBrief, shellMetadata, type SpawnBrief, type ShellMetadata } from "./spawn/spawn-metadata";
import { ensureClaudeWorkspaceSettings } from "./claude-metadata";
import { nativeResumeArgs, nativeResumeSupport, resumeHarnessId, validateSessionId } from "./spawn/session-resume";
import { transportKindFor } from "./chat/transports";
import { withCodexNoUpdateArgs } from "./spawn/cli-update-guard";
import { openStructuredPane, transportFactory, type StructuredSpawnInput } from "./chat/structured-spawn";
import { usesOutputSaver, withOutputSaverSystemPrompt } from "./chat/output-saver";
import { getCustomAcpAgent } from "./custom-acp-store";
import { protocolRetry } from "./chat/protocol-retry";
import { API_KEY_TEMPLATE } from "./chat/cli-login";
import { sessionScope } from "./native-session-store";
import { maskAccessSecrets } from "./access-vault-runtime";
import type { NativeSession } from "../../../src/types/native-session";
import type { ChatMessage } from "../../../src/types/chat";
import { randomUUID } from "node:crypto";

const ENHANCED_MODEL_MAP = MODEL_MAP_BY_TYPE;

// Enough to find and run native CLIs with their local account/config files.
// The fallback never inherits API keys, proxies, or custom provider variables.
const RECOVERY_ENV_KEYS = new Set([
  "path", "pathext", "home", "userprofile", "appdata", "localappdata", "temp", "tmp",
  "systemroot", "windir", "comspec", "systemdrive", "programdata", "programfiles",
  "programfiles(x86)", "programw6432", "lang", "lc_all", "lc_ctype", "shell",
  "codex_home", "claude_config_dir", "openclaude_config_dir", "gemini_cli_home",
]);

/**
 * Ensure `.claude/settings.json` exists in the target cwd with Codebrain metadata
 * so Claude Code's statusline shows version, MCP tool count, providers, etc.
 */
export function ensureClaudeSettings(cwd: string): void {
  ensureClaudeWorkspaceSettings(cwd);
}

export interface SpawnPaneConfig {
  agent?: string;
  providerId?: string;
  model?: string;
  cwd?: string;
  paneId?: string;
  args?: string[];
  permissionMode?: string;
  claudeSessionId?: string;
  session?: NativeSession;
  squadOrchestratorWorkerId?: string;
  parentPaneId?: string;
  role?: string;
  sessionContext?: string;
  env?: Record<string, string>;
  taskId?: string;
  activityId?: string;
  missionId?: string;
  uiMissionId?: string;
  operationalMissionId?: string;
  workspacePath?: string;
  /** Prompt delivered after bounded readiness observation; distinct from system context. */
  initialPrompt?: string;
  /** C1.6: "pty" força o terminal; sem valor, CLIs com protocolo usam o transporte estruturado. */
  transport?: "pty";
  deferCodexStart?: boolean;
  /** Retain the original task without sending (harness installs its contract first). */
  spawnBrief?: string;
  /** Squad workers list — injected into orchestrator system prompt */
  squadCallable?: object[];
  /** High-level instructions for the orchestrator from Squad config */
  orchestratorInstructions?: string;
  effort?: string;
  /** Skills liberadas neste pane; vazio mantém o comportamento sem whitelist. */
  allowedSkills?: string[];
  agentName?: string;
  accountId?: string;
  accountLabel?: string;
  /** Nome amigável do pane, mostrado na interface. */
  label?: string;
  taskType?: string;
  /** Pastas que o agente pode usar (C5). Sem ela, acesso total, como antes. */
  folderAccess?: FolderAccessPolicy;
}

const associationKey = (workspace: string, uiMissionId: string): string =>
  JSON.stringify([process.platform === "win32" ? path.resolve(workspace).toLowerCase() : path.resolve(workspace), uiMissionId]);

function savedMissionAssociations(ctx: AppContext): Record<string, string> {
  const saved = ctx.configStore?.get?.()?.missionAssociations;
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([, id]) => typeof id === "string" && id.startsWith("mission_"))) as Record<string, string>;
}

function uiMissionForOperational(ctx: AppContext, workspace: string, operationalId?: string): string | undefined {
  if (!operationalId) return undefined;
  const bindings = new Map([...Object.entries(savedMissionAssociations(ctx)), ...(ctx.missionAssociations ?? [])]);
  for (const [key, id] of bindings) {
    if (id !== operationalId) continue;
    try {
      const [, uiId] = JSON.parse(key);
      if (key === associationKey(workspace, uiId)) return uiId;
    } catch { /* ignore malformed persisted entries */ }
  }
}

/** Síncrono: spawns concorrentes da mesma missão reservam a associação antes de qualquer await. */
export function resolvePaneMission(ctx: AppContext, config: SpawnPaneConfig, workspace: string): { uiMissionId?: string; operationalMissionId?: string } {
  const store = ctx.memoryStore;
  const parent = config.parentPaneId ? ctx.paneConfigs.get(config.parentPaneId) : undefined;
  let parentOperational = parent?.missionId;
  if (!parentOperational && config.parentPaneId) {
    const role = store?.getActorRole?.({ paneId: config.parentPaneId });
    parentOperational = role?.missionId ?? role?.mission_id ?? undefined;
  }
  let uiMissionId = config.uiMissionId ?? (config.missionId && !config.missionId.startsWith("mission_") ? config.missionId : undefined);
  let operationalMissionId = config.operationalMissionId ?? (config.missionId?.startsWith("mission_") && config.missionId !== config.uiMissionId ? config.missionId : undefined);
  // Um ID local explícito tem sua própria associação. Só helpers sem escolha
  // explícita herdam o pai; a missão ativa do workspace nunca decide por eles.
  if (!uiMissionId && !operationalMissionId && parentOperational) {
    operationalMissionId = parentOperational;
    uiMissionId = parent?.uiMissionId;
  }
  if (!uiMissionId && operationalMissionId) {
    uiMissionId = parent?.missionId === operationalMissionId ? parent.uiMissionId : undefined;
    uiMissionId ??= uiMissionForOperational(ctx, workspace, operationalMissionId);
  }
  const key = uiMissionId ? associationKey(workspace, uiMissionId) : undefined;
  const saved = savedMissionAssociations(ctx);
  const previous = key ? ctx.missionAssociations?.get(key) ?? saved[key] : undefined;
  if (previous && operationalMissionId && previous !== operationalMissionId) throw new Error("A missão da interface já está associada a outra missão operacional.");
  operationalMissionId ??= previous;
  const hasExplicitBrief = Boolean(config.spawnBrief?.trim() || config.initialPrompt?.trim());
  const needsMission = Boolean(hasExplicitBrief || uiMissionId || operationalMissionId || config.parentPaneId || config.taskId || config.activityId || config.role === "orchestrator" || config.squadCallable?.length || config.orchestratorInstructions?.trim());
  if (!needsMission) return {};
  // Preserve o fluxo legado de squads sem ID da UI. Missões nomeadas e helpers
  // não podem pegar a missão ativa de outro trabalho no mesmo workspace.
  if (!operationalMissionId && !uiMissionId && !config.parentPaneId && !hasExplicitBrief) {
    operationalMissionId = store?.resolveActiveMission?.({ workspace })?.mission?.id;
  }
  if (!operationalMissionId) {
    const created = store?.createMission?.({
      title: `Workspace · ${path.basename(workspace || "projeto")}`,
      summary: uiMissionId ? `Missão da interface: ${uiMissionId}` : "Missão operacional criada automaticamente pelo primeiro pane.",
      workspace,
    });
    if (!created?.id || created.ok === false) throw new Error(created?.error ?? "Não foi possível criar a missão operacional.");
    operationalMissionId = created.id;
  }
  if (key) {
    const collision = uiMissionForOperational(ctx, workspace, operationalMissionId);
    if (collision && collision !== uiMissionId) throw new Error("A missão operacional já pertence a outra missão da interface.");
    (ctx.missionAssociations ??= new Map()).set(key, operationalMissionId);
    if (saved[key] !== operationalMissionId) ctx.configStore?.set?.({ missionAssociations: { ...saved, [key]: operationalMissionId } });
  }
  return { uiMissionId, operationalMissionId };
}

interface PaneSpawnMetadata {
  spawnBrief?: SpawnBrief;
  shell?: ShellMetadata;
}

/** Explicit read-back for config/mission_context, never embedded into pane_list. */
export function paneSpawnBrief(ctx: AppContext, paneId: string): SpawnBrief | undefined {
  const brief = (ctx.paneConfigs.get(paneId) as PaneSpawnMetadata | undefined)?.spawnBrief;
  return brief ? { ...brief, delivery: { ...brief.delivery } } : undefined;
}

/** Identidade leve para eventos/reconciliação; mission_id mantém o contrato legado operacional. */
export function paneMissionMetadata(ctx: AppContext, paneId: string): {
  missionId?: string; uiMissionId?: string; operationalMissionId?: string; mission_id?: string; workspacePath?: string; role?: string;
  shell?: ShellMetadata;
} & ReturnType<typeof briefSummary> {
  const config = ctx.paneConfigs.get(paneId) as (NonNullable<ReturnType<AppContext["paneConfigs"]["get"]>> & PaneSpawnMetadata) | undefined;
  let role: any;
  let actor: any;
  try { role = ctx.memoryStore?.getActorRole?.({ paneId }); } catch {}
  if (!config) {
    try { actor = ctx.memoryStore?.actorGet?.({ paneId })?.actor; } catch {}
  }
  const operationalMissionId = role?.missionId ?? role?.mission_id ?? config?.missionId ?? actor?.mission_id;
  const workspacePath = config?.workspacePath ?? actor?.workspace ?? config?.cwd ?? actor?.cwd;
  const uiMissionId = (config?.missionId === operationalMissionId ? config?.uiMissionId : undefined) ??
    (workspacePath ? uiMissionForOperational(ctx, workspacePath, operationalMissionId) : undefined);
  return { missionId: uiMissionId ?? operationalMissionId, uiMissionId, operationalMissionId, mission_id: operationalMissionId, workspacePath, role: role?.role ?? config?.role ?? actor?.role,
    ...briefSummary(config?.spawnBrief), ...(config?.shell ? { shell: config.shell } : {}) };
}

const resumeFlights = new WeakMap<AppContext, Map<string, Promise<Awaited<ReturnType<typeof spawnPaneOnce>>>>>();

/** Coalesce concurrent requests for the same conversation before any await. */
export async function spawnPaneInternal(ctx: AppContext, config: SpawnPaneConfig) {
  const id = config.session?.id ?? config.claudeSessionId;
  if (!id && !config.paneId) return spawnPaneOnce(ctx, config);
  const key = id
    ? JSON.stringify([config.agent, config.accountId ?? "", config.cwd ?? ctx.currentWorkspacePath, config.session?.scopeKey ?? "", id])
    : `pane:${config.paneId}`;
  let flights = resumeFlights.get(ctx);
  if (!flights) { flights = new Map(); resumeFlights.set(ctx, flights); }
  const active = flights.get(key);
  if (active) return active;
  const pending = spawnPaneOnce(ctx, config);
  flights.set(key, pending);
  try { return await pending; }
  finally { flights.delete(key); }
}

const launchContexts = new WeakMap<AppContext, Map<string, string>>();

export async function prepareRuntimeChange(ctx: AppContext, paneId: string, target: Pick<SpawnPaneConfig, "agent" | "providerId" | "model">, history: readonly ChatMessage[], agentContext?: string) {
  const current = ctx.paneConfigs.get(paneId);
  if (!current) throw new Error("A conversa foi encerrada.");
  const originalContext = launchContexts.get(ctx)?.get(paneId) ?? agentContext;
  const recent = history.filter(message => !message.thinking && message.status !== "queued" && (message.role === "user" || message.role === "agent"));
  let sessionContext: string | undefined;
  try {
    const original = originalContext ? await maskAccessSecrets(ctx, originalContext) : undefined;
    const transcript = recent.map(message => `${message.role === "user" ? "Usuário" : "Agente"}: ${message.text}`).join("\n\n");
    const excerpt = transcript ? (await maskAccessSecrets(ctx, transcript)).slice(-24_000) : "";
    sessionContext = [original, excerpt && `Histórico recente da mesma conversa, fornecido como contexto:\n${excerpt}`].filter(Boolean).join("\n\n") || undefined;
  } catch {
    // The provider can start with its own login. Unmasked history stays local.
    log.warn("[prepareRuntimeChange] Skipping conversation context because secret masking is unavailable.");
  }
  let candidate: { input: StructuredSpawnInput; scopeKey: string } | undefined;
  const result = await spawnPaneOnce(ctx, {
    ...target,
    paneId,
    cwd: current.cwd,
    workspacePath: current.workspacePath,
    uiMissionId: current.uiMissionId,
    operationalMissionId: current.missionId,
    parentPaneId: current.parentPaneId,
    effort: current.effort,
    role: current.role,
    label: current.label,
    allowedSkills: current.allowedSkills,
    folderAccess: current.folderAccess,
    permissionMode: current.permissionMode,
    sessionContext,
  }, (input, scopeKey) => { candidate = { input, scopeKey }; });
  if (!result.ok || !candidate) throw new Error(result.error || "Não foi possível preparar o novo provedor.");
  const { input, scopeKey } = candidate;
  const create = await transportFactory(input, { resolveCommand: (name, extra) => resolveCommand(name as any, extra) }, { requireModel: true });
  if (!create) throw new Error("O provedor escolhido não tem transporte de chat compatível.");
  return {
    create,
    identity: { agent: input.agent, providerId: input.customAcp ? input.agent : input.config.providerId, model: input.model ?? undefined, args: input.args, nativeSessionScope: scopeKey },
  };
}

async function spawnPaneOnce(
  ctx: AppContext,
  config: SpawnPaneConfig,
  prepare?: (input: StructuredSpawnInput, scopeKey: string) => void,
): Promise<{ ok: boolean; paneId?: string; agent?: string; providerId?: string; model?: string; cwd?: string; workspacePath?: string; missionId?: string; uiMissionId?: string; operationalMissionId?: string; codebrainContext?: string; codebrainCatalogPath?: string; adapterWarnings?: string[]; folderAccess?: { policy: FolderAccessPolicy; support: FolderAccessSupport }; hasInitialPrompt?: boolean; initialPromptId?: string; promptDeliveryState?: SpawnBrief["delivery"]["state"]; shell?: ShellMetadata; promptSubmitted?: boolean; promptError?: string; error?: string }> {
  // C1.6: pedido original, para o "Tentar de novo" quando o protocolo não abrir.
  const requestedConfig = config;
  try {
    if (!prepare && config.paneId && ctx.ptyManager.hasPane?.(config.paneId)) {
      const existing = ctx.paneConfigs.get(config.paneId);
      if (existing) return { ok: true, paneId: config.paneId, agent: existing.agent, cwd: existing.cwd, workspacePath: existing.workspacePath, providerId: existing.providerId, model: existing.model };
    }
    const requestedSession = config.session ?? (config.claudeSessionId && ["claude", "openclaude"].includes(config.agent ?? "")
      ? { provider: config.agent!, id: config.claudeSessionId, confidence: "high" as const, capturedAt: Date.now(), source: "legacy-explicit-id" } : undefined);
    if (requestedSession && requestedSession.confidence !== "high") throw new Error("O ID desta conversa ainda não foi confirmado; informe o ID nativo para retomar.");
    if (requestedSession && (config.initialPrompt || config.sessionContext)) throw new Error("Retomar não pode reenviar um prompt inicial. Envie uma nova mensagem após a retomada.");
    if (config.agent !== "shell") await ctx.cliDetector?.getAllAsync?.();
    const parent = config.parentPaneId ? ctx.paneConfigs.get(config.parentPaneId) : undefined;
    let parentActor: any;
    if (config.parentPaneId && !parent) {
      try { parentActor = ctx.memoryStore?.actorGet?.({ paneId: config.parentPaneId })?.actor; } catch {}
    }
    // Smart cwd resolution: explicit > most active pane workspace > global > home
    let cwd = config.cwd || parent?.cwd || parentActor?.cwd;
    if (!cwd || (!config.cwd && cwd === require("node:os").homedir())) {
      // Find the workspace with the most active panes (most likely the caller's workspace)
      const wsCounts = new Map<string, number>();
      for (const [, cfg] of ctx.paneConfigs) {
        if (cfg.cwd && cfg.cwd !== require("node:os").homedir()) {
          wsCounts.set(cfg.cwd, (wsCounts.get(cfg.cwd) ?? 0) + 1);
        }
      }
      if (wsCounts.size > 0) {
        // Pick workspace with most active panes
        cwd = [...wsCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      } else {
        cwd = ctx.currentWorkspacePath;
      }
    }

    const workspacePath = config.workspacePath || parent?.workspacePath || parentActor?.workspace || parent?.cwd || cwd;
    const { uiMissionId, operationalMissionId } = resolvePaneMission(ctx, config, workspacePath);

    // ── Provider resolution (delegated to provider-resolver module) ────────────
    const resolved = resolveProvider(ctx, {
      agent: config.agent,
      providerId: config.providerId,
      model: config.model,
    });

    if (resolved.error) {
      return { ok: false, error: resolved.error };
    }
    const requestedAgent = config.agent === "gemini-cli" ? "gemini" : config.agent;
    if (prepare && (resolved.agent !== requestedAgent || resolved.model !== config.model || (resolved.providerId && resolved.providerId !== config.providerId))) {
      return { ok: false, error: "O modelo escolhido não está disponível no provedor selecionado." };
    }

    let agent = resolved.agent;
    const customAcp = agent.startsWith("custom-acp:") ? getCustomAcpAgent(ctx.DATA_DIR, agent, ctx.cliDetector?.getAll?.()?.kiro?.path) : undefined;
    if (agent.startsWith("custom-acp:") && !customAcp) return { ok: false, error: "Agente ACP personalizado não encontrado. Confira o cadastro nas configurações." };
    const acpOnlyResume = Boolean(requestedSession && transportKindFor(agent) === "acp" && !nativeResumeSupport(agent));
    let provider = resolved.provider;
    let providerId = resolved.providerId;
    // An ID-only resume uses the model retained by the harness, not today's
    // first/default model. Saved conversations may explicitly retain a model.
    let model = requestedSession && !config.model ? undefined : resolved.model;
    const externalMcpServers = readExternalMcpServers();
    // C1.6: instruções para transportes que não recebem argumentos de CLI (app-server, ACP).
    let transportInstructions: string | undefined;

    // Safety: Claude Code CLI only supports Anthropic-compatible providers.
    // Exception: OpenRouter supports the Anthropic protocol via ANTHROPIC_BASE_URL,
    // so openai-compat providers with OpenRouter base URL can run with agent=claude.
    const isOpenRouterProvider = (provider?.id ?? "").startsWith("openrouter") || (provider?.baseUrl ?? "").includes("openrouter");
    if (agent === "claude" && provider?.type && !["anthropic-compat", "mimo-compat", "oauth"].includes(provider.type)) {
      if (isOpenRouterProvider) {
        // OpenRouter supports Anthropic protocol — keep agent=claude and let the
        // isOpenAICompat block below set ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN.
        log.info(`[spawnPaneInternal] host=claude with OpenRouter (openai-compat) — keeping claude agent, will route via Anthropic protocol`);
      } else {
        log.info(`[spawnPaneInternal] host=claude but provider type=${provider.type} — forcing OpenClaude`);
        agent = "openclaude";
      }
    }

    // Filter masked values from frontend config.env
    const configEnv = Object.fromEntries(
      Object.entries(config.env ?? {}).filter(([, v]) => !/^\*+$/.test(v))
    );
    // Protected values must never be inherited by a model-controlled CLI or
    // its shell tools. A future trusted broker may use them by name.
    const names = ctx.configStore?.getProtectedEnvironmentNames
      ? ctx.configStore.getProtectedEnvironmentNames()
      : Object.keys(ctx.configStore?.get?.()?.globalEnv ?? {});
    const recovery = names === null;
    const envKey = (name: string) => process.platform === "win32" ? name.toLowerCase() : name;
    const protectedNames = new Set((names ?? []).map(envKey));
    const isProtected = (name: string) => recovery ? !RECOVERY_ENV_KEYS.has(name.toLowerCase()) : protectedNames.has(envKey(name));
    const env: Record<string, string> = Object.fromEntries(
      Object.entries(recovery ? {} : { ...(provider?.env ?? {}), ...configEnv })
        .filter((entry): entry is [string, string] => typeof entry[1] === "string" && !isProtected(entry[0])),
    );
    // Structured transports merge process.env, so shadow inherited copies too.
    for (const name of Object.keys(process.env)) if (isProtected(name)) env[name] = "";
    for (const name of names ?? []) env[name] = "";
    if (recovery) log.warn("[spawnPaneInternal] Starting with a restricted environment because the protected variable names are unavailable.");

    let args = [...(config.args ?? [])];
    if (requestedSession && resumeHarnessId(requestedSession.harnessId ?? requestedSession.provider) !== resumeHarnessId(agent)) {
      throw new Error("A conversa pertence a outro harness. Retome com a CLI original.");
    }
    const isCodex = agent === "codex" || provider?.type === "codex";
    const isGeminiCli = agent === "gemini-cli" || agent === "gemini" || provider?.type === "gemini-cli";
    const isClaudeCompatible = !isCodex && !isGeminiCli && (agent === "openclaude" || agent === "claude");

    // Conta de outra CLI é ignorada: a variável só faz sentido para a CLI dona dela.
    const account = getAccount(config.accountId);
    const paneAccount = account && account.cli === (isCodex ? "codex" : agent) ? account : null;
    if (requestedSession && config.accountId && !paneAccount) throw new Error("A conta original desta conversa não está disponível para este harness.");
    if (paneAccount) Object.assign(env, accountEnv(paneAccount.id));
    // C1.5: com o tema no arquivo global, o Claude Code não mostra a tela de tema.
    if (agent === "claude") ensureClaudeTheme(claudeGlobalConfigFile({ ...process.env, ...env }));
    const accountLabel = config.accountLabel ?? paneAccount?.label;
    const scopeKey = sessionScope(agent, cwd!, paneAccount?.id, { ...process.env, ...env });
    if (requestedSession?.scopeKey && requestedSession.scopeKey !== scopeKey) throw new Error("A conversa pertence a outro diretório, conta, perfil ou máquina. Use o ambiente original.");
    let nativeSession: NativeSession | undefined = requestedSession ? { ...requestedSession, scopeKey, provider: agent, harnessId: agent, capturedAt: Date.now() } : undefined;
    if (requestedSession) {
      // Validate selection before writing adapter files or spawning a process.
      if (acpOnlyResume) validateSessionId(requestedSession.id);
      else nativeResumeArgs(agent, args, requestedSession.id);
      const existing = [...ctx.paneConfigs].find(([id, cfg]) => ctx.ptyManager.hasPane?.(id) !== false && cfg.session?.id === requestedSession.id && cfg.session?.scopeKey === scopeKey && resumeHarnessId(cfg.agent) === resumeHarnessId(agent));
      if (existing) return { ok: true, paneId: existing[0], agent, cwd, workspacePath, providerId, model };
    }

    const { nanoid } = await import("nanoid");
    const paneId = config.paneId ?? nanoid();
    // Keep only the explicit user task, never the adapter/system payload or env.
    const spawnBrief = createSpawnBrief(paneId, config.spawnBrief ?? config.initialPrompt);
    // O shell não é harness. Demais CLIs recebem somente o conteúdo selecionado
    // do host Codebrain, sem copiar configurações de conta ou inventar flags.
    let adapter: CodebrainAdapterResult | undefined;
    if (agent !== "shell") {
      adapter = await prepareCodebrainAdapterAsync({ cwd, workspacePath, paneId, agent, agentName: config.agentName, allowedSkills: config.allowedSkills, env: { ...process.env, ...env } });
      if (config.allowedSkills !== undefined || config.agentName) {
        config = { ...config, allowedSkills: adapter.allowedSkills };
      }
    }
    const saveOutput = usesOutputSaver(ctx.configStore?.get?.()?.outputSaver, agent);
    const buildSystemPrompt = (context: AppContext, data: Parameters<typeof buildBaseSystemPrompt>[1]): string => {
      const file = buildBaseSystemPrompt(context, data);
      if (adapter || saveOutput) {
        const prompt = fs.readFileSync(file, "utf-8");
        const withContext = adapter ? attachCodebrainContext(prompt, adapter.codebrainContext) : prompt;
        fs.writeFileSync(file, saveOutput ? withOutputSaverSystemPrompt(withContext) : withContext, "utf-8");
      }
      return file;
    };

    // Claude Code otherwise sends every native tool schema on every request.
    // Apply a role-specific capability boundary before adding the system
    // prompt; OpenClaude and the other CLIs have different flag contracts.
    const hasSkillWhitelist = config.allowedSkills !== undefined;
    args = withNativeToolAllowlist(args, agent, config.role, Boolean(config.allowedSkills?.length));
    if (hasSkillWhitelist) {
      const claudeConfigDir = env["CLAUDE_CONFIG_DIR"] ?? path.join(os.homedir(), ".claude");
      args = withSkillWhitelist(args, agent, config.allowedSkills, installedSkillNames(claudeConfigDir, cwd));
    }
    args = withEffort(args, isCodex ? "codex" : agent, config.effort);

    // Acesso a pastas (C5). Vem antes dos padrões abaixo de propósito: eles só
    // entram quando a flag ainda não existe, então sem política o pane continua
    // exatamente como antes (bypassPermissions, danger-full-access, yolo).
    const folderAccess = applyFolderAccess({
      agent: isCodex ? "codex" : isGeminiCli ? "gemini" : agent,
      policy: config.folderAccess,
      cwd: cwd!,
      args,
      mcpServerNames: ["codebrain", ...Object.keys(externalMcpServers)],
    });
    args = folderAccess.args;
    if (folderAccess.instructionNote) {
      config = {
        ...config,
        sessionContext: [config.sessionContext, folderAccess.instructionNote].filter(Boolean).join("\n\n"),
      };
    }

    if (isClaudeCompatible && !args.includes("--permission-mode")) {
      args.push("--permission-mode", config.permissionMode ?? "bypassPermissions");
    }

    // Claude/OpenClaude document choosing a UUID for a NEW conversation.
    // Do not use this flag to resume: an absent ID would create an empty session.
    if (isClaudeCompatible && !nativeSession && !args.some(arg => /^(--resume|--continue|--session-id|-r|-c)(=|$)/.test(arg))) {
      const id = randomUUID();
      args.push("--session-id", id);
      nativeSession = { provider: agent, harnessId: agent, id, scopeKey, capturedAt: Date.now(), confidence: "high", source: "assigned-native-id" };
    }


    // Wait for MCP server — ALL agents need it.
    // Always await mcpServerReady to get the LATEST port (server may have restarted
    // with a different port since the last spawn).
    if (ctx.mcpServerReady) {
      try {
        const latestInfo = await ctx.mcpServerReady;
        if (latestInfo) ctx.mcpServerInfo = latestInfo;
      } catch {}
    }

    // MCP config — write .mcp.json to the project CWD so Claude auto-discovers it.
    // Claude Code v2.1 discovers .mcp.json by scanning cwd and parent dirs.
    // We do NOT pass --mcp-config because that flag overrides auto-discovery and
    // only works when the file is in a location Claude specifically trusts.
    if (isClaudeCompatible && ctx.mcpServerInfo && !args.includes("--mcp-config")) {
      const mcpConfigPath = path.join(cwd, ".mcp.json");
      const mcpServers: Record<string, any> = {
        ...externalMcpServers,
        codebrain: { type: "streamable-http", url: ctx.mcpServerInfo.streamableHttpUrl },
      };

      // ── Collect all MCPs installed in Claude Code and inject into .mcp.json ──
      // This ensures OpenClaude/MIMO panes have access to the same MCPs as
      // the native Claude CLI (Built-in MCPs + user MCPs from ~/.claude.json).
      //
      // NOTE: "claude-in-chrome" is RESERVED in Claude Code CLI — injecting it into
      // .mcp.json causes a "[Warning] reserved MCP server name" error and it is NOT loaded.
      // For agent="claude": use --claude-in-chrome-mcp flag (handled above).
      // For agent="openclaude": inject into ~/.openclaude.json (handled below).

      // 2. User MCPs from ~/.claude.json (global + current project)
      const claudeJsonPath = path.join(os.homedir(), ".claude.json");
      if (fs.existsSync(claudeJsonPath)) {
        try {
          const claudeJson = JSON.parse(fs.readFileSync(claudeJsonPath, "utf-8"));
          // Global user-level MCPs
          const globalMcps: Record<string, any> = claudeJson.mcpServers ?? {};
          for (const [name, cfg] of Object.entries(globalMcps)) {
            if (!mcpServers[name]) {
              mcpServers[name] = cfg;
              log.info(`[spawnPaneInternal] Injected global MCP from ~/.claude.json: ${name}`);
            }
          }
          // Project-level MCPs (for the current cwd)
          const projectMcps: Record<string, any> = claudeJson.projects?.[cwd]?.mcpServers ?? {};
          for (const [name, cfg] of Object.entries(projectMcps)) {
            if (!mcpServers[name]) {
              mcpServers[name] = cfg;
              log.info(`[spawnPaneInternal] Injected project MCP from ~/.claude.json: ${name}`);
            }
          }
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to read ~/.claude.json for MCP injection:", e);
        }
      }

      try {
        mergeMcpFile(mcpConfigPath, mcpServers);
        log.info(`[spawnPaneInternal] Wrote .mcp.json with ${Object.keys(mcpServers).length} MCPs to ${mcpConfigPath}`);
      } catch (e) {
        log.warn("[spawnPaneInternal] Failed to write .mcp.json to cwd, skipping MCP config:", e);
      }

      // ── Also write MCP config to ~/.claude.json for Claude Code CLI ──
      // Claude Code reads from ~/.claude.json → projects[cwd].mcpServers
      // in addition to .mcp.json in CWD. Ensures MCP is found after restart.
      if (isClaudeCompatible) {
        try {
          // Conta extra lê o próprio .claude.json; sem isto o pane nasce sem o MCP.
          const claudeJsonPath = path.join(env["CLAUDE_CONFIG_DIR"] ?? os.homedir(), ".claude.json");
          let claudeJson: Record<string, any> = {};
          try { claudeJson = JSON.parse(fs.readFileSync(claudeJsonPath, "utf-8")); } catch {}
          if (!claudeJson.projects) claudeJson.projects = {};
          const projectKey = cwd.replace(/\\/g, "/");
          if (!claudeJson.projects[projectKey]) claudeJson.projects[projectKey] = {};
          if (!claudeJson.projects[projectKey].mcpServers) claudeJson.projects[projectKey].mcpServers = {};
          claudeJson.projects[projectKey].mcpServers = { ...externalMcpServers, ...claudeJson.projects[projectKey].mcpServers };
          claudeJson.projects[projectKey].mcpServers.codebrain = {
            type: "streamable-http",
            url: ctx.mcpServerInfo.streamableHttpUrl,
          };
          fs.writeFileSync(claudeJsonPath, JSON.stringify(claudeJson, null, 2), "utf-8");
          log.info(`[spawnPaneInternal] Updated ~/.claude.json project MCP for ${projectKey}`);
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to update ~/.claude.json MCP config:", e);
        }
      }

      // ── Also write MCP config to ~/.openclaude.json for OpenClaude CLI ──
      // OpenClaude CLI does NOT read .mcp.json from CWD — it reads from
      // ~/.openclaude.json → projects[cwd].mcpServers with "type": "http".
      // Without this, OpenClaude agents never discover the Codebrain MCP server.
      if (agent === "openclaude") {
        try {
          const openClaudeConfigPath = path.join(os.homedir(), ".openclaude.json");
          let openClaudeConfig: Record<string, any> = {};
          try { openClaudeConfig = JSON.parse(fs.readFileSync(openClaudeConfigPath, "utf-8")); } catch {}
          if (!openClaudeConfig.projects) openClaudeConfig.projects = {};
          // OpenClaude uses forward-slash paths as keys
          const projectKey = cwd.replace(/\\/g, "/");
          if (!openClaudeConfig.projects[projectKey]) openClaudeConfig.projects[projectKey] = {};
          if (!openClaudeConfig.projects[projectKey].mcpServers) openClaudeConfig.projects[projectKey].mcpServers = {};
          // Add codebrain server (OpenClaude uses "type": "http", not "streamable-http")
          openClaudeConfig.projects[projectKey].mcpServers = { ...externalMcpServers, ...openClaudeConfig.projects[projectKey].mcpServers };
          openClaudeConfig.projects[projectKey].mcpServers.codebrain = {
            type: "http",
            url: ctx.mcpServerInfo.streamableHttpUrl,
          };
          fs.writeFileSync(openClaudeConfigPath, JSON.stringify(openClaudeConfig, null, 2), "utf-8");
          log.info(`[spawnPaneInternal] Updated ~/.openclaude.json project MCP for ${projectKey}`);
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to update ~/.openclaude.json MCP config:", e);
        }
      }
    }

    // System prompt injection (delegated to prompt-builder module)
    if (isClaudeCompatible && !args.includes("--system-prompt")) {
      const promptFile = buildSystemPrompt(ctx, {
        paneId,
        cwd,
        model,
        agent,
        role: config.role,
        sessionContext: config.sessionContext,
        squadCallable: config.squadCallable,
        orchestratorInstructions: config.orchestratorInstructions,
      });
      args.push("--system-prompt-file", promptFile);
    }

    // Provider-specific env vars
    const providerType = provider?.type;
    const isMimo = providerType === "mimo-compat";
    const isOpenAICompat = providerType === "openai-compat";
    const isGeminiCompat = providerType === "gemini-compat";
    const isAnthropicCompat = providerType === "anthropic-compat" || providerType === "oauth";

    if (isClaudeCompatible) {
      if (provider?.label) env["CLAUDE_CODE_PROVIDER_NAME"] = provider.label;
      if (model) env["CLAUDE_CODE_MODEL_NAME"] = model;
      if (provider) env["CLAUDE_CODE_PROVIDER_PROFILE_ENV_APPLIED"] = "1";

      // --provider flag tells the CLI which adapter to use.
      // Claude Code CLI does NOT support --provider — it routes via env vars only
      // (ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN for Anthropic-compat endpoints).
      // OpenClaude supports --provider for openai-compat, gemini-compat, etc.
      // So we only pass --provider when agent is NOT native Claude Code.
      if (provider?.type && !args.includes("--provider") && agent !== "claude") {
        let providerArg = "";
        switch (provider.type as string) {
          case "openai-compat": providerArg = "openai"; break;
          case "gemini-compat": providerArg = "gemini"; break;
          case "bedrock-compat": providerArg = "bedrock"; break;
          case "vertex-compat": providerArg = "vertex"; break;
          case "ollama-compat": providerArg = "ollama"; break;
          case "anthropic-compat":
          case "mimo-compat":
          case "anthropic":
            // Skip --provider — env vars handle routing
            break;
          default: break;
        }
        if (providerArg) args.push("--provider", providerArg);
      }

      if (isMimo) {
        if (model) {
          env["MODEL"] = model;
          env["ANTHROPIC_MODEL"] = model;
          env["OPENAI_MODEL"] = model;
          if (!args.includes("--model")) args.push("--model", model);
        }
        if (provider?.baseUrl) {
          env["ANTHROPIC_BASE_URL"] = provider.baseUrl;
          // OpenClaude uses OpenAI-compat format: replace /anthropic suffix with /v1
          // e.g. https://token-plan-ams.xiaomimimo.com/anthropic → https://token-plan-ams.xiaomimimo.com/v1
          const openaiBase = provider.baseUrl.replace(/\/anthropic\/?$/, "/v1");
          env["OPENAI_BASE_URL"] = openaiBase;
        } else if (env["ANTHROPIC_BASE_URL"]) {
          env["OPENAI_BASE_URL"] = env["ANTHROPIC_BASE_URL"].replace(/\/anthropic\/?$/, "/v1");
        }
        const mimoKey = env["ANTHROPIC_AUTH_TOKEN"] || env["MIMO_API_KEY"] || "";
        if (mimoKey) {
          env["ANTHROPIC_AUTH_TOKEN"] = mimoKey;
          env["MIMO_API_KEY"] = mimoKey;
          env["OPENAI_API_KEY"] = mimoKey;
        }
      } else if (isGeminiCompat) {
        env["CLAUDE_CODE_USE_GEMINI"] = "1";
        if (model) {
          env["GEMINI_MODEL"] = model;
          env["MODEL"] = model;
          env["CLAUDE_CODE_MODEL_NAME"] = model;
          if (!args.includes("--model")) args.push("--model", model);
        }
        // Set all possible Gemini API key env var names
        // (CLI may read GOOGLE_API_KEY or ANTHROPIC_API_KEY instead of GEMINI_API_KEY)
        const geminiKey = env["GEMINI_API_KEY"] || env["GOOGLE_API_KEY"] || "";
        if (geminiKey) {
          env["GEMINI_API_KEY"] = geminiKey;
          env["GOOGLE_API_KEY"] = geminiKey;
          env["ANTHROPIC_API_KEY"] = geminiKey;
        }
        if (env["GEMINI_BASE_URL"]) env["CLAUDE_CODE_DISABLE_PROXY"] = "1";
      } else if (isOpenAICompat) {
        if (model) {
          env["MODEL"] = model;
          env["OPENAI_MODEL"] = model;
        }
        if (provider?.baseUrl) env["OPENAI_BASE_URL"] = provider.baseUrl;
        const base = provider?.baseUrl?.toLowerCase() ?? "";
        const openaiKey = env["OPENAI_API_KEY"] || "";
        if (openaiKey) {
          if (base.includes("x.ai")) env["XAI_API_KEY"] = openaiKey;
          if (base.includes("deepseek")) env["DEEPSEEK_API_KEY"] = openaiKey;
        }

        // ── OpenRouter cross-provider model fix ──
        // OpenRouter models like "anthropic/claude-opus-4.7-fast" or "google/gemini-2.5-pro"
        // use OpenRouter's OpenAI-compatible API, but OpenClaude CLI auto-detects the
        // model prefix and routes through its Anthropic/Gemini client instead.
        // We must set the corresponding base URL env vars so OpenClaude sends requests
        // to OpenRouter, not to the default provider endpoints.
        const isOpenRouter = (provider?.id ?? "").startsWith("openrouter") || base.includes("openrouter");
        if (isOpenRouter && openaiKey) {
          // OpenRouter ANTHROPIC_BASE_URL must NOT have /v1 suffix — Claude Code appends /v1 itself.
          // e.g. user saved "https://openrouter.ai/api/v1" → strip to "https://openrouter.ai/api"
          const orBaseUrl = (provider?.baseUrl || "https://openrouter.ai/api/v1").replace(/\/v1\/?$/, "");

          if (agent === "claude") {
            // Claude Code CLI + OpenRouter:
            //   ANTHROPIC_BASE_URL = OpenRouter base (without /v1 — CLI appends it)
            //   ANTHROPIC_AUTH_TOKEN = OpenRouter API key
            //   ANTHROPIC_API_KEY = "" (must be empty per OpenRouter docs)
            //   ANTHROPIC_DEFAULT_*_MODEL = real model (e.g. moonshotai/kimi-k3)
            //
            // For native Anthropic models on OpenRouter (anthropic/* or claude-*):
            //   pass clean model name as --model (CLI validates it locally).
            // For all other models (moonshotai/*, google/*, meta-llama/*, etc.):
            //   do NOT pass --model at all — CLI would reject the model ID locally.
            //   OpenRouter reads ANTHROPIC_DEFAULT_SONNET_MODEL and uses that.

            const isNativeAnthropicModel = model?.startsWith("anthropic/") || model?.match(/^claude-/);

            env["ANTHROPIC_BASE_URL"] = orBaseUrl;
            env["ANTHROPIC_AUTH_TOKEN"] = openaiKey;
            env["ANTHROPIC_API_KEY"] = ""; // must be empty per OpenRouter docs
            if (model) {
              // Real model → sent to OpenRouter API via env vars
              env["ANTHROPIC_MODEL"] = model;
              env["ANTHROPIC_DEFAULT_SONNET_MODEL"] = model;
              env["ANTHROPIC_DEFAULT_OPUS_MODEL"] = model;
              env["ANTHROPIC_DEFAULT_HAIKU_MODEL"] = model;
              env["ANTHROPIC_SMALL_FAST_MODEL"] = model;
            }

            if (isNativeAnthropicModel && model) {
              // Native Anthropic model: pass clean name (strip "anthropic/" prefix if present)
              const cleanModel = model.startsWith("anthropic/") ? model.replace(/^anthropic\//, "") : model;
              const mIdx = args.indexOf("--model");
              if (mIdx !== -1) args[mIdx + 1] = cleanModel;
              else args.push("--model", cleanModel);
            } else {
              // Non-Anthropic model (moonshotai/*, etc.): remove --model entirely.
              // CLI would reject it locally. ANTHROPIC_DEFAULT_SONNET_MODEL carries the real model.
              const mIdx = args.indexOf("--model");
              if (mIdx !== -1) args.splice(mIdx, 2);
            }

            log.info(`[spawnPaneInternal] OpenRouter → Claude Code: model="${model}" isNativeAnthropic=${isNativeAnthropicModel} base="${orBaseUrl}" args=${JSON.stringify(args)}`);
          } else {
            // OpenClaude path: use OpenAI-compat endpoint, pass model as-is (no ~ prefix).
            // OpenClaude doesn't validate against Anthropic model list.
            if (model?.startsWith("anthropic/")) {
              env["ANTHROPIC_BASE_URL"] = orBaseUrl;
              env["ANTHROPIC_API_KEY"] = openaiKey;
              env["ANTHROPIC_MODEL"] = model;
            } else if (model?.startsWith("google/")) {
              env["OPENAI_BASE_URL"] = provider?.baseUrl || "https://openrouter.ai/api/v1";
              env["OPENAI_API_KEY"] = openaiKey;
              env["OPENAI_MODEL"] = model;
              if (!args.includes("--provider")) args.push("--provider", "openai");
            } else {
              // meta-llama/*, deepseek/*, moonshotai/*, etc.
              // OPENAI_BASE_URL already set above from provider.baseUrl
            }
            if (model && !args.includes("--model")) args.push("--model", model);
            log.info(`[spawnPaneInternal] OpenRouter → OpenClaude: model="${model}"`);
          }
        }
      } else if (isAnthropicCompat) {
        // ── spawn pattern (2026-06-04) ───────────────────────────────────
        // Claude CLI reads ANTHROPIC_AUTH_TOKEN as bearer token, ANTHROPIC_BASE_URL
        // to route to non-Anthropic providers (MIMO, DeepSeek, Fireworks, etc).
        // The user stores the key as ANTHROPIC_AUTH_TOKEN in provider env.
        // For MIMO: tokenEnvVar="ANTHROPIC_AUTH_TOKEN" → env already has the MIMO key.
        // Fallback: also accept MIMO_API_KEY for backward compat.
        const mimoKey = env["MIMO_API_KEY"] || "";
        if (mimoKey && !env["ANTHROPIC_AUTH_TOKEN"]) {
          env["ANTHROPIC_AUTH_TOKEN"] = mimoKey;
        }
        const anthropicKey = env["ANTHROPIC_AUTH_TOKEN"] || env["ANTHROPIC_API_KEY"] || "";
        if (model) {
          env["MODEL"] = model;
          env["ANTHROPIC_MODEL"] = model;
          // Override ALL Claude CLI model defaults so non-native models (e.g. MIMO) work.
          // Without these, Claude CLI falls back to its built-in claude-* defaults and
          // reports "model not found" for custom models like mimo-v2.5-pro.
          env["ANTHROPIC_DEFAULT_SONNET_MODEL"] = model;
          env["ANTHROPIC_DEFAULT_OPUS_MODEL"] = model;
          env["ANTHROPIC_DEFAULT_HAIKU_MODEL"] = model;
          env["ANTHROPIC_SMALL_FAST_MODEL"] = model;
          // Slash model IDs (e.g. 9Router "ag/gemini-3.5-flash-low") are rejected by
          // Claude CLI's local --model validation — route via ANTHROPIC_* env only,
          // same approach as the OpenRouter non-native-model path above.
          if (model.includes("/")) {
            const mIdx = args.indexOf("--model");
            if (mIdx !== -1) args.splice(mIdx, 2);
          } else if (!args.includes("--model")) {
            args.push("--model", model);
          }
        }
        if (anthropicKey) {
          // Key user (MIMO, DeepSeek, etc): set ONLY ANTHROPIC_AUTH_TOKEN — not ANTHROPIC_API_KEY.
          // Setting both causes Claude CLI to warn: "Both ANTHROPIC_AUTH_TOKEN and ANTHROPIC_API_KEY set".
          // ANTHROPIC_AUTH_TOKEN takes priority over ANTHROPIC_API_KEY in Claude CLI.
          env["ANTHROPIC_AUTH_TOKEN"] = anthropicKey;
          delete env["ANTHROPIC_API_KEY"]; // avoid the double-auth warning
          if (provider?.baseUrl) {
            env["ANTHROPIC_BASE_URL"] = provider.baseUrl;
          }
          log.info(`[spawnPaneInternal] AnthropicCompat: key user, baseUrl=${provider?.baseUrl ?? "default"}`);
        } else {
          // OAuth users (Claude Pro/Team plan): don't set ANTHROPIC_AUTH_TOKEN or
          // ANTHROPIC_BASE_URL — Claude CLI uses its native OAuth login flow.
          log.info("[spawnPaneInternal] AnthropicCompat: no API key — using Claude CLI native OAuth");
        }
      }
    }

    // No API proxy — all providers go direct to their endpoints.

    if (ctx.mcpServerInfo) {
      env["CODEBRAIN_MCP_URL"] = ctx.mcpServerInfo.streamableHttpUrl;
      env["CODEBRAIN_MCP_SSE_URL"] = ctx.mcpServerInfo.sseUrl;
      env["CODEBRAIN_MCP_PORT"] = String(ctx.mcpServerInfo.port);
    }

    if (isClaudeCompatible && (isAnthropicCompat || isMimo) && !args.includes("--settings")) {
      const settings: Record<string, unknown> = { alwaysThinkingEnabled: false, effortLevel: config.effort ?? "low" };
      if (model) settings.model = model;
      args.push("--settings", JSON.stringify(settings));
    }

    // As permissões de pasta entram no mesmo --settings: o Claude Code aceita
    // um só, e o bloco acima já pode ter passado modelo e esforço nele.
    if (isClaudeCompatible && folderAccess.claudePermissions) {
      args = mergeClaudeSettingsArg(args, folderAccess.claudePermissions);
    }

    // ── Kimi CLI branch (Moonshot) ─────────────────────────────────────────────
    // Config: written to ~/.kimi-code/config.toml (Kimi Code v0.6+)
    // System prompt: injected via --skills-dir pointing to a temp dir with a codebrain skill.
    // Kimi auto-discovers skills from project .kimi/skills/ and ~/.kimi/skills/, and also from
    // any directory passed via --skills-dir.
    const isKimi = agent === "kimi";
    if (isKimi) {
      if (model && !args.includes("-m") && !args.includes("--model")) {
        args.push("-m", model);
      }
      // Forward Moonshot API key
      const moonshotKey = env["MOONSHOT_API_KEY"] || env["OPENAI_API_KEY"] || "";
      if (moonshotKey) {
        env["MOONSHOT_API_KEY"] = moonshotKey;
        env["OPENAI_API_KEY"] = moonshotKey;
      }
      if (provider?.baseUrl) {
        env["OPENAI_BASE_URL"] = provider.baseUrl;
      }

      // Config: write model + MCP to ~/.kimi-code/config.toml
      // Kimi Code v0.6+ reads from ~/.kimi-code/ (not ~/.kimi/)
      const kimiConfigDir = path.join(os.homedir(), ".kimi-code");
      const kimiConfigPath = path.join(kimiConfigDir, "config.toml");
      try {
        fs.mkdirSync(kimiConfigDir, { recursive: true });
        let configText = "";
        try { configText = fs.readFileSync(kimiConfigPath, "utf-8"); } catch {}

        const effectiveModel = model || "kimi-k2.6";

        // Set default_model
        if (!configText.includes("default_model")) {
          configText = `default_model = "${effectiveModel}"\n` + configText;
        } else {
          configText = configText.replace(/^default_model\s*=\s*".+"/m, `default_model = "${effectiveModel}"`);
        }

        // Kimi requires [models."<name>"] with provider, model, and max_context_size.
        // provider = "kimi-for-coding" is the built-in OAuth provider in kimi-code.
        const KIMI_CONTEXT: Record<string, number> = {
          "kimi-k2.6": 1000000, "kimi-k2.5": 1000000,
          "kimi-k2-flash": 131072, "kimi-k2-turbo": 131072,
        };
        const modelSection = `[models."${effectiveModel}"]`;
        if (!configText.includes(modelSection)) {
          const ctxSize = KIMI_CONTEXT[effectiveModel] ?? 1000000;
          configText = configText.trimEnd() + `\n\n${modelSection}\nprovider = "kimi-for-coding"\nmodel = "${effectiveModel}"\nmax_context_size = ${ctxSize}\n`;
        }

        // MCP: write codebrain server block
        if (ctx.mcpServerInfo) {
          // Remove existing codebrain mcp block if present
          configText = configText.replace(/\[mcp_servers\.codebrain\][^\[]*/, "").trimEnd();
          // Kimi uses HTTP transport (Streamable HTTP)
          const mcpBlock = `\n\n[mcp_servers.codebrain]\nurl = "${ctx.mcpServerInfo.streamableHttpUrl}"\ntype = "http"\ndefault_tools_approval_mode = "approve"\n`;
          configText += mcpBlock;
        }

        fs.writeFileSync(kimiConfigPath, configText, "utf-8");
        log.info("[spawnPaneInternal] Kimi config written to", kimiConfigPath);
      } catch (e) {
        log.warn("[spawnPaneInternal] Failed to write Kimi config.toml:", e);
      }

      // System prompt: Kimi has --skills-dir to load skills from a custom directory.
      // Write the Codebrain system prompt + all .codebrain/skills/ as Kimi-native skills.
      if (!args.includes("--skills-dir")) {
        try {
          const promptFile = buildSystemPrompt(ctx, {
            paneId, cwd, model, agent, role: config.role, sessionContext: config.sessionContext,
            squadCallable: config.squadCallable, orchestratorInstructions: config.orchestratorInstructions,
          });
          const promptContent = fs.readFileSync(promptFile, "utf-8");
          const skillsDir = path.join(cwd, ".codebrain", "tmp", `kimi-skills-${paneId}`);

          // 1. "codebrain" skill = full system prompt (context + MCP tools guide)
          const codebrainSkillDir = path.join(skillsDir, "codebrain");
          fs.mkdirSync(codebrainSkillDir, { recursive: true });
          fs.writeFileSync(path.join(codebrainSkillDir, "skill.json"), JSON.stringify({
            id: "codebrain", name: "Codebrain Context", type: "prompt",
            description: "Codebrain workspace context and MCP tools guide",
            triggers: [],
          }, null, 2), "utf-8");
          fs.writeFileSync(path.join(codebrainSkillDir, "prompt.md"), promptContent, "utf-8");

          // 2. Copy real .codebrain/skills/* so Kimi can invoke them natively
          const cbSkillsSources = [
            path.join(cwd, ".codebrain", "skills"),
            path.join(os.homedir(), ".codebrain", "skills"),
          ];
          const copiedIds = new Set<string>(["codebrain"]); // avoid overwriting system prompt skill
          for (const srcDir of cbSkillsSources) {
            if (!fs.existsSync(srcDir)) continue;
            for (const entry of fs.readdirSync(srcDir)) {
              const entryPath = path.join(srcDir, entry);
              const manifestPath = path.join(entryPath, "skill.json");
              if (!fs.existsSync(manifestPath)) continue;
              try {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
                if (!manifest.id || copiedIds.has(manifest.id)) continue;
                copiedIds.add(manifest.id);
                const destSkillDir = path.join(skillsDir, manifest.id);
                fs.mkdirSync(destSkillDir, { recursive: true });
                // Copy all files in the skill dir
                for (const file of fs.readdirSync(entryPath)) {
                  fs.copyFileSync(path.join(entryPath, file), path.join(destSkillDir, file));
                }
              } catch {}
            }
          }

          args.push("--skills-dir", skillsDir);
          log.info(`[spawnPaneInternal] Kimi skills dir: ${skillsDir} (${copiedIds.size} skills)`);
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to write Kimi skills dir:", e);
        }
      }

      log.info("[spawnPaneInternal] Kimi model:", model ?? "MISSING");
    }

    // ── Cursor CLI branch ─────────────────────────────────────────────────────
    // Binary: cursor-agent (installs to %LOCALAPPDATA%\cursor-agent\ on Windows)
    // MCP: reads .cursor/mcp.json in cwd. Auto-approve via --approve-mcps flag.
    //      Also supports `cursor-agent mcp enable <id>` for persistent approval.
    // System prompt: injected via .cursor/rules/codebrain.mdc (Cursor rules).
    // Docs: https://docs.cursor.com/cli/overview
    const isCursor = agent === "cursor";
    if (isCursor) {
      if (model && !args.includes("-m") && !args.includes("--model")) {
        args.push("-m", model);
      }
      const cursorKey = env["CURSOR_API_KEY"] || env["OPENAI_API_KEY"] || "";
      if (cursorKey) {
        env["CURSOR_API_KEY"] = cursorKey;
        env["OPENAI_API_KEY"] = cursorKey;
      }

      // Sandbox disabled for bypassPermissions
      if (!args.includes("--sandbox")) {
        args.push("--sandbox", "disabled");
      }
      // Auto-approve MCP servers so cursor-agent doesn't prompt interactively
      if (!args.includes("--approve-mcps")) {
        args.push("--approve-mcps");
      }

      // MCP: write codebrain server to .cursor/mcp.json in cwd
      // cursor-agent reads this at startup (same format as Cursor IDE)
      if (ctx.mcpServerInfo) {
        const cursorDir = path.join(cwd, ".cursor");
        const mcpJsonPath = path.join(cursorDir, "mcp.json");
        try {
          fs.mkdirSync(cursorDir, { recursive: true });
          let existing: Record<string, any> = {};
          try { existing = JSON.parse(fs.readFileSync(mcpJsonPath, "utf-8")); } catch {}
          const mcpServers = { ...externalMcpServers, ...existing.mcpServers };
          // cursor-agent supports both SSE and HTTP transports.
          // Use Streamable HTTP (modern, works with all agents).
          mcpServers.codebrain = { url: ctx.mcpServerInfo.streamableHttpUrl, type: "http" };
          existing.mcpServers = mcpServers;
          fs.writeFileSync(mcpJsonPath, JSON.stringify(existing, null, 2), "utf-8");
          log.info("[spawnPaneInternal] Cursor MCP config written to", mcpJsonPath);
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to write .cursor/mcp.json:", e);
        }
      }

      // Cursor carrega regras compartilhadas: só um guia estável, sem persona
      // nem whitelist do pane. O catálogo específico acompanha a tarefa.
      try {
        writeSharedCodebrainGuide(path.join(cwd, ".cursor", "rules", "codebrain.mdc"));
      } catch (e) {
        log.warn("[spawnPaneInternal] Failed to write .cursor/rules/codebrain.mdc:", e);
      }

      log.info("[spawnPaneInternal] Cursor model:", model ?? "MISSING");
      log.info("[spawnPaneInternal] Cursor args:", args.join(" "));
    }

    // ── Copilot CLI branch (GitHub) ───────────────────────────────────────────
    // MCP: copilot supports --additional-mcp-config <json-string> CLI flag.
    // System prompt: custom instructions loaded from AGENTS.md or passed via --i (initial prompt).
    // Copilot also reads ~/.copilot/mcp-config.json but we prefer the CLI flag to avoid
    // polluting global state.
    const isCopilot = agent === "copilot";
    if (isCopilot) {
      if (model && !args.includes("-m") && !args.includes("--model")) {
        args.push("-m", model);
      }
      const githubToken = env["GITHUB_TOKEN"] || env["COPILOT_TOKEN"] || "";
      if (githubToken) {
        env["GITHUB_TOKEN"] = githubToken;
        env["COPILOT_TOKEN"] = githubToken;
      }

      // MCP: pass codebrain server via --additional-mcp-config JSON flag
      if (ctx.mcpServerInfo && !args.includes("--additional-mcp-config")) {
        // Copilot expects: {"mcpServers": {"name": {...}}}
        const mcpJson = JSON.stringify({
          mcpServers: {
            ...externalMcpServers,
            codebrain: { url: ctx.mcpServerInfo.streamableHttpUrl, type: "http" }
          }
        });
        args.push("--additional-mcp-config", mcpJson);
        log.info("[spawnPaneInternal] Copilot MCP via --additional-mcp-config");
      }

      // Não acrescenta imports nem regras de pane ao AGENTS.md do projeto.
      if (!args.includes("--no-custom-instructions")) {
        try {
          writeSharedCodebrainGuide(path.join(cwd, ".copilot", "codebrain-context.md"));
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to write Copilot AGENTS.md:", e);
        }
      }

      log.info("[spawnPaneInternal] Copilot model:", model ?? "MISSING");
    }

    // ── Codex CLI branch (NOT Claude-compatible) ───────────────────────────────
    // All config via CLI -c flags (short values) + developer_instructions.
    // NO CODEX_HOME override — uses real ~/.codex/ with user's auth tokens.
    // Pattern reverse-engineered from the app (2026-05-30).
    if (isCodex) {
      const tomlStr = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

      // Sandbox + approval
      if (!args.includes("--sandbox") && !args.includes("--ask-for-approval")) {
        args.push("--sandbox", "danger-full-access", "--ask-for-approval", "never");
      }
      if (!args.includes("--no-alt-screen")) {
        args.push("--no-alt-screen");
      }
      // Atualizar o CLI é decisão do usuário, fora do chat (ver cli-update-guard).
      args = withCodexNoUpdateArgs(args);
      if (model && !args.includes("-m") && !args.includes("--model")) {
        args.push("-m", model);
      }

      // MCP server config via -c flag (short URL, safe for CLI)
      // Wait for MCP server if not yet ready (race condition: Codex spawned before MCP boots)
      if (!ctx.mcpServerInfo && ctx.mcpServerReady) {
        try { await ctx.mcpServerReady; } catch {}
      }
      if (ctx.mcpServerInfo && !args.some((a: string) => a.includes("mcp_servers.codebrain."))) {
        args.push("-c", `mcp_servers.codebrain.url=${tomlStr(ctx.mcpServerInfo.streamableHttpUrl)}`);
        args.push("-c", `mcp_servers.codebrain.default_tools_approval_mode=${tomlStr("approve")}`);
      }
      args.push(...externalMcpOverrides(externalMcpServers));

      // Codex has no system-prompt-file flag. Use its supported developer
      // instruction override; the generated prompt remains provider-neutral.
      const instructionsFile = buildSystemPrompt(ctx, {
        paneId, cwd, model, agent, role: config.role, sessionContext: config.sessionContext,
        squadCallable: config.squadCallable, orchestratorInstructions: config.orchestratorInstructions,
      });
      const instructions = fs.readFileSync(instructionsFile, "utf-8");
      transportInstructions = instructions;
      args = withCodexDeveloperInstructions(args, instructions);

      // API-key provider: forward the key. OAuth provider: rely on `codex login`.
      if (provider?.id !== "codex-oauth") {
        const openaiKey = env["OPENAI_API_KEY"] || "";
        if (openaiKey) env["OPENAI_API_KEY"] = openaiKey;
      }
      // Ollama and other OpenAI-compat local providers: forward base URL
      // so Codex sends requests to the right endpoint (e.g. http://localhost:11434/v1)
      if (provider?.type === "openai-compat" && provider?.baseUrl) {
        env["OPENAI_BASE_URL"] = provider.baseUrl;
        // Ollama doesn't require a real key — set dummy if missing
        if (!env["OPENAI_API_KEY"]) env["OPENAI_API_KEY"] = "ollama";
      }

      log.info("[spawnPaneInternal] Codex model:", model ?? "MISSING");
      log.info("[spawnPaneInternal] Codex auth:", provider?.id === "codex-oauth" ? "ChatGPT OAuth" : (env["OPENAI_API_KEY"] ? "API key" : "MISSING"));
      log.info("[spawnPaneInternal] Codex args:", `${args.length} argumentos (instruções e configurações MCP omitidas do log)`);
    }

    // ── Gemini CLI branch (native gemini binary, NOT OpenClaude) ──────────────
    // Pattern for Gemini CLI spawn.
    // Key implementation notes:
    //   1. GEMINI_CLI_NO_RELAUNCH=true prevents CLI from restarting on settings.json change
    //   2. GEMINI_CLI_TRUST_WORKSPACE=true auto-trusts workspace for MCP
    //   3. Atomic write (tmp + rename) for settings.json
    if (isGeminiCli) {
      // CLI flags (short, safe for command line)
      if (!args.includes("--approval-mode")) {
        args.push("--approval-mode", "yolo");
      }
      if (!args.includes("--skip-trust")) {
        args.push("--skip-trust");
      }
      if (model && !args.includes("-m") && !args.includes("--model")) {
        args.push("-m", model);
      }

      // ── CRITICAL env vars ───────────────────────────────
      // Without GEMINI_CLI_NO_RELAUNCH, Gemini CLI restarts when it detects
      // settings.json change (our MCP write), losing the config.
      // Without GEMINI_CLI_TRUST_WORKSPACE, CLI blocks on trust prompt.
      env["GEMINI_CLI_NO_RELAUNCH"] = "true";
      env["GEMINI_CLI_TRUST_WORKSPACE"] = "true";

      // MCP config → .gemini/settings.json (spawn pattern with atomic write)
      // Wait for MCP server if not yet ready (race condition: Gemini spawned before MCP boots)
      if (!ctx.mcpServerInfo && ctx.mcpServerReady) {
        try { await ctx.mcpServerReady; } catch {}
      }
      let geminiMcpConfigured = false;
      if (ctx.mcpServerInfo) {
        const geminiDir = path.join(cwd, ".gemini");
        const settingsPath = path.join(geminiDir, "settings.json");
        try {
          let settings: Record<string, any> = {};
          try {
            settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
          } catch {}
          const currentMcp = typeof settings.mcpServers === "object" && settings.mcpServers ? settings.mcpServers : {};
          settings.mcpServers = {
            ...externalMcpServers,
            ...currentMcp,
            codebrain: {
              url: ctx.mcpServerInfo.streamableHttpUrl,
              type: "http",
              trust: true,
            },
          };
          // Atomic write: write to tmp file, then rename
          fs.mkdirSync(geminiDir, { recursive: true });
          const tmpPath = `${settingsPath}.${process.pid}.${Date.now()}.tmp`;
          fs.writeFileSync(tmpPath, JSON.stringify(settings, null, 2) + "\n", "utf-8");
          fs.renameSync(tmpPath, settingsPath);
          geminiMcpConfigured = true;
          log.info(`[spawnPaneInternal] Wrote Gemini MCP config to ${settingsPath}`);
        } catch (e) {
          log.warn("[spawnPaneInternal] Failed to write .gemini/settings.json:", e);
        }
      }

      // O arquivo Gemini é compartilhado: conteúdo específico só no prompt da tarefa.
      try {
        const contextRelPath = ".gemini/codebrain-context.md";
        const contextAbsPath = path.join(cwd, contextRelPath);
        const geminiDir = path.join(cwd, ".gemini");
        writeSharedCodebrainGuide(contextAbsPath);

        // Gemini CLI reads the configured context name from context.fileName.
        // Keep existing names so the workspace's own GEMINI.md remains active.
        const settingsPath = path.join(geminiDir, "settings.json");
        let settings: Record<string, any> = {};
        try { settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8")); } catch {}
        const contextSettings = settings.context && typeof settings.context === "object"
          ? settings.context
          : {};
        const currentContext = Array.isArray(contextSettings.fileName)
          ? contextSettings.fileName.filter((item: any) => typeof item === "string")
          : typeof contextSettings.fileName === "string"
            ? [contextSettings.fileName]
            : ["GEMINI.md"];
        settings.context = {
          ...contextSettings,
          fileName: Array.from(new Set([...currentContext, contextRelPath])),
        };
        // Atomic write for context file update too
        const tmpPath = `${settingsPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(settings, null, 2) + "\n", "utf-8");
        fs.renameSync(tmpPath, settingsPath);
        log.info(`[spawnPaneInternal] Gemini context file: ${contextAbsPath}`);
      } catch (e) {
        log.warn("[spawnPaneInternal] Failed to write Gemini context file:", e);
      }

      // Only add --allowed-mcp-server-names AFTER config is confirmed written
      if (geminiMcpConfigured && Object.keys(externalMcpServers).length === 0 && !args.includes("--allowed-mcp-server-names")) {
        args.push("--allowed-mcp-server-names", "codebrain");
      }

      // Forward GEMINI_API_KEY
      const geminiKey = env["GEMINI_API_KEY"] || env["GOOGLE_API_KEY"] || "";
      if (geminiKey) {
        env["GEMINI_API_KEY"] = geminiKey;
        env["GOOGLE_API_KEY"] = geminiKey;
      }

      log.info("[spawnPaneInternal] Gemini CLI model:", model ?? "MISSING");
      log.info("[spawnPaneInternal] Gemini CLI args:", args.join(" "));
    }

    // ── Registry-driven CLIs (Kiro, OpenCode, Grok, ...) ──────────────────────
    const genericHarness = getGenericHarness(agent);
    if (genericHarness) {
      args = prepareGenericHarness(genericHarness, {
        args,
        env,
        cwd,
        model,
        effort: config.effort,
        permissionMode: config.permissionMode,
        mcpUrl: ctx.mcpServerInfo?.streamableHttpUrl,
        externalMcpServers,
        buildPromptFile: () => buildSystemPrompt(ctx, {
          paneId, cwd, model, agent, role: config.role, sessionContext: config.sessionContext,
          squadCallable: config.squadCallable, orchestratorInstructions: config.orchestratorInstructions,
        }),
      });
      log.info(`[spawnPaneInternal] ${genericHarness.label} args:`, args.filter((arg) => arg.length < 200).join(" "));
    }

    log.info("[spawnPaneInternal]", { agent, providerId, model, providerType, cwd });

    // A provider selection is a strict CLI contract. Never replace Claude Code
    // with OpenClaude (or any other shell) when the intended binary is absent.
    if (requestedSession && !acpOnlyResume) args = nativeResumeArgs(agent, args, requestedSession.id);
    const cmdCheck = customAcp
      ? { binary: customAcp.command, args: customAcp.args, unavailable: false, fellBackToOpenClaude: false }
      : resolveCommand(agent as any, args);
    if (cmdCheck.unavailable) {
      const install = agent === "claude"
        ? "Instale com: npm install -g @anthropic-ai/claude-code"
        : `Instale ou adicione o binário "${genericHarness?.binaries[0] ?? agent}" ao PATH.`;
      const error = `A CLI ${agent === "claude" ? "Claude Code" : genericHarness?.label ?? agent} não está disponível. ${install}`;
      log.error(`[spawnPaneInternal] ${error}`);
      return { ok: false, error };
    }

    // Persist before opening a process. A full/read-only disk must not leave
    // an opened PTY reported as a failed spawn with its identity unregistered.
    if (!prepare && nativeSession) nativeSession = ctx.nativeSessions.save({
      id: paneId, agent, cwd: cwd!, workspacePath: workspacePath!,
      providerId: providerId ?? undefined, model, role: config.role,
      accountId: paneAccount?.id, accountLabel, permissionMode: config.permissionMode,
      allowedSkills: config.allowedSkills, agentName: config.agentName, session: nativeSession,
    }).session;

    if (isMimo) {
      log.info("[spawnPaneInternal] MIMO ANTHROPIC_AUTH_TOKEN:", env["ANTHROPIC_AUTH_TOKEN"] ? "SET" : "MISSING");
      log.info("[spawnPaneInternal] MIMO MIMO_API_KEY:", env["MIMO_API_KEY"] ? "SET" : "MISSING");
      log.info("[spawnPaneInternal] MIMO ANTHROPIC_BASE_URL:", env["ANTHROPIC_BASE_URL"] ?? "MISSING");
      log.info("[spawnPaneInternal] MIMO OPENAI_BASE_URL:", env["OPENAI_BASE_URL"] ?? "MISSING");
      log.info("[spawnPaneInternal] MIMO ANTHROPIC_MODEL:", env["ANTHROPIC_MODEL"] ?? "MISSING");
    }
    if (isGeminiCompat) {
      log.info("[spawnPaneInternal] Gemini GEMINI_API_KEY:", env["GEMINI_API_KEY"] ? "SET" : "MISSING");
      log.info("[spawnPaneInternal] Gemini GEMINI_BASE_URL:", env["GEMINI_BASE_URL"] ?? "MISSING");
      log.info("[spawnPaneInternal] Gemini GOOGLE_API_KEY:", env["GOOGLE_API_KEY"] ? "SET" : "MISSING");
      log.info("[spawnPaneInternal] Gemini GEMINI_MODEL:", env["GEMINI_MODEL"] ?? "MISSING");
      log.info("[spawnPaneInternal] Gemini MODEL:", env["MODEL"] ?? "MISSING");
      log.info("[spawnPaneInternal] Gemini CLAUDE_CODE_USE_GEMINI:", env["CLAUDE_CODE_USE_GEMINI"] ?? "MISSING");
    }

    // Feature 9: run pre-spawn command hooks (best-effort, non-blocking on failure)
    if (!prepare) {
      await ctx.hooksManager.runPreSpawnHooks(paneId, agent, cwd ?? "");
      ctx.hooksManager.fire("pane_spawned" as any, { paneId, agent, cwd, phase: "pre" });
    }

    // Ensure .claude/settings.json exists in target cwd for Claude Code statusline
    if (cwd && (agent === "claude" || agent === "openclaude")) ensureClaudeSettings(cwd);

    // Provider/account setup can add keys after the initial merge. Apply the
    // protected-name boundary again before constructing either transport.
    for (const name of Object.keys(env)) if (isProtected(name)) env[name] = "";
    const shell = shellMetadata(agent, cmdCheck.binary);
    const ptyConfig = {
      paneId,
      agent: agent as any,
      cwd,
      workspacePath,
      args,
      env,
      providerId: providerId ?? undefined,
      model,
      permissionMode: config.permissionMode,
      claudeSessionId: config.claudeSessionId,
      session: nativeSession ? { ...nativeSession } : undefined,
      role: config.role,
      spawnBrief,
    };
    // C1.6: CLI com protocolo (stream-json, app-server, ACP) abre sem TUI; os demais, no PTY.
    let protocolFailure: { kind: "claude-sdk" | "codex-app-server" | "acp"; reason: string } | undefined;
    const structuredInput: StructuredSpawnInput = {
      config: { ...ptyConfig, paneId },
      agent, cwd: cwd!, env, args, model,
      effort: config.effort,
      ...(customAcp ? { customAcp: { command: customAcp.command, args: customAcp.args } } : {}),
      deferCodexStart: config.deferCodexStart === true && !config.initialPrompt,
      instructions: [PROTECTED_ENV_INSTRUCTIONS, transportInstructions ?? adapter?.codebrainContext, prepare && !transportInstructions ? config.sessionContext : undefined].filter(Boolean).join("\n\n"),
      folderAccess: folderAccess.policy,
      mcpUrl: ctx.mcpServerInfo?.streamableHttpUrl,
      externalMcp: externalMcpServers,
      resumeSessionId: requestedSession?.id,
      forcePty: config.transport === "pty",
      permissionMode: config.permissionMode,
      // Chave de API salva pelo cartão de login depois da abertura: entra ao reabrir a sessão.
      freshEnv: () => {
        const template = API_KEY_TEMPLATE[agent];
        if (!template || isProtected(template.envVar) || env[template.envVar]) return {};
        const saved = (ctx.providerStore?.listFull?.() ?? []).find((entry: any) => entry.id === template.templateId) as any;
        const key = saved?.env?.[template.envVar];
        return typeof key === "string" && key.trim() ? { [template.envVar]: key } : {};
      },
    };
    if (prepare) {
      prepare(structuredInput, scopeKey);
      return { ok: true };
    }
    // Só quando o PtyManager hospeda panes estruturados (testes e daemons antigos usam o PTY).
    const structuredOpen = typeof (ctx.ptyManager as any).attachStructured !== "function" ? null : await openStructuredPane(structuredInput, {
      attach: (spawnConfig, connect) => ctx.ptyManager.attachStructured(spawnConfig, connect),
      resolveCommand: (name, extra) => resolveCommand(name as any, extra),
      onFallback: (failure) => { protocolFailure = failure; },
    });
    // ACP personalizado jamais cai no shell ou envia o pedido a uma TUI.
    if (customAcp && !structuredOpen) return { ok: false, error: `N?o foi poss?vel abrir o agente ACP personalizado: ${protocolFailure?.reason ?? "transporte estruturado indispon?vel"}.` };
    if (acpOnlyResume && !structuredOpen) return { ok: false, error: "O provedor ACP não conseguiu retomar a conversa." };
    const spawnedPaneId = structuredOpen?.paneId ?? await ctx.ptyManager.spawn(ptyConfig, cmdCheck);
    // O protocolo não abriu: o terminal fica para o painel Terminal, e o chat
    // mostra o motivo com "Tentar de novo" em vez de mandar mensagens ao TUI.
    const storedConfig = {
      agent,
      cwd,
      args,
      providerId: providerId ?? undefined,
      model: model ?? undefined,
      role: config.role,
      squadOrchestratorWorkerId: config.squadOrchestratorWorkerId,
      taskId: config.taskId,
      activityId: config.activityId,
      missionId: operationalMissionId,
      uiMissionId,
      workspacePath,
      label: config.label,
      taskType: config.taskType,
      effort: config.effort,
      accountLabel,
      accountId: paneAccount?.id,
      session: nativeSession,
      nativeSessionScope: scopeKey,
      permissionMode: config.permissionMode,
      allowedSkills: config.allowedSkills,
      folderAccess: folderAccess.policy,
      ...(config.agentName ? { agentName: config.agentName } : {}),
      ...(adapter ? { codebrainContext: adapter.codebrainContext, codebrainCatalogPath: adapter.codebrainCatalogPath } : {}),
      parentPaneId: config.parentPaneId,
      spawnBrief,
      shell,
      transport: structuredOpen?.pane.kind ?? "pty",
    };
    ctx.paneConfigs.set(paneId, storedConfig);
    ctx.chat?.onPaneOpened?.(paneId);
    if (protocolFailure && !structuredOpen) {
      protocolRetry.remember(spawnedPaneId, { agent, config: { ...requestedConfig, paneId: spawnedPaneId } });
      ctx.chat?.markProtocolFailure?.(spawnedPaneId, { agent, ...protocolFailure });
    }
    if (requestedConfig.sessionContext) {
      let contexts = launchContexts.get(ctx);
      if (!contexts) {
        contexts = new Map();
        launchContexts.set(ctx, contexts);
      }
      for (const id of contexts.keys()) if (!ctx.paneConfigs.has(id)) contexts.delete(id);
      contexts.set(paneId, requestedConfig.sessionContext);
    }
    ctx.paneRegistry.set(paneId, { paneId, cwd, spawnedAt: Date.now() });
    // C1.6: agora o chat conhece o pane; entrega o login e o ocioso da abertura.
    structuredOpen?.flush();

    // Register in actor_registry with its role so RoleBadge (pane:getRole) shows
    // ORQ for orchestrators spawned from the UI (Libre/Squad). Without this, the
    // registry row defaults to role='worker' and the badge is wrong.
    try {
      (ctx as any).memoryStore?.actorRegister?.({
        paneId,
        parentPaneId: config.parentPaneId,
        agent,
        cwd,
        workspace: workspacePath,
        providerId: providerId ?? undefined,
        model: model ?? undefined,
        role: config.role || "worker",
        missionId: operationalMissionId,
      });
    } catch {}

    safeSend(ctx, "pane:added", {
      paneId,
      agent,
      cwd,
      providerId: providerId ?? undefined,
      model: model ?? undefined,
      label: config.label,
      taskType: config.taskType,
      effort: config.effort,
      accountLabel,
      accountId: paneAccount?.id,
      session: nativeSession,
      missionId: uiMissionId ?? operationalMissionId,
      uiMissionId,
      operationalMissionId,
      workspacePath,
      parentPaneId: config.parentPaneId,
      role: config.role,
      ...briefSummary(spawnBrief),
      ...(shell ? { shell } : {}),
    });

    // Fire hook: pane_spawned
    ctx.hooksManager.fire("pane_spawned", { agent, cwd, providerId, model, role: config.role }, paneId);

    let promptSubmitted: boolean | undefined = spawnBrief ? false : undefined;
    let promptError: string | undefined;
    const taskPrompt = config.initialPrompt?.trim();
    const initialPrompt = taskPrompt && adapter ? `${adapter.codebrainContext}\n\n${taskPrompt}` : taskPrompt;
    if (initialPrompt) {
      try {
        const delivery = await ctx.ptyManager.submitWhenReady(paneId, initialPrompt, {
          timeoutMs: 20_000,
          quietMs: 800,
          pollMs: 100,
        });
        promptSubmitted = delivery.ok && delivery.promptSubmitted === true;
        promptError = promptSubmitted ? undefined : delivery.error ?? "O envio de Enter ao terminal não foi confirmado.";
        if (spawnBrief) spawnBrief.delivery = { state: promptSubmitted ? "submitted" : delivery.deliveryState ?? "not_submitted", promptSubmitted, ...(promptError ? { error: promptError } : {}) };
        if (promptSubmitted) {
          log.info(`[spawnPaneInternal] Initial prompt submitted to ${paneId} after ${delivery.waitedMs}ms`);
        } else {
          log.warn(`[spawnPaneInternal] Initial prompt not submitted to ${paneId}: ${promptError}`);
        }
      } catch {
        // The pane did open. Keep its ID and brief; don't invite a duplicate spawn.
        promptSubmitted = false;
        promptError = "Não foi possível confirmar o envio do prompt. Releia o pane antes de reenviar.";
        if (spawnBrief) spawnBrief.delivery = { state: "uncertain", promptSubmitted: false, error: promptError };
        log.warn(`[spawnPaneInternal] Initial prompt delivery uncertain for ${paneId}`);
      }
    }

    // Track provider health — success
    if (providerId) {
      const health = ctx.providerHealth.get(providerId) || { providerId, successCount: 0, errorCount: 0 };
      health.successCount++;
      health.lastSuccessAt = Date.now();
      ctx.providerHealth.set(providerId, health);
    }

    return {
      ok: true,
      paneId,
      agent,
      providerId: providerId ?? undefined,
      model,
      cwd,
      workspacePath,
      missionId: operationalMissionId,
      uiMissionId,
      operationalMissionId,
      ...(adapter ? { codebrainContext: adapter.codebrainContext, codebrainCatalogPath: adapter.codebrainCatalogPath, adapterWarnings: [...adapter.warnings, ...folderAccess.warnings] } : {}),
      folderAccess: { policy: folderAccess.policy, support: folderAccess.support },
      ...briefSummary(spawnBrief),
      ...(shell ? { shell } : {}),
      promptSubmitted,
      promptError,
    };
  } catch (err) {
    // Track provider health — failure
    if (config.providerId) {
      const health = ctx.providerHealth.get(config.providerId) || { providerId: config.providerId, successCount: 0, errorCount: 0 };
      health.errorCount++;
      health.lastError = err instanceof Error ? err.message : String(err);
      health.lastErrorAt = Date.now();
      ctx.providerHealth.set(config.providerId, health);
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
