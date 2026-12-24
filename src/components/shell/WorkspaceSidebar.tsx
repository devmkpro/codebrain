/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import { shortcutLabel } from "@/lib/platform";
import React from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, ChevronDown, Clock3, Folder, FolderOpen, FolderPlus, MessageCircleQuestionMark, PanelLeft, Plus, Search, Trash2, Unlink, X } from "lucide-react";
import type { ChatAgentState } from "../../types/chat";
import { CODEBRAIN_PANE_DRAG_TYPE } from "../../lib/pane-drag";
import { useOffscreenMotion } from "../../lib/offscreen-motion";
import { navigate, useRouter } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { usePaletteStore } from "../../stores/palette-store";
import { usePanesStore } from "../../stores/panes-store";
import { useShellStore } from "../../stores/shell-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { useTeamsStore } from "../../stores/teams-store";
import { useAgentsStore } from "../../stores/agents-store";
import { useSidebarAgentPreferences } from "../../stores/sidebar-agent-preferences";
import type { TeamLayout, TeamSection } from "../../types/teams";
import { agentStatus, agentStatusLabel, onePanePerAgent, prefetchChatHistory, shortTime, useChatStates, type AgentStatusKind } from "../chat/chat-data";
import { useChatViewStore } from "../chat/chat-view-store";
import { agentForPane, agentName, avatarFor, moodFor } from "../chat/ChatView";
import { AgentHeatTag, AgentHeatTagFor, HeatedAgentAvatar } from "../agents/HeatedAgentAvatar";
import { useAvatarHeat } from "../../stores/agent-heat-store";
import { openAgent, type OpenAgentResult } from "../agents/agent-launch";
import { ProjectPicker } from "../projects";
import { TeamHud } from "../agents/Missions";
import { ConversationList, conversationsOf } from "../agents/Conversations";
import { useAgents, useAgentsUi } from "../agents/use-agents";
import { AgentSettingsPanel } from "../agents/AgentSettingsPanel";
import { NewFolderDialog, ProjectSectionMenu, SidebarMenu, TeamContextMenu } from "./TeamContextMenu";
import { dropSide, planDrop, type DropTarget, type SidebarDrag } from "./sidebar-drag";
import { stableAgentRows } from "./stable-agent-rows";
import type { Agent } from "../../types/agents";
import { useT } from "@/i18n";
import { groupPanesForRail, modelShortName, paneDisplayName, roleLabel } from "../panes/pane-identity";
import { usePaneRuntime } from "../panes/pane-runtime";
import { AgentAvatar } from "../ui/ob";
import { ConfirmDialog } from "../ui/ob/ConfirmDialog";
import { ensureWorkspaceUnlinked } from "../../lib/workspace-unlink";
import { GoalMark } from "../goals/GoalMark";
import { useGoalsStore } from "../../stores/goals-store";
import type { PaneActivity } from "./pane-status";
import { navigateToPane } from "./shell-navigation";
import { closeExclusivePanels } from "./use-shell-panels";
import "./openbot-sidebar.css";
import "./openbot-sidebar-tabs.css";

/* Barra lateral, no desenho da Sidebar do OpenBot: SidebarTopbar,
   SidebarSearch, SidebarTabs (Todos / Projetos) e SidebarNav com
   SidebarAgentSection. Cada agente (pane) é uma conversa: avatar, nome, hora
   da última atividade, prévia da última mensagem e o selo de estado. */

interface PaneLike {
  ssh?: true;
  id: string;
  agentId?: string;
  squadId?: string;
  squadName?: string;
  agent?: string;
  title?: string;
  status?: string;
  cwd?: string;
  label?: string;
  model?: string;
  role?: string;
  parentPaneId?: string;
  registryMissionId?: string;
  activitySince?: number;
  workspacePath?: string;
  avatarSeed?: string;
}

const ICON_BUTTON = "ui-button ui-button-variant-ghost ui-button-size-icon sidebar-icon-button no-drag";

function basename(path: string): string {
  return path.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || path;
}

