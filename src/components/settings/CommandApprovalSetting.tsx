import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { Switch } from "../ui/ob";

/** Linha `.ui-item` das Configurações, no padrão do SettingsModal do OpenBot. */
export function CommandApprovalSetting() {
  const t = useT();
  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    window.codeBrainApp.appConfig.get().then(config => {
      if (mounted) setAlways(config.agentCommandApproval === undefined || config.agentCommandApproval === "always");
    }).catch(() => { if (mounted) setError(t("settings.command.readFailed")); })
      .finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [t]);
  async function change(value: boolean) {
    setBusy(true); setError("");
    try {
      await window.codeBrainApp.appConfig.set({ agentCommandApproval: value ? "always" : "ask" });
      setAlways(value);
    } catch { setError(t("settings.command.saveFailed")); }
    finally { setBusy(false); }
  }
  return (
    <>
      <div className="ui-item settings-modal-row" data-size="default">
        <div className="ui-item-content">
          <strong className="ui-item-title">{t("settings.command.title")}</strong>
          <span className="ui-item-description">{t("settings.command.description")}</span>
        </div>
        <div className="ui-item-actions">
          <Switch aria-label={t("settings.command.title")} aria-checked={always} checked={always} disabled={busy} onCheckedChange={(value) => void change(value)} />
        </div>
      </div>
      {error ? <p role="alert" className="cb-settings-note cb-login-error">{error}</p> : null}
    </>
  );
}
