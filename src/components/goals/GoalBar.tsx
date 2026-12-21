import React from "react";
import { ChevronDown, CircleCheck, Pause, Pencil, Play, Target, Trash2, X } from "lucide-react";
import { useT } from "@/i18n";
import type { GoalView } from "../../types/goals";
import { useGoalsStore } from "../../stores/goals-store";
import "./goals.css";

const ICON = "ui-button ui-button-variant-ghost ui-button-size-icon-xs cb-goal-action";

/** Minutos até o próximo lembrete, contados de novo a cada 10 s. */
function useMinutesUntil(at?: number): number | null {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!at) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, [at]);
  return at ? Math.max(0, Math.ceil((at - Math.max(now, Date.now())) / 60_000)) : null;
}

/** Barra da meta acima do campo de mensagem: estado, o que falta e o controle da pessoa. */
export function GoalBar({ goal, onEdit }: { goal: GoalView; onEdit: () => void }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const panelId = React.useId();
  const minutes = useMinutesUntil(goal.status === "active" ? goal.nextAt : undefined);
  React.useEffect(() => { setConfirming(false); setError(null); }, [goal.id, goal.status]);

  const state = goal.status === "achieved" ? t("goal.state.achieved")
    : goal.status === "paused" ? t(`goal.state.paused.${goal.pauseReason ?? "user"}`)
      : goal.phase === "working" ? t("goal.state.working")
        : goal.phase === "team" ? t("goal.state.team")
          : goal.phase === "needs-user" ? t("goal.state.needsUser")
            : goal.pendingStart ? t("goal.state.starting") : minutes === null || minutes <= 0 ? t("goal.state.now") : t("goal.state.next", { count: minutes });
  const run = async (action: "pause" | "resume" | "clear") => {
    setError(null);
    const result = await useGoalsStore.getState()[action](goal.paneId);
    if (!result.ok) setError(result.error ?? t("goal.error.unavailable"));
  };
  const button = (label: string, icon: React.ReactNode, onClick: () => void) => (
    <button type="button" className={ICON} aria-label={label} title={label} onClick={onClick}>{icon}</button>
  );

  return (
    <section className="cb-goal-bar" data-status={goal.status} data-blocked={goal.blocked && goal.status === "active" ? "" : undefined} aria-label={t("goal.bar.label")}>
      <div className="cb-goal-row">
        <button type="button" className="cb-goal-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
          {goal.status === "achieved" ? <CircleCheck className="cb-goal-icon" aria-hidden /> : <Target className="cb-goal-icon" aria-hidden />}
          <span className="cb-goal-text">{goal.text.replace(/\s+/g, " ")}</span>
          <span className="cb-goal-state">{state}</span>
          <ChevronDown className="cb-goal-chevron" aria-hidden />
        </button>
        {goal.status === "active" && button(t("goal.action.pause"), <Pause aria-hidden />, () => void run("pause"))}
        {goal.status !== "active" && button(t(goal.status === "achieved" ? "goal.action.reopen" : "goal.action.resume"), <Play aria-hidden />, () => void run("resume"))}
        {goal.status !== "achieved" && button(t("goal.action.edit"), <Pencil aria-hidden />, onEdit)}
        {goal.status === "achieved" ? button(t("goal.action.dismiss"), <X aria-hidden />, () => void run("clear"))
          : button(t("goal.action.end"), <Trash2 aria-hidden />, () => setConfirming(true))}
      </div>
      {confirming && (
        <div className="cb-goal-confirm" role="alertdialog" aria-label={t("goal.end.question")}>
          <span>{t("goal.end.question")}</span>
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={() => setConfirming(false)}>{t("goal.end.keep")}</button>
          <button type="button" className="ui-button ui-button-variant-destructive ui-button-size-sm" autoFocus onClick={() => void run("clear")}>{t("goal.end.confirm")}</button>
        </div>
      )}
      {error && <p className="cb-goal-note" role="alert">{error}</p>}
      {goal.status === "active" && goal.blocked && goal.missing && !open && <p className="cb-goal-note" role="status"><strong>{t("goal.note.blocked")}</strong> {goal.missing}</p>}
      <div id={panelId} className="cb-goal-details" hidden={!open}>
        <p className="cb-goal-full">{goal.text}</p>
        {goal.status === "achieved" && goal.evidence && <p><strong>{t("goal.note.evidence")}</strong> {goal.evidence}</p>}
        {goal.status !== "achieved" && goal.missing && <p><strong>{t(goal.blocked ? "goal.note.blocked" : "goal.note.missing")}</strong> {goal.missing}</p>}
        <p className="cb-goal-meta">
          {t(goal.reminders === 1 ? "goal.meta.reminder" : "goal.meta.reminders", { count: goal.reminders })}
          {" · "}{t("goal.meta.interval", { count: goal.intervalMinutes })}
          {goal.status === "active" && goal.stalls > 1 && <>{" · "}{t("goal.meta.stalled")}</>}
        </p>
      </div>
    </section>
  );
}
