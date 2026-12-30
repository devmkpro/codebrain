/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import { hasMod, shortcutLabel } from "@/lib/platform";
import { GitBranchPicker } from "./GitBranchPicker";
import React from "react";
import {
  ArrowUp,
  AtSign,
  ChevronDown,
  Command,
  ChevronRight,
  AudioLines,
  Clock3,
  Copy,
  FileText,
  Folder,
  Globe,
  Info,
  LoaderCircle,
  MessagesSquare,
  Mic,
  Paperclip,
  LogIn,
  PanelLeft,
  PanelRight,
  Plus,
  Puzzle,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  Terminal,
  X,
} from "lucide-react";
import type { ChatAgentState, ChatAwaitingReply, ChatMessage, ChatStep } from "../../types/chat";
import { getLocale, useT } from "@/i18n";
import { useNavStore } from "../../stores/nav-store";
import { usePaletteStore } from "../../stores/palette-store";
import { useSessionHistoryStore } from "../../stores/session-history-store";
import { useShellStore } from "../../stores/shell-store";
import { notify } from "../../lib/notify";
import { voiceWav } from "../../lib/voice-wav";
import { CliPromptCard } from "../cli-login/CliPromptCard";
import { ProtocolFailureCard } from "../cli-login/ProtocolFailureCard";
import { ApprovalCard } from "../cli-login/ApprovalCard";
import { LoginCard, cliDisplayName } from "../cli-login/LoginCard";
import { ProviderModelPicker, type PickerProvider, type ProviderModelValue } from "../providers/ProviderModelPicker";
import { useProvidersStore } from "../../stores/providers-store";
import { useCliLogin } from "../cli-login/use-cli-login";
import { useCustomAcpAgents, useKiroModelCatalog } from "../agents/use-custom-acp";
import { LoginDialog } from "../cli-login/LoginDialog";
import { AgentAvatar } from "../ui/ob/AgentAvatar";
import { Button } from "../ui/ob";
import { AgentLevelTag, isBigReward, TurnRewardDetail, useRewardText } from "../agents/AgentLevel";
import { progressKey, skipInterruptedTurn, useAgentProgressStore } from "../../stores/agent-progress-store";
import { AgentHeatTagFor, HeatedAgentAvatar } from "../agents/HeatedAgentAvatar";
import type { AvatarMood } from "../ui/ob/agent-avatar";
import { modelShortName, paneDisplayName, pathBasename, roleLabel } from "../panes/pane-identity";
import { navigateToPane, openPaneRoute } from "../shell/shell-navigation";
import { AgentSettingsPanel } from "../agents/AgentSettingsPanel";
import { VoiceSettings } from "./VoiceSettings";
import { GoalBar } from "../goals/GoalBar";
import { GoalDialog } from "../goals/GoalDialog";
import { useGoal, useGoalsStore } from "../../stores/goals-store";
import { useAgentsUi } from "../agents/use-agents";
import { ConversationPicker } from "../agents/Conversations";
import { openAgent, saveQuickAgent } from "../agents/agent-launch";
import { useAgentsStore } from "../../stores/agents-store";
import type { Agent } from "../../types/agents";
import {
  agentStatus,
  agentStatusLabel,
  cancelQueuedMessage,
  chatBridge,
  chatDrafts,
  interruptAgent,
  sendChatMessage,
  shortTime,
  systemText,
  useChatHistory,
  useChatStatesStore,
  type AgentStatusKind,
} from "./chat-data";
import { useChatViewStore } from "./chat-view-store";
import { MarkdownText } from "./MarkdownText";
import { MessagePaneContext } from "./FileLink";
import { AgentSteps } from "./AgentSteps";
import { AgentActivityIndicator, AgentMoment, useTurnFinished } from "./AgentActivity";
import type { AvatarActivity } from "../ui/ob/AvatarActivity";
import { ChatSearch } from "./ChatSearch";
import { useComposerPicker, pickerQuery, type PickerAgent } from "./ComposerPicker";
import { MessageActions, MessageToolsContext, PinnedMark, type MessageTools } from "./MessageActions";
import { MessageAttachments } from "./MessageAttachments";
import { ScrollToLatestButton, scrollBehavior } from "./MessageNavigation";
import { PinnedMessages } from "./PinnedMessages";
import { ComposerReplyPreview, ReplyContext } from "./ReplyQuote";
import { continuesSenderRun, dayMarkerLabel } from "./chat-day-markers";
import { usePins, usePinsStore } from "./pinned-messages";
import { ActionMenu } from "../ui/ob/ActionMenu";
import { AgentMessageMarker, type AgentLookup } from "./AgentMessageMarker";
import { timelineRows } from "./timeline-rows";
import { AgentBrowserPanel } from "./AgentBrowserPanel";
import { ChatSidekick, useWidePanel } from "./ChatSidekick";
import "./styles/ob-chat.css";
import "./chat.css";
import "./styles/chat-modern.css";

/* Conversa com um agente, no desenho do ConversationView do OpenBot:
   cabeçalho com a aba do agente e o seletor de modelo, timeline, cartões de
   login e de escolha do CLI, "Aguardando respostas", composer e o painel
   lateral (Navegador, Arquivos, Tópicos, Configurações, Terminal). Cada pane
   do Codebrain é uma conversa; o terminal é a aba de workspace que já existia,
   mostrada à direita. */

export interface ChatPane {
  id: string;
  opening?: boolean;
  ssh?: true;
  agentId?: string;
  agent?: string;
  title?: string;
  label?: string;
  status?: string;
  model?: string;
  providerId?: string;
  role?: string;
  parentPaneId?: string;
  cwd?: string;
  workspacePath?: string;
  avatarSeed?: string;
  exitCode?: number | null;
  live?: string | null;
}

export function moodFor(kind: AgentStatusKind | string | undefined): AvatarMood {
  if (kind === "working" || kind === "starting" || kind === "thinking" || kind === "running") return "working";
  if (kind === "waiting" || kind === "login") return "waiting";
  if (kind === "failed") return "failed";
  if (kind === "exited") return "asleep";
  return "idle";
}

/** Compatibilidade com quem ainda passa o estado do terminal. */
export const paneMood = moodFor;

export function paneSeed(pane: { id: string; avatarSeed?: string }): string {
  return pane.avatarSeed ?? pane.id;
}

/** Nome que o usuário reconhece: "Claude Code", não "claude". */
export const cliProductName = cliDisplayName;

/** Agente persistente (C2) ligado a um pane, se houver. */
export function agentForPane(pane: { id: string; agentId?: string } | null | undefined, agents: readonly Agent[] = useAgentsStore.getState().agents): Agent | undefined {
  if (!pane) return undefined;
  return agents.find((agent) => agent.id === pane.agentId || agent.paneIds?.includes(pane.id));
}

export function usePaneAgent(pane: { id: string; agentId?: string } | null | undefined): Agent | undefined {
  const agents = useAgentsStore((state) => state.agents);
  return React.useMemo(() => agentForPane(pane, agents), [pane, agents]);
}

/** Nome do agente: o do registro (C2), o dado pelo usuário ou o do produto. */
export function agentName(pane: { id?: string; agentId?: string; agent?: string; label?: string; title?: string; kind?: string; model?: string }): string {
  const registered = pane.id ? agentForPane(pane as { id: string; agentId?: string }) : undefined;
  if (registered?.name) return registered.name;
  const { name, isDefault } = paneDisplayName(pane);
  return isDefault ? cliDisplayName(pane.agent) : name;
}

/** Semente e cor do avatar: as do agente persistente, senão a do pane. */
export function avatarFor(pane: { id: string; agentId?: string; avatarSeed?: string }): { seed: string; color: Agent["avatar"]["color"] | null } {
  const registered = agentForPane(pane);
  return registered ? { seed: registered.avatar.seed, color: registered.avatar.color } : { seed: pane.avatarSeed ?? pane.id, color: null };
}

export { AgentSteps };

const ICON_BUTTON = "ui-button ui-button-variant-ghost ui-button-size-icon";

/** Abre a aba de workspace do agente à direita, na visão pedida. */
export function openWorkspacePanel(paneId: string, panel: "files") {
  openPaneRoute(paneId);
  (useNavStore.getState() as any).navigateInActiveTab({ kind: "files" });
  useChatViewStore.getState().setSidePanel(panel);
}

// ── Cabeçalho ────────────────────────────────────────────────────────────────

