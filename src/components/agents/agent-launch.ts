import { t } from "../../i18n";
import { agentLaunchError } from "./agent-launch-error";
import { nanoid } from "nanoid";
import { resolveSpawnTarget } from "../../lib/resolve-spawn-target";
import { useAgentsStore, agentsBridge } from "../../stores/agents-store";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useProvidersStore } from "../../stores/providers-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { toFolderAccessPolicy, type Agent, type AgentConversation, type AgentResult } from "../../types/agents";
import type { FolderAccessLevel, FolderAccessSupport } from "../../types/folder-access";
import type { PtyConfig } from "../../types/electron";
import { navigateToPane, openAgentWorkspace } from "../shell/shell-navigation";
import { useChatViewStore } from "../chat/chat-view-store";
import { useSidebarAgentPreferences } from "../../stores/sidebar-agent-preferences";
import { measurePerfTask } from "../../lib/dev-perf/monitor";

/* Abrir um agente salvo como pane (C2), pelo `pty.spawn`,
   com as regras do agente: instruções, nome, skills e acesso a
   pastas pelo `folderAccess` do C5 (o main monta as flags de cada CLI). */

export interface ProviderLike {
  id: string;
  host?: string;
  label?: string;
  type?: string;
  models?: string[];
  env?: Record<string, string>;
}

export interface RegistryCli {
  id: string;
  label: string;
  found: boolean;
  version?: string;
  folderAccess?: FolderAccessSupport;
}

/** Ordem de preferência ao autodetectar o CLI de um agente novo. */
export const CLI_PREFERENCE = ["claude", "codex", "gemini", "openclaude", "copilot", "kiro", "opencode", "kimi", "cursor", "antigravity", "grok"];

const FALLBACK_SUPPORT: Record<string, { level: FolderAccessLevel; readOnlyFolders: boolean; noteKey: string }> = {
  codex: { level: "partial", readOnlyFolders: true, noteKey: "folderAccess.note.codex" },
  claude: { level: "partial", readOnlyFolders: true, noteKey: "folderAccess.note.claude" },
  openclaude: { level: "partial", readOnlyFolders: true, noteKey: "folderAccess.note.claude" },
  gemini: { level: "partial", readOnlyFolders: false, noteKey: "folderAccess.note.gemini" },
};

/** Nível de restrição de pastas do CLI e a nota para a UI (lê o cli:registry do C5). */
export function cliFolderSupport(cli: string, registry: readonly RegistryCli[] | null | undefined): FolderAccessSupport {
  const fromRegistry = registry?.find((entry) => entry.id === cli)?.folderAccess;
  if (fromRegistry) return fromRegistry;
  const fallback = FALLBACK_SUPPORT[cli] ?? { level: "none" as const, readOnlyFolders: false, noteKey: "folderAccess.note.none" };
  return { ...fallback, note: t(fallback.noteKey) };
}

/** CLI e modelo de um agente novo: o primeiro CLI instalado e conectado, na ordem de preferência. */
export function defaultCliChoice(
  providers: readonly ProviderLike[],
  registry: readonly RegistryCli[] | null | undefined,
  signedIn?: (cli: string) => boolean | undefined,
): { cli: string; providerId: string | null; model: string | null } | null {
  const usable = providers.filter((provider) => provider.host && (provider.models?.length ?? 0) > 0);
  if (usable.length === 0) return null;
  const found = (host: string) => !registry || registry.length === 0 || registry.some((entry) => entry.id === host && entry.found);
  const rank = (host: string) => {
    const index = CLI_PREFERENCE.indexOf(host);
    return index < 0 ? CLI_PREFERENCE.length : index;
  };
  const sorted = [...usable].sort((a, b) => {
    const loginA = signedIn?.(a.host!) === true ? 0 : signedIn?.(a.host!) === false ? 2 : 1;
    const loginB = signedIn?.(b.host!) === true ? 0 : signedIn?.(b.host!) === false ? 2 : 1;
    return Number(!found(a.host!)) - Number(!found(b.host!)) || loginA - loginB || rank(a.host!) - rank(b.host!);
  });
  const chosen = sorted[0];
  return { cli: chosen.host!, providerId: chosen.id, model: chosen.models?.[0] ?? null };
}

