import { Target } from "lucide-react";
import { useT } from "@/i18n";
import { useGoalsStore } from "../../stores/goals-store";
import "./goals.css";

/** Alvo pequeno na barra lateral: esta conversa tem meta ativa. */
export function GoalMark({ paneIds }: { paneIds: readonly string[] }) {
  const t = useT();
  const mark = useGoalsStore((state) => {
    const active = paneIds.map((id) => state.goals[id]).filter((goal) => goal?.status === "active");
    return !active.length ? null : active.some((goal) => goal.blocked) ? "blocked" : "active";
  });
  if (!mark) return null;
  const label = t(mark === "blocked" ? "goal.mark.blocked" : "goal.mark.active");
  return <Target className="cb-goal-mark" data-blocked={mark === "blocked" ? "" : undefined} role="img" aria-label={label}><title>{label}</title></Target>;
}
