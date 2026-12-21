import React from "react";
import { Target, X } from "lucide-react";
import { useT } from "@/i18n";
import { GOAL_DEFAULT_INTERVAL, GOAL_INTERVALS, GOAL_TEXT_LIMIT, type GoalView } from "../../types/goals";
import { useGoalsStore } from "../../stores/goals-store";
import { Button } from "../ui/ob/Button";
import { Dialog } from "../ui/ob/Dialog";
import { Select } from "../ui/ob/Select";
import "./goals.css";

/** Escrever ou editar a meta de uma conversa. */
export function GoalDialog({ paneId, agentName, goal, initialText = "", open, onClose }: { paneId: string; agentName: string; goal?: GoalView; initialText?: string; open: boolean; /** Recebe o texto salvo, ou null quando nada mudou. */ onClose: (saved: string | null) => void }) {
  const t = useT();
  const titleId = React.useId();
  const field = React.useRef<HTMLTextAreaElement>(null);
  const [text, setText] = React.useState("");
  const [minutes, setMinutes] = React.useState<number>(GOAL_DEFAULT_INTERVAL);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    // Só ao abrir: um lembrete que chega no meio não apaga o que está sendo escrito.
    setText(goal && goal.status !== "achieved" ? goal.text : initialText);
    setMinutes(goal?.intervalMinutes ?? GOAL_DEFAULT_INTERVAL);
    setError(null);
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, paneId]);

  const editing = goal?.status === "active";
  const intervals = GOAL_INTERVALS.includes(minutes as never) ? [...GOAL_INTERVALS] : [...GOAL_INTERVALS, minutes].sort((a, b) => a - b);
  const label = (value: number) => value < 60 ? t("goal.interval.minutes", { count: value }) : t(value === 60 ? "goal.interval.hour" : "goal.interval.hours", { count: Math.round(value / 6) / 10 });

  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError(null);
    const result = await useGoalsStore.getState().set({ paneId, text: text.trim(), intervalMinutes: minutes });
    setBusy(false);
    if (result.ok) onClose(text.trim());
    else setError(result.error ?? t("goal.error.unavailable"));
  };

  return (
    <Dialog open={open} onClose={() => { if (!busy) onClose(null); }} labelledBy={titleId} className="cb-goal-dialog" closeOnOverlayClick={false}>
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <header className="cb-goal-dialog-header">
          <Target aria-hidden />
          <h2 id={titleId}>{t("goal.dialog.title", { name: agentName })}</h2>
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("common.close")} disabled={busy} onClick={() => onClose(null)}><X aria-hidden /></button>
        </header>
        <p className="cb-goal-dialog-hint">{t("goal.dialog.hint")}</p>
        <textarea
          ref={field}
          className="ui-textarea cb-goal-dialog-text"
          rows={7}
          maxLength={GOAL_TEXT_LIMIT}
          value={text}
          disabled={busy}
          placeholder={t("goal.dialog.placeholder")}
          aria-label={t("goal.dialog.text")}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
          }}
        />
        <div className="cb-goal-dialog-interval">
          <span>{t("goal.dialog.interval")}</span>
          <Select aria-label={t("goal.dialog.interval")} size="sm" value={minutes} disabled={busy} onChange={setMinutes} options={intervals.map((value) => ({ value, label: label(value), textValue: label(value) }))} />
        </div>
        {error && <p className="cb-goal-dialog-error" role="alert">{error}</p>}
        <footer className="cb-goal-dialog-actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={() => onClose(null)}>{t("goal.dialog.cancel")}</Button>
          <Button type="submit" loading={busy} disabled={!text.trim()}>{t(editing ? "goal.dialog.save" : "goal.dialog.start")}</Button>
        </footer>
      </form>
    </Dialog>
  );
}