/** Projeto ativo: aba aberta, depois o último projeto do workspace-store. */
export function activeWorkspace(): string | null {
  const nav = useNavStore.getState() as { tabs: Array<{ workspacePath: string }>; activeTabIndex: number; onHome: boolean };
  return nav.tabs[nav.activeTabIndex]?.workspacePath || ((useWorkspaceStore.getState() as { path?: string | null }).path ?? null) || nav.tabs[nav.tabs.length - 1]?.workspacePath || null;
}

/** Instruções do agente no prompt de sistema do Codebrain (sessionContext). */
export function agentSessionContext(agent: Pick<Agent, "name" | "title" | "description" | "instructions">): string {
  const parts = [`# ${agent.name}${agent.title ? ` — ${agent.title}` : ""}`];
  if (agent.description.trim()) parts.push(agent.description.trim());
  if (agent.instructions.trim()) parts.push(agent.instructions.trim());
  return parts.join("\n\n");
}

/** Config do `pty.spawn` para um agente. Sem flags de pasta em `args`: o C5 monta. */
export function buildAgentSpawnConfig(
  agent: Agent,
  options: { providers: readonly ProviderLike[]; workspace: string; permissionMode?: string },
): PtyConfig {
  // O CLI escolhido no agente manda. Um providerId de outro CLI (ex.: o
  // padrão autodetectado do Claude salvo antes de o usuário trocar para Kiro)
  // nunca pode trocar o CLI: só providers do mesmo host entram na resolução.
  const sameCli = options.providers.filter((item) => !agent.cli || item.host === agent.cli);
  const provider =
    (agent.providerId && sameCli.find((item) => item.id === agent.providerId)) ||
    sameCli.find((item) => (item.models?.length ?? 0) > 0) ||
    null;
  const target = resolveSpawnTarget({
    providerId: provider?.id,
    model: agent.model ?? undefined,
    providers: (agent.cli ? sameCli : options.providers) as any[],
    explicit: true,
  });
  const agentCli = agent.cli || target.agent;
  const config: PtyConfig = {
    agent: agentCli,
    cwd: options.workspace,
    workspacePath: options.workspace,
    providerId: target.providerId,
    model: target.model ?? agent.model ?? undefined,
    permissionMode: options.permissionMode ?? "bypassPermissions",
    label: agent.name,
    // Não enviar agentName: no spawn ele seleciona um agente do catálogo
    // (.claude/agents, AGENTS.md) e falha com "ausente ou desativado" quando o
    // agente do Codebrain não existe lá. Nome e instruções vão em label e sessionContext.
    sessionContext: agentSessionContext(agent),
    folderAccess: toFolderAccessPolicy(agent.folderAccess),
  };
  if (agentCli === "codex") config.effort = agent.effort ?? (config.model === "gpt-6.2-sol" ? "medium" : undefined);
  if (agent.skills.length > 0) config.allowedSkills = [...agent.skills];
  if (Object.keys(target.env).length > 0) config.env = target.env;
  return config;
}

type PaneRecord = { id: string; status?: string; agentId?: string; workspacePath?: string; cwd?: string; agent?: string; label?: string; model?: string; providerId?: string };

function livePane(paneId: string): PaneRecord | undefined {
  const pane = ((usePanesStore.getState() as { panes: PaneRecord[] }).panes ?? []).find((item) => item.id === paneId);
  return pane && pane.status !== "exited" && pane.status !== "error" ? pane : undefined;
}

/** Clique na linha do agente: foca o pane vivo ou abre um novo com as regras do agente. */
export type OpenAgentFailure = "noProject" | "unavailable" | "failed" | "deferred";
export interface OpenAgentResult {
  ok: boolean;
  paneId?: string;
  /** Motivo da falha, para a linha oferecer "Escolher projeto" (noProject) ou "Tentar de novo". */
  reason?: OpenAgentFailure;
  /** Sempre traduzido; nunca a mensagem crua do main. */
  error?: string;
}

const openingAgents = new Map<string, { agent: Agent; paneId: string; workspace: string; result: Promise<OpenAgentResult> }>();

export function openingSavedAgent(paneId: string): Agent | undefined {
  return [...openingAgents.values()].find((entry) => entry.paneId === paneId)?.agent;
}