function ConversationHeader({ pane, status, sshPanes, chatId, onJump }: { pane: ChatPane; status: AgentStatusKind; sshPanes: ChatPane[]; chatId: string; onJump: (id: string) => void }) {
  const t = useT();
  const sidePanel = useChatViewStore((state) => state.sidePanel);
  const setSidePanel = useChatViewStore((state) => state.setSidePanel);
  const toggleSidePanel = useChatViewStore((state) => state.toggleSidePanel);
  const openSshTerminal = useChatViewStore((state) => state.openSshTerminal);
  const openNewAgent = useAgentsUi((state) => state.openNewAgent);
  const sidebarClosed = useShellStore((state) => state.railCollapsed);
  const toggleSidebar = useShellStore((state) => state.toggleRail);
  const { statusFor } = useCliLogin();
  const loginStatus = statusFor(pane.agent);
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [openingTopic, setOpeningTopic] = React.useState(false);
  const savedAgent = usePaneAgent(pane);
  const name = agentName(pane);
  const cli = cliDisplayName(pane.agent);
  const openTopic = async (agent: Agent, options: Parameters<typeof openAgent>[1]) => {
    setOpeningTopic(true);
    try {
      const result = await openAgent(agent, options);
      if (!result.ok) notify(t("chat.header.openTopicFailed"), result.error, "error");
    } catch {
      notify(t("chat.header.openTopicFailed"), undefined, "error");
    } finally { setOpeningTopic(false); }
  };

  return (
    <header className="window-drag conversation-header" data-tabs="">
      <div className="conversation-heading-group">
        {sidebarClosed && (
          <button type="button" className={`${ICON_BUTTON} header-panel-toggle cb-sidebar-reopen no-drag`} aria-label={t("chat.header.showSidebar")} title={t("chat.header.showSidebar")} onClick={toggleSidebar}>
            <PanelLeft aria-hidden />
          </button>
        )}
        <div className="agent-threads-header" data-mode="tabs">
          <div className="agent-threads-tabs" role="tablist" aria-label={t("chat.header.tabs")}>
            <button
              type="button"
              role="tab"
              className="ui-button ui-button-variant-ghost ui-button-size-sm conversation-title agent-threads-tab no-drag"
              data-tab=""
              data-selected=""
              aria-selected="true"
              title={name}
            >
              <HeatedAgentAvatar paneId={pane.id} agentId={agentForPane(pane)?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={28} mood={moodFor(status)} motion="idle" />
              <h1 className="conversation-title-heading conversation-agent-heading" dir="auto">
                <span className="conversation-agent-name">{name}</span>
              </h1>
              <AgentLevelTag key={pane.id} paneId={pane.id} progressKey={savedAgent?.id ?? pane.id} />
            </button>
          </div>
          {savedAgent && <ConversationPicker agent={savedAgent} paneId={pane.id} disabled={openingTopic || pane.opening === true} />}
          <button type="button" className={`${ICON_BUTTON} agent-threads-new no-drag`} aria-label={t(savedAgent ? "chat.header.newTopic" : "chat.header.newAgent")} title={t(savedAgent ? "chat.header.newTopic" : "chat.header.newAgentHint")} disabled={openingTopic || pane.opening} onClick={() => savedAgent ? void openTopic(savedAgent, { newTopic: true }) : openNewAgent()}>
            {openingTopic || pane.opening ? <LoaderCircle className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          </button>
          {savedAgent?.conversations?.some((topic) => topic.paneId === pane.id) && (status === "exited" || status === "failed") && <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm no-drag" disabled={openingTopic} onClick={() => void openTopic(savedAgent, { paneId: pane.id })}>
            {t("chat.header.reopenTopic")}
          </button>}
        </div>
      </div>
      <div className="conversation-header-actions no-drag">
        {!pane.opening && <GitBranchPicker key={pane.id} paneId={pane.id} />}
        <HeaderModelPicker pane={pane} />
        {loginOpen && <LoginDialog agent={pane.agent} open onClose={() => setLoginOpen(false)} />}
        {loginStatus && loginStatus.state === "signed-out" && (
          <button
            type="button"
            className="ui-button ui-button-variant-ghost ui-button-size-icon header-panel-toggle cb-login-header"
            aria-label={t("chat.header.signIn", { name: cli })}
            title={t("chat.header.signIn", { name: cli })}
            onClick={() => setLoginOpen(true)}
          >
            <LogIn aria-hidden />
          </button>
        )}
        {sshPanes.length > 0 && (
          <button
            type="button"
            className={`${ICON_BUTTON} header-panel-toggle`}
            aria-label={t("sidePanel.pane.ssh")}
            title={t("sidePanel.pane.ssh")}
            onClick={() => {
              const active = sshPanes.find((pane) => pane.id === useChatViewStore.getState().sshPaneId);
              if (active) openSshTerminal(active.id);
              else if (sshPanes.length === 1) openSshTerminal(sshPanes[0].id);
              else setSidePanel("launcher");
            }}
          >
            <Terminal aria-hidden />
          </button>
        )}
        <PinnedMessages chatId={chatId} agentName={name} onJump={onJump} />
        <button
          type="button"
          className="ui-button ui-button-variant-ghost header-panel-toggle side-panel-toggle"
          aria-label={sidePanel ? t("chat.header.closePanel") : t("chat.header.openPanel")}
          aria-expanded={sidePanel ? "true" : "false"}
          title={sidePanel ? t("chat.header.closePanel") : t("chat.header.openPanel")}
          onClick={toggleSidePanel}
        >
          <PanelRight aria-hidden />
        </button>
      </div>
    </header>
  );
}

function HeaderModelPicker({ pane }: { pane: ChatPane }) {
  const t = useT();
  const providers = useProvidersStore((state) => (state as { providers: PickerProvider[] }).providers);
  const loaded = useProvidersStore((state) => (state as { loaded: boolean }).loaded);
  const { statusFor } = useCliLogin();
  const registered = usePaneAgent(pane);
  const customAgents = useCustomAcpAgents();
  const [changing, setChanging] = React.useState(false);
  const { models: customModels, load: discoverModels } = useKiroModelCatalog(customAgents, pane.id);
  React.useEffect(() => {
    if (!loaded) void (useProvidersStore.getState() as { load: () => Promise<void> }).load();
  }, [loaded]);
  const catalog = [...providers, ...customAgents.map((agent): PickerProvider => ({
    id: agent.id,
    host: agent.id,
    label: providers.some((item) => item.label === agent.name) ? `${agent.name} (ACP)` : agent.name,
    type: "cli",
    models: agent.kind === "kiro" ? customModels[agent.id] ?? [] : [""],
    modelsLoading: agent.kind === "kiro" && customModels[agent.id] == null,
    modelsFailed: agent.kind === "kiro" && customModels[agent.id]?.length === 0,
  }))];
  const activeProvider = catalog.find((item) => item.id === pane.providerId && item.host === pane.agent)
    ?? catalog.find((item) => item.host === pane.agent || item.id === pane.agent);
  const providerId = activeProvider?.id ?? pane.providerId ?? "";
  const model = pane.model ?? "";
  const value: ProviderModelValue | null = providerId || model ? { providerId, model } : null;
  const hasCustomKiro = customAgents.some((entry) => entry.kind === "kiro");
  const choices = catalog.filter((item) => item.host && !(hasCustomKiro && item.host === "kiro") && (
    item.type && item.type !== "oauth" && item.type !== "cli" && item.type !== "codex"
      ? Object.entries(item.env ?? {}).some(([name, value]) => /(?:API_KEY|AUTH_TOKEN|TOKEN|SECRET|PASSWORD)$/i.test(name) && Boolean(value?.trim()))
      : statusFor(item.host)?.state === "signed-in"
  ));

  React.useEffect(() => {
    if (pane.opening) return;
    for (const agent of customAgents) {
      if (agent.kind === "kiro" && statusFor(agent.id)?.state === "signed-in" && customModels[agent.id] === undefined) {
        discoverModels(agent.id);
      }
    }
  }, [customAgents, customModels, discoverModels, pane.opening, statusFor]);

  const changeModel = async (next: ProviderModelValue) => {
    if (!registered || pane.opening || changing || (providerId === next.providerId && model === next.model)) return;
    const selected = choices.find((item) => item.id === next.providerId);
    const cli = selected?.host;
    if (!cli) return;
    const failure = t("chat.header.modelChangeFailed", { provider: selected.label || selected.id });
    setChanging(true);
    try {
      const choice = { cli, providerId: cli.startsWith("custom-acp:") ? null : next.providerId, model: next.model || null };
      const result = await window.codeBrainApp?.chat?.requestRuntimeChange?.({
        paneId: pane.id,
        agent: cli,
        providerId: pane.providerId == null && providerId === next.providerId && cli === pane.agent ? "" : next.providerId,
        model: next.model,
      });
      if (!result?.ok) {
        notify(failure, result && "error" in result ? result.error : undefined, "error");
        return;
      }
      const saved = await useAgentsStore.getState().update(registered.id, choice);
      if (!saved.ok) notify(t("chat.header.modelSaveFailed"), saved.error, "warning");
    } catch {
      notify(failure, undefined, "error");
    } finally {
      setChanging(false);
    }
  };
  return (
    <ProviderModelPicker
      variant="pill"
      providers={choices}
      currentProvider={activeProvider ?? { id: providerId || pane.agent || "cli", label: cliDisplayName(pane.agent), host: pane.agent }}
      value={value}
      ariaLabel={t("chat.header.modelOf", { name: agentName(pane) })}
      description={t("chat.header.modelNextTurn")}
      disabled={!registered || pane.opening || changing}
      disabledReason={t(changing ? "chat.header.modelChanging" : "chat.header.modelLocked")}
      onProviderChange={discoverModels}
      onChange={(next) => void changeModel(next)}
    />
  );
}

// ── Timeline ─────────────────────────────────────────────────────────────────

function ThinkingBlock({ texts }: { texts: readonly string[] }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <div className="agent-steps" data-open={open ? "" : undefined}>
      <div className="agent-steps-bar">
        <button type="button" className="ui-button ui-button-variant-ghost agent-steps-header" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <Sparkles className="agent-step-icon" aria-hidden />
          <span className="agent-steps-summary">{t("chat.steps.thought")}</span>
          {texts.length > 1 && <span className="agent-steps-count">{t("chat.steps.thoughtCount", { count: texts.length })}</span>}
          <ChevronRight className="agent-steps-chevron" aria-hidden />
        </button>
      </div>
      {open && (
        <div className="agent-steps-panel">
          {texts.map((text, index) => (
            <div key={index} className="cb-thinking-text">
              <MarkdownText text={text} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const LONG_LINES = 10;
const LONG_CHARS = 1_200;

/** Saída de terminal colada: muitas linhas seguidas, sem marcação de texto. */
function isPastedOutput(text: string): boolean {
  const lines = text.trim().split("\n");
  return lines.length >= LONG_LINES && !/^\s*(```|~~~|#{1,6} |[-*+] |\d+[.)] |>|\|)/m.test(text) && lines.filter((line) => !line.trim()).length <= lines.length / 8;
}

/** Mensagem do usuário. Texto longo começa recolhido, com um clique para ver tudo. */
function UserText({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const long = text.length > LONG_CHARS || text.trim().split("\n").length > LONG_LINES;
  return (
    <>
      <div className="cb-user-text" data-collapsed={long && !open ? "" : undefined}>
        {isPastedOutput(text) ? <pre className="cb-pasted-output">{text.trim()}</pre> : <MarkdownText text={text} />}
      </div>
      {long && (
        <button type="button" className="cb-user-text-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {t(open ? "chat.message.showLess" : "chat.message.showAll")}
          <ChevronRight aria-hidden />
        </button>
      )}
    </>
  );
}

/** Só redesenha quando a mensagem muda: as iguais mantêm o mesmo objeto (reconcileMessages). */
function questionChoices(text: string) {
  const blocks = text.trimEnd().split(/\r?\n[ \t]*\r?\n/);
  const list = blocks.pop();
  if (!list || !blocks.at(-1)?.includes("?") || /```|~~~/.test(text)) return undefined;
  const choices = list.split(/\r?\n/).map((line) => /^(?:[-*+]|\d+[.)])\s+(.{1,160})$/.exec(line)?.[1]?.trim());
  if (choices.length < 2 || choices.length > 6 || choices.some((choice) => !choice) || new Set(choices).size !== choices.length) return undefined;
  return { prompt: blocks.join("\n\n"), options: choices.filter((choice): choice is string => Boolean(choice)) };
}

export const ChatMessageRow = React.memo(function ChatMessageRow({
  message,
  authorName,
  authorSeed,
  systemLine,
  queueReason,
  onCancelQueued,
  queueAction,
  onChooseAnswer,
}: {
  message: ChatMessage;
  authorName: string;
  authorSeed: string;
  systemLine?: string;
  /** Por que a mensagem ainda não saiu (PendingSendStatus). */
  queueReason?: string;
  onCancelQueued?: () => void;
  queueAction?: { action: "steer" | "interrupt"; run: () => Promise<void> };
  onChooseAnswer?: (answer: string) => Promise<boolean>;
}) {
  const t = useT();
  const user = message.role === "user";
  const peer = message.role === "peer";
  const time = shortTime(message.createdAt);
  // Só o que acabou de chegar entra animado; abrir a conversa não anima o histórico.
  const [fresh] = React.useState(() => (user || message.streaming === true) && Date.now() - message.createdAt < 4_000);
  const variant = user ? "secondary" : "muted";
  const [directing, setDirecting] = React.useState(false);
  const [answerPending, setAnswerPending] = React.useState(false);
  const tools = React.useContext(MessageToolsContext);
  const question = onChooseAnswer ? questionChoices(message.text) : undefined;

  if (message.thinking) {
    return (
      <div className="ui-message message-entry message-entry-agent" data-slot="message" data-align="start">
        <div className="message-author-gutter" aria-hidden />
        <div className="ui-message-content" data-slot="message-content">
          <ThinkingBlock texts={[message.text]} />
        </div>
      </div>
    );
  }

  if (message.role === "system") {
    return (
      <div className="cb-system-message" role="note">
        {systemLine ?? message.text}
      </div>
    );
  }

  const bubble = (
    <div
      className={`ui-bubble ui-bubble-variant-${variant}${peer ? " message-bubble-member" : ""}`}
      data-slot="bubble"
      data-variant={variant}
      data-align={user ? "end" : "start"}
      data-author={user ? "user" : "assistant"}
      data-status={message.status}
    >
      <div className="ui-bubble-content" data-slot="bubble-content">
        {message.quote && <ReplyContext quote={message.quote} authorName={authorName} onOpen={tools?.openQuoted?.(message)} />}
        {message.text && <div className="message-content-resize" data-chat-search-message="">
          {user ? <UserText text={message.text} /> : <MarkdownText text={question?.prompt ?? message.text} />}
        </div>}
        {question && onChooseAnswer && (
          <div className="cb-chat-question-options" role="group" aria-label={t("chat.question.choose")}>
            <span>{t("chat.question.choose")}</span>
            {question.options.map((option) => (
              <Button key={option} variant="outline" size="sm" disabled={answerPending} onClick={async () => {
                setAnswerPending(true);
                if (!await onChooseAnswer(option)) setAnswerPending(false);
              }}>{option}</Button>
            ))}
          </div>
        )}
        {message.attachments && message.attachments.length > 0 && (
          <MessageAttachments paneId={message.paneId} attachments={message.attachments} />
        )}
      </div>
    </div>
  );

  return (
    <div
      className={`ui-message message-entry ${user ? "message-entry-user" : "message-entry-agent"}${peer ? " message-entry-with-author" : ""}${fresh ? " message-entry-animated" : ""}`}
      data-slot="message"
      data-align={user ? "end" : "start"}
      data-message-id={message.id}
    >
      {peer ? (
        <div className="ui-message-avatar message-author-avatar" data-slot="message-avatar">
          <AgentAvatar seed={authorSeed} size={28} motion="idle" />
        </div>
      ) : !user ? (
        <div className="message-author-gutter" aria-hidden />
      ) : null}
      <div className="ui-message-content" data-slot="message-content">
        {peer && (
          <div className="ui-message-header message-author-name" data-slot="message-header">
            <span>{authorName}</span>
            <time className="message-time">{time}</time>
          </div>
        )}
        {/* Passos acima da resposta, sempre visíveis (AgentSteps do OpenBot), não na linha de ações do hover. */}
        {!user && message.steps && message.steps.length > 0 && (
          <div className="cb-message-steps">
            <AgentSteps steps={message.steps} />
          </div>
        )}
        {(user || message.text.trim() || !message.steps?.length) && <div className="message-shell">{user ? <div className="message-stack">{bubble}</div> : bubble}</div>}
        <div className="message-action-row">
          <PinnedMark message={message} />
          <MessageActions message={message} authorName={authorName} />
          {!peer && <time className="message-time" dateTime={new Date(message.createdAt).toISOString()}>{time}</time>}
          {message.status === "queued" && (
            <span className="cb-pending-send" role="status">
              <Clock3 aria-hidden /> {queueReason ?? t("chat.message.queued")}
              {queueAction && (
                <button type="button" className="ui-button ui-button-variant-ghost" disabled={directing}
                  title={t(`chat.message.queueAction.${queueAction.action}.hint`)}
                  onClick={() => {
                    setDirecting(true);
                    void queueAction.run().finally(() => setDirecting(false));
                  }}>
                  {t(`chat.message.queueAction.${queueAction.action}`)}
                </button>
              )}
              {onCancelQueued && (
                <button type="button" className="cb-pending-cancel" onClick={onCancelQueued} aria-label={t("chat.message.cancelQueued")} title={t("chat.message.cancelQueued")}>
                  <X aria-hidden />
                </button>
              )}
            </span>
          )}
          {message.status === "failed" && <span className="cb-pending-send" data-failed="">{t("chat.message.failed")}</span>}
        </div>
      </div>
    </div>
  );
});

function AgentChatEmptyState({ pane, onPick }: { pane: ChatPane; onPick: (text: string) => void }) {
  const t = useT();
  const name = agentName(pane);
  const examples = ["plan", "tests", "review"].map((id) => t(`chat.empty.agent.example.${id}`));
  return (
    <div className="agent-chat-empty">
      <div className="agent-chat-empty-pitch">
        <HeatedAgentAvatar paneId={pane.id} agentId={agentForPane(pane)?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={72} motion="always" className="agent-chat-empty-avatar" />
        <h2 className="agent-chat-empty-title">
          <span className="agent-chat-empty-ready">{t("chat.empty.agent.ready", { name })}</span>
        </h2>
        <p className="agent-chat-empty-description">{t("chat.empty.agent.watch", { name })}</p>
        <ul className="cb-empty-examples" aria-label={t("chat.empty.agent.examples")}>
          {examples.map((text) => (
            <li key={text}>
              <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => onPick(text)}>
                {text}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ConversationTimeline({
  pane,
  messages,
  loading,
  error,
  state,
  nameFor,
  lookup,
  hasOlder,
  onLoadOlder,
  onPick,
  onAnswerSent,
  scroller,
  jump,
  onJumped,
}: {
  scroller: React.RefObject<HTMLDivElement>;
  /** Mensagem a mostrar (fixada ou citada). */
  jump: string | null;
  onJumped: () => void;
  pane: ChatPane;
  lookup: AgentLookup;
  hasOlder: boolean;
  onLoadOlder: () => void;
  messages: ChatMessage[];
  loading: boolean;
  error: string | null;
  state?: ChatAgentState;
  nameFor: (paneId?: string, fallback?: string) => string;
  onPick: (text: string) => void;
  onAnswerSent: () => void;
}) {
  const t = useT();
  const list = React.useRef<HTMLDivElement>(null);
  const follow = React.useRef(true);
  // Longe do fim: de que mensagem em diante é novidade.
  const [away, setAway] = React.useState<{ seen?: string } | null>(null);
  const [flash, setFlash] = React.useState<string | null>(null);
  const queued = state?.queued ?? [];
  const queueAction = state?.status === "working" && !state.login && !state.cliPrompt && !state.approvals?.length
    ? state.capabilities?.steer ? "steer" : state.capabilities?.sendQueuedNow ? "interrupt" : undefined
    : undefined;
  const cards = Boolean(state?.login || state?.cliPrompt || state?.protocolFailure);
  // Conversa ainda vazia: a apresentação do agente fica no topo, sem cortar.
  const talking = React.useRef(false);
  talking.current = cards || state?.status === "working" || messages.some((message) => message.role !== "system");
  const toLatest = React.useCallback(() => {
    const element = scroller.current;
    if (element && talking.current && follow.current) element.scrollTop = element.scrollHeight;
  }, [scroller]);
  // O texto que chega, as cores do código e as imagens mudam a altura sem mudar a quantidade de mensagens.
  React.useLayoutEffect(toLatest, [messages, queued.length, cards, state?.status, toLatest]);
  React.useEffect(() => {
    if (!list.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(toLatest);
    observer.observe(list.current);
    if (scroller.current) observer.observe(scroller.current);
    return () => observer.disconnect();
  }, [scroller, toLatest]);

  const tried = React.useRef<ChatMessage[] | null>(null);
  React.useEffect(() => {
    if (!jump) {
      tried.current = null;
      return;
    }
    const target = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])].find((element) => element.dataset.messageId === jump);
    if (target) {
      follow.current = false;
      target.scrollIntoView?.({ block: "center", behavior: scrollBehavior() });
      setFlash(jump);
      onJumped();
    } else if (tried.current === messages) return;
    else if (hasOlder) {
      tried.current = messages;
      onLoadOlder();
    } else {
      notify(t("chat.pins.missing"), undefined, "error");
      onJumped();
    }
  }, [jump, messages, hasOlder, onLoadOlder, onJumped, scroller, t]);
  React.useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1_600);
    return () => window.clearTimeout(timer);
  }, [flash]);
  // Mensagens antigas entram por cima: a que estava na tela não pode pular.
  const firstId = messages[0]?.id;
  const anchor = React.useRef<{ firstId: string | undefined; fromBottom: number } | null>(null);
  React.useLayoutEffect(() => {
    const element = scroller.current;
    const held = anchor.current;
    if (!element || !held || held.firstId === firstId) return;
    if (!follow.current) element.scrollTop = element.scrollHeight - held.fromBottom;
    anchor.current = null;
  }, [firstId]);

  const queuedIds = new Set(messages.filter((message) => message.status === "queued").map((message) => message.id));
  const pending: ChatMessage[] = queued
    .filter((item) => !queuedIds.has(item.id))
    .map((item) => ({ id: item.id, paneId: item.paneId, role: "user", text: item.text, createdAt: item.createdAt, source: "mailbox", status: "queued" }));
  // Com o turno andando, os passos ao vivo ficam no indicador do fim da conversa.
  const working = state?.status === "working" && !state.login && !state.cliPrompt && !state.approvals?.length && !state.protocolFailure;
  const attention = cards || Boolean(state?.approvals?.length);
  const finished = useTurnFinished(pane.id, working, state?.status === "idle");
  const reward = useAgentProgressStore((store) => store.rewards[pane.id]);
  const rewardText = useRewardText(reward);
  const actor = (activity: AvatarActivity) => (
    <HeatedAgentAvatar paneId={pane.id} agentId={agentForPane(pane)?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={60} motion="always" activity={activity} />
  );
  const liveSteps = working ? messages.flatMap((message) => (message.streaming ? message.steps ?? [] : [])) : [];
  const settled = liveSteps.length
    ? messages.flatMap((message) => (message.streaming && message.steps ? (message.text.trim() ? [{ ...message, steps: undefined }] : []) : [message]))
    : messages;
  const turnStart = [...messages].reverse().find((message) => message.status !== "queued" && (message.role === "user" || (message.role === "peer" && message.direction !== "outgoing")))?.createdAt;
  const seenAt = away ? messages.findIndex((message) => message.id === away.seen) : -1;
  const unseen = seenAt < 0 ? 0 : messages.slice(seenAt + 1).filter((message) => !message.thinking && message.text.trim() && (message.role === "agent" || message.role === "peer")).length;
  const rows = [...settled, ...pending];
  const unanswered = !cards && !state?.approvals?.length && !queued.length && (state?.status === "working" || state?.status === "idle")
    ? [...rows].reverse().find((message) => !message.thinking && (message.role === "user" || (message.role === "agent" && message.text.trim())))
    : undefined;
  const chooseAnswer = async (answer: string) => {
    try {
      const result = await sendChatMessage(pane.id, answer, pane.workspacePath ?? pane.cwd);
      if (!result.ok) {
        notify(t("chat.message.queueAction.failed"), result.error, "error");
        return false;
      }
      const queuedId = result.queued ? result.message?.id : undefined;
      if (queuedId && queueAction === "steer") {
        const directed = await chatBridge()?.sendQueuedNow?.({ paneId: pane.id, id: queuedId, action: "steer" }).catch(() => undefined);
        if (!directed?.ok) notify(t("chat.message.queueAction.failed"), directed?.error, "error");
      }
      onAnswerSent();
      return true;
    } catch {
      notify(t("chat.message.queueAction.failed"), undefined, "error");
      return false;
    }
  };
  const entries = timelineRows(rows).map((row) => ({ row, first: row.kind === "message" ? row.message : row.messages[0], last: row.kind === "message" ? row.message : row.messages[row.messages.length - 1] }));
  const conversational = rows.some((message) => message.role !== "system");
  const cli = cliDisplayName(pane.agent);
  const queueReason = state?.login
    ? t("chat.message.queuedFor.login", { name: cli })
    : state?.approvals?.length
      ? t("chat.message.queuedFor.approval")
    : state?.cliPrompt
      ? t("chat.message.queuedFor.prompt")
      : state?.status === "working" && state.capabilities?.parallelTurns === false
        ? t("chat.message.queuedFor.turn", { name: nameFor(pane.id) })
        : undefined;

  return (
    <div
      ref={scroller}
      className="conversation-scroll"
      onScroll={(event) => {
        const element = event.currentTarget;
        const fromBottom = element.scrollHeight - element.scrollTop;
        follow.current = fromBottom - element.clientHeight < 80;
        if (follow.current) setAway(null);
        else setAway((current) => current ?? { seen: messages[messages.length - 1]?.id });
        if (anchor.current) anchor.current.fromBottom = fromBottom;
        else if (hasOlder && !follow.current && element.scrollTop < 400) {
          anchor.current = { firstId, fromBottom };
          onLoadOlder();
        }
      }}
    >
      {away && (
        <ScrollToLatestButton
          newMessageCount={unseen}
          onDismiss={() => setAway({ seen: messages[messages.length - 1]?.id })}
          onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: scrollBehavior() })}
        />
      )}
      {loading && rows.length === 0 && <div className="conversation-history-status" role="status">{t("chat.timeline.loading")}</div>}
      {error && <div className="conversation-history-status" role="alert">{error}</div>}
      {!loading && !error && !conversational && !cards && <AgentChatEmptyState pane={pane} onPick={onPick} />}
      <div ref={list} className="virtual-chat-list virtual-chat-list-static">
        {entries.map(({ row, first }, index) => {
          const previous = entries[index - 1]?.last;
          const day = first.status === "queued" ? null : dayMarkerLabel(previous?.createdAt, first.createdAt);
          const next = entries[index + 1]?.first;
          const grouped = !day && continuesSenderRun(previous, first);
          const nextGrouped = next && continuesSenderRun(first, next) && !dayMarkerLabel(first.createdAt, next.createdAt);
          const marker = day && <div className="time-marker"><time dateTime={new Date(first.createdAt).toISOString()}>{day}</time></div>;
          if (row.kind === "thoughts") {
            return (
              <div key={row.id} className="virtual-chat-row">
                {marker}
                <div className="ui-message message-entry message-entry-agent" data-slot="message" data-align="start">
                  <div className="message-author-gutter" aria-hidden />
                  <div className="ui-message-content" data-slot="message-content">
                    <ThinkingBlock texts={row.messages.map((item) => item.text)} />
                  </div>
                </div>
              </div>
            );
          }
          if (row.kind === "peers") {
            return (
              <div key={row.id} className="virtual-chat-row">
                {marker}
                <AgentMessageMarker messages={row.messages} lookup={lookup} />
              </div>
            );
          }
          const { message } = row;
          return (
            <div key={row.id} className="virtual-chat-row" data-grouped={grouped ? "sender" : undefined} data-next-grouped={nextGrouped ? message.role : undefined} data-reply-flash={flash === message.id ? "" : undefined}>
              {marker}
              <ChatMessageRow
                message={message}
                authorName={nameFor(pane.id)}
                authorSeed={pane.id}
                onChooseAnswer={unanswered?.id === message.id && message.role === "agent" ? chooseAnswer : undefined}
                systemLine={message.role === "system" ? systemText(message, nameFor, cliDisplayName) : undefined}
                queueReason={message.status === "queued" ? queueReason : undefined}
                onCancelQueued={message.status === "queued" ? () => cancelQueuedMessage(pane.id, message.id) : undefined}
                queueAction={message.status === "queued" && queueAction ? {
                  action: queueAction,
                  run: async () => {
                    try {
                      const result = await chatBridge()?.sendQueuedNow?.({ paneId: pane.id, id: message.id, action: queueAction });
                      if (!result?.ok) notify(t("chat.message.queueAction.failed"), result?.error, "error");
                    } catch {
                      notify(t("chat.message.queueAction.failed"), undefined, "error");
                    }
                  },
                } : undefined}
              />
            </div>
          );
        })}
        {working && (
          <div className="virtual-chat-row virtual-chat-row-activity">
            <AgentActivityIndicator
              key={turnStart}
              name={nameFor(pane.id)}
              avatar={actor}
              steps={liveSteps}
              since={turnStart}
            />
          </div>
        )}
        {finished && isBigReward(reward) && (
          <div className="virtual-chat-row virtual-chat-row-activity">
            <AgentMoment avatar={actor("done")} text={rewardText} tone="done" state={finished}><TurnRewardDetail progressKey={progressKey(pane.id)} /></AgentMoment>
          </div>
        )}
        {attention && (
          <div className="virtual-chat-row virtual-chat-row-activity">
            <AgentMoment avatar={actor("wait")} text={t("chat.activity.needsYou", { name: nameFor(pane.id) })} tone="wait" />
          </div>
        )}
        {state?.login && (
          <div className="virtual-chat-row cb-chat-card">
            <LoginCard login={state.login} />
          </div>
        )}
        {state?.protocolFailure && (
          <div className="virtual-chat-row cb-chat-card">
            <ProtocolFailureCard paneId={pane.id} failure={state.protocolFailure} />
          </div>
        )}
        {!state?.login && state?.cliPrompt && (
          <div className="virtual-chat-row cb-chat-card">
            <CliPromptCard prompt={state.cliPrompt} directory={pane.cwd} />
          </div>
        )}
        {!state?.login && state?.approvals?.map((approval) => (
          <div key={approval.id} className="virtual-chat-row cb-chat-card">
            <ApprovalCard approval={approval} agentName={nameFor(pane.id)} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Aguardando respostas ────────────────────────────────────────────────────

function readHiddenRequests(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter(id => typeof id === "string").slice(-100) : [];
  } catch { return []; }
}

export function AwaitingReplies({ paneId, items: requests, nameFor }: { paneId: string; items: ChatAwaitingReply[]; nameFor: (paneId?: string, fallback?: string) => string }) {
  const t = useT();
  const [open, setOpen] = React.useState(true);
  const panelId = React.useId();
  const storageKey = "codebrain.hidden-requests.v1." + paneId;
  const [hidden, setHidden] = React.useState(() => readHiddenRequests(storageKey));
  React.useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setHidden(readHiddenRequests(storageKey));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);
  const items = requests.filter(item => !hidden.includes(item.id));
  const dismiss = (ids: string[]) => {
    const next = [...new Set([...hidden, ...readHiddenRequests(storageKey), ...ids])].slice(-100);
    setHidden(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { return; }
  };
  if (items.length === 0) return null;
  const done = items.filter((item) => item.status === "answered").length;
  const ratio = done / items.length;
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const label: Record<ChatAwaitingReply["status"], string> = {
    requested: t("chat.awaiting.state.asked"),
    working: t("chat.awaiting.state.working"),
    answered: t("chat.awaiting.state.replied"),
  };
  return (
    <section className="task-list awaiting-replies" data-open={open ? "" : undefined}>
      <div className="awaiting-replies-bar">
        <button type="button" className="ui-button ui-button-variant-ghost task-list-header" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
          <span className="task-list-summary-glyph" aria-hidden>
            <svg viewBox="0 0 16 16" fill="none" className="task-list-donut" aria-hidden>
              <circle className="task-list-donut-track" cx="8" cy="8" r={radius} />
              <circle className="task-list-donut-value" cx="8" cy="8" r={radius} strokeDasharray={`${circumference * ratio} ${circumference}`} />
            </svg>
          </span>
          <span className="task-list-title" data-showing="title">
            <span className="task-list-title-layer task-list-title-name">{t("chat.awaiting.title")}</span>
          </span>
          <span className="task-list-count" aria-hidden>{t("chat.awaiting.count", { done, total: items.length })}</span>
          <span className="sr-only">{t("chat.awaiting.summary", { done, total: items.length })}</span>
          <ChevronDown className="task-list-chevron" aria-hidden />
        </button>
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-xs awaiting-replies-dismiss" aria-label={t("chat.awaiting.hideAll")} title={t("chat.awaiting.hideAll")} onClick={() => dismiss(items.map(item => item.id))}>
          <X aria-hidden />
        </button>
      </div>
      <div id={panelId} className="task-list-panel" inert={open ? undefined : true}>
        <ol className="task-list-items">
          {items.map((item, index) => {
            const state = item.status === "answered" ? "done" : item.status === "working" ? "active" : "pending";
            const preview = item.status === "answered" ? item.answerPreview ?? item.question : item.question;
            const hideLabel = t("chat.awaiting.hide", { name: nameFor(item.toPaneId, item.toName) });
            return (
              <li key={item.id} className="task-list-item awaiting-replies-item" data-state={state} style={{ "--task-list-index": index } as React.CSSProperties}>
                <AgentAvatar seed={item.toPaneId} size={18} motion="idle" className="awaiting-replies-avatar" />
                <span className="awaiting-replies-text">
                  <span className="awaiting-replies-name">{nameFor(item.toPaneId, item.toName)}</span>
                  {preview && <span className="awaiting-replies-preview">{preview}</span>}
                </span>
                <span className="awaiting-replies-state">
                  {state === "active" && <span className="awaiting-replies-mark">
                    <span className="task-list-item-mark" aria-hidden>
                      <LoaderCircle className="composer-spinner" />
                    </span>
                  </span>}
                  <span className="awaiting-replies-state-label">{label[item.status]}</span>
                </span>
                <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-xs awaiting-replies-dismiss" aria-label={hideLabel} title={hideLabel} onClick={() => dismiss([item.id])}>
                  <X aria-hidden />
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

// ── Avisos do composer (ComposerNotice / PendingSendStatus) ─────────────────

function ComposerNotice({ tone = "info", children, action, onDismiss }: { tone?: "info" | "warning" | "danger"; children: React.ReactNode; action?: React.ReactNode; onDismiss?: () => void }) {
  const t = useT();
  return (
    <div className="cb-composer-notice" data-tone={tone} role="status">
      <Info className="cb-composer-notice-icon" aria-hidden />
      <span className="cb-composer-notice-text">{children}</span>
      {action}
      {onDismiss && (
        <button type="button" className={ICON_BUTTON} aria-label={t("chat.notice.dismiss")} title={t("chat.notice.dismiss")} onClick={onDismiss}>
          <X aria-hidden />
        </button>
      )}
    </div>
  );
}

// ── Composer ─────────────────────────────────────────────────────────────────

interface DraftFile {
  name: string;
  path: string;
}

function filePath(file: File): string | null {
  try {
    return window.codeBrainApp?.files?.pathForFile?.(file) || null;
  } catch {
    return null;
  }
}

async function saveAttachment(file: File): Promise<string | null> {
  try {
    const saved = await window.codeBrainApp?.files?.saveDropped?.(file.name || "arquivo", await file.arrayBuffer());
    return typeof saved === "string" && saved ? saved : null;
  } catch {
    return null;
  }
}

/** O CLI lê anexos pelo caminho: cada arquivo vira uma linha "@caminho" no fim da mensagem. */
export function withAttachments(text: string, files: DraftFile[]): string {
  if (files.length === 0) return text;
  return `${text}${text ? "\n\n" : ""}${files.map((file) => `@${file.path}`).join("\n")}`;
}

function ConversationComposer({
  pane,
  state,
  status,
  draft,
  setDraft,
  onSent,
  messages,
  stack,
  reply,
  onCancelReply,
  agents,
  files,
  setFiles,
  addFiles,
  onGoal,
}: {
  /** Abre a meta; sem a ponte (navegador comum), a opção não aparece. */
  onGoal?: () => void;
  reply: ChatMessage | null;
  onCancelReply: () => void;
  agents: readonly PickerAgent[];
  pane: ChatPane;
  state?: ChatAgentState;
  status: AgentStatusKind;
  draft: string;
  setDraft: (value: string | ((current: string) => string)) => void;
  onSent: () => void;
  messages: ChatMessage[];
  stack?: React.ReactNode;
  files: DraftFile[];
  setFiles: (action: React.SetStateAction<DraftFile[]>) => void;
  addFiles: (files: File[]) => Promise<void>;
}) {
  const t = useT();
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const openPalette = usePaletteStore((store) => store.openPalette);
  const [caret, setCaret] = React.useState(0);
  const [closedPicker, setClosedPicker] = React.useState<string | null>(null);
  const query = React.useMemo(() => pickerQuery(draft, caret), [draft, caret]);
  const queryKey = query ? `${query.trigger}${query.start}` : null;
  const focusAt = React.useCallback((at: number) => {
    setCaret(at);
    requestAnimationFrame(() => {
      textarea.current?.focus({ preventScroll: true });
      textarea.current?.setSelectionRange(at, at);
    });
  }, []);
  const picking = useComposerPicker({
    query: queryKey && queryKey !== closedPicker ? query : null,
    cli: pane.agent,
    agents,
    onPick: (picked, insert) => {
      setDraft((current) => current.slice(0, picked.start) + insert + current.slice(picked.end).replace(/^ /, ""));
      focusAt(picked.start + insert.length);
    },
    onClose: () => setClosedPicker(queryKey),
  });
  React.useEffect(() => {
    if (!queryKey) setClosedPicker(null);
  }, [queryKey]);
  const startPicker = (trigger: "/" | "@") => {
    setClosedPicker(null);
    if (trigger === "/") {
      setDraft((current) => (current ? `/ ${current}` : "/"));
      focusAt(1);
    } else {
      const next = `${draft}${draft && !/\s$/.test(draft) ? " " : ""}@`;
      setDraft(next);
      focusAt(next.length);
    }
  };
  React.useEffect(() => {
    if (reply) textarea.current?.focus({ preventScroll: true });
  }, [reply]);
  const [voicePhase, setVoicePhase] = React.useState<"idle" | "recording" | "transcribing">("idle");
  const [voiceSettingsOpen, setVoiceSettingsOpen] = React.useState(false);
  const [voiceConversation, setVoiceConversation] = React.useState(false);
  const [voiceReply, setVoiceReply] = React.useState<{ message: ChatMessage; previous: Set<string> } | null>(null);
  const [preparingVoice, setPreparingVoice] = React.useState(false);
  const [speaking, setSpeaking] = React.useState(false);
  const utterance = React.useRef<SpeechSynthesisUtterance | null>(null);
  const recorder = React.useRef<MediaRecorder | null>(null);
  const voiceStream = React.useRef<MediaStream | null>(null);
  const voiceGeneration = React.useRef(0);
  React.useEffect(() => {
    if (voicePhase !== "transcribing") {
      setPreparingVoice(false);
      return;
    }
    return window.codeBrainApp?.audio?.onInstallProgress?.(() => setPreparingVoice(true));
  }, [voicePhase]);
  const releaseVoice = React.useCallback(() => {
    voiceGeneration.current++;
    if (recorder.current && recorder.current.state !== "inactive") {
      recorder.current.onstop = null;
      recorder.current.stop();
    }
    voiceStream.current?.getTracks().forEach((track) => track.stop());
    voiceStream.current = null;
    if (utterance.current) {
      utterance.current = null;
      window.speechSynthesis.cancel();
    }
  }, []);
  React.useEffect(() => () => {
    releaseVoice();
  }, [pane.id, releaseVoice]);
  const stopVoiceConversation = () => {
    releaseVoice();
    setVoiceConversation(false);
    setVoiceReply(null);
    setSpeaking(false);
    setVoicePhase("idle");
  };

  React.useEffect(() => {
    if (!voiceReply) return;
    const timer = window.setTimeout(() => {
      setVoiceReply(null);
      setError(t("composer.voice.replyMissing"));
    }, 120_000);
    return () => window.clearTimeout(timer);
  }, [voiceReply, t]);

  React.useEffect(() => {
    if (!voiceConversation || !voiceReply || status !== "idle") return;
    const { message, previous } = voiceReply;
    const sentIndex = messages.findIndex((item) => item.role === "user" && item.status !== "queued" &&
      (item.id === message.id || (!previous.has(item.id) && item.text === message.text && item.createdAt >= message.createdAt - 2_000)));
    if (sentIndex < 0) return;
    const turn = messages.slice(sentIndex + 1);
    const nextUser = turn.findIndex((item) => item.role === "user");
    const replies = (nextUser < 0 ? turn : turn.slice(0, nextUser)).filter((item) =>
      item.role === "agent" && !item.thinking && !previous.has(item.id) && item.text.trim());
    if (!replies.length) return;
    const text = replies.map((item) => item.text.replace(/```[\s\S]*?```/g, "").trim()).filter(Boolean).join("\n");
    setVoiceReply(null);
    if (!text) return;
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = document.documentElement.lang || navigator.language;
    const localVoice = window.speechSynthesis.getVoices?.().find((voice) => voice.localService && voice.lang === speech.lang);
    if (localVoice) speech.voice = localVoice;
    utterance.current = speech;
    setSpeaking(true);
    const finish = () => {
      if (utterance.current !== speech) return;
      utterance.current = null;
      setSpeaking(false);
    };
    speech.onend = finish;
    speech.onerror = () => {
      if (utterance.current === speech) setError(t("composer.voice.playbackError"));
      finish();
    };
    try { window.speechSynthesis.speak(speech); }
    catch {
      setError(t("composer.voice.playbackError"));
      finish();
    }
  }, [messages, status, t, voiceConversation, voiceReply]);

  const toggleDictation = async (asConversation = voiceConversation) => {
    if (voicePhase === "recording") { recorder.current?.stop(); return; }
    if (voicePhase !== "idle") return;
    const generation = ++voiceGeneration.current;
    setVoicePhase("transcribing");
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (generation !== voiceGeneration.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      voiceStream.current = stream;
      const media = new MediaRecorder(stream);
      recorder.current = media;
      const chunks: Blob[] = [];
      media.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      media.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (generation !== voiceGeneration.current) return;
        voiceStream.current = null;
        setVoicePhase("transcribing");
        try {
          const blob = new Blob(chunks, { type: media.mimeType || "audio/webm" });
          if (!blob.size) return;
          const bytes = await voiceWav(blob);
          if (generation !== voiceGeneration.current) return;
          const result = await window.codeBrainApp.audio.transcribe({ bytes, mimeType: "audio/wav", preserveLanguage: asConversation });
          if (generation !== voiceGeneration.current) return;
          if (!result.ok) throw new Error(result.error || t("composer.voice.error"));
          const text = result.text?.trim();
          if (text && asConversation) {
            const previous = new Set(messages.map((item) => item.id));
            const sent = await sendChatMessage(pane.id, text, pane.workspacePath ?? pane.cwd);
            if (generation !== voiceGeneration.current) return;
            if (!sent.ok) throw new Error(sent.error || t("composer.send.failed"));
            onSent();
            if (sent.message) setVoiceReply({ message: sent.message, previous });
          } else if (text) {
            setDraft((current) => [current.trimEnd(), text].filter(Boolean).join(" "));
          }
        } catch (err) { if (generation === voiceGeneration.current) setError(err instanceof Error ? err.message : t("composer.voice.error")); }
        finally { if (generation === voiceGeneration.current) setVoicePhase("idle"); }
      };
      media.start();
      setVoicePhase("recording");
    } catch (err) {
      voiceStream.current?.getTracks().forEach((track) => track.stop());
      voiceStream.current = null;
      if (generation === voiceGeneration.current) { setVoicePhase("idle"); setError(err instanceof Error ? err.message : t("composer.voice.error")); }
    }
  };
  const name = agentName(pane);
  const exited = status === "exited" || status === "failed";
  const capabilities = state?.capabilities;
  const canStop = Boolean(capabilities?.interrupt) && status === "working";
  const imagesAllowed = capabilities?.images !== false;

  React.useEffect(() => {
    setError(null);
    const frame = requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [pane.id]);

  const submit = async () => {
    const text = withAttachments(draft.trim(), files);
    if (!text || sending || exited || pane.opening) return;
    setSending(true);
    setError(null);
    setDraft("");
    const sentFiles = files;
    setFiles([]);
    try {
      const result = await sendChatMessage(pane.id, text, pane.workspacePath ?? pane.cwd, reply?.id);
      if (result.ok) onCancelReply();
      if (!result.ok) {
        setDraft((current) => current || draft);
        setFiles((current) => [...sentFiles, ...current.filter((file) => !sentFiles.some((sent) => sent.path === file.path))]);
        setError(result.error || t("composer.send.failed"));
      } else onSent();
    } finally {
      setSending(false);
      textarea.current?.focus();
    }
  };

  const hasContent = Boolean(draft.trim()) || files.length > 0;
  const processingVoiceLabel = preparingVoice ? "composer.voice.preparingLocal" : "composer.voice.transcribing";
  const microphoneLabel = t(voicePhase === "recording" ? (voiceConversation ? "composer.voice.sendRecording" : "composer.voice.stop") : voicePhase === "transcribing" ? processingVoiceLabel : voiceConversation ? "composer.voice.speak" : "composer.dictate");
  // Estado real: aprovação ou login (C1.6) antes do terminal, que só existe no modo PTY.
  const waitingKey = state?.approvals?.length ? "composer.placeholder.approval" : state?.login ? "composer.placeholder.login" : state?.transport && state.transport !== "pty" ? "composer.placeholder.busy" : "composer.placeholder.waiting";
  const placeholder = exited ? t("chat.notice.exited", { name }) : status === "waiting" || status === "login" ? t(waitingKey, { name }) : t("composer.placeholder.message", { name });

  return (
    <div className="composer-wrap">
      <div className="composer-stack">
        {stack}
        {reply && <ComposerReplyPreview message={reply} onCancel={onCancelReply} />}
        {voiceConversation && <section className="speaking-bar" aria-label={t("composer.voice.conversation")}>
          <p className="speaking-bar-caption" role="status">{t(speaking ? "composer.voice.speaking" : voiceReply ? "composer.voice.waitingReply" : voicePhase === "recording" ? "composer.voice.listening" : voicePhase === "transcribing" ? processingVoiceLabel : "composer.voice.ready")}</p>
          <button type="button" className="composer-button" aria-label={t("composer.voice.endConversation")} title={t("composer.voice.endConversation")} onClick={stopVoiceConversation}><X aria-hidden /></button>
        </section>}
        {voiceSettingsOpen && <section className="cb-voice-settings" aria-label={t("composer.voice.settings")}>
          <div className="cb-voice-settings-header"><strong>{t("composer.voice.settings")}</strong><button type="button" className="composer-button" aria-label={t("composer.voice.close")} onClick={() => setVoiceSettingsOpen(false)}><X aria-hidden /></button></div>
          <VoiceSettings />
        </section>}
        {error && (
          <ComposerNotice tone="danger" onDismiss={() => setError(null)}>
            {error}
          </ComposerNotice>
        )}
      </div>
      {picking.node}
      <div
        className="composer"
        data-has-attachments={files.length ? "" : undefined}
        onPointerDown={(event) => {
          if ((event.target as Element).closest("button, textarea, input")) return;
          event.preventDefault();
          textarea.current?.focus();
        }}
      >
        {files.length > 0 && (
          <div className="composer-attachments">
            {files.map((file) => (
              <div key={file.path} className="composer-attachment cb-composer-attachment" title={file.path}>
                <FileText aria-hidden />
                <span>{file.name}</span>
                <button type="button" className="cb-pending-cancel" aria-label={t("composer.attachment.remove", { name: file.name })} onClick={() => setFiles((current) => current.filter((item) => item.path !== file.path))}>
                  <X aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="composer-input-label">
          <div className="composer-editor-root" data-size="default">
            <textarea
              ref={textarea}
              className="composer-editor-surface cb-composer-textarea"
              rows={1}
              value={draft}
              disabled={exited}
              placeholder={placeholder}
              aria-label={t("composer.label", { name })}
              onChange={(event) => {
                setCaret(event.target.selectionStart);
                setDraft(event.target.value);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              {...picking.inputProps}
              onPaste={(event) => {
                const pasted = Array.from(event.clipboardData.files);
                if (pasted.length === 0) return;
                event.preventDefault();
                void addFiles(pasted);
              }}
              onKeyDown={(event) => {
                if (!event.nativeEvent.isComposing && picking.onKeyDown(event)) {
                  event.preventDefault();
                  return;
                }
                if (event.key === "Escape" && reply) {
                  event.preventDefault();
                  onCancelReply();
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!event.repeat) void submit();
                }
              }}
            />
          </div>
        </div>
        <div className="composer-toolbar">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            tabIndex={-1}
            onChange={(event) => {
              void addFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }}
          />
          <div className="cb-composer-tools">
          <button type="button" className="composer-button" aria-label={imagesAllowed ? t("composer.add.attachImage") : t("composer.add.attach")} title={imagesAllowed ? t("composer.add.attachImage") : t("composer.add.attach")} disabled={exited} onClick={() => picker.current?.click()}>
            <Paperclip aria-hidden />
          </button>
          {onGoal && <button type="button" className="composer-button" aria-label={t("goal.action.open")} title={t("goal.action.open")} disabled={pane.opening} onClick={onGoal}>
            <Target aria-hidden />
          </button>}
          <ActionMenu
            label={t("composer.add.label")}
            placement="top"
            items={[
              { id: "attach", icon: <Paperclip aria-hidden />, label: imagesAllowed ? t("composer.add.attachImage") : t("composer.add.attach"), disabled: exited, onSelect: () => picker.current?.click() },
              { id: "skill", icon: <Puzzle aria-hidden />, label: t("composer.picker.skillLabel"), trailing: "/", disabled: exited, onSelect: () => startPicker("/") },
              { id: "agent", icon: <AtSign aria-hidden />, label: t("composer.picker.mentionLabel"), trailing: "@", disabled: exited || agents.length === 0, onSelect: () => startPicker("@") },
              { id: "actions", icon: <Command aria-hidden />, label: t("composer.add.actions"), onSelect: () => openPalette() },
            ]}
            trigger={
              <button type="button" className="composer-button" aria-label={t("composer.add.label")} title={t("composer.add.label")}>
                <Plus aria-hidden />
              </button>
            }
          />
          </div>
          <div className="composer-primary-actions">
              <button type="button" className="composer-button" aria-label={t("composer.voice.settings")} aria-expanded={voiceSettingsOpen} onClick={() => setVoiceSettingsOpen((open) => !open)}><SlidersHorizontal aria-hidden /></button>
              <button type="button" className="ui-button ui-button-variant-ghost dictation-button" aria-label={microphoneLabel} title={microphoneLabel} aria-pressed={voicePhase === "recording"} disabled={exited || voicePhase === "transcribing" || Boolean(voiceReply) || speaking || (voiceConversation && voicePhase === "idle" && status !== "idle")} onClick={() => void toggleDictation()}>
                <Mic aria-hidden />
              </button>
              {!voiceConversation && <button type="button" className="composer-button" aria-label={t("composer.voice.startConversation")} title={t("composer.voice.startConversation")} disabled={exited || pane.opening || voicePhase !== "idle" || Boolean(state?.protocolFailure) || state?.capabilities.nativeTranscript === false} onClick={() => {
                if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") {
                  setError(t("composer.voice.playbackError"));
                  return;
                }
                setVoiceConversation(true);
                if (status === "idle") void toggleDictation(true);
              }}><AudioLines aria-hidden /></button>}
            {canStop && !hasContent ? (
              <button type="button" className="ui-button ui-button-variant-ghost voice-button voice-button-active" aria-label={t("composer.send.stop")} title={t("composer.send.stop")} onClick={() => { skipInterruptedTurn(pane.id); interruptAgent(pane.id); }}>
                <Square aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                className="ui-button ui-button-variant-ghost voice-button"
                aria-label={t("composer.send.label")}
                aria-keyshortcuts="Enter"
                title={t("composer.send.title")}
                disabled={!hasContent || sending || exited || pane.opening}
                onClick={() => void submit()}
              >
                {sending ? <LoaderCircle className="composer-spinner" aria-hidden /> : <ArrowUp aria-hidden />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Painel lateral ───────────────────────────────────────────────────────────

function AgentShelf({ panes, activeId }: { panes: ChatPane[]; activeId: string }) {
  const t = useT();
  const openNewAgent = useAgentsUi((state) => state.openNewAgent);
  return (
    <ul className="agent-dock-shelf cb-agent-dock-shelf" aria-label={t("sidePanel.dock")}>
      {panes.map((pane) => (
        <li key={pane.id} className="agent-dock-shelf-item">
          <button
            type="button"
            className="ui-button ui-button-variant-ghost agent-dock-result"
            aria-label={t("sidePanel.dockAgent", { name: agentName(pane) })}
            title={agentName(pane)}
            aria-pressed={pane.id === activeId}
            onClick={() => navigateToPane(pane.id)}
          >
            <HeatedAgentAvatar paneId={pane.id} agentId={agentForPane(pane)?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={36} motion="idle" />
          </button>
        </li>
      ))}
      <li className="agent-dock-shelf-item">
        <button type="button" className="ui-button ui-button-variant-ghost agent-dock-shelf-more" aria-label={t("chat.header.newAgent")} title={t("chat.header.newAgentHint", { shortcut: shortcutLabel("Ctrl", "T") })} onClick={() => openNewAgent()}>
          <Plus aria-hidden />
        </button>
      </li>
    </ul>
  );
}

function SidePanelLauncher({ pane, panes, sshPanes }: { pane: ChatPane; panes: ChatPane[]; sshPanes: ChatPane[] }) {
  const t = useT();
  const setSidePanel = useChatViewStore((state) => state.setSidePanel);
  const openSshTerminal = useChatViewStore((state) => state.openSshTerminal);
  const items = [
    { id: "browser", icon: Globe, run: () => setSidePanel("browser") },
    { id: "files", icon: Folder, run: () => setSidePanel("files") },
    { id: "threads", icon: MessagesSquare, run: () => useSessionHistoryStore.getState().toggle() },
    { id: "settings", icon: Settings, run: () => setSidePanel("agent") },
  ];
  return (
    <aside id="side-panel-launcher" className="browser-panel side-panel-empty cb-side-launcher" aria-label={t("sidePanel.label")}>
      <nav className="side-panel-launcher" aria-label={t("sidePanel.launcher")}>
        {sshPanes.map((sshPane) => {
          const label = sshPane.label || t("sidePanel.pane.ssh");
          return (
            <button key={sshPane.id} type="button" className="ui-button ui-button-variant-secondary side-panel-launch" title={label} onClick={() => openSshTerminal(sshPane.id)}>
              <Terminal aria-hidden />
              <span>{label}</span>
            </button>
          );
        })}
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} type="button" className="ui-button ui-button-variant-secondary side-panel-launch" onClick={item.run}>
              <Icon aria-hidden />
              <span>{t("sidePanel.openPane", { name: t(`sidePanel.pane.${item.id}`) })}</span>
            </button>
          );
        })}
      </nav>
      <AgentShelf panes={panes} activeId={pane.id} />
    </aside>
  );
}

function AgentInfoPanel({ pane, state, status }: { pane: ChatPane; state?: ChatAgentState; status: AgentStatusKind }) {
  const t = useT();
  const setSidePanel = useChatViewStore((store) => store.setSidePanel);
  const [copied, setCopied] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveQuickAgent(pane.id);
      if (!result.ok) setSaveError(result.error ?? t("agentInfo.saveFailed"));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t("agentInfo.saveFailed"));
    } finally {
      setSaving(false);
    }
  };
  const name = agentName(pane);
  const cli = cliDisplayName(pane.agent);
  const subtitle = name === cli ? modelShortName(pane.model) ?? "" : cli;
  const rows: [string, string | undefined][] = [
    [t("agentInfo.state"), agentStatusLabel(status)],
    [t("agentInfo.cli"), cli],
    [t("agentInfo.model"), pane.model],
    [t("agentInfo.role"), roleLabel(pane) ?? undefined],
    [t("agentInfo.project"), pathBasename(pane.workspacePath ?? pane.cwd) || undefined],
    [t("agentInfo.replies"), state ? t(`agentInfo.replies.${state.transcript}`) : undefined],
  ];
  const copyFolder = async () => {
    if (!pane.cwd) return;
    try {
      await (window as any).codeBrainApp?.app?.copyToClipboard?.(pane.cwd);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <aside className="browser-panel cb-agent-info-panel" aria-label={t("agentInfo.label", { name })}>
      <header className="file-preview-header cb-agent-info-header">
        <h2>{t("agentInfo.title")}</h2>
        <button type="button" className="browser-toolbar-button" aria-label={t("agentInfo.close")} title={t("agentInfo.close")} onClick={() => setSidePanel(null)}>
          <X className="browser-toolbar-icon" aria-hidden />
        </button>
      </header>
      <div className="cb-agent-info-body">
        <div className="cb-agent-info-identity">
          <HeatedAgentAvatar paneId={pane.id} agentId={agentForPane(pane)?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={56} motion="hover" mood={moodFor(status)} />
          <div>
            <strong title={name}>{name}</strong>
            {subtitle && <span>{subtitle}</span>}
            <AgentLevelTag progressKey={agentForPane(pane)?.id ?? pane.id} />
            <AgentHeatTagFor paneId={pane.id} agentId={agentForPane(pane)?.id} />
          </div>
        </div>
        <dl className="cb-agent-info-list">
          {rows.filter(([, value]) => value).map(([label, value]) => (
            <React.Fragment key={label}>
              <dt>{label}</dt>
              <dd title={value}>{value}</dd>
            </React.Fragment>
          ))}
          {pane.cwd && (
            <>
              <dt>{t("agentInfo.folder")}</dt>
              <dd className="cb-agent-info-path">
                <span title={pane.cwd}>{pane.cwd}</span>
                <button type="button" className="browser-toolbar-button" aria-label={t("agentInfo.copyFolder")} title={copied ? t("agentInfo.copied") : t("agentInfo.copyFolder")} onClick={() => void copyFolder()}>
                  <Copy className="browser-toolbar-icon" aria-hidden />
                </button>
              </dd>
            </>
          )}
        </dl>
        <div className="cb-agent-info-save">
          <p>{t("agentInfo.quickHint")}</p>
          <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-default" disabled={saving} onClick={() => void save()}>
            {saving ? t("agentInfo.saving") : t("agentInfo.save")}
          </button>
          {saveError && <p className="cb-agent-info-error" role="alert">{saveError}</p>}
        </div>
      </div>
    </aside>
  );
}

// ── Vista ────────────────────────────────────────────────────────────────────

function ChatViewImpl({ pane, state, panes, sshPanes = [] }: { pane: ChatPane; state?: ChatAgentState; panes: ChatPane[]; sshPanes?: ChatPane[] }) {
  const t = useT();
  const workspace = pane.workspacePath ?? pane.cwd;
  const history = useChatHistory(pane.opening ? null : pane.id, workspace, cliDisplayName(pane.agent));
  const sidePanel = useChatViewStore((store) => store.sidePanel);
  const setSidePanel = useChatViewStore((store) => store.setSidePanel);
  const registered = usePaneAgent(pane);
  const panel = React.useRef<HTMLElement>(null);
  const wide = useWidePanel(panel);
  const roomy = wide && !sidePanel && !pane.opening;
  const sidekickHidden = useShellStore((store) => store.sidekickHidden);
  const setSidekickOpen = (open: boolean) => useShellStore.getState().setSidekickHidden(!open);
  const [draft, setDraftText] = React.useState(() => chatDrafts.get(pane.id) ?? "");
  const draftRef = React.useRef(draft);
  const setDraft = React.useCallback(
    (value: string | ((current: string) => string)) => {
      const next = typeof value === "function" ? value(draftRef.current) : value;
      draftRef.current = next;
      if (next) chatDrafts.set(pane.id, next);
      else chatDrafts.delete(pane.id);
      setDraftText(next);
    },
    [pane.id],
  );
  const [terminalNoticeClosed, setTerminalNoticeClosed] = React.useState(false);
  const status = agentStatus(pane, state);
  const name = agentName(pane);
  const [attachmentDraft, setAttachmentDraft] = React.useState<{ paneId: string; files: DraftFile[]; failed: boolean }>({
    paneId: pane.id, files: [], failed: false,
  });
  const [draggingFiles, setDraggingFiles] = React.useState(false);
  const canAttach = status !== "exited" && status !== "failed";
  const setFiles = (action: React.SetStateAction<DraftFile[]>) => {
    setAttachmentDraft((current) => current.paneId !== pane.id ? current : {
      ...current, files: typeof action === "function" ? action(current.files) : action,
    });
  };
  const addFiles = async (list: File[]) => {
    if (!canAttach || list.length === 0) return;
    const resolved: DraftFile[] = [];
    for (const file of list) {
      const path = filePath(file) ?? (await saveAttachment(file));
      if (path) resolved.push({ path, name: file.name || pathBasename(path) });
    }
    setAttachmentDraft((current) => {
      if (current.paneId !== pane.id) return current;
      const unique = new Map(current.files.map((file) => [file.path, file]));
      for (const file of resolved) if (!unique.has(file.path)) unique.set(file.path, file);
      return { ...current, files: [...unique.values()], failed: resolved.length < list.length };
    });
  };
  React.useLayoutEffect(() => {
    setAttachmentDraft({ paneId: pane.id, files: [], failed: false });
    setDraggingFiles(false);
  }, [pane.id]);
  // A primeira conversa guarda as mensagens fixadas no id do agente, mesmo depois de apagada.
  const originalTopic = registered && [...(registered.conversations ?? []), ...(registered.removedConversations ?? [])].sort((a, b) => b.createdAt - a.createdAt).at(-1);
  const chatId = registered && (!originalTopic || originalTopic.paneId === pane.id) ? registered.id : pane.id;
  const pins = usePins(chatId);
  const togglePin = usePinsStore((store) => store.toggle);
  const scroller = React.useRef<HTMLDivElement>(null);
  const [reply, setReply] = React.useState<ChatMessage | null>(null);
  const [jump, setJump] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState(0);
  const cancelReply = React.useCallback(() => setReply(null), []);
  const jumped = React.useCallback(() => setJump(null), []);
  const messages = history.messages;
  const tools = React.useMemo<MessageTools>(() => ({
    reply: setReply,
    togglePin: (message) => togglePin(chatId, message),
    pinned: new Set(pins.map((pin) => pin.id)),
    openQuoted: (message) => {
      const wanted = message.quote?.text.replace(/…$/, "").trim();
      const original = messages.find((item) => item.id === message.replyTo) ?? (wanted ? messages.find((item) => item.createdAt <= message.createdAt && item.id !== message.id && item.text.trim().startsWith(wanted)) : undefined);
      return original ? () => setJump(original.id) : undefined;
    },
  }), [chatId, messages, pins, togglePin]);
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey || !hasMod(event) || event.key.toLowerCase() !== "f") return;
      if ((event.target as Element | null)?.closest?.(".xterm, [role='dialog'], .cm-editor, .monaco-editor")) return;
      event.preventDefault();
      setSearch((count) => count + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const queued = state?.queued.length ?? 0;
  const oneTurn = state?.capabilities ? state.capabilities.parallelTurns === false : true;

  React.useEffect(() => {
    draftRef.current = chatDrafts.get(pane.id) ?? "";
    setDraftText(draftRef.current);
    setTerminalNoticeClosed(false);
    setReply(null);
    setJump(null);
    setSearch(0);
  }, [pane.id]);

  const goal = useGoal(pane.id);
  const goalsAvailable = Boolean(window.codeBrainApp?.goals) && pane.agent !== "shell";
  const [goalOpen, setGoalOpen] = React.useState(false);
  React.useEffect(() => { void useGoalsStore.getState().load(); }, []);
  React.useEffect(() => { setGoalOpen(false); }, [pane.id]);

  const savedAgents = useAgentsStore((store) => store.agents);
  const nameFor = React.useCallback(
    (paneId?: string, fallback?: string) => {
      const found = panes.find((item) => item.id === paneId);
      const active = found && agentName(found).trim();
      if (active && active !== paneId && (found.label || found.agentId)) return active;
      const recorded = fallback?.trim();
      if (recorded && recorded !== paneId) return recorded;
      const saved = paneId && savedAgents.find((item) => item.paneIds?.includes(paneId) || item.conversations?.some((topic) => topic.paneId === paneId));
      return saved?.name || (active !== paneId && active) || t("chat.message.agentFallback");
    },
    [panes, savedAgents, t],
  );
  const lookup = React.useMemo<AgentLookup>(
    () => ({
      nameFor,
      avatarOf: (paneId) => {
        const found = panes.find((item) => item.id === paneId);
        return found ? avatarFor(found) : { seed: paneId ?? "agent", color: null };
      },
      openAgent: (paneId) => (paneId && panes.some((item) => item.id === paneId) ? () => navigateToPane(paneId) : undefined),
    }),
    [nameFor, panes],
  );

  const others = React.useMemo<PickerAgent[]>(
    () => panes.filter((item) => item.id !== pane.id).map((item) => ({
      id: item.id,
      name: agentName(item),
      description: roleLabel(item) ?? cliDisplayName(item.agent),
      avatar: <AgentAvatar seed={avatarFor(item).seed} color={avatarFor(item).color ?? undefined} size={16} motion="idle" />,
    })),
    [pane.id, panes],
  );

  const notices: React.ReactNode[] = [];
  if (attachmentDraft.paneId === pane.id && attachmentDraft.failed) {
    notices.push(<ComposerNotice key="attachment" tone="warning" onDismiss={() => setAttachmentDraft((current) => ({ ...current, failed: false }))}>{t("composer.attachment.failed")}</ComposerNotice>);
  }
  if (pane.opening) {
    notices.push(<ComposerNotice key="opening">{t("chat.notice.opening", { name })}</ComposerNotice>);
  }
  if (queued > 0 && (status === "working" || status === "starting") && oneTurn) {
    notices.push(
      <ComposerNotice key="hold">
        {t("chat.hold.oneTurn")} <span className="cb-composer-notice-meta">{t("chat.hold.queued", { count: queued })}</span>
      </ComposerNotice>,
    );
  }
  if (!terminalNoticeClosed && !state?.protocolFailure && state?.capabilities?.nativeTranscript === false && history.messages.some((message) => message.role === "agent")) {
    notices.push(
      <ComposerNotice key="terminal" tone="warning" onDismiss={() => setTerminalNoticeClosed(true)}>
        {t("chat.notice.terminalOnly", { name })}
      </ComposerNotice>,
    );
  }

  return (
    <main
      ref={panel}
      data-sidekick={roomy && !sidekickHidden ? "" : undefined}
      className={`conversation-panel${sidePanel && sidePanel !== "ssh" ? " side-panel-docked" : sidePanel ? " side-panel-docked cb-workspace-docked" : ""}`}
      data-side-panel={sidePanel ?? undefined}
      data-dragging-files={draggingFiles ? "" : undefined}
      aria-label={t("chat.view.label", { name })}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = canAttach ? "copy" : "none";
        if (canAttach) setDraggingFiles(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDraggingFiles(false);
      }}
      onDrop={(event) => {
        const files = Array.from(event.dataTransfer.files);
        if (!files.length && !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        setDraggingFiles(false);
        void addFiles(files);
      }}
    >
      <ConversationHeader pane={pane} status={status} sshPanes={sshPanes} chatId={chatId} onJump={setJump} />
      {search > 0 && <ChatSearch root={scroller} revision={messages} focusRequest={search} onClose={() => setSearch(0)} />}
      <MessagePaneContext.Provider value={pane.id}>
      <MessageToolsContext.Provider value={tools}>
      <ConversationTimeline
        key={pane.id}
        scroller={scroller}
        jump={jump}
        onJumped={jumped}
        pane={pane}
        messages={history.messages}
        loading={history.loading}
        error={history.error}
        state={state}
        nameFor={nameFor}
        lookup={lookup}
        hasOlder={history.hasOlder}
        onLoadOlder={history.loadOlder}
        onPick={(text) => setDraft(text)}
        onAnswerSent={history.reload}
      />
      </MessageToolsContext.Provider>
      </MessagePaneContext.Provider>
      <ConversationComposer
        key={pane.id}
        pane={pane}
        state={state}
        status={status}
        draft={draft}
        setDraft={setDraft}
        onSent={history.reload}
        messages={history.messages}
        reply={reply}
        onCancelReply={cancelReply}
        agents={others}
        files={attachmentDraft.paneId === pane.id ? attachmentDraft.files : []}
        setFiles={setFiles}
        addFiles={addFiles}
        onGoal={goalsAvailable ? () => setGoalOpen(true) : undefined}
        stack={
          <>
            {goal && <GoalBar goal={goal} onEdit={() => setGoalOpen(true)} />}
            <AwaitingReplies key={pane.id} paneId={pane.id} items={state?.awaiting ?? []} nameFor={nameFor} />
            {notices}
          </>
        }
      />
      {goalsAvailable && <GoalDialog
        open={goalOpen}
        paneId={pane.id}
        agentName={name}
        goal={goal}
        initialText={draft.trim()}
        onClose={(saved) => {
          setGoalOpen(false);
          // O rascunho virou a meta: não fica esperando no campo para ser mandado de novo.
          if (saved && saved === draftRef.current.trim()) setDraft("");
        }}
      />}
      {roomy && <ChatSidekick pane={pane} state={state} panes={panes} messages={history.messages} open={!sidekickHidden} onOpen={setSidekickOpen} />}
      {sidePanel === "launcher" && <SidePanelLauncher pane={pane} panes={panes} sshPanes={sshPanes} />}
      {sidePanel === "agent" &&
        (registered ? (
          <aside className="browser-panel cb-agent-settings-host" aria-label={t("agentInfo.label", { name })}>
            <AgentSettingsPanel agentId={registered.id} onClose={() => setSidePanel(null)} />
          </aside>
        ) : (
          <AgentInfoPanel pane={pane} state={state} status={status} />
        ))}
      {sidePanel === "browser" && <AgentBrowserPanel paneId={pane.id} />}
      {sidePanel === "files" && <aside className="browser-panel cb-chat-files" aria-label={t("sidePanel.pane.files")}>
        <header className="cb-chat-files-header"><strong>{t("sidePanel.pane.files")}</strong><button type="button" className="browser-toolbar-button" aria-label={t("sidePanel.close", { name: t("sidePanel.pane.files") })} onClick={() => setSidePanel(null)}><X aria-hidden /></button></header>
        <p>{t("sidePanel.files.partial")}</p>
        {history.loading ? <p>{t("sidePanel.files.loading")}</p> : history.error ? <p role="alert">{t("sidePanel.files.error")}</p> : (() => {
          const attachments = history.messages.flatMap((message) => message.attachments ?? []);
          return attachments.length ? <MessageAttachments paneId={pane.id} attachments={attachments} className="cb-chat-files-list" /> : <p>{t("sidePanel.files.empty")}</p>;
        })()}
      </aside>}
    </main>
  );
}

/** Redesenha quando o pane, o estado ou as listas mudam, não a cada renderização do shell. */
export const ChatView = React.memo(ChatViewImpl);