export function sameWorkspace(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const norm = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

/** Estado único (chat-data.agentStatus) → vocabulário de pane-status, para os selos. */
export function rowActivity(pane: PaneLike, state?: ChatAgentState): PaneActivity {
  const kind = agentStatus(pane, state);
  if (kind === "working" || kind === "starting") return (pane as any).live === "running" ? "running" : "thinking";
  if (kind === "waiting" || kind === "login") return "waiting";
  if (kind === "failed") return "failed";
  if (kind === "exited") return "done";
  return "idle";
}

// ── Topo ─────────────────────────────────────────────────────────────────────

function SidebarTopbar() {
  const t = useT();
  const { back, forward, canGoBack, canGoForward } = useRouter();
  const toggleRail = useShellStore((state) => state.toggleRail);
  return (
    <div className="window-drag sidebar-topbar">
      <div className="sidebar-topbar-actions cb-sidebar-history">
        <button type="button" className={`${ICON_BUTTON} sidebar-history-button`} onClick={back} disabled={!canGoBack} aria-label={t("sidebar.back")} title={t("sidebar.back")}>
          <ArrowLeft aria-hidden />
        </button>
        <button type="button" className={`${ICON_BUTTON} sidebar-history-button`} onClick={forward} disabled={!canGoForward} aria-label={t("sidebar.forward")} title={t("sidebar.forward")}>
          <ArrowRight aria-hidden />
        </button>
      </div>
      <div className="sidebar-topbar-actions">
        <button type="button" className={`${ICON_BUTTON} sidebar-toggle-button`} onClick={toggleRail} aria-label={t("sidebar.collapse")} title={t("sidebar.collapse")}>
          <PanelLeft aria-hidden />
        </button>
      </div>
    </div>
  );
}

function SidebarSearch({ compact }: { compact: boolean }) {
  const t = useT();
  const openPalette = usePaletteStore((state) => state.openPalette);
  const openNewAgent = useAgentsUi((state) => state.openNewAgent);
  return (
    <div className="sidebar-search-wrap">
      <button
        type="button"
        className="ui-button ui-button-variant-ghost ui-button-size-default search-field sidebar-search-trigger"
        aria-label={t("sidebar.search.placeholder")}
        aria-haspopup="dialog"
        aria-hidden={compact ? "true" : undefined}
        tabIndex={compact ? -1 : 0}
        onClick={openPalette}
      >
        <Search aria-hidden />
        <span className="sidebar-search-placeholder">{t("sidebar.search.placeholder")}</span>
        <kbd className="cb-sidebar-kbd">{shortcutLabel("Ctrl", "K")}</kbd>
      </button>
      <button type="button" className={`${ICON_BUTTON} sidebar-new-button`} aria-label={t("sidebar.new.agent")} title={t("sidebar.new.agentHint", { shortcut: shortcutLabel("Ctrl", "T") })} onClick={() => openNewAgent()}>
        <Plus aria-hidden />
      </button>
      <button
        type="button"
        className="ui-button ui-button-variant-ghost sidebar-compact-search"
        aria-label={t("sidebar.search.placeholder")}
        aria-haspopup="dialog"
        aria-hidden={compact ? undefined : "true"}
        tabIndex={compact ? 0 : -1}
        onClick={openPalette}
      >
        <Search aria-hidden />
      </button>
    </div>
  );
}

// ── Selo de estado (SidebarAgentIndicator) ───────────────────────────────────

/** pane-status → tipo de selo do OpenBot. Ocioso não mostra selo. */
export function indicatorKind(activity: PaneActivity): "working" | "waiting" | "routine-failed" | "responded" | "limited" | null {
  if (activity === "thinking" || activity === "running") return "working";
  if (activity === "waiting") return "waiting";
  if (activity === "failed") return "routine-failed";
  if (activity === "done") return "responded";
  if (activity === "blocked") return "limited";
  return null;
}

function SidebarAgentIndicator({ activity }: { activity: PaneActivity }) {
  const kind = indicatorKind(activity);
  if (!kind) return null;
  const base = kind === "routine-failed" ? "agent-row-agent-status-routine agent-row-agent-status-routine-failed" : `agent-row-agent-status-${kind}`;
  return (
    <span className={`agent-row-agent-status ${base}`} aria-hidden data-activity={activity}>
      {kind === "working" && (
        <span className="agent-row-thinking-dots">
          <i />
          <i />
          <i />
        </span>
      )}
      {kind === "waiting" && <MessageCircleQuestionMark aria-hidden />}
      {kind === "limited" && <Clock3 aria-hidden />}
      {kind === "routine-failed" && <X aria-hidden />}
      {kind === "responded" && (
        <svg className="ui-glyph-16" viewBox="0 0 12 12" aria-hidden>
          <path d="m3 6.2 1.8 1.8L9 3.8" />
        </svg>
      )}
    </span>
  );
}

// ── Linha de agente (SidebarAgentRow) ───────────────────────────────────────

function SidebarAgentRow({
  pane,
  state,
  active,
  depth,
  dragging,
  onDragStart,
  onDragEnd,
  onClose,
  onContext,
  onContextKey,
  unread = false,
  threads,
}: {
  threads?: ThreadsToggle;
  pane: PaneLike;
  state?: ChatAgentState;
  active: boolean;
  depth: number;
  dragging: boolean;
  onDragStart: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  onClose: () => void;
  onContext?: (event: React.MouseEvent<HTMLDivElement>) => void;
  onContextKey?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  unread?: boolean;
}) {
  const t = useT();
  const offscreenRef = useOffscreenMotion<HTMLDivElement>();
  // O CSS da linha usa estes atributos no lugar de :has(), que reavaliava a lista a cada frame animado.
  const rowHeat = useAvatarHeat({ paneId: pane.id, agentId: agentForPane(pane)?.id ?? null });
  const kind: AgentStatusKind = agentStatus(pane, state);
  const activity = rowActivity(pane, state);
  const stateLabel = agentStatusLabel(kind);
  const name = agentName(pane);
  const role = roleLabel(pane);
  const urgent = kind === "waiting" || kind === "login";
  const preview = state?.preview?.trim() || t("sidebar.row.noPreview");
  const time = shortTime(state?.lastActivityAt ?? pane.activitySince);

  return (
    <div
      ref={offscreenRef}
      className={`sidebar-agent-item${dragging ? " sidebar-agent-item-dragging" : ""}`}
      data-chat-id={pane.id}
      data-unread={unread || undefined}
      data-depth={depth}
      data-threads={threads ? "" : undefined}
      data-urgent={urgent}
      data-status={kind}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onContextMenu={onContext}
      onKeyDown={onContextKey}
    >
      <button
        type="button"
        className={`ui-button ui-button-variant-ghost ui-button-size-default agent-row${active ? " agent-row-active" : ""}`}
        aria-pressed={active ? "true" : "false"}
        aria-label={`${t("sidebar.row.label", { name: role ? `${name}, ${role}` : name, preview: preview.replace(/[.!?…]+$/u, ""), state: stateLabel })}${unread ? `. ${t("sidebar.menu.unreadLabel")}` : ""}`}
        title={`${name}\n${stateLabel}`}
        onPointerEnter={() => prefetchChatHistory(pane.id)}
        onClick={() => navigateToPane(pane.id)}
      >
        <span className="agent-row-avatar">
          <HeatedAgentAvatar paneId={pane.id} agentId={agentForPane(pane)?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={40} mood={moodFor(kind)} motion="idle" />
          <SidebarAgentIndicator activity={activity} />
          {unread && <span className="cb-sidebar-unread" aria-hidden />}
        </span>
        <span className="agent-row-copy">
          <span className="agent-row-heading">
            <span className="agent-row-title" data-role={role ? "" : undefined} data-heat-tag={rowHeat > 0 ? "" : undefined}>
              <span className="agent-row-name">
                <strong dir="auto">{name}</strong>
              </span>
              {role && (
                <span className="ui-badge agent-role-badge" title={role}>
                  <span>{role}</span>
                </span>
              )}
              <GoalMark paneIds={[pane.id]} />
              <AgentHeatTag heat={rowHeat} />
            </span>
            {time && <span className="agent-row-time">{time}</span>}
          </span>
          <span className="agent-row-preview" dir="auto" data-empty={state?.preview?.trim() ? undefined : ""}>{preview}</span>
        </span>
      </button>
      <span className="cb-agent-row-actions" data-pane-action>
        <button type="button" data-pane-action draggable={false} className={`${ICON_BUTTON} cb-agent-row-close`} onClick={onClose} aria-label={t("sidebar.row.close", { name })} title={t("sidebar.row.closeHint")}>
          <X aria-hidden />
        </button>
      </span>
      {threads && <ThreadsButton name={name} threads={threads} />}
    </div>
  );
}

interface ThreadsToggle { count: number; open: boolean; waiting: boolean; toggle: () => void }

function ThreadsButton({ name, threads }: { name: string; threads: ThreadsToggle }) {
  const t = useT();
  const label = t(threads.open ? "agents.conversations.hide" : "agents.conversations.show", { name, count: threads.count });
  return (
    <button type="button" data-pane-action className="cb-threads-toggle" aria-expanded={threads.open} aria-label={label} title={label} data-waiting={(threads.waiting && !threads.open) || undefined} onClick={threads.toggle}>
      {threads.count}<ChevronDown aria-hidden />
    </button>
  );
}

/** Agente salvo sem sessão aberta: clicar abre o CLI dele com as regras dele. */
function OfflineAgentRow({ agent, dragging, onDragStart, onDragEnd, onContext, onContextKey, unread = false, threads }: { agent: Agent; dragging: boolean; onDragStart: (event: React.DragEvent<HTMLDivElement>) => void; onDragEnd: () => void; threads?: ThreadsToggle; onContext?: (event: React.MouseEvent<HTMLDivElement>) => void; onContextKey?: (event: React.KeyboardEvent<HTMLDivElement>) => void; unread?: boolean }) {
  const t = useT();
  const opening = useChatViewStore((state) => state.openingAgent?.agentId === agent.id);
  const [error, setError] = React.useState<string | null>(null);
  const stateLabel = t("sidebar.row.offline");
  const preview = error ?? (agent.title || agent.description || stateLabel);
  return (
    <div className={`sidebar-agent-item${dragging ? " sidebar-agent-item-dragging" : ""}`} draggable onDragStart={onDragStart} onDragEnd={onDragEnd} data-unread={unread || undefined} data-status="offline" data-threads={threads ? "" : undefined} data-agent-id={agent.id} onContextMenu={onContext} onKeyDown={onContextKey}>
      <button
        type="button"
        className={`ui-button ui-button-variant-ghost ui-button-size-default agent-row${opening ? " agent-row-active" : ""}`}
        aria-pressed={opening}
        aria-label={`${t("sidebar.row.label", { name: agent.name, preview: preview.replace(/[.!?…]+$/u, ""), state: stateLabel })}${unread ? `. ${t("sidebar.menu.unreadLabel")}` : ""}`}
        title={agent.name}
        onClick={() => {
          setError(null);
          void openAgent(agent, { showWhileOpening: true }).then((result) => {
            if (!result.ok) setError(result.error ?? t("sidebar.row.openFailed"));
            else useSidebarAgentPreferences.getState().setFlag("unread", agent.id, false);
          });
        }}
      >
        <span className="agent-row-avatar">
          <HeatedAgentAvatar agentId={agent.id} seed={agent.avatar.seed} color={agent.avatar.color} size={40} mood="asleep" motion="idle" />
          {unread && <span className="cb-sidebar-unread" aria-hidden />}
        </span>
        <span className="agent-row-copy">
          <span className="agent-row-heading">
            <span className="agent-row-title">
              <span className="agent-row-name">
                <strong dir="auto">{agent.name}</strong>
              </span>
              <GoalMark paneIds={(agent.conversations ?? []).map((conversation) => conversation.paneId)} />
              <AgentHeatTagFor agentId={agent.id} />
            </span>
          </span>
          <span className="agent-row-preview" dir="auto" data-empty="">{preview}</span>
        </span>
      </button>
      {threads && <ThreadsButton name={agent.name} threads={threads} />}
    </div>
  );
}

// ── Seção (SidebarAgentSection + SidebarSectionHeader) ──────────────────────

function SidebarAgentSection({
  depth = 0,
  drag,
  drop,
  id,
  name,
  title,
  count,
  waiting,
  collapsed,
  onToggle,
  onContext,
  onContextKey,
  children,
}: {
  id: string;
  name: string;
  title?: string;
  count: number;
  waiting: number;
  collapsed: boolean;
  onToggle: () => void;
  depth?: number;
  drag?: React.HTMLAttributes<HTMLButtonElement>;
  drop?: React.HTMLAttributes<HTMLElement>;
  onContext?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onContextKey?: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  const t = useT();
  const bodyId = `sidebar-section-body-${id}`;
  return (
    <section className="sidebar-chat-group sidebar-section sidebar-folder" aria-label={name} data-section-id={id} data-depth={depth} data-sticky-level={depth || undefined} {...drop}>
      <header>
        <button
          type="button"
          className="ui-button ui-button-variant-ghost ui-button-size-default sidebar-section-toggle"
          {...drag}
          aria-expanded={collapsed ? "false" : "true"}
          aria-controls={bodyId}
          onClick={onToggle}
          onContextMenu={onContext}
          onKeyDown={onContextKey}
        >
          <span className="sidebar-section-name" title={title ?? name}>{name}</span>
          {collapsed && count > 0 && <span className="sidebar-section-count">{t("sidebar.section.count", { count })}</span>}
          <span className="sidebar-folder-end">
            {waiting > 0 && <span className="ui-badge sidebar-folder-unread" aria-label={t("sidebar.section.waiting", { count: waiting })}>{waiting}</span>}
            {collapsed ? <Folder className="sidebar-folder-icon size-4" aria-hidden /> : <FolderOpen className="sidebar-folder-icon size-4" aria-hidden />}
          </span>
        </button>
      </header>
      <div className="sidebar-section-collapse" data-collapsed={collapsed ? "" : undefined} aria-hidden={collapsed ? "true" : undefined} inert={collapsed ? true : undefined}>
        <div id={bodyId} className="sidebar-section-body">{children}</div>
      </div>
    </section>
  );
}

interface SectionModel {
  id: string;
  path: string | null;
  name: string;
  panes: PaneLike[];
  /** Seção de um time instalado (squadId "<squad>:<instalação>"). */
  squadId?: string;
  offline?: Agent[];
}

/** Liga sessões e agentes persistidos pelo ID, sem confiar no nome da pasta ou do squad. */
export function partitionTeamMembers(panes: PaneLike[], agents: Agent[], layout: TeamLayout) {
  const byPane = new Map<string, string>();
  const byId = new Map(panes.map(pane => [pane.id, pane]));
  for (const agent of agents) for (const conversation of agent.conversations ?? []) byPane.set(conversation.paneId, agent.id);
  for (const agent of agents) for (const paneId of agent.paneIds ?? []) byPane.set(paneId, agent.id);
  const validSections = new Set(layout.sections.map((section) => section.id));
  const sectionFor = (agentId?: string) => {
    const section = agentId && layout.agentAssignments[agentId];
    return section && validSections.has(section) ? section : null;
  };
  const paneGroups = new Map<string, PaneLike[]>();
  const agentGroups = new Map<string, Agent[]>();
  const unassignedPanes: PaneLike[] = [];
  const unassignedAgents: Agent[] = [];
  const nearestOwner = (pane: PaneLike) => {
    const seen = new Set<string>();
    let current: PaneLike | undefined = pane;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      const owner = current.agentId ?? byPane.get(current.id);
      if (owner) return owner;
      current = current.parentPaneId ? byId.get(current.parentPaneId) : undefined;
    }
  };
  for (const pane of panes) {
    const id = sectionFor(nearestOwner(pane));
    if (id) paneGroups.set(id, [...(paneGroups.get(id) ?? []), pane]);
    else unassignedPanes.push(pane);
  }
  for (const agent of agents.filter((item) => !panes.some((pane) => (pane.agentId ?? byPane.get(pane.id)) === item.id))) {
    const id = sectionFor(agent.id);
    if (id) agentGroups.set(id, [...(agentGroups.get(id) ?? []), agent]);
    else unassignedAgents.push(agent);
  }
  const order = new Map(layout.agentOrder.map((id, index) => [id, index]));
  const rank = (id?: string) => order.get(id ?? "") ?? Number.MAX_SAFE_INTEGER;
  for (const group of paneGroups.values()) group.sort((a, b) => rank(a.agentId ?? byPane.get(a.id)) - rank(b.agentId ?? byPane.get(b.id)));
  for (const group of agentGroups.values()) group.sort((a, b) => rank(a.id) - rank(b.id));
  return { paneGroups, agentGroups, unassignedPanes, unassignedAgents };
}

/** Agrupa por projeto: o ativo primeiro, depois a ordem das abas, depois o resto. */
export function sectionsForSidebar(panes: PaneLike[], tabs: string[], active: string | null): SectionModel[] {
  const sections: SectionModel[] = [];
  const find = (path: string | null) => sections.find((section) => (path ? sameWorkspace(section.path, path) : section.path === null));
  const ensure = (path: string | null) => {
    const existing = find(path);
    if (existing) return existing;
    const section: SectionModel = { id: path ? `ws-${sections.length}` : "ws-none", path, name: path ? basename(path) : "", panes: [] };
    sections.push(section);
    return section;
  };
  if (active) ensure(active);
  for (const tab of tabs) ensure(tab);
  // Panes de um time instalado vão para a seção do time, logo depois da do projeto.
  const squads = new Map<string, SectionModel>();
  for (const pane of panes) {
    const path = pane.workspacePath ?? pane.cwd ?? null;
    const project = ensure(path);
    if (!pane.squadId) {
      project.panes.push(pane);
      continue;
    }
    let squad = squads.get(pane.squadId);
    if (!squad) {
      squad = { id: `squad-${pane.squadId}`, path, name: pane.squadName || pane.squadId, panes: [], squadId: pane.squadId };
      squads.set(pane.squadId, squad);
      sections.splice(sections.indexOf(project) + 1 + [...squads.values()].filter((item) => item !== squad && sameWorkspace(item.path, path)).length, 0, squad);
    }
    squad.panes.push(pane);
  }
  return sections.filter((section) => section.panes.length > 0 || (!section.squadId && sameWorkspace(section.path, active)));
}

function useClosePane() {
  const removePane = usePanesStore((state: any) => state.removePane);
  return React.useCallback(
    (paneId: string) => {
      void window.codeBrainApp?.pty?.kill?.(paneId);
      removePane(paneId);
    },
    [removePane],
  );
}

function NewAgentRow({ detail }: { detail: string }) {
  const t = useT();
  const openNewAgent = useAgentsUi((state) => state.openNewAgent);
  return (
    <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-default agent-row sidebar-first-agent-action" onClick={() => openNewAgent()}>
      <span className="agent-row-avatar">
        <span className="cb-new-agent-avatar" aria-hidden><Plus /></span>
      </span>
      <span className="agent-row-copy">
        <span className="agent-row-heading">
          <span className="agent-row-title"><strong>{t("sidebar.empty.newAgent")}</strong></span>
        </span>
        <span className="agent-row-preview">{detail}</span>
      </span>
    </button>
  );
}

function AgentContextMenu({ agent, x, y, onClose, onEdit, onDelete, onError, onNewFolder }: { agent: Agent; x: number; y: number; onClose: () => void; onNewFolder: () => void; onEdit: () => void; onDelete: () => void; onError: (message: string) => void }) {
  const t = useT();
  const layout = useTeamsStore((state) => state.layout);
  const mutate = useTeamsStore((state) => state.mutate);
  const pinned = useSidebarAgentPreferences((state) => state.pinned.includes(agent.id));
  const unread = useSidebarAgentPreferences((state) => state.unread.includes(agent.id));
  const setFlag = useSidebarAgentPreferences((state) => state.setFlag);
  const [moving, setMoving] = React.useState(false);
  const perform = async (action: () => Promise<{ ok: boolean; error?: string }>) => {
    onClose();
    try {
      const result = await action();
      if (!result.ok) onError(result.error ?? t("sidebar.menu.failed"));
    } catch { onError(t("sidebar.menu.failed")); }
  };
  const path = (section: TeamSection): string => {
    const names = [section.name];
    let parent = section.parentId;
    for (let i = 0; parent && i < 3; i++) {
      const found = layout?.sections.find((item) => item.id === parent);
      if (!found) break;
      names.unshift(found.name);
      parent = found.parentId;
    }
    return names.join(" / ");
  };
  return <SidebarMenu label={t("sidebar.menu.label", { name: agent.name })} x={x} y={y} onClose={onClose}>
    <button type="button" role="menuitem" onClick={() => void perform(() => openAgent(agent, { newTopic: true }))}>{t("sidebar.menu.newTopic")}</button>
    {window.codeBrainApp?.chat?.openWindow && <button type="button" role="menuitem" onClick={() => void perform(async () => {
      const panes = (usePanesStore.getState() as any).panes as Array<PaneLike>;
      const live = panes.find((pane) => (pane.agentId === agent.id || agent.paneIds.includes(pane.id)) && pane.status !== "exited" && pane.status !== "error");
      const result: OpenAgentResult = live ? { ok: true, paneId: live.id } : await openAgent(agent);
      if (!result.ok || !result.paneId) return { ok: false, error: result.error ?? t("sidebar.menu.failed") };
      return window.codeBrainApp.chat.openWindow({ paneId: result.paneId });
    })}>{t("sidebar.menu.openWindow")}</button>}
    <button type="button" role="menuitem" onClick={() => { setFlag("pinned", agent.id, !pinned); onClose(); }}>{t(pinned ? "sidebar.menu.unpin" : "sidebar.menu.pin")}</button>
    <button type="button" role="menuitem" onClick={() => { setFlag("unread", agent.id, !unread); onClose(); }}>{t(unread ? "sidebar.menu.markRead" : "sidebar.menu.markUnread")}</button>
    <button type="button" role="menuitem" onClick={() => void perform(() => useAgentsStore.getState().update(agent.id, { notificationsMuted: !agent.notificationsMuted }))}>{t(agent.notificationsMuted ? "sidebar.menu.unmute" : "sidebar.menu.mute")}</button>
    <button type="button" role="menuitemcheckbox" aria-checked={agent.yolo === true} onClick={() => void perform(() => useAgentsStore.getState().setYolo(agent.id, !agent.yolo))}>{t(agent.yolo ? "sidebar.menu.yoloOff" : "sidebar.menu.yoloOn")}</button>
    <button type="button" role="menuitem" onClick={() => { onClose(); setFlag("hidden", agent.id, true); }}>{t("sidebar.menu.hide")}</button>
    <button type="button" role="menuitem" onClick={() => { onClose(); onEdit(); }}>{t("sidebar.menu.edit")}</button>
    <button type="button" role="menuitem" onClick={() => void perform(async () => {
      const result = await useAgentsStore.getState().duplicate(agent.id);
      if (!result.ok || !result.agent) return result;
      const sectionId = layout?.agentAssignments[agent.id];
      if (!sectionId) return result;
      const assigned = await mutate({ type: "assign", agentId: result.agent.id, sectionId, beforeAgentId: null });
      if (assigned.ok) return assigned;
      const rollback = await useAgentsStore.getState().remove(result.agent.id);
      return { ok: false, error: rollback.ok ? t("sidebar.menu.failed") : t("sidebar.team.failed") };
    })}>{t("sidebar.menu.duplicate")}</button>
    {layout && <><button type="button" role="menuitem" aria-expanded={moving} onClick={() => setMoving(!moving)}>{t("sidebar.menu.move")}</button>
      {moving && <div role="group" aria-label={t("sidebar.menu.move")}>
        <button type="button" role="menuitem" disabled={!layout.agentAssignments[agent.id]} onClick={() => void perform(() => mutate({ type: "assign", agentId: agent.id, sectionId: null, beforeAgentId: null }))}>{t("sidebar.menu.projects")}</button>
        {layout.sections.map((section) => <button type="button" role="menuitem" key={section.id} disabled={layout.agentAssignments[agent.id] === section.id} onClick={() => void perform(() => mutate({ type: "assign", agentId: agent.id, sectionId: section.id, beforeAgentId: null }))}>{path(section)}</button>)}
        <button type="button" role="menuitem" onClick={() => { onClose(); onNewFolder(); }}>{t("sidebar.menu.newFolder")}</button>
      </div>}</>}
    <button type="button" role="menuitem" className="ui-action-menu-danger" onClick={() => { onClose(); onDelete(); }}>{t("sidebar.menu.delete")}</button>
  </SidebarMenu>;
}

const focusOnOpen = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

/** Mesma exclusão do painel do agente (lixeira com desfazer), sem abrir as configurações. */
function DeleteAgentDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const t = useT();
  const [error, setError] = React.useState("");
  const remove = async () => {
    setError("");
    const result = await useAgentsUi.getState().removeWithUndo(agent.id);
    if (result.ok) onClose(); else setError(result.error ?? t("errors.unknown"));
  };
  return <ConfirmDialog open title={t("agents.settings.delete.question", { name: agent.name })}
    description={t(agent.paneIds.length > 0 ? "agents.settings.delete.noteLive" : "agents.settings.delete.note")}
    media={<AgentAvatar seed={agent.avatar.seed} color={agent.avatar.color} size={48} mood="asleep" motion="idle" />}
    confirmLabel={t("agents.settings.delete.confirm")} pendingLabel={t("agents.settings.delete.pending")}
    error={error} onCancel={onClose} onConfirm={remove} />;
}

function SidebarAgents({ states, unreadOnly, inbox }: { states: Record<string, ChatAgentState>; unreadOnly: boolean; inbox: ReturnType<typeof useSidebarInbox> }) {
  const t = useT();
  usePaneRuntime();
  const { agents, loaded } = inbox;
  const teamsLoaded = useTeamsStore(state => state.loaded);
  const pinned = useSidebarAgentPreferences((state) => state.pinned);
  const hidden = useSidebarAgentPreferences((state) => state.hidden);
  const unread = useSidebarAgentPreferences((state) => state.unread);
  const setFlag = useSidebarAgentPreferences((state) => state.setFlag);
  const [showHidden, setShowHidden] = React.useState(false);
  const hiddenAgents = agents.filter((agent) => hidden.includes(agent.id));
  const regularAgents = React.useMemo(() => agents.filter((agent) => !hidden.includes(agent.id) && !pinned.includes(agent.id)), [agents, hidden, pinned]);
  const offline = React.useMemo(() => regularAgents.filter((agent) => (agent.paneIds?.length ?? 0) === 0), [regularAgents]);
  const allPanes = usePanesStore((state: any) => state.panes) as PaneLike[];
  const findAgent = (pane: PaneLike) => inbox.owners.get(pane.id);
  const expandedHelpers = useSidebarAgentPreferences(state => state.expandedHelpers);
  const toggleHelpers = useSidebarAgentPreferences(state => state.toggleHelpers);
  const isHelper = (pane: PaneLike) => !pane.agentId && !findAgent(pane) && (Boolean(pane.parentPaneId) || pane.role === "helper");
  const selectedPaneId = usePanesStore((state: any) => state.activePaneId) as string | null;
  const openingPaneId = useChatViewStore((state) => state.openingAgent?.paneId);
  const activePaneId = openingPaneId ?? selectedPaneId;
  const allAgentPanes = React.useMemo(() => onePanePerAgent(allPanes.filter((pane) => !pane.ssh), (pane) => inbox.owners.get(pane.id), states, activePaneId), [allPanes, inbox.owners, states, activePaneId]);
  const [threadsOpen, setThreadsOpen] = React.useState<Record<string, boolean>>({});
  const panes = allAgentPanes.filter((pane) => { const agent = findAgent(pane); return !agent || (!hidden.includes(agent.id) && !pinned.includes(agent.id)); });
  const pinnedAgents = agents.filter((agent) => pinned.includes(agent.id) && !hidden.includes(agent.id));
  const pinnedPanes = allAgentPanes.filter((pane) => { const agent = findAgent(pane); return agent && pinnedAgents.some((item) => item.id === agent.id); });
  const tabs = useNavStore((state: any) => state.tabs) as Array<{ workspacePath: string }>;
  const activeTabIndex = useNavStore((state: any) => state.activeTabIndex) as number;
  const onHome = useNavStore((state: any) => state.onHome) as boolean;
  const closePane = useClosePane();
  React.useEffect(() => { void useGoalsStore.getState().load(); }, []);
  const [draggingPaneId, setDraggingPaneId] = React.useState<string | null>(null);
  const [drag, setDrag] = React.useState<SidebarDrag | null>(null);
  const [newFolder, setNewFolder] = React.useState<{ parentId: string | null; agentId?: string } | null>(null);
  const expandTimer = React.useRef<{ id: string; timer: number } | null>(null);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  const [moveFailed, setMoveFailed] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({});
  const [menu, setMenu] = React.useState<{ agent: Agent; x: number; y: number; trigger: HTMLElement } | null>(null);
  const [quickMenu, setQuickMenu] = React.useState<{ pane: PaneLike; x: number; y: number } | null>(null);
  const [teamMenu, setTeamMenu] = React.useState<{ section: TeamSection; x: number; y: number; trigger: HTMLElement } | null>(null);
  const [projectMenu, setProjectMenu] = React.useState<{ name: string; agentIds: string[]; x: number; y: number; trigger: HTMLElement } | null>(null);
  const closeTeamMenu = React.useCallback(() => setTeamMenu((current) => { current?.trigger.focus({ preventScroll: true }); return null; }), []);
  const closeProjectMenu = React.useCallback(() => setProjectMenu((current) => { current?.trigger.focus({ preventScroll: true }); return null; }), []);
  // O painel daqui só vale enquanto o agente escolhido existe: excluir limpa settingsAgentId.
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const settingsAgentId = useAgentsUi((state) => state.settingsAgentId);
  const settings = settingsOpen ? settingsAgentId : null;
  React.useEffect(() => { if (!settingsAgentId) setSettingsOpen(false); }, [settingsAgentId]);
  const closeSettings = () => { setSettingsOpen(false); useAgentsUi.getState().closeSettings(); };
  const [deleting, setDeleting] = React.useState<Agent | null>(null);
  const closeQuickMenu = React.useCallback(() => setQuickMenu(null), []);
  const [menuError, setMenuError] = React.useState<string | null>(null);
  const closeMenu = React.useCallback(() => setMenu((current) => { current?.trigger.focus({ preventScroll: true }); return null; }), []);
  const handlers = (agent: Agent | undefined, pane?: PaneLike) => agent ? {
    onContext: (event: React.MouseEvent<HTMLDivElement>) => { event.preventDefault(); setMenuError(null); setMenu({ agent, x: event.clientX, y: event.clientY, trigger: event.currentTarget.querySelector("button") ?? event.currentTarget }); },
    onContextKey: (event: React.KeyboardEvent<HTMLDivElement>) => { if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return; event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect(); setMenuError(null); setMenu({ agent, x: rect.left, y: rect.bottom, trigger: event.currentTarget.querySelector("button") ?? event.currentTarget }); },
  } : pane ? {
    onContext: (event: React.MouseEvent<HTMLDivElement>) => { event.preventDefault(); setQuickMenu({ pane, x: event.clientX, y: event.clientY }); },
    onContextKey: (event: React.KeyboardEvent<HTMLDivElement>) => { if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return; event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect(); setQuickMenu({ pane, x: rect.left, y: rect.bottom }); },
  } : {};
  const layout = useTeamsStore((state) => state.layout);
  const loadTeams = useTeamsStore((state) => state.load);
  const mutateTeams = useTeamsStore((state) => state.mutate);
  React.useEffect(() => { void loadTeams(); }, [loadTeams]);
  const teamMembers = React.useMemo(() => layout ? partitionTeamMembers(panes, regularAgents, layout) : null, [panes, regularAgents, layout]);
  const loosePanes = teamMembers?.unassignedPanes ?? panes;
  const helpers = loosePanes.filter(isHelper);
  const activeWorkspace = !onHome ? tabs[activeTabIndex]?.workspacePath ?? null : null;
  const sections = React.useMemo(() => {
    const ordinary = loosePanes.filter(pane => !isHelper(pane));
    const list = sectionsForSidebar(teamMembers ? ordinary.map((pane) => ({ ...pane, squadId: undefined })) : ordinary, tabs.map((tab) => tab.workspacePath), activeWorkspace);
    // Agentes salvos sem sessão entram na seção do projeto deles.
    for (const agent of teamMembers ? teamMembers.unassignedAgents : offline) {
      const path = agent.workspacePath ?? null;
      let section = list.find((item) => (path ? sameWorkspace(item.path, path) : item.path === null));
      if (!section) {
        section = { id: path ? `ws-a${list.length}` : "ws-none", path, name: path ? basename(path) : "", panes: [] };
        list.push(section);
      }
      (section as any).offline = [...((section as any).offline ?? []), agent];
    }
    return list;
  }, [panes, tabs, activeWorkspace, offline, teamMembers]);

  // O Chromium cancela o arraste se a lista mudar ainda dentro do dragstart.
  const startDrag = (next: SidebarDrag | null, paneId: string | null = null) => {
    setMoveFailed(false);
    window.setTimeout(() => { setDrag(next); setDraggingPaneId(paneId); }, 0);
  };

  const startPaneDrag = (event: React.DragEvent<HTMLDivElement>, pane: PaneLike) => {
    if ((event.target as HTMLElement).closest("[data-pane-action]")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(CODEBRAIN_PANE_DRAG_TYPE, pane.id);
    event.dataTransfer.setData("text/plain", paneDisplayName(pane).name);
    const agent = findAgent(pane);
    startDrag(agent ? { kind: "agent", id: agent.id } : null, pane.id);
  };

  if (!teamsLoaded || !loaded) return null;
  if (!unreadOnly && panes.length === 0 && offline.length === 0 && !activeWorkspace && !layout?.sections.length && !hiddenAgents.length && !pinnedAgents.length) {
    return (
      <div className="sidebar-first-agent-state">
        <NewAgentRow detail={t("sidebar.empty.noAgents", { shortcut: shortcutLabel("Ctrl", "T") })} />
      </div>
    );
  }

  const stopExpand = () => {
    if (expandTimer.current) window.clearTimeout(expandTimer.current.timer);
    expandTimer.current = null;
  };
  const endDrag = () => {
    stopExpand();
    window.setTimeout(() => { setDrag(null); setDraggingPaneId(null); setDropTarget(null); }, 0);
  };
  /** Área que recebe o arraste. Se a soltura não vale aqui, quem está em volta decide. */
  const dropZone = (key: string, target: (event: React.DragEvent<HTMLElement>) => DropTarget, expandId?: string): React.HTMLAttributes<HTMLElement> => {
    if (!drag || !layout) return {};
    const [over, side] = dropTarget?.split("|") ?? [];
    return {
      ...(over === key ? { "data-drop": side } : {}),
      onDragOver: (event) => {
        const place = target(event);
        if (expandId && expandTimer.current?.id !== expandId) {
          stopExpand();
          expandTimer.current = { id: expandId, timer: window.setTimeout(() => void mutateTeams({ type: "collapse", id: expandId, collapsed: false }), 700) };
        }
        if (!planDrop(layout, agents, drag, place)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(`${key}|${place.kind === "root" ? "into" : place.side}`);
      },
      onDragLeave: (event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        if (expandId) stopExpand();
        setDropTarget((current) => (current?.startsWith(`${key}|`) ? null : current));
      },
      onDrop: (event) => {
        const action = planDrop(layout, agents, drag, target(event));
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        endDrag();
        void mutateTeams(action).then((result) => setMoveFailed(!result.ok));
      },
    } as React.HTMLAttributes<HTMLElement>;
  };
  const besideAgent = (agent: Agent | undefined, row: React.ReactNode) => !agent || unreadOnly || pinned.includes(agent.id) ? row : (
    <div className="cb-agent-drop" {...dropZone(`agent-${agent.id}`, (event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      return { kind: "agent", agent, side: event.clientY - rect.top < rect.height / 2 ? "before" : "after" };
    })}>{row}</div>
  );
  /** Lista de conversas do agente: aberta sozinha no agente da tela, e onde a pessoa abrir. */
  const threadsFor = (agent: Agent | undefined, active: boolean): { toggle?: ThreadsToggle; list: React.ReactNode } => {
    if (!agent) return { list: null };
    const items = conversationsOf(agent, allPanes);
    if (items.length < 2) return { list: null };
    const open = threadsOpen[agent.id] ?? active;
    const waiting = items.some((item) => { const kind = agentStatus(null, states[item.paneId]); return kind === "waiting" || kind === "login"; });
    return {
      toggle: { count: items.length, open, waiting, toggle: () => setThreadsOpen((state) => ({ ...state, [agent.id]: !open })) },
      list: open ? <ConversationList agent={agent} activePaneId={activePaneId} /> : null,
    };
  };
  const paneRow = (pane: PaneLike, depth: number, active: boolean, threads?: ThreadsToggle) => <SidebarAgentRow threads={threads} pane={pane} state={states[pane.id]} depth={depth} active={active} dragging={draggingPaneId === pane.id} onDragStart={(event) => startPaneDrag(event, pane)} onDragEnd={endDrag} onClose={() => closePane(pane.id)} unread={unread.includes(findAgent(pane)?.id ?? "pane:" + pane.id)} {...handlers(findAgent(pane), pane)} />;
  const renderRow = (pane: PaneLike, depth = 0) => {
    const agent = findAgent(pane);
    const active = pane.id === activePaneId;
    const { toggle, list } = threadsFor(agent, active);
    return <React.Fragment key={agent?.id ?? pane.id}>{besideAgent(agent, paneRow(pane, depth, active, toggle))}{list}</React.Fragment>;
  };
  const offlineRow = (agent: Agent, isUnread: boolean) => {
    const { toggle, list } = threadsFor(agent, false);
    const row = <OfflineAgentRow agent={agent} unread={isUnread} threads={toggle} dragging={drag?.kind === "agent" && drag.id === agent.id} onDragStart={(event) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", agent.name);
      startDrag({ kind: "agent", id: agent.id });
    }} onDragEnd={endDrag} {...handlers(agent)} />;
    return <React.Fragment key={agent.id}>{besideAgent(agent, row)}{list}</React.Fragment>;
  };
  const renderMembers = (members: PaneLike[], saved: Agent[]) => stableAgentRows(members, saved, layout, agents).map(row =>
    row.pane ? renderRow(row.pane, row.depth) : offlineRow(row.agent, unread.includes(row.agent.id))
  );
  const renderHelpers = (id: string, members: PaneLike[]) => members.length > 0 && (
    <SidebarAgentSection id={"helpers-" + id} name={t("sidebar.helpers")} count={members.length}
      waiting={members.filter(pane => rowActivity(pane, states[pane.id]) === "waiting").length}
      collapsed={!expandedHelpers.includes(id)} onToggle={() => toggleHelpers(id)}>
      {groupPanesForRail(members).map(({ pane, depth }) => renderRow(pane, depth))}
    </SidebarAgentSection>
  );
  /** Agentes da pasta e das subpastas: recolhida, ela responde por todos. */
  const folderTotals = (id: string): { count: number; waiting: number } => {
    const members = teamMembers?.paneGroups.get(id) ?? [];
    const total = { count: members.length + (teamMembers?.agentGroups.get(id)?.length ?? 0), waiting: members.filter((pane) => rowActivity(pane, states[pane.id]) === "waiting").length };
    for (const child of layout?.sections ?? []) if (child.parentId === id) {
      const inner = folderTotals(child.id);
      total.count += inner.count;
      total.waiting += inner.waiting;
    }
    return total;
  };
  const renderTeam = (section: TeamSection, depth: number): React.ReactNode => {
    const totals = folderTotals(section.id);
    const members = teamMembers?.paneGroups.get(section.id) ?? [];
    const teamPanes = members.filter(pane => !isHelper(pane));
    const teamAgents = teamMembers?.agentGroups.get(section.id) ?? [];
    const children = layout?.sections.filter((item) => item.parentId === section.id) ?? [];
    return (
      <SidebarAgentSection key={section.id} id={`team-${section.id}`} name={section.name}
        depth={depth}
        drag={{
          draggable: true,
          onDragStart: event => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", section.name);
            startDrag({ kind: "folder", id: section.id });
          },
          onDragEnd: endDrag,
          ...dropZone(`folder-${section.id}`, (event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            return { kind: "folder", section, side: drag?.kind === "folder" ? dropSide(event.clientY - rect.top, rect.height) : "into" };
          }, section.collapsed ? section.id : undefined),
        }}
        drop={dropZone(`body-${section.id}`, () => ({ kind: "folder", section, side: "into" }))}
        count={totals.count} waiting={section.collapsed ? totals.waiting : members.filter((pane) => rowActivity(pane, states[pane.id]) === "waiting").length}
        onContext={(event) => { event.preventDefault(); event.stopPropagation(); setTeamMenu({ section, x: event.clientX, y: event.clientY, trigger: event.currentTarget }); }}
        onContextKey={(event) => { if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return; event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); setTeamMenu({ section, x: rect.left, y: rect.bottom, trigger: event.currentTarget }); }}
        collapsed={section.collapsed} onToggle={() => void mutateTeams({ type: "collapse", id: section.id, collapsed: !section.collapsed })}>
        {renderMembers(teamPanes, teamAgents)}
        {children.map((child) => renderTeam(child, depth + 1))}
        {renderHelpers(section.id, members.filter(isHelper))}
      </SidebarAgentSection>
    );
  };

  return (
    <>
      {unreadOnly ? <>
        {inbox.ids.length ? <button type="button" className="ui-button ui-button-variant-ghost cb-sidebar-mark-read" onClick={() => useSidebarAgentPreferences.getState().clearUnread(inbox.ids)}>{t("sidebar.unread.clear")}</button> : <p className="cb-sidebar-inbox-empty">{t("sidebar.unread.empty")}</p>}
        {inbox.panes.map(pane => renderRow(pane))}
        {inbox.offline.map(agent => offlineRow(agent, true))}
      </> : <>
      {pinnedAgents.length > 0 && <SidebarAgentSection id="pinned" name={t("sidebar.menu.pinned")} count={pinnedAgents.length} waiting={0} collapsed={Boolean(collapsed.pinned)} onToggle={() => setCollapsed((state) => ({ ...state, pinned: !state.pinned }))}>
        {renderMembers(pinnedPanes, pinnedAgents.filter(agent => !pinnedPanes.some(pane => findAgent(pane)?.id === agent.id)))}
      </SidebarAgentSection>}
      {sections.map((section) => {
        const key = section.squadId ? section.id : section.path ?? section.id;
        const waiting = section.panes.filter((pane) => rowActivity(pane, states[pane.id]) === "waiting").length;
        const projectAgentIds = agents.filter((agent) => !layout?.agentAssignments[agent.id] && ((section.path ? sameWorkspace(agent.workspacePath, section.path) : !agent.workspacePath) || section.panes.some((pane) => findAgent(pane)?.id === agent.id))).map((agent) => agent.id);
        const showProjectMenu = (trigger: HTMLElement, x: number, y: number) => setProjectMenu({ name: section.name || t("sidebar.section.noProject"), agentIds: projectAgentIds, x, y, trigger });
        return (
          <SidebarAgentSection
            key={section.id}
            id={section.id}
            name={section.name || t("sidebar.section.noProject")}
            title={section.path ?? undefined}
            count={section.panes.length + (((section as any).offline as Agent[] | undefined)?.length ?? 0)}
            waiting={waiting}
            drag={layout && !section.squadId && projectAgentIds.length ? {
              draggable: true,
              onDragStart: (event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", section.name);
                startDrag({ kind: "project", name: section.name || t("sidebar.section.noProject"), agentIds: projectAgentIds });
              },
              onDragEnd: endDrag,
            } : undefined}
            onContext={!section.squadId ? (event) => { event.preventDefault(); showProjectMenu(event.currentTarget, event.clientX, event.clientY); } : undefined}
            onContextKey={!section.squadId ? (event) => { if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return; event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect(); showProjectMenu(event.currentTarget, rect.left, rect.bottom); } : undefined}
            collapsed={Boolean(collapsed[key])}
            onToggle={() => setCollapsed((state) => ({ ...state, [key]: !state[key] }))}
          >
            {renderMembers(section.panes, section.offline ?? [])}
            {section.panes.length === 0 && !((section as any).offline?.length) && <NewAgentRow detail={t("sidebar.empty.noAgentsInProject")} />}
          </SidebarAgentSection>
        );
      })}
      {layout?.sections.filter((section) => section.parentId === null).map((section) => renderTeam(section, 0))}
      {layout && <button type="button" className="ui-button ui-button-variant-ghost cb-sidebar-new-folder" onClick={() => setNewFolder({ parentId: null })}><FolderPlus aria-hidden />{t("sidebar.team.new")}</button>}
      {renderHelpers("unassigned", helpers)}
      {hiddenAgents.length > 0 && <section className="sidebar-section"><button type="button" className="sidebar-section-toggle" aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}>{t("sidebar.menu.hidden", { count: hiddenAgents.length })}</button>{showHidden && hiddenAgents.map((agent) => <div className="cb-sidebar-hidden-row" key={agent.id}><span>{agent.name}</span><button type="button" onClick={() => setFlag("hidden", agent.id, false)} aria-label={t("sidebar.menu.showAgent", { name: agent.name })}>{t("sidebar.menu.show")}</button></div>)}</section>}
      {drag && layout && planDrop(layout, agents, drag, { kind: "root" }) && <div className="cb-folder-root-drop" {...dropZone("root", () => ({ kind: "root" }))}>{t(drag.kind === "agent" ? "sidebar.team.dropOut" : "agents.moveRoot")}</div>}
      </>}
      {moveFailed && <p role="alert">{t("sidebar.team.failed")}</p>}
      {newFolder && <NewFolderDialog {...newFolder} onClose={() => setNewFolder(null)} />}
      {menuError && <p role="alert">{menuError}</p>}
      {teamMenu && <TeamContextMenu section={teamMenu.section} x={teamMenu.x} y={teamMenu.y} onClose={closeTeamMenu} onNewFolder={(parentId) => setNewFolder({ parentId })} />}
      {projectMenu && <ProjectSectionMenu name={projectMenu.name} agentIds={projectMenu.agentIds} x={projectMenu.x} y={projectMenu.y} onClose={closeProjectMenu} />}
      {menu && <AgentContextMenu agent={menu.agent} x={menu.x} y={menu.y} onClose={closeMenu} onNewFolder={() => setNewFolder({ parentId: null, agentId: menu.agent.id })} onError={setMenuError} onEdit={() => { useAgentsUi.getState().openSettings(menu.agent.id); setSettingsOpen(true); }} onDelete={() => setDeleting(menu.agent)} />}
      {deleting && <DeleteAgentDialog agent={agents.find((item) => item.id === deleting.id) ?? deleting} onClose={() => setDeleting(null)} />}
      {quickMenu && <SidebarMenu label={t("sidebar.menu.quickLabel")} x={quickMenu.x} y={quickMenu.y} onClose={closeQuickMenu}><button type="button" role="menuitem" onClick={() => { closePane(quickMenu.pane.id); closeQuickMenu(); }}>{t("sidebar.row.close", { name: agentName(quickMenu.pane) })}</button></SidebarMenu>}
      {settings && createPortal(<div ref={focusOnOpen} tabIndex={-1} className="cb-sidebar-settings-overlay" role="dialog" aria-modal="true" aria-label={t("sidebar.menu.edit")} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) closeSettings(); }}><button type="button" tabIndex={-1} className="cb-sidebar-settings-scrim" aria-label={t("sidebar.menu.close")} onClick={closeSettings} /><AgentSettingsPanel key={settings} agentId={settings} onClose={closeSettings} /></div>, document.body)}
    </>
  );
}

