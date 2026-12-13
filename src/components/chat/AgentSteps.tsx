/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronRight, LoaderCircle, Sparkles } from "lucide-react";
import { useT } from "@/i18n";
import type { ChatStep } from "../../types/chat";

/** Verbo do passo, como no AgentSteps do OpenBot ("Rodou um comando · ls"). */
const STEP_VERBS: Record<string, string> = {
  Bash: "chat.steps.tool.command", PowerShell: "chat.steps.tool.command", shell: "chat.steps.tool.command", command: "chat.steps.tool.command",
  Write: "chat.steps.tool.write", Edit: "chat.steps.tool.edit", MultiEdit: "chat.steps.tool.edit", NotebookEdit: "chat.steps.tool.edit",
  Read: "chat.steps.tool.read", Grep: "chat.steps.tool.search", Glob: "chat.steps.tool.search",
  WebFetch: "chat.steps.tool.web", WebSearch: "chat.steps.tool.webSearch", Task: "chat.steps.tool.task", Agent: "chat.steps.tool.task", TodoWrite: "chat.steps.tool.todo",
};

export function stepLabel(step: ChatStep, t: ReturnType<typeof useT>): string {
  const key = STEP_VERBS[step.name];
  const verb = key ? t(step.status === "running" ? key.replace(".tool.", ".running.") : key) : step.name;
  return step.summary ? `${verb} · ${step.summary}` : verb;
}

export function AgentStepList({ steps, id }: { steps: ChatStep[]; id?: string }) {
  const t = useT();
  return (
    <ol id={id} className="agent-steps-list">
      {steps.map((step) => (
        <li key={step.id} className="agent-step" data-kind="tool" data-status={step.status}>
          {step.status === "running" ? <LoaderCircle className="agent-step-icon composer-spinner" aria-hidden /> : <Sparkles className="agent-step-icon" aria-hidden />}
          {step.status === "error" ? (
            <div className="agent-step-failed">
              <span className="agent-step-text" dir="auto">{stepLabel(step, t)}</span>
              {step.output && <pre className="agent-step-error" dir="auto">{step.output}</pre>}
            </div>
          ) : (
            <div className="agent-step-failed">
              <span className="agent-step-text" dir="auto">{stepLabel(step, t)}</span>
              {step.output && <pre className="agent-step-error" data-output="" dir="auto">{step.output}</pre>}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

export function AgentSteps({ steps }: { steps: ChatStep[] }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const running = steps.filter((step) => step.status === "running").length;
  const failed = steps.filter((step) => step.status === "error").length;
  const count = t("chat.steps.count", { count: steps.length });
  const single = steps.length === 1 ? stepLabel(steps[0], t) : null;
  const summary = running ? t("chat.steps.working", { steps: single ?? count }) : failed ? t("chat.steps.failed", { steps: single ?? count, count: failed }) : single ?? count;
  return (
    <div className="agent-steps" data-open={open ? "" : undefined}>
      <div className="agent-steps-bar">
        <button type="button" className="ui-button ui-button-variant-ghost agent-steps-header" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
          <span className="agent-steps-summary">{summary}</span>
          <ChevronRight className="agent-steps-chevron" aria-hidden />
        </button>
      </div>
      {open && (
        <div className="agent-steps-panel">
          <section id={panelId} className="agent-steps-viewport" aria-label={t("chat.steps.list")}>
            <AgentStepList steps={steps} />
          </section>
        </div>
      )}
    </div>
  );
}
