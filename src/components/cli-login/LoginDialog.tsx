/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Login de um CLI pelas Configurações (C4.2): o diálogo do ProviderCodeLoginDialog
   do OpenBot, com o LoginCard dentro, ligado a um terminal privado do Codebrain. */
import React from "react";
import { CheckCircle2 } from "lucide-react";
import { useT } from "../../i18n";
import type { CliLoginSession } from "../../types/chat";
import { Button, Dialog, Spinner } from "../ui/ob";
import { LoginCard, cliDisplayName } from "./LoginCard";
import { refreshCliLogin } from "./use-cli-login";
import "./cli-login.css";

export interface LoginDialogProps {
  agent: string;
  displayName?: string;
  open: boolean;
  onClose: () => void;
}

export function LoginDialog({ agent, displayName, open, onClose }: LoginDialogProps) {
  const t = useT();
  const name = displayName ?? cliDisplayName(agent);
  const [session, setSession] = React.useState<CliLoginSession | null>(null);
  const [starting, setStarting] = React.useState(false);
  const sessionId = React.useRef<string | null>(null);
  const earlySession = React.useRef<CliLoginSession | null>(null);

  const start = React.useCallback(async () => {
    const chat = window.codeBrainApp?.chat;
    if (!chat?.startLogin) return;
    setStarting(true);
    try {
      const next = await chat.startLogin({ agent });
      sessionId.current = next.id;
      setSession(earlySession.current?.id === next.id ? earlySession.current : next);
      earlySession.current = null;
    } finally {
      setStarting(false);
    }
  }, [agent]);

  React.useEffect(() => {
    if (!open) return;
    const off = window.codeBrainApp?.chat?.onLoginSession?.((next) => {
      if (!sessionId.current) { if (next.agent === agent) earlySession.current = next; return; }
      if (next.id !== sessionId.current) return;
      setSession(next);
      if (next.status !== "running") void refreshCliLogin();
    });
    void start();
    return () => {
      off?.();
      const id = sessionId.current;
      sessionId.current = null;
      earlySession.current = null;
      setSession(null);
      if (id) void window.codeBrainApp?.chat?.stopLogin?.({ id });
    };
  }, [agent, open, start]);

  React.useEffect(() => {
    if (!open || session?.status !== "done") return;
    void refreshCliLogin();
    onClose();
  }, [open, onClose, session?.status]);

  const close = () => onClose();
  return (
    <Dialog open={open} onClose={close} label={t("cliLogin.title", { name })} surface="unstyled" className="cb-login-dialog">
      {session?.status === "done" ? (
        <section className="provider-code-login-dialog cb-login-card" role="status">
          <header className="provider-code-login-header">
            <h3 className="provider-code-login-title cb-login-done"><CheckCircle2 aria-hidden="true" /> {t("cliLogin.done.title", { name })}</h3>
            <p className="provider-code-login-description">{t("cliLogin.done.description", { name })}</p>
          </header>
          <div className="provider-code-login-body">
            <div className="provider-use-app-actions cb-login-actions">
              <Button onClick={close}>{t("cliLogin.done.close")}</Button>
            </div>
          </div>
        </section>
      ) : session?.status === "failed" || session?.status === "cancelled" ? (
        <section className="provider-code-login-dialog cb-login-card">
          <header className="provider-code-login-header">
            <h3 className="provider-code-login-title">{t("cliLogin.title", { name })}</h3>
            <p className="cb-login-error" role="alert">{session.error ?? t("cliLogin.failed")}</p>
          </header>
          <div className="provider-code-login-body">
            <div className="provider-use-app-actions cb-login-actions">
              <Button variant="ghost" onClick={close}>{t("cliLogin.done.close")}</Button>
              <Button onClick={() => void start()} disabled={starting}>{t("cliLogin.retry")}</Button>
            </div>
          </div>
        </section>
      ) : session?.login ? (
        <LoginCard
          key={session.id}
          login={session.login}
          onRetry={() => {
            if (starting) return;
            void window.codeBrainApp.chat.stopLogin({ id: session.id }).then(() => start());
          }}
          runAction={(action) => window.codeBrainApp.chat.loginSessionAction({ id: session.id, action })}
        />
      ) : (
        <section className="provider-code-login-dialog cb-login-card">
          <header className="provider-code-login-header">
            <h3 className="provider-code-login-title">{t("cliLogin.title", { name })}</h3>
          </header>
          <div className="provider-code-login-pending" role="status">
            <Spinner size="sm" />
            <span>{t("cliLogin.starting", { name })}</span>
          </div>
        </section>
      )}
    </Dialog>
  );
}