// ── Projetos ─────────────────────────────────────────────────────────────────

export async function openProjectFolder(path?: string | null): Promise<void> {
  const selected = path ?? (await window.codeBrainApp?.workspace?.open?.());
  if (!selected) return;
  (useWorkspaceStore.getState() as any).setPath?.(selected);
  (useNavStore.getState() as any).openWorkspace(selected);
  await Promise.allSettled([window.codeBrainApp?.workspace?.set?.(selected), window.codeBrainApp?.workspaces?.touch?.(selected)]);
}

function SidebarProjects() {
  const t = useT();
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [unlinkPath, setUnlinkPath] = React.useState<string | null>(null);
  const [unlinkError, setUnlinkError] = React.useState<string | null>(null);
  const tabs = useNavStore((state: any) => state.tabs) as Array<{ workspacePath: string }>;
  const activeTabIndex = useNavStore((state: any) => state.activeTabIndex) as number;
  const onHome = useNavStore((state: any) => state.onHome) as boolean;
  const allPanes = usePanesStore((state: any) => state.panes) as PaneLike[];
  const panes = React.useMemo(() => allPanes.filter((pane) => !pane.ssh), [allPanes]);
  const [recents, setRecents] = React.useState<string[]>([]);
  const recentRevision = React.useRef(0);
  React.useEffect(() => {
    let cancelled = false;
    const revision = recentRevision.current;
    void Promise.resolve(window.codeBrainApp?.workspaces?.recent?.())
      .then((list) => {
        if (!cancelled && revision === recentRevision.current && Array.isArray(list)) setRecents(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const open = tabs.map((tab) => tab.workspacePath);
  const rest = recents.filter((path) => !open.some((item) => sameWorkspace(item, path)));
  const active = !onHome ? tabs[activeTabIndex]?.workspacePath : undefined;
  const count = (path: string) => panes.filter((pane) => sameWorkspace(pane.workspacePath ?? pane.cwd, path)).length;

  const closeProject = (path: string) => {
    const nav = useNavStore.getState() as any;
    for (let index = nav.tabs.length - 1; index >= 0; index--) if (sameWorkspace(nav.tabs[index].workspacePath, path)) (useNavStore.getState() as any).closeTab(index);
    const workspace = useWorkspaceStore.getState() as any;
    if (sameWorkspace(workspace.path, path)) {
      const next = useNavStore.getState() as any;
      workspace.setPath(next.tabs[next.activeTabIndex]?.workspacePath ?? null);
    }
  };

  const unlinkProject = async () => {
    if (!unlinkPath) return;
    setUnlinkError(null);
    try {
      const result = await window.codeBrainApp?.workspaces?.remove?.(unlinkPath);
      ensureWorkspaceUnlinked(result);
      closeProject(unlinkPath);
      recentRevision.current++;
      setRecents((current) => current.filter((path) => !sameWorkspace(path, unlinkPath)));
      setUnlinkPath(null);
    } catch {
      setUnlinkError(t("sidebar.projects.unlinkFailed"));
    }
  };

  const row = (path: string) => (
    <div key={path} className="cb-project-entry">
    <button
      type="button"
      className={`ui-button ui-button-variant-ghost ui-button-size-default cb-project-row${sameWorkspace(path, active) ? " cb-project-row-active" : ""}`}
      aria-pressed={sameWorkspace(path, active) ? "true" : "false"}
      title={path}
      onClick={() => void openProjectFolder(path)}
    >
      <span className="cb-project-icon" aria-hidden>
        <Folder />
      </span>
      <span className="cb-project-copy">
        <strong>{basename(path)}</strong>
        <span>{count(path) ? t("sidebar.projects.agents", { count: count(path) }) : path}</span>
      </span>
    </button>
    <div className="cb-project-actions">
      {open.some((item) => sameWorkspace(item, path)) && <button type="button" className={ICON_BUTTON} aria-label={t("sidebar.projects.close", { name: basename(path) })} title={t("sidebar.projects.closeHint")} onClick={() => { closeProject(path); setRecents((current) => current.some((item) => sameWorkspace(item, path)) ? current : [...current, path]); }}><X aria-hidden /></button>}
      <button type="button" className={ICON_BUTTON} aria-label={t("sidebar.projects.unlink", { name: basename(path) })} title={t("sidebar.projects.unlinkHint")} onClick={() => { setUnlinkError(null); setUnlinkPath(path); }}><Unlink aria-hidden /></button>
    </div>
    </div>
  );

  return (
    <>
      {open.length > 0 && (
        <section className="sidebar-chat-group sidebar-section" aria-label={t("sidebar.projects.open")}>
          <header className="cb-sidebar-static-header">
            <h2 className="sidebar-section-name">{t("sidebar.projects.open")}</h2>
          </header>
          <div className="sidebar-section-body">{open.map(row)}</div>
        </section>
      )}
      {rest.length > 0 && (
        <section className="sidebar-chat-group sidebar-section" aria-label={t("sidebar.projects.recent")}>
          <header className="cb-sidebar-static-header">
            <h2 className="sidebar-section-name">{t("sidebar.projects.recent")}</h2>
          </header>
          <div className="sidebar-section-body">{rest.map(row)}</div>
        </section>
      )}
      <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-default cb-project-row cb-project-open" aria-label={t("sidebar.projects.openProject")} title={t("sidebar.projects.openProject")} onClick={() => setPickerOpen(true)}>
        <span className="cb-project-icon" aria-hidden>
          <FolderPlus />
        </span>
        <span className="cb-project-copy">
          <strong>{t("sidebar.projects.openProject")}</strong>
          <span>{open.length + rest.length === 0 ? t("sidebar.projects.openFirst") : t("sidebar.projects.openOther")}</span>
        </span>
      </button>
      <ProjectPicker open={pickerOpen} onClose={() => setPickerOpen(false)} onPick={(path) => void openProjectFolder(path)} />
      <ConfirmDialog open={unlinkPath !== null} onCancel={() => { setUnlinkPath(null); setUnlinkError(null); }} onConfirm={unlinkProject} title={t("sidebar.projects.unlinkTitle")} description={t("sidebar.projects.unlinkDescription", { name: unlinkPath ? basename(unlinkPath) : "" })} confirmLabel={t("sidebar.projects.unlinkConfirm")} cancelLabel={t("sidebar.team.cancel")} error={unlinkError} />
    </>
  );
}

// ── Abas (SidebarTabs) ───────────────────────────────────────────────────────

function useSidebarInbox(states: Record<string, ChatAgentState>, onWorkspace: boolean) {
  const { agents, loaded } = useAgents();
  const all = usePanesStore((state: any) => state.panes) as PaneLike[];
  const activeId = usePanesStore((state: any) => state.activePaneId) as string | null;
  const hidden = useSidebarAgentPreferences(state => state.hidden);
  const unread = useSidebarAgentPreferences(state => state.unread);
  const owners = React.useMemo(() => {
    const byId = new Map(agents.map(agent => [agent.id, agent]));
    const result = new Map<string, Agent>();
    for (const agent of agents) {
      for (const conversation of agent.conversations ?? []) result.set(conversation.paneId, agent);
      for (const id of agent.paneIds) result.set(id, agent);
    }
    for (const pane of all) {
      const explicit = pane.agentId && byId.get(pane.agentId);
      if (explicit) result.set(pane.id, explicit);
    }
    return result;
  }, [agents, all]);
  React.useEffect(() => {
    if (!loaded) return;
    for (const pane of all) {
      const at = states[pane.id]?.lastReplyAt;
      const prefs = useSidebarAgentPreferences.getState();
      if (pane.ssh || !at || at <= (prefs.lastReplies[pane.id] ?? 0)) continue;
      const id = owners.get(pane.id)?.id ?? "pane:" + pane.id;
      prefs.trackReply(pane.id, id, at, onWorkspace && activeId === pane.id && document.hasFocus());
    }
  }, [states, all, loaded, owners, activeId, onWorkspace]);
  const pending = new Set(unread.filter(id => !hidden.includes(id)));
  const panes = all.filter(pane => !pane.ssh && pending.has(owners.get(pane.id)?.id ?? "pane:" + pane.id))
    .sort((a, b) => (states[b.id]?.lastReplyAt ?? 0) - (states[a.id]?.lastReplyAt ?? 0))
    .filter(pane => pending.delete(owners.get(pane.id)?.id ?? "pane:" + pane.id));
  const offline = agents.filter(agent => pending.has(agent.id));
  const ids = [...panes.map(pane => owners.get(pane.id)?.id ?? "pane:" + pane.id), ...offline.map(agent => agent.id)];
  return { agents, loaded, owners, ids, panes, offline, paneIds: new Set(panes.map(pane => pane.id)) };
}

type SidebarTab = "all" | "unread" | "projects";

function SidebarTabs({ tab, onTab, count }: { tab: SidebarTab; onTab: (tab: SidebarTab) => void; count: number }) {
  const t = useT();
  const tabs: { id: SidebarTab; label: string }[] = [
    { id: "all", label: t("sidebar.tabs.all") },
    { id: "unread", label: t("sidebar.tabs.unread") },
    { id: "projects", label: t("sidebar.tabs.projects") },
  ];
  return (
    <div className="sidebar-tabs">
      <div className="sidebar-tabs-root">
        <div className="ui-sliding-tabs sidebar-tabs-list" role="tablist" aria-label={t("sidebar.tabs.label")}>
          {tabs.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`sidebar-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls="sidebar-tab-panel"
              data-selected={tab === item.id ? "" : undefined}
              tabIndex={tab === item.id ? 0 : -1}
              className="ui-sliding-tabs-trigger sidebar-tab"
              onClick={() => onTab(item.id)}
              onKeyDown={event => {
                const next = event.key === "ArrowLeft" ? index - 1 : event.key === "ArrowRight" ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
                if (next === null) return;
                event.preventDefault();
                const id = tabs[(next + tabs.length) % tabs.length].id;
                onTab(id);
                document.getElementById("sidebar-tab-" + id)?.focus();
              }}
            >
              <span className="sidebar-tab-name">{item.label}</span>
              {item.id === "unread" && count > 0 && <span className="sidebar-tab-count z-badge">{count}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function WorkspaceSidebarView({ appVersion: _appVersion, compact = false }: { appVersion?: string | null; compact?: boolean }) {
  const t = useT();
  const { route } = useRouter();
  const states = useChatStates();
  const inbox = useSidebarInbox(states, route === "/workspace");
  const [tab, setTab] = React.useState<SidebarTab>("all");
  React.useEffect(() => {
    if (route === "/workspaces") { setTab("projects"); useShellStore.getState().setRailCollapsed(false); }
    else if (compact) setTab("all");
  }, [route, compact]);
  // Mesma condição do TeamHud: o CSS ajusta a lista sem `.sidebar:has(> .cb-team-hud)`,
  // que fazia cada linha inserida recalcular a barra lateral inteira.
  const hasTeamHud = useAgentsStore((state) => state.agents.length > 0);
  return (
    <aside id="agent-sidebar" className={`sidebar panel-edge${compact ? " sidebar-compact" : ""}`} data-team-hud={hasTeamHud ? "" : undefined} aria-label={t("sidebar.label")}>
      <SidebarTopbar />
      <SidebarSearch compact={compact} />
      {!compact && <SidebarTabs tab={tab} onTab={setTab} count={inbox.ids.length} />}
      <nav className="agent-list" aria-label={tab === "all" ? t("sidebar.nav.agents") : tab === "unread" ? t("sidebar.tabs.unread") : t("sidebar.nav.projects")} id="sidebar-tab-panel" role="tabpanel" aria-labelledby={`sidebar-tab-${tab}`}>
        <div className="agent-list-content">{tab === "projects" ? <SidebarProjects /> : <SidebarAgents states={states} inbox={inbox} unreadOnly={tab === "unread"} />}</div>
      </nav>
      <TeamHud compact={compact} onOpen={() => { closeExclusivePanels(); useAgentsUi.getState().closeNewAgent(); useNavStore.getState().goHome(); navigate("/progresso"); }} />
      <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm cb-sidebar-trash" aria-label={t("agents.trash.title")} title={t("agents.trash.title")} aria-haspopup="dialog" onClick={() => useAgentsUi.getState().setTrashOpen(true)}>
        <Trash2 aria-hidden />
        {!compact && <span>{t("agents.trash.title")}</span>}
      </button>
    </aside>
  );
}

/** Assina os próprios stores; o shell renderizar não basta para redesenhar a lista. */
export const WorkspaceSidebar = React.memo(WorkspaceSidebarView);
