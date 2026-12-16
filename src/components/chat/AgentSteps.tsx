/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronRight, CircleAlert, LoaderCircle, Sparkles, X } from "lucide-react";
import { useT } from "@/i18n";
import type { ChatStep } from "../../types/chat";

/** Verbo do passo, como no AgentSteps do OpenBot ("Rodou um comando · ls"). */
export const STEP_VERBS: Record<string, string> = {
  Bash: "chat.steps.tool.command", PowerShell: "chat.steps.tool.command", shell: "chat.steps.tool.command", command: "chat.steps.tool.command",
  Write: "chat.steps.tool.write", Edit: "chat.steps.tool.edit", MultiEdit: "chat.steps.tool.edit", NotebookEdit: "chat.steps.tool.edit",
  Read: "chat.steps.tool.read", Grep: "chat.steps.tool.search", Glob: "chat.steps.tool.search",
  WebFetch: "chat.steps.tool.web", WebSearch: "chat.steps.tool.webSearch", Task: "chat.steps.tool.task", Agent: "chat.steps.tool.task", TodoWrite: "chat.steps.tool.todo",
};

export function stepVerb(step: ChatStep, t: ReturnType<typeof useT>): string {
  const key = STEP_VERBS[step.name];
  return key ? t(step.status === "running" ? key.replace(".tool.", ".running.") : key) : step.name;
}

export function stepLabel(step: ChatStep, t: ReturnType<typeof useT>): string {
  const verb = stepVerb(step, t);
  return step.summary ? `${verb} · ${step.summary}` : verb;
}

export function AgentStepList({ steps }: { steps: ChatStep[] }) {
  const t = useT();
  const [selectedId, setSelectedId] = React.useState<string>();
  const selected = steps.find((step) => step.id === selectedId);
  return (
    <>
      <ol className="agent-steps-list">
        {steps.map((step) => {
          const label = stepLabel(step, t);
          const Icon = step.status === "running" ? LoaderCircle : step.status === "error" ? CircleAlert : Sparkles;
          return (
            <li key={step.id} className="agent-step" data-kind="tool" data-status={step.status}>
              <Icon className={step.status === "running" ? "agent-step-icon composer-spinner" : "agent-step-icon"} aria-hidden />
              {step.output ? (
                <button type="button" className="agent-step-result" aria-haspopup="dialog" onClick={() => setSelectedId(step.id)}>
                  <span dir="auto">{label}</span>
                  <ChevronRight className="agent-steps-chevron" aria-hidden />
                </button>
              ) : <span className="agent-step-preview" title={label} dir="auto">{label}</span>}
            </li>
          );
        })}
      </ol>
      {selected?.output && <AgentStepOutput step={selected} onClose={() => setSelectedId(undefined)} />}
    </>
  );
}

function AgentStepOutput({ step, onClose }: { step: ChatStep; onClose: () => void }) {
  const t = useT();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="agent-step-output" aria-labelledby={titleId} onClose={onClose}>
      <div className="agent-step-output-frame">
        <header>
          <h2 id={titleId}>{t("chat.steps.output", { name: step.name })}</h2>
          <button type="button" autoFocus className="ui-button ui-button-variant-ghost" onClick={() => dialog.current?.close()}>
            <X aria-hidden />{t("chat.steps.closeOutput")}
          </button>
        </header>
        <div className="agent-step-output-scroll" tabIndex={0}>
          {step.summary && <p dir="auto">{step.summary}</p>}
          <pre dir="auto">{step.output}</pre>
        </div>
      </div>
    </dialog>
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
        <button type="button" className="ui-button ui-button-variant-ghost agent-steps-header" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((value) => !value)}>
          <span className="agent-steps-summary">{summary}</span>
          <ChevronRight className="agent-steps-chevron" aria-hidden />
        </button>
      </div>
      {open && (
        <div className="agent-steps-panel">
          <section id={panelId} className="agent-steps-viewport" aria-label={t("chat.steps.list")} tabIndex={0}>
            <AgentStepList steps={steps} />
          </section>
        </div>
      )}
    </div>
  );
}
