/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Lista "Encontrados neste computador" no padrão de DetectedProviders /
   ProviderSettingsPage do OpenBot: o que está instalado já aparece, sem
   precisar escolher nada antes. */
import React from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "../ui/ob";
import { useT } from "../../i18n";
import { LoginIndicator } from "../cli-login/LoginIndicator";
import { ProviderLogo } from "../cli-login/ProviderLogo";
import { LoginDialog } from "../cli-login/LoginDialog";
import { useCliLogin } from "../cli-login/use-cli-login";
import { useCustomAcpAgents } from "../agents/use-custom-acp";

type Harness = {
  id: string;
  label: string;
  found: boolean;
  version?: string;
  path?: string;
  verified: boolean;
  loginCommand?: string | null;
};

function shortVersion(version?: string): string | undefined {
  const match = version?.match(/\d+\.\d+(\.\d+)?/);
  return match?.[0] ?? version;
}

/** CLIs de agente detectados, com versão e estado. Atualiza ao abrir e ao voltar à janela. */
export function DetectedClis() {
  const [entries, setEntries] = React.useState<Harness[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const running = React.useRef(false);
  const t = useT();
  const login = useCliLogin();
  const hasCustomKiro = useCustomAcpAgents().some((entry) => entry.kind === "kiro");
  const [loggingIn, setLoggingIn] = React.useState<string | null>(null);

  const refresh = React.useCallback(async (redetect: boolean) => {
    if (running.current) return;
    running.current = true;
    setLoading(true);
    setError(null);
    try {
      const cli = window.codeBrainApp?.cli;
      if (!cli?.registry) throw new Error(t("settings.detected.unavailable"));
      if (redetect) await cli.redetect?.();
      void login.refresh();
      const registry = await cli.registry();
      setEntries(Array.isArray(registry) ? (registry as Harness[]) : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      running.current = false;
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void refresh(false);
    const onFocus = () => void refresh(true);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  const found = entries.filter((entry) => entry.found && !(hasCustomKiro && entry.id === "kiro"));
  const missing = entries.filter((entry) => !entry.found && entry.verified);

  return (
    <section className="ui-settings-section cb-detected-clis" aria-labelledby="detected-clis-title" aria-busy={loading}>
      <div className="ui-settings-section-header">
        <div className="ui-settings-section-copy">
          <h3 id="detected-clis-title" className="ui-heading ui-settings-section-heading">{t("settings.detected.title")}</h3>
          <p className="ui-text ui-settings-section-description" data-variant="caption" role="status">
            {loading
              ? t("settings.detected.loading")
              : error
                ? t("settings.detected.failed")
                : found.length
                  ? t(found.length === 1 ? "settings.detected.count.one" : "settings.detected.count.other", { count: found.length })
                  : t("settings.detected.none")}
          </p>
        </div>
        <div className="ui-settings-section-actions">
          <Button variant="ghost" size="sm" onClick={() => void refresh(true)} disabled={loading} aria-label={t("settings.detected.refreshLabel")}>
            <RefreshCw aria-hidden="true" width="14" height="14" className={loading ? "animate-spin" : undefined} />
            {t("settings.detected.refresh")}
          </Button>
        </div>
      </div>
      {error && (
        <p className="cb-settings-note" role="alert">
          {error}
        </p>
      )}
      {found.length > 0 && (
        <div className="ui-item-group settings-modal-card" data-surface="default">
          {found.map((entry) => {
            const status = login.statusFor(entry.id);
            return (
            <div key={entry.id} className="ui-item settings-modal-row" data-size="default">
              <div className="ui-item-media">
                <span className="cb-ob-mark cb-provider-mark"><ProviderLogo agent={entry.id} /></span>
              </div>
              <div className="ui-item-content">
                <strong className="ui-item-title">{entry.label}</strong>
                <span className="ui-item-description" title={entry.path}>
                  {[shortVersion(entry.version) ? t("settings.detected.version", { version: shortVersion(entry.version) ?? "" }) : null, entry.verified ? null : t("settings.detected.experimental")].filter(Boolean).join(" · ") || t("settings.detected.installed")}
                </span>
                {status?.state === "signed-in" && (
                  <span className="ui-item-description">{t(`cliLogin.status.signedInVia.${status.via ?? "file"}`, { name: entry.label })}</span>
                )}
                {status?.state === "signed-out" && (
                  <span className="ui-item-description">{t("cliLogin.status.signedOutHint", { name: entry.label })}</span>
                )}
                {(!status || status.state === "unknown") && (
                  <span className="ui-item-description">{t("settings.detected.uncheckedHint", { name: entry.label })}</span>
                )}
              </div>
              <div className="ui-item-actions">
                {status?.state === "signed-out" ? (
                  <Button variant="outline" size="sm" aria-label={t("cliLogin.signInLabel", { name: entry.label })} onClick={() => setLoggingIn(entry.id)}>
                    {t("cliLogin.signIn")}
                  </Button>
                ) : status && status.state !== "unknown" ? (
                  <LoginIndicator status={status} />
                ) : (
                  <span className="cb-ob-tag" data-tone={entry.verified ? undefined : "warning"} title={t("settings.detected.loginLater")}>{entry.verified ? t("settings.detected.unchecked") : t("settings.detected.experimental")}</span>
                )}
              </div>
            </div>
            );
          })}
        </div>
      )}
      {missing.length > 0 && !loading && (
        <p className="cb-settings-note">
          {t("settings.detected.others", { names: missing.map((entry) => entry.label).join(", ") })}
        </p>
      )}
      {loggingIn && <LoginDialog agent={loggingIn} open onClose={() => setLoggingIn(null)} />}
    </section>
  );
}
