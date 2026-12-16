import React from "react";
import { Award, CalendarCheck, Crown, Flame, Footprints, Lock, Medal, Mountain, Rocket, Star, Timer, Trophy, Users, Zap } from "lucide-react";
import { HeatedAgentAvatar } from "../../components/agents/HeatedAgentAvatar";
import { LevelBar } from "../../components/agents/AgentLevel";
import { MissionList } from "../../components/agents/Missions";
import { openAgent } from "../../components/agents/agent-launch";
import { useAgents } from "../../components/agents/use-agents";
import { useActiveLocale } from "@/i18n";
import { achievementsFor, dayBefore, progressFor, streakFor, sumTurns, TIER_STEPS, tierFor, useAgentProgressStore } from "../../stores/agent-progress-store";
import { EmptyState, GoAgentsButton, ObPage, PageScroll, useText } from "../parts";
import "./progress-page.css";

const ICONS: Record<string, React.ComponentType<{ "aria-hidden"?: boolean }>> = {
  first: Footprints, ten: Star, hundred: Rocket, thousand: Mountain, streak3: Flame, streak7: CalendarCheck,
  streak30: Crown, team3: Users, day20: Zap, level5: Medal, level10: Trophy, marathon: Timer,
};

/** Nível do time, sequência, missões do dia, pódio e conquistas. Tudo sai dos turnos concluídos. */
export function ProgressPage() {
  const { t, formatNumber } = useText();
  const locale = useActiveLocale();
  const data = useAgentProgressStore();
  const { agents } = useAgents();
  const markSeen = data.markSeen;
  const achievements = achievementsFor(data);
  const unlocked = achievements.filter((item) => item.value >= item.goal).length;
  // As novas continuam destacadas nesta visita; a marca no trilho some.
  const [seenBefore] = React.useState(() => new Set(data.seen));
  React.useEffect(() => { markSeen(); }, [markSeen, unlocked]);

  const now = Date.now();
  const team = progressFor(sumTurns(data.turns), data.bonusXp);
  const tier = tierFor(team.level);
  const streak = streakFor(data.days, now);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
  const week = Array.from({ length: 7 }, (_, index) => {
    const key = dayBefore(now, 6 - index);
    return { key, count: sumTurns(data.days[key]), label: weekday.format(new Date(`${key}T12:00`)) };
  });
  const peak = Math.max(1, ...week.map((day) => day.count));
  const ranking = agents
    .map((agent) => ({ agent, progress: progressFor(data.turns[agent.id] ?? 0) }))
    .filter((item) => item.progress.turns > 0)
    .sort((a, b) => b.progress.turns - a.progress.turns);

  return (
    <ObPage title={t("progress.title")} headingId="progress-page-title">
      <PageScroll>
        {team.turns === 0 ? (
          <EmptyState icon={<Trophy />} title={t("progress.empty.title")} body={t("progress.empty.body")} actions={<GoAgentsButton />} />
        ) : (
          <>
            <section className="cb-progress-hero" data-tier={tier} aria-labelledby="progress-team">
              <span className="cb-rank" data-tier={tier} aria-hidden><span>{team.level}</span></span>
              <div className="cb-progress-hero-copy">
                <h2 id="progress-team">{t("progress.team")} <span className="cb-tier-name">{t(`agents.tier.${tier}`)}</span></h2>
                <p>{t("progress.amount", { xp: formatNumber(team.xp), turns: formatNumber(team.turns) })}</p>
                <LevelBar ratio={team.ratio} />
                <p>{t("progress.next", { remaining: formatNumber(team.remaining), next: team.level + 1 })}</p>
              </div>
              <ol className="cb-tier-ladder" aria-label={t("progress.ladder")}>
                {TIER_STEPS.map((step) => (
                  <li key={step.tier} data-tier={step.tier} data-reached={team.level >= step.level ? "" : undefined} aria-current={step.tier === tier ? "step" : undefined}>
                    <span className="cb-rank" aria-hidden><span>{step.level}</span></span>
                    <span>{t(`agents.tier.${step.tier}`)}</span>
                  </li>
                ))}
              </ol>
            </section>

            <div className="cb-progress-top">
              {ranking.length > 0 && (
                <section className="cb-progress-card cb-progress-stage" aria-labelledby="progress-ranking">
                  <h2 id="progress-ranking">{t("progress.ranking")}</h2>
                  <ol className="cb-podium" data-count={Math.min(3, ranking.length)}>
                    {ranking.slice(0, 3).map(({ agent, progress }, index) => (
                      <li key={agent.id} data-place={index + 1}>
                        <button type="button" onClick={() => void openAgent(agent)}>
                          <HeatedAgentAvatar agentId={agent.id} seed={agent.avatar.seed} color={agent.avatar.color} size={index === 0 ? 104 : 76} motion="idle" activity={index === 0 ? "done" : undefined} />
                          <strong dir="auto">{agent.name}</strong>
                          <small>{formatNumber(progress.xp)} XP</small>
                          <span className="cb-podium-step"><b>{index + 1}</b><span className="cb-level-tag" data-tier={tierFor(progress.level)}>{t("agents.level.name", { level: progress.level })}</span></span>
                        </button>
                      </li>
                    ))}
                  </ol>
                  {ranking.length > 3 && (
                    <ol className="cb-progress-ranking" start={4}>
                      {ranking.slice(3).map(({ agent, progress }, index) => (
                        <li key={agent.id}>
                          <button type="button" onClick={() => void openAgent(agent)}>
                            <span className="cb-progress-place">{index + 4}</span>
                            <HeatedAgentAvatar agentId={agent.id} seed={agent.avatar.seed} color={agent.avatar.color} size={36} motion="idle" />
                            <span className="cb-progress-agent"><strong dir="auto">{agent.name}</strong><LevelBar ratio={progress.ratio} /></span>
                            <small>{formatNumber(progress.xp)} XP</small>
                            <span className="cb-level-tag" data-tier={tierFor(progress.level)}>{t("agents.level.name", { level: progress.level })}</span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              )}
              <div className="cb-progress-side">
                <section className="cb-progress-card" aria-labelledby="progress-goals">
                  <h2 id="progress-goals">{t("progress.goals")}</h2>
                  <MissionList label={t("progress.goals")} />
                </section>
                <section className="cb-progress-card" aria-label={t("progress.streak")}>
                  <div className="cb-progress-streak">
                    <Flame aria-hidden data-lit={streak > 0 ? "" : undefined} />
                    <strong>{streak}</strong>
                    <span>{t("progress.streak")}<small>{t("progress.best", { days: data.bestStreak })}</small></span>
                  </div>
                  <ol className="cb-progress-week">
                    {week.map((day) => (
                      <li key={day.key} title={t("progress.dayTurns", { turns: day.count })}>
                        <span className="cb-progress-day" aria-hidden><span style={{ transform: `scaleY(${day.count / peak})` }} /></span>
                        <span aria-hidden>{day.label}</span>
                        <span className="sr-only">{t("progress.dayTurns", { turns: day.count })}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              </div>
            </div>

            <section className="cb-progress-section" aria-labelledby="progress-achievements">
              <h2 id="progress-achievements">{t("progress.achievements")} <small>{unlocked}/{achievements.length}</small></h2>
              <ul className="cb-achievements">
                {achievements.map((item) => {
                  const done = item.value >= item.goal;
                  const Icon = ICONS[item.id] ?? Award;
                  return (
                    <li key={item.id} data-done={done ? "" : undefined} data-new={done && !seenBefore.has(item.id) ? "" : undefined}>
                      <span className="cb-achievement-mark">{done ? <Icon aria-hidden /> : <Lock aria-hidden />}</span>
                      <strong>{t(`progress.achievement.${item.id}`)}</strong>
                      <span>{t(`progress.achievement.${item.id}.hint`)}</span>
                      {done ? <small>{t("progress.done")}</small> : <><LevelBar ratio={item.value / item.goal} /><small>{formatNumber(item.value)}/{formatNumber(item.goal)}</small></>}
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </PageScroll>
    </ObPage>
  );
}