function focusOpeningAgent(agentId: string, paneId: string, workspace: string): void {
  useSidebarAgentPreferences.getState().setFlag("unread", agentId, false);
  useChatViewStore.getState().setSidePanel(null);
  useChatViewStore.setState({ openingAgent: { agentId, paneId, workspace } });
  openAgentWorkspace(workspace);
}

type OpenAgentOptions = { newTopic?: boolean; paneId?: string; showWhileOpening?: boolean; background?: boolean; /** Outro agente espera: abre sem a fila da inicialização. */ wake?: boolean };

export function openAgent(agent: Agent, options: OpenAgentOptions = {}): Promise<OpenAgentResult> {
  return measurePerfTask("abrir agente", () => openAgentNow(agent, options));
}

async function openAgentNow(agent: Agent, options: OpenAgentOptions): Promise<OpenAgentResult> {
  const conversation = options.newTopic ? undefined : options.paneId
    ? agent.conversations?.find((item) => item.paneId === options.paneId)
    : agent.paneIds.some(livePane) ? undefined : agent.conversations?.[0];
  const existing = options.newTopic ? undefined : options.paneId
    ? (conversation || agent.paneIds.includes(options.paneId)) && livePane(options.paneId)
    : agent.paneIds.map(livePane).find(Boolean);
  if (existing) {
    if (!options.background) navigateToPane(existing.id);
    return { ok: true, paneId: existing.id };
  }
  if (options.paneId && !conversation) return { ok: false, reason: "failed", error: t("agents.launch.failed") };
  const workspace = conversation?.workspacePath || agent.workspacePath || (!options.background && activeWorkspace());
  if (!workspace) return { ok: false, reason: "noProject", error: t("agents.launch.noProject") };
  const spawn = window.codeBrainApp?.pty?.spawn;
  if (!spawn) return { ok: false, reason: "unavailable", error: t("errors.ipc.unavailable") };
  if (options.newTopic) return startAgent(agent, workspace, spawn);
  const openingKey = conversation?.paneId ?? agent.id;
  const opening = openingAgents.get(openingKey);
  if (opening) {
    if (options.showWhileOpening) focusOpeningAgent(agent.id, opening.paneId, opening.workspace);
    const result = await opening.result;
    if ((!options.background || options.wake) && result.reason === "deferred") return openAgent(agent, options);
    if (!options.background && !options.showWhileOpening && result.ok && result.paneId) navigateToPane(result.paneId);
    return result;
  }
  const paneId = conversation?.paneId ?? nanoid();
  if (options.showWhileOpening) focusOpeningAgent(agent.id, paneId, workspace);
  const result = Promise.resolve().then(() => startAgent(agent, workspace, spawn, paneId, conversation, options.showWhileOpening || options.background, options.background, options.wake)).finally(() => {
    if (useChatViewStore.getState().openingAgent?.paneId === paneId) useChatViewStore.setState({ openingAgent: null });
    openingAgents.delete(openingKey);
  });
  openingAgents.set(openingKey, { agent, paneId, workspace, result });
  return result;
}

