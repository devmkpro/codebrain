import React from "react";
import { useT } from "@/i18n";
import { progressFor, tierFor, TURN_XP, useAgentProgressStore, type AgentProgress, type TurnReward } from "../../stores/agent-progress-store";
import "./missions.css";

export function useAgentProgress(key: string): AgentProgress {
  const turns = useAgentProgressStore((state) => state.turns[key] ?? 0);
  return React.useMemo(() => progressFor(turns), [turns]);
}

/** Nível ao lado do nome. Com `paneId`, o XP do turno sobe dele: o sinal discreto do dia a dia. */
export function AgentLevelTag({ progressKey, paneId }: { progressKey: string; paneId?: string }): React.ReactElement | null {
  const t = useT();
  const { level, turns, xp, remaining } = useAgentProgress(progressKey);
  const reward = useAgentProgressStore((state) => (paneId ? state.rewards[paneId]?.id : undefined));
  // Abrir a conversa não repete o ganho antigo.
  const [initial] = React.useState(reward);
  if (!turns) return null;
  const tier = tierFor(level);
  const hint = `${t(`agents.tier.${tier}`)} · ${t("agents.level.hint", { level, xp, remaining, next: level + 1 })}`;
  return (
    <span className="cb-level-tag" data-tier={tier} role="img" aria-label={hint} title={hint}>
      <span key={level} className="cb-level-number">{level}</span>
      {reward !== undefined && reward !== initial && <span key={`xp-${reward}`} className="cb-xp-float" aria-hidden>+{TURN_XP}</span>}
    </span>
  );
}

/** Só nível novo, conquista ou trabalho longo param a conversa para comemorar. */
export const isBigReward = (reward: TurnReward | undefined): reward is TurnReward => Boolean(reward && (reward.leveledUp || reward.unlocked.length || reward.long));

export function useRewardText(reward: TurnReward | undefined): string {
  const t = useT();
  if (!reward) return "";
  if (reward.leveledUp) return t("agents.level.up", { level: reward.level });
  if (reward.unlocked.length) return t("progress.unlocked", { name: t(`progress.achievement.${reward.unlocked[0]}`) });
  return t("agents.level.long");
}

export function LevelBar({ ratio }: { ratio: number }): React.ReactElement {
  return <span className="cb-level-bar" aria-hidden><span style={{ transform: `scaleX(${ratio})` }} /></span>;
}

/** XP e barra do nível embaixo da comemoração. */
export function TurnRewardDetail({ progressKey }: { progressKey: string }): React.ReactElement {
  const t = useT();
  const { level, ratio } = useAgentProgress(progressKey);
  return (
    <span className="cb-turn-reward">
      <span className="cb-turn-xp">+{TURN_XP} XP</span>
      <LevelBar ratio={ratio} />
      <span>{t("agents.level.name", { level })}</span>
    </span>
  );
}
