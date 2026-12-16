/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronDown } from "lucide-react";
import { useFormat, useT } from "@/i18n";
import type { ChatStep } from "../../types/chat";
import type { AvatarActivity } from "../ui/ob/AvatarActivity";
import { AgentStepList, stepLabel, stepVerb } from "./AgentSteps";
import { activityForStep } from "./agent-activity-kind";

const FACTUAL = ["workingOnIt", "thinking", "connectingDots", "checkingDetails", "puttingTogether", "makingSense", "oneStep"];
const PLAYFUL = ["tinyGears", "innerCouncil", "cookingUp"];
const ELAPSED_VISIBLE_AFTER_MS = 5_000;

function pickLabel(): string {
  const pool = Math.random() >= 0.7 ? PLAYFUL : FACTUAL;
  return `chat.activity.${pool[Math.floor(Math.random() * pool.length)]}`;
}

function useElapsed(since: number | undefined): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (since === undefined) return;
    setNow(Date.now());
    const clock = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(clock);
  }, [since]);
  return since === undefined ? 0 : Math.max(0, now - since);
}

/** "Trabalhando" no fim da conversa: o avatar encena o passo em andamento, com a prévia, o tempo e os passos do turno. */
export function AgentActivityIndicator({ name, avatar, steps, since }: {
  name: string;
  avatar: (activity: AvatarActivity) => React.ReactNode;
  steps: ChatStep[];
  /** Início do turno. */
  since?: number;
}) {
  const t = useT();
  const format = useFormat();
  const [general] = React.useState(pickLabel);
  const [open, setOpen] = React.useState(false);
  const stepsId = React.useId();
  const running = [...steps].reverse().find((step) => step.status === "running");
  const label = running ? stepLabel(running, t) : t(general);
  const verb = running ? stepVerb(running, t) : t(general);
  const done = steps.filter((step) => step.status !== "running").length;
  const elapsed = useElapsed(since);
  const total = Math.floor(elapsed / 1_000);
  const unit = (value: number, name: "second" | "minute") => format.number(value, { style: "unit", unit: name, unitDisplay: "narrow" });
  const time = total < 60 ? unit(total, "second") : `${unit(Math.floor(total / 60), "minute")} ${unit(total % 60, "second")}`;

  return (
    <div className="agent-activity-entry" data-state="active">
      <span className="sr-only" role="status">{t("chat.activity.status", { name, label })}</span>
      <div className="agent-activity-body">
        <section className="agent-activity-content cb-agent-activity" aria-label={t("chat.activity.current")}>
          <span className="agent-activity-avatar">{avatar(activityForStep(running))}</span>
          {/* A chave reinicia a entrada quando o passo muda. */}
          <span key={running?.id ?? "thinking"} className="agent-activity-label">
            <span className="cb-activity-verb">
              {verb}
              <span className="agent-activity-shine" aria-hidden><span className="agent-activity-shine-text">{verb}</span></span>
            </span>
            {running?.summary && <code className="cb-activity-preview" title={running.summary} dir="auto">{running.summary}</code>}
            {!running?.summary && done > 0 && <span className="cb-activity-count">{t("chat.steps.count", { count: done })}</span>}
          </span>
          {elapsed >= ELAPSED_VISIBLE_AFTER_MS && <span className="agent-activity-elapsed">{time}</span>}
          {steps.length > 0 && (
            <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-xs agent-steps-toggle" aria-expanded={open} aria-controls={open ? stepsId : undefined} aria-label={t(open ? "chat.steps.hide" : "chat.steps.show")} onClick={() => setOpen((value) => !value)}>
              <ChevronDown className="agent-steps-chevron" aria-hidden />
            </button>
          )}
        </section>
        {open && steps.length > 0 && <div className="agent-activity-steps"><section id={stepsId} className="agent-steps-viewport" aria-label={t("chat.steps.list")} tabIndex={0}><AgentStepList steps={steps} /></section></div>}
      </div>
    </div>
  );
}

const CELEBRATE_MS = 3_600;
const LEAVE_MS = 300;

/** Fim do turno: o agente comemora e a linha se recolhe. Só para quem viu o turno acontecer. */
export function useTurnFinished(paneId: string, working: boolean, settled: boolean): "active" | "exiting" | null {
  const [phase, setPhase] = React.useState<"active" | "exiting" | null>(null);
  const last = React.useRef({ paneId, working });
  React.useEffect(() => {
    const before = last.current;
    last.current = { paneId, working };
    if (working || !settled || before.paneId !== paneId) {
      setPhase(null);
      return;
    }
    if (before.working) setPhase("active");
  }, [paneId, working, settled]);
  React.useEffect(() => {
    if (!phase) return;
    const timer = window.setTimeout(() => setPhase(phase === "active" ? "exiting" : null), phase === "active" ? CELEBRATE_MS : LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  return phase;
}

/** Linha só com o avatar e uma frase: terminou, ou espera uma resposta sua. */
export function AgentMoment({ avatar, text, tone, state = "active", children }: { children?: React.ReactNode; avatar: React.ReactNode; text: string; tone: "done" | "wait"; state?: "active" | "exiting" }) {
  return (
    <div className="agent-activity-entry" data-state={state} data-tone={tone}>
      <div className="agent-activity-body">
        <div className="agent-activity-content cb-agent-activity" role="status">
          <span className="agent-activity-avatar">{avatar}</span>
          <span className="agent-activity-label"><span className="cb-activity-verb">{text}</span>{children}</span>
        </div>
      </div>
    </div>
  );
}