async function startAgent(agent: Agent, workspace: string, spawn: NonNullable<NonNullable<Window["codeBrainApp"]>["pty"]["spawn"]>, paneId?: string, conversation?: AgentConversation, followsOpening = false, background = false, wake = false): Promise<OpenAgentResult> {
  // O agente fica no projeto em que iniciou: a sidebar o mostra numa seção só.
  if (!agent.workspacePath) void useAgentsStore.getState().update(agent.id, { workspacePath: workspace }).catch(() => undefined);
  const providersState = useProvidersStore.getState() as { providers: ProviderLike[]; loaded: boolean; load: () => Promise<void> };
  if (!providersState.loaded) await providersState.load().catch(() => {});
  const providers = (useProvidersStore.getState() as { providers: ProviderLike[] }).providers;
  const saved = conversation ? await agentsBridge()?.conversationSession?.({ agentId: agent.id, paneId: conversation.paneId }).catch(() => null) : null;
  const sameProvider = saved && saved.agent === agent.cli && saved.providerId === agent.providerId;
  const config = buildAgentSpawnConfig(saved ? { ...agent, cli: saved.agent, providerId: saved.providerId ?? null, model: (sameProvider && agent.model) || saved.model || null } : agent, {
    providers,
    workspace,
    permissionMode: (typeof localStorage !== "undefined" && localStorage.getItem("codebrain.permissionMode")) || "bypassPermissions",
  });
  if (saved?.session?.confidence === "high") {
    config.session = saved.session;
    config.cwd = saved.cwd;
    config.accountId = saved.accountId;
    config.sessionContext = undefined;
  }
  if (paneId) config.paneId = paneId;
  // O processo só abre na primeira mensagem: agente parado não ocupa memória.
  // Na abertura em segundo plano (início do app), agentes ACP também esperam a primeira mensagem.
  if (background || ["codex", "claude", "openclaude"].includes(config.agent ?? "")) config.deferCodexStart = true;
  if (background && !wake) config.backgroundAgentId = agent.id;
  if (conversation) config.restoreAgentId = agent.id;
  const showPane = (id: string, runtime: Partial<PtyConfig>, offline: boolean) => {
    const panes = usePanesStore.getState() as { panes: PaneRecord[]; addPane: (config: object) => void; updatePane: (id: string, patch: object) => void };
    panes.addPane({ id, agentId: agent.id, avatarSeed: agent.avatar.seed, cwd: workspace, workspacePath: workspace, ...runtime, externallySpawned: true, label: agent.name, background: Boolean(paneId) });
    panes.updatePane(id, { agentId: agent.id, avatarSeed: agent.avatar.seed, avatarColor: agent.avatar.color, labelLocked: true,
      ...(offline ? { status: "exited" } : { ...runtime, ...(panes.panes.some((item) => item.id === id && item.status === "exited") ? { status: "running" } : {}) }),
    });
    const pending = useChatViewStore.getState().openingAgent;
    if (!followsOpening || pending?.paneId === paneId) navigateToPane(id);
  };
  try {
    const result = await spawn(config);
    if (result?.deferred) return { ok: false, reason: "deferred" };
    if (!result?.ok || !result.paneId) {
      if (conversation && paneId) showPane(paneId, { agent: config.agent, model: config.model, providerId: config.providerId }, true);
      return { ok: false, reason: "failed", error: agentLaunchError(result?.error) };
    }
    const attached = await agentsBridge()?.attachPane({ agentId: agent.id, paneId: result.paneId });
    showPane(result.paneId, {
      agent: result.agent ?? config.agent,
      providerId: result.providerId ?? config.providerId,
      model: result.model ?? config.model,
      permissionMode: config.permissionMode,
    }, false);
    if (attached && !attached.ok) return { ok: false, reason: "failed", error: agentLaunchError(attached.error) };
    return { ok: true, paneId: result.paneId };
  } catch (error) {
    if (conversation && paneId) showPane(paneId, { agent: config.agent, model: config.model, providerId: config.providerId }, true);
    return { ok: false, reason: "failed", error: agentLaunchError(error) };
  }
}

/** "Salvar como agente" num agente rápido (pane sem agente). */
export async function saveQuickAgent(paneId: string): Promise<AgentResult> {
  const pane = ((usePanesStore.getState() as { panes: PaneRecord[] }).panes ?? []).find((item) => item.id === paneId);
  if (!pane) return { ok: false, error: t("agents.quick.missing") };
  const name = (pane.label && pane.label !== pane.agent ? pane.label : null) || t("agents.quick.defaultName");
  const result = await useAgentsStore.getState().create({
    name: name.slice(0, 60),
    cli: pane.agent ?? "claude",
    providerId: pane.providerId ?? null,
    model: pane.model ?? null,
    workspacePath: pane.workspacePath ?? pane.cwd ?? null,
    avatar: { style: "plush", seed: (pane as { avatarSeed?: string }).avatarSeed ?? pane.id, color: null },
    // O pane já roda sem restrição; o agente salvo começa igual, para nada mudar na próxima abertura sem o usuário pedir.
    folderAccess: { mode: "all", folders: [] },
  });
  if (result.ok && result.agent) {
    await agentsBridge()?.attachPane({ agentId: result.agent.id, paneId }).catch(() => undefined);
    (usePanesStore.getState() as any).updatePane(paneId, { agentId: result.agent.id, avatarSeed: result.agent.avatar.seed });
  }
  return result;
}
