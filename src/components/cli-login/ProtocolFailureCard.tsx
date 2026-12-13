/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* C1.6: o CLI tem protocolo (ACP, app-server, stream-json), mas ele não abriu.
   O chat não fala com o TUI: mostra o motivo e "Tentar de novo",
   com as classes provider-code-login-* do OpenBot. */
import React from "react";
import { RotateCw } from "lucide-react";
import { useT } from "../../i18n";
import type { ChatProtocolFailure } from "../../types/chat";
import { Button } from "../ui/ob";
import { cliDisplayName } from "./LoginCard";
import "./cli-login.css";

export interface ProtocolFailureCardProps {
  paneId: string;
  failure: ChatProtocolFailure;
  /** Para testes; por padrão usa window.codeBrainApp.chat.retryProtocol. */
  retry?: () => Promise<{ ok: boolean; error?: string }>;
}

export function ProtocolFailureCard({ paneId, failure, retry }: ProtocolFailureCardProps) {
  const t = useT();
  const name = cliDisplayName(failure.agent);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const titleId = React.useId();

  const tryAgain = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = retry ?? (() => window.codeBrainApp.chat.retryProtocol({ paneId }));
      const result = await run();
      if (!result.ok) setError(result.error || t("protocolFailure.retryFailed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("protocolFailure.retryFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="provider-code-login-dialog cb-login-card" aria-labelledby={titleId} data-kind="protocol-failure">
      <header className="provider-code-login-header">
        <h3 id={titleId} className="provider-code-login-title">{t("protocolFailure.title", { name })}</h3>
        <p className="provider-code-login-description">{t("protocolFailure.reason", { reason: failure.reason })}</p>
      </header>
      <div className="provider-code-login-body">
        <p className="provider-code-login-description">{t("protocolFailure.noTui", { name })}</p>
        {error && <p className="cb-login-error" role="alert">{error}</p>}
        <div className="provider-use-app-actions cb-login-actions">
          <Button disabled={busy} onClick={() => void tryAgain()}>
            <RotateCw aria-hidden="true" />
            {t("protocolFailure.retry")}
          </Button>
        </div>
      </div>
    </section>
  );
}
