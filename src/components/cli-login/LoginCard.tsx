/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Cartão de login no chat, com a marcação e as classes de
   packages/ui/src/components/ProviderCodeLoginDialog.tsx (provider-code-login-*),
   em React e dentro da conversa em vez de um diálogo. Contrato C4. */
import React from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import { useT } from "../../i18n";
import type { ChatLoginAction, ChatLoginRequired } from "../../types/chat";
import { Button, Field, Input, Spinner } from "../ui/ob";
import "./cli-login.css";

const CLI_NAMES: Record<string, string> = {
  claude: "Claude Code", openclaude: "OpenClaude", codex: "Codex", gemini: "Gemini CLI", "gemini-cli": "Gemini CLI",
  kimi: "Kimi Code", copilot: "GitHub Copilot", kiro: "Kiro CLI", cursor: "Cursor CLI", antigravity: "Antigravity",
};

export function cliDisplayName(agent: string | undefined): string {
  return (agent && CLI_NAMES[agent]) || agent || "CLI";
}

/** Traduz as opções conhecidas do menu do CLI; o resto fica como o CLI escreveu. */
export function loginOptionKey(option: string): string | null {
  if (/sign in with (your|my) account/i.test(option)) return "cliLogin.option.account";
  if (/subscription/i.test(option)) return "cliLogin.option.subscription";
  if (/console account|api usage billing/i.test(option)) return "cliLogin.option.console";
  if (/3rd-party|third-party|bedrock|foundry/i.test(option)) return "cliLogin.option.thirdParty";
  if (/vertex/i.test(option)) return "cliLogin.option.vertex";
  if (/chatgpt/i.test(option)) return "cliLogin.option.chatgpt";
  if (/api key/i.test(option)) return "cliLogin.option.apiKey";
  if (/google/i.test(option)) return "cliLogin.option.google";
  if (/^\s*yes\b/i.test(option)) return "cliPrompt.option.yes";
  if (/^\s*no\b/i.test(option)) return "cliPrompt.option.no";
  return null;
}

