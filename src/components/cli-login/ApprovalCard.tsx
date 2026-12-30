/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Cartão de aprovação de ferramenta (C1.6), como o ApprovalCard genérico de
   packages/ui/src/features/conversation/ConversationPrompts.tsx: UiBlockCard
   com o comando ou arquivo em approval-command-block e Recusar / Permitir
   sempre / Permitir. O transporte estruturado do CLI leva a resposta. */
import React from "react";
import { LoaderCircle } from "lucide-react";
import { useT } from "../../i18n";
import type { ChatApprovalOption, ChatApprovalRequest } from "../../types/chat";
import { Badge, Button, Spinner } from "../ui/ob";
import "./cli-login.css";

const TITLE_KEY: Record<ChatApprovalRequest["kind"], string> = {
  command: "approval.title.command",
  "file-change": "approval.title.fileChange",
  permission: "approval.title.permissions",
  tool: "approval.title.tool",
  question: "approval.title.question",
};

const OPTION_KEY: Record<ChatApprovalOption["kind"], string> = {
  "allow-once": "approval.action.allow",
  "allow-always": "approval.action.alwaysAllow",
  "reject-once": "approval.action.deny",
  "reject-always": "approval.action.alwaysDeny",
};

/** Ordem do OpenBot: recusar, permitir sempre, permitir (a principal por último). */
const ORDER: ChatApprovalOption["kind"][] = ["reject-always", "reject-once", "allow-always", "allow-once"];

/** Caminho com uma barra só; dentro do projeto, relativo a ele ("." = a própria pasta). */
export function displayPath(raw: string, base?: string): string {
  const clean = (value: string) => value.replace(/[\\/]+/g, "\\").replace(/\\$/, "");
  const path = clean(raw);
  if (!base) return path;
  const root = clean(base);
  if (path.toLowerCase() === root.toLowerCase()) return root.split("\\").pop() || root;
  if (path.toLowerCase().startsWith(root.toLowerCase() + "\\")) return path.slice(root.length + 1);
  return path;
}

/** Troca caminhos absolutos do projeto por relativos dentro de um texto. */
export function relativeIn(text: string, base?: string): string {
  if (!base) return text;
  const root = base.replace(/[\\/]+/g, "\\").replace(/\\$/, "");
  return text.replace(/[A-Za-z]:[\\/][^\s"']*/g, (match) => {
    const shown = displayPath(match, root);
    return shown === match.replace(/[\\/]+/g, "\\") ? match : shown;
  });
}

export interface ApprovalCardProps {
  approval: ChatApprovalRequest;
  agentName?: string;
  /** Para testes; por padrão usa window.codeBrainApp.chat.respondApproval. */
  respond?: (optionId: string) => Promise<{ ok: boolean; error?: string }>;
}

export function ApprovalCard({ approval, agentName, respond }: ApprovalCardProps) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const titleId = React.useId();
  const options = approval.kind === "question" ? approval.options : [...approval.options].sort((left, right) => ORDER.indexOf(left.kind) - ORDER.indexOf(right.kind));
  const showsBlock = approval.kind === "command" || approval.kind === "file-change";

  const answer = async (option: ChatApprovalOption) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = respond ?? ((optionId: string) => window.codeBrainApp.chat.respondApproval({ paneId: approval.paneId, id: approval.id, optionId }));
      const result = await run(option.id);
      if (!result.ok) {
        setError(result.error || t("approval.error.answerFailed"));
        setBusy(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("approval.error.answerFailed"));
      setBusy(false);
    }
  };

  return (
    <div className="ui-bubble ui-bubble-variant-muted ui-block-card approval-card" data-slot="bubble" data-variant="muted" data-status="pending">
      <article className="ui-bubble-content ui-block-content" data-slot="bubble-content" aria-labelledby={titleId} aria-busy={busy ? "true" : undefined}>
        <header className="ui-block-header">
          <div className="ui-block-heading">
            <h3 id={titleId} className="ui-block-title">{t(TITLE_KEY[approval.kind])}</h3>
            <p className="ui-block-subtitle">
              {(approval.detail && relativeIn(approval.detail, approval.cwd)) || (agentName ? t("approval.subtitle.agentAsks", { agent: agentName }) : t("approval.subtitle.asks"))}
            </p>
          </div>
          {!busy && (
            <Badge variant="warning-light" className="ui-block-status conversation-interaction-status" role="status">
              <LoaderCircle className="conversation-interaction-spinner" data-icon="inline-start" aria-hidden="true" />
              {t("approval.status.waiting")}
            </Badge>
          )}
        </header>
        <div className="ui-block-body">
          {showsBlock ? (
            <div className="approval-command-block">
              {approval.cwd && <div className="approval-cwd" title={displayPath(approval.cwd)}>{displayPath(approval.cwd, approval.cwd)}</div>}
              <code>{relativeIn(approval.title, approval.cwd)}</code>
            </div>
          ) : (
            <div className="approval-detail-row">
              {approval.kind !== "question" && <span className="approval-detail-label">{t("approval.label.tool")}</span>}
              <strong>{approval.title}</strong>
            </div>
          )}
        </div>
        {error && <p className="ui-block-error" role="alert">{error}</p>}
        <footer className="ui-block-card-footer">
          {busy && (
            <span className="ui-block-sending" role="status">
              <Spinner size="sm" />
              {t("approval.status.sending")}
            </span>
          )}
          <span className="ui-block-actions">
            {options.map((option) => (
              <Button
                key={option.id}
                type="button"
                size="sm"
                variant={option.kind === "allow-once" ? "default" : "secondary"}
                disabled={busy}
                onClick={() => void answer(option)}
              >
                {approval.kind === "question" ? option.label : t(OPTION_KEY[option.kind])}
              </Button>
            ))}
          </span>
        </footer>
      </article>
    </div>
  );
}
