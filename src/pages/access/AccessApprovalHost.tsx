/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Cartão de aprovação de acesso (C6.1), no desenho do ApprovalCard do
   OpenBot: quem pede, qual máquina, e Recusar / Permitir sempre / Permitir.
   Fica por cima de qualquer tela até o usuário responder; sem resposta em 2
   minutos, o main recusa sozinho. */
import React from "react";
import { KeyRound } from "lucide-react";
import { AgentAvatar } from "../../components/ui/ob/AgentAvatar";
import type { AccessApprovalRequest } from "../../types/access";
import { useText } from "../parts";

const access = () => (window as any).codeBrainApp?.access;

export function AccessApprovalHost() {
  const { t } = useText();
  const [queue, setQueue] = React.useState<AccessApprovalRequest[]>([]);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    void access()
      ?.approvals?.()
      .then((list: AccessApprovalRequest[]) => alive && Array.isArray(list) && setQueue(list))
      .catch(() => {});
    const off = access()?.onApproval?.((request: AccessApprovalRequest) => {
      setQueue((current) => (current.some((item) => item.id === request.id) ? current : [...current, request]));
    });
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  const current = queue[0];
  if (!current) return null;

  const answer = async (decision: "once" | "always" | "deny") => {
    setBusy(true);
    try {
      await access()?.respondApproval?.({ id: current.id, decision });
    } finally {
      setBusy(false);
      setQueue((list) => list.filter((item) => item.id !== current.id));
    }
  };

  return (
    <div className="ui-dialog-overlay cb-dialog-overlay ob-approval-overlay">
      <section role="alertdialog" aria-modal="true" aria-labelledby="access-approval-title" aria-describedby="access-approval-body" className="ui-dialog-content ui-confirm-dialog ob-approval">
        <header className="ob-approval-head">
          <AgentAvatar seed={current.paneId} size={36} />
          <div>
            <h2 id="access-approval-title" className="ob-empty-title">
              {t(current.tunnel ? "access.approval.titleTunnel" : "access.approval.title", { agent: current.agentName })}
            </h2>
            <p id="access-approval-body" className="ob-detail-meta">
              {t("access.approval.body")}
            </p>
          </div>
        </header>
        <p className="ob-approval-target">
          <KeyRound aria-hidden="true" />
          <span>
            <strong>{current.hostLabel}</strong> <code>{current.target}</code>
          </span>
        </p>
        {queue.length > 1 && <p className="ob-detail-meta">{t("access.approval.more", { count: queue.length - 1 })}</p>}
        <footer className="ui-confirm-dialog-actions ob-approval-actions">
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-default" disabled={busy} onClick={() => void answer("deny")}>
            {t("access.approval.deny")}
          </button>
          <button type="button" className="ui-button ui-button-variant-outline ui-button-size-default" disabled={busy} onClick={() => void answer("always")}>
            {t("access.approval.always")}
          </button>
          <button type="button" className="ui-button ui-button-variant-default ui-button-size-default" autoFocus disabled={busy} onClick={() => void answer("once")}>
            {t("access.approval.once")}
          </button>
        </footer>
      </section>
    </div>
  );
}