function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname.length > 1 ? parsed.pathname : ""}`;
  } catch {
    return url;
  }
}

export interface LoginCardProps {
  login: ChatLoginRequired;
  /** Abre o painel Terminal do agente. */
  /** "Tentar de novo" quando o login não mostra link; sem ele, volta ao início (cancel). */
  onRetry?: () => void;
  /** Tempo sem link nem progresso até trocar o spinner por ações, em ms. */
  stallMs?: number;
  /** Para testes; por padrão usa window.codeBrainApp.chat.loginAction. */
  runAction?: (action: ChatLoginAction) => Promise<{ ok: boolean; error?: string; restartRequired?: boolean }>;
}

/** Login sem link nem código depois deste tempo: o spinner vira mensagem e ações. */
export const LOGIN_STALL_MS = 10_000;

export function LoginCard({ login, runAction, onRetry, stallMs = LOGIN_STALL_MS }: LoginCardProps) {
  const t = useT();
  const name = cliDisplayName(login.agent);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [showKey, setShowKey] = React.useState(false);
  const [apiKey, setApiKey] = React.useState("");
  const [notice, setNotice] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const titleId = React.useId();

  const act = async (action: ChatLoginAction) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = runAction ?? ((value: ChatLoginAction) => window.codeBrainApp.chat.loginAction({ paneId: login.paneId, action: value }));
      const result = await run(action);
      if (!result.ok) setError(result.error || t("cliLogin.failed"));
      else if (action.kind === "submitCode") setCode("");
      else if (action.kind === "saveApiKey") {
        setApiKey("");
        setShowKey(false);
        if (result.restartRequired) setNotice(t("cliLogin.apiKey.saved"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("cliLogin.failed"));
    } finally {
      setBusy(false);
    }
  };

  const options = login.reason === "in-progress" ? [] : login.options ?? [];
  const copyLink = () => {
    if (login.url) void navigator.clipboard?.writeText(login.url).then(() => setLinkCopied(true)).catch(() => {});
  };
  const waitingBrowser = login.reason === "in-progress" && !login.needsCode && !login.userCode;
  // Nunca esperar sem saída: sem link em stallMs, mostra o que fazer.
  const [stalled, setStalled] = React.useState(false);
  const [linkCopied, setLinkCopied] = React.useState(false);
  const waitingWithoutLink = waitingBrowser && !login.url;
  React.useEffect(() => {
    setStalled(false);
    if (!waitingWithoutLink) return;
    const timer = setTimeout(() => setStalled(true), stallMs);
    return () => clearTimeout(timer);
  }, [waitingWithoutLink, login.detectedAt, stallMs]);

  return (
    <section className="provider-code-login-dialog cb-login-card" aria-labelledby={titleId} data-reason={login.reason}>
      <header className="provider-code-login-header">
        <h3 id={titleId} className="provider-code-login-title">{t("cliLogin.title", { name })}</h3>
        <p className="provider-code-login-description">{t(`cliLogin.description.${login.reason}`, { name })}</p>
      </header>

      <div className="provider-code-login-body">
        {options.length > 0 && (
          <div className="cb-login-options" role="group" aria-label={t("cliLogin.options.label")}>
            {options.map((option, index) => {
              const key = loginOptionKey(option);
              return (
                <Button key={option} variant="outline" className="cb-login-option" disabled={busy} onClick={() => void act({ kind: "chooseOption", index })}>
                  {key ? t(key) : option}
                </Button>
              );
            })}
          </div>
        )}

        {login.userCode && (
          <div className="provider-code-login-code" role="status">
            <ol className="provider-code-login-steps">
              {login.url && (
                <li>
                  <span>{t("cliLogin.open")}</span>{" "}
                  <Button variant="link" className="provider-code-login-url" onClick={() => void act({ kind: "openUrl" })}>
                    {shortUrl(login.url)}
                    <ExternalLink aria-hidden="true" />
                  </Button>
                </li>
              )}
              <li><span>{t("cliLogin.enterCode")}</span></li>
            </ol>
            <div className="provider-code-login-value">
              <output className="provider-code-login-digits" aria-label={t("cliLogin.codeLabel", { code: login.userCode })}>{login.userCode}</output>
              <Button
                variant="outline"
                size="sm"
                className="provider-code-login-copy"
                onClick={() => {
                  void navigator.clipboard?.writeText(login.userCode ?? "").then(() => setCopied(true)).catch(() => {});
                }}
              >
                {copied ? t("cliLogin.copied") : t("cliLogin.copyCode")}
              </Button>
            </div>
          </div>
        )}

        {!login.userCode && login.needsCode && (
          <div className="provider-code-login-code">
            <ol className="provider-code-login-steps">
              {login.url && (
                <li>
                  <span>{t("cliLogin.open")}</span>{" "}
                  <Button variant="link" className="provider-code-login-url" onClick={() => void act({ kind: "openUrl" })}>
                    {shortUrl(login.url)}
                    <ExternalLink aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={copyLink}>
                    {linkCopied ? t("cliLogin.copied") : t("cliLogin.copyLink")}
                  </Button>
                </li>
              )}
              <li><span>{t("cliLogin.pasteStep", { name })}</span></li>
            </ol>
            <form
              className="provider-code-login-paste"
              onSubmit={(event) => {
                event.preventDefault();
                if (code.trim()) void act({ kind: "submitCode", code });
              }}
            >
              <Field label={t("cliLogin.pasteLabel")}>
                <Input value={code} autoComplete="off" spellCheck={false} disabled={busy} onValueChange={setCode} />
              </Field>
              <Button type="submit" disabled={!code.trim() || busy}>{t("cliLogin.pasteSubmit")}</Button>
            </form>
          </div>
        )}

        {waitingBrowser && !stalled && (
          <div className="provider-code-login-pending" role="status">
            <Spinner size="sm" />
            <span>{t(login.url ? "cliLogin.waiting" : "cliLogin.preparing")}</span>
            {login.url && (
              <div className="cb-login-link-actions">
                <Button variant="outline" size="sm" onClick={() => void act({ kind: "openUrl" })}>
                  {t("cliLogin.openInBrowser")}
                  <ExternalLink aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={copyLink}
                >
                  {linkCopied ? t("cliLogin.copied") : t("cliLogin.copyLink")}
                </Button>
              </div>
            )}
          </div>
        )}

        {waitingBrowser && stalled && (
          <div className="cb-login-stalled" role="alert">
            <p>{t("cliLogin.stalled", { name })}</p>
            <div className="cb-login-link-actions">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => (onRetry ? onRetry() : void act({ kind: "cancel" }))}>
                {t("cliLogin.retry")}
              </Button>
              {login.acceptsApiKey && !showKey && (
                <Button variant="ghost" size="sm" onClick={() => setShowKey(true)}>
                  <KeyRound aria-hidden="true" />
                  {t("cliLogin.apiKey.toggle")}
                </Button>
              )}
            </div>
          </div>
        )}

        {login.acceptsApiKey && (login.reason !== "in-progress" || (stalled && showKey)) && (
          showKey ? (
            <form
              className="provider-code-login-paste"
              onSubmit={(event) => {
                event.preventDefault();
                if (apiKey.trim()) void act({ kind: "saveApiKey", apiKey });
              }}
            >
              <Field label={t("cliLogin.apiKey.label")} description={t("cliLogin.apiKey.hint")}>
                <Input type="password" value={apiKey} autoComplete="off" spellCheck={false} disabled={busy} onValueChange={setApiKey} />
              </Field>
              <Button type="submit" disabled={!apiKey.trim() || busy}>{t("cliLogin.apiKey.save")}</Button>
            </form>
          ) : (
            <Button variant="ghost" size="sm" className="cb-login-secondary" onClick={() => setShowKey(true)}>
              <KeyRound aria-hidden="true" />
              {t("cliLogin.apiKey.toggle")}
            </Button>
          )
        )}

        {notice && <p className="provider-code-login-expiry" role="status">{notice}</p>}
        {error && <p className="cb-login-error" role="alert">{error}</p>}

        <div className="provider-use-app-actions cb-login-actions">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act({ kind: "cancel" })}>
            {t("cliLogin.cancel")}
          </Button>
        </div>
      </div>
    </section>
  );
}
