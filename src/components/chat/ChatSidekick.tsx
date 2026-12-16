import React from "react";
import { FileText, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useFormat, useT } from "@/i18n";
import type { ChatAgentState, ChatMessage, ChatStep } from "../../types/chat";
import { dayBefore, progressFor, tierFor, TURN_XP, useAgentProgressStore } from "../../stores/agent-progress-store";
import { HeatedAgentAvatar } from "../agents/HeatedAgentAvatar";
import { LevelBar, useAgentProgress } from "../agents/AgentLevel";
import { MissionList } from "../agents/Missions";
import { navigateToPane } from "../shell/shell-navigation";
import type { AvatarActivity } from "../ui/ob/AvatarActivity";
import { STEP_VERBS, stepVerb } from "./AgentSteps";
import { activityForStep } from "./agent-activity-kind";
import { agentStatus, agentStatusLabel, onePanePerAgent, useChatStates, type AgentStatusKind } from "./chat-data";
import { agentForPane, agentName, avatarFor, moodFor, type ChatPane } from "./ChatView";
import "./styles/chat-sidekick.css";

/** Largura da conversa a partir da qual sobra espaço para o painel ao lado. */
const WIDE_FROM = 1080;

export function useWidePanel(ref: React.RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = React.useState(false);
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => setWide(element.clientWidth >= WIDE_FROM);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return wide;
}

const EDITS = new Set(["chat.steps.tool.write", "chat.steps.tool.edit"]);

/** Arquivos que o agente escreveu na conversa, do mais recente para o mais antigo. */
export function changedFiles(messages: readonly ChatMessage[]): string[] {
  const files = new Set<string>();
  for (const message of [...messages].reverse()) {
    for (const step of [...(message.steps ?? [])].reverse()) {
      if (step.status === "done" && EDITS.has(STEP_VERBS[step.name] ?? "") && /[\\/.]/.test(step.summary)) files.add(step.summary.trim());
    }
  }
  return [...files];
}

const runningStep = (messages: readonly ChatMessage[]): ChatStep | undefined =>
  messages.flatMap((message) => (message.streaming ? message.steps ?? [] : [])).reverse().find((step) => step.status === "running");

function activityOf(status: AgentStatusKind, step?: ChatStep): AvatarActivity | undefined {
  if (status === "working" || status === "starting") return activityForStep(step);
  if (status === "waiting" || status === "login") return "wait";
  return undefined;
}

/** Ao lado da conversa, quando há espaço: o agente em cena, o time e as missões do dia. */
export function ChatSidekick({ pane, state, panes, messages, open, onOpen }: {
  pane: ChatPane;
  state?: ChatAgentState;
  panes: ChatPane[];
  messages: ChatMessage[];
  open: boolean;
  onOpen: (open: boolean) => void;
}): React.ReactElement {
  const t = useT();
  const format = useFormat();
  const states = useChatStates();
  const agent = agentForPane(pane);
  const key = agent?.id ?? pane.id;
  const { level, ratio, remaining } = useAgentProgress(key);
  const today = useAgentProgressStore((store) => store.days[dayBefore(Date.now(), 0)]?.[key] ?? 0);
  const turns = useAgentProgressStore((state) => state.turns);
  const files = React.useMemo(() => changedFiles(messages), [messages]);
  if (!open) {
    return (
      <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon cb-sidekick-show" aria-label={t("sidekick.show")} title={t("sidekick.show")} onClick={() => onOpen(true)}>
        <PanelRightOpen aria-hidden />
      </button>
    );
  }
  const status = agentStatus(pane, state);
  const step = status === "working" ? runningStep(messages) : undefined;
  const tier = tierFor(level);
  const name = agentName(pane);
  // O resto do time, um por agente: outra conversa deste mesmo agente não é um colega.
  const team = onePanePerAgent(panes.filter((item) => item.id !== pane.id && item.agent !== "shell" && (!agent || agentForPane(item)?.id !== agent.id)), (item) => agentForPane(item) ?? undefined, states, null);
  return (
    <aside className="cb-sidekick" aria-label={t("sidekick.label", { name })}>
      <section className="cb-sidekick-stage" data-status={status}>
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm cb-sidekick-hide" aria-label={t("sidekick.hide")} title={t("sidekick.hide")} onClick={() => onOpen(false)}>
          <PanelRightClose aria-hidden />
        </button>
        <HeatedAgentAvatar paneId={pane.id} agentId={agent?.id} seed={avatarFor(pane).seed} color={avatarFor(pane).color} size={128} motion="idle" mood={moodFor(status)} activity={activityOf(status, step)} />
        <strong className="cb-sidekick-name" dir="auto">{name}</strong>
        <span className="cb-sidekick-status" data-status={status}>{step ? stepVerb(step, t) : agentStatusLabel(status)}</span>
        <div className="cb-sidekick-level" data-tier={tier}>
          <span className="cb-rank" aria-hidden><span key={level}>{level}</span></span>
          <span>
            <b>{t("sidekick.level", { tier: t(`agents.tier.${tier}`), level })}</b>
            <LevelBar ratio={ratio} />
            <small>{t("sidekick.remaining", { count: remaining })}</small>
          </span>
        </div>
        <dl className="cb-sidekick-stats">
          <div><dd>{format.number(today)}</dd><dt>{t("sidekick.today")}</dt></div>
          <div><dd>{format.number(today * TURN_XP)}</dd><dt>{t("sidekick.xp")}</dt></div>
        </dl>
      </section>
      {files.length > 0 && (
        <section>
          <h2>{t("sidekick.files")} <small>{files.length}</small></h2>
          <ul className="cb-sidekick-files">
            {files.slice(0, 5).map((file) => {
              const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1;
              return <li key={file} title={file}><FileText aria-hidden /><span dir="auto"><b>{file.slice(cut)}</b> <small>{file.slice(0, cut)}</small></span></li>;
            })}
          </ul>
        </section>
      )}
      {team.length > 0 && (
        <section>
          <h2>{t("sidekick.team")} <small>{team.length}</small></h2>
          <ul className="cb-sidekick-team">
            {team.slice(0, 8).map((item) => {
              const kind = agentStatus(item, states[item.id]);
              const look = avatarFor(item);
              const label = agentName(item);
              return (
                <li key={item.id}>
                  <button type="button" aria-label={t("sidekick.openAgent", { name: label, status: agentStatusLabel(kind) })} onClick={() => navigateToPane(item.id)}>
                    <HeatedAgentAvatar paneId={item.id} agentId={agentForPane(item)?.id} seed={look.seed} color={look.color} size={38} motion="hover" mood={moodFor(kind)} activity={activityOf(kind)} />
                    <span dir="auto">{label}</span>
                    <small data-status={kind}>{kind === "idle" ? t("agents.level.name", { level: progressFor(turns[agentForPane(item)?.id ?? ""] ?? 0).level }) : agentStatusLabel(kind)}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section>
        <h2>{t("sidekick.missions")}</h2>
        <MissionList label={t("sidekick.missions")} />
      </section>
    </aside>
  );
}
