import React from "react";
import { Bug, Check, Flame, ListChecks, Timer, Users, Zap } from "lucide-react";
import { useT } from "@/i18n";
import { useActiveProject } from "../../squads/use-squad-installer";
import { useAgentsStore } from "../../stores/agents-store";
import { dayBefore, missionsFor, progressFor, streakFor, sumTurns, tierFor, useAgentProgressStore, type Mission } from "../../stores/agent-progress-store";
import { LevelBar } from "./AgentLevel";
import "./missions.css";

const ICONS: Record<Mission["kind"], React.ComponentType<{ "aria-hidden"?: boolean }>> = { turns: Zap, agents: Users, long: Timer, tasks: ListChecks, findings: Bug };

export function useMissions(): { missions: Mission[]; claim: (id: string) => void } {
  const days = useAgentProgressStore((state) => state.days);
  const work = useAgentProgressStore((state) => state.work);
  const claimed = useAgentProgressStore((state) => state.claimed);
  const claimMission = useAgentProgressStore((state) => state.claimMission);
  const agents = useAgentsStore((state) => state.agents.length);
  const today = dayBefore(Date.now(), 0);
  const missions = React.useMemo(() => missionsFor({ days, work, claimed }, agents, Date.now()), [days, work, claimed, agents, today]);
  return { missions, claim: (id) => claimMission(id, agents) };
}

/** As três missões do dia. Cumprida, vira um botão para pegar o XP. */
export function MissionList({ label }: { label: string }): React.ReactElement {
  const t = useT();
  const { missions, claim } = useMissions();
  return (
    <ul className="cb-missions" aria-label={label}>
      {missions.map((mission) => {
        const Icon = ICONS[mission.kind];
        const ready = mission.value >= mission.goal;
        const name = t(`missions.${mission.kind}`, { goal: mission.goal });
        return (
          <li key={mission.id} data-state={mission.claimed ? "claimed" : ready ? "ready" : "open"}>
            <span className="cb-mission-icon" aria-hidden>{mission.claimed ? <Check /> : <Icon />}</span>
            <span className="cb-mission-copy">
              <span>{name}</span>
              {mission.claimed ? <small>{t("missions.claimed", { xp: mission.xp })}</small> : <LevelBar ratio={Math.min(1, mission.value / mission.goal)} />}
            </span>
            {!mission.claimed && (ready
              ? <button type="button" className="cb-mission-claim" aria-label={t("missions.claimNamed", { name, xp: mission.xp })} onClick={() => claim(mission.id)}>+{mission.xp} XP</button>
              : <span className="cb-mission-count">{Math.min(mission.value, mission.goal)}/{mission.goal}</span>)}
          </li>
        );
      })}
    </ul>
  );
}

const isToday = (value: number | null | undefined) => Boolean(value && dayBefore(value < 10_000_000_000 ? value * 1000 : value, 0) === dayBefore(Date.now(), 0));

/** Conta as tarefas concluídas e os findings verificados hoje no projeto aberto. */
export function useDailyWork(): void {
  const { workspace } = useActiveProject();
  React.useEffect(() => {
    if (!workspace) return;
    const app = window.codeBrainApp as any;
    const { noteWork } = useAgentProgressStore.getState();
    let timer = 0;
    const count = async () => {
      const [tasks, findings] = await Promise.all([
        app?.tasks?.list?.({ workspace }).catch(() => null),
        app?.findings?.list?.({ workspace, status: "verified" }).catch(() => null),
      ]);
      noteWork("tasks", (tasks?.tasks ?? []).filter((task: any) => task.status === "done" && isToday(task.updatedAt)).length);
      noteWork("findings", (findings?.findings ?? []).filter((item: any) => item.status === "verified" && isToday(item.updated_at)).length);
    };
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void count(), 800); };
    soon();
    const off = app?.tasks?.onUpdated?.(soon);
    return () => { window.clearTimeout(timer); off?.(); };
  }, [workspace]);
}

/** Placar do time no rodapé da barra lateral. */
export function TeamHud({ compact, onOpen }: { compact: boolean; onOpen: () => void }): React.ReactElement | null {
  const t = useT();
  useDailyWork();
  const turns = useAgentProgressStore((state) => sumTurns(state.turns));
  const bonus = useAgentProgressStore((state) => state.bonusXp);
  const days = useAgentProgressStore((state) => state.days);
  const { missions } = useMissions();
  const hasAgents = useAgentsStore((state) => state.agents.length > 0);
  if (!hasAgents) return null;
  const team = progressFor(turns, bonus);
  const tier = tierFor(team.level);
  const streak = streakFor(days, Date.now());
  const ready = missions.filter((item) => !item.claimed && item.value >= item.goal).length;
  const done = missions.filter((item) => item.claimed || item.value >= item.goal).length;
  const label = `${t("missions.hud", { level: team.level, streak, done, total: missions.length })}${ready ? ` ${t("missions.ready", { count: ready })}` : ""}`;
  return (
    <button type="button" className="cb-team-hud" data-compact={compact ? "" : undefined} data-ready={ready ? "" : undefined} aria-label={label} title={label} onClick={onOpen}>
      <span className="cb-rank" data-tier={tier} aria-hidden><span key={team.level}>{team.level}</span></span>
      {!compact && (
        <span className="cb-team-hud-copy" aria-hidden>
          <span className="cb-team-hud-line">
            <strong>{t("missions.team")}</strong>
            {streak > 0 && <span className="cb-team-hud-streak"><Flame />{streak}</span>}
          </span>
          <LevelBar ratio={team.ratio} />
          <span className="cb-team-hud-line">
            <small>{ready ? t("missions.ready", { count: ready }) : t("missions.progress", { done, total: missions.length })}</small>
            <span className="cb-team-hud-dots">{missions.map((item) => <i key={item.id} data-state={item.claimed ? "claimed" : item.value >= item.goal ? "ready" : "open"} />)}</span>
          </span>
        </span>
      )}
    </button>
  );
}
