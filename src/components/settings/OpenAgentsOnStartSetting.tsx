import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { Switch } from "../ui/ob";

/** Abrir ou não os agentes salvos junto com o Codebrain. Vale a partir da próxima abertura. */
export function OpenAgentsOnStartSetting() {
  const t = useT();
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    window.codeBrainApp.appConfig.get().then((config) => {
      if (mounted) setEnabled(config.openAgentsOnStart !== false);
    }).catch(() => { if (mounted) setError(t("settings.command.readFailed")); })
      .finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [t]);
  async function change(value: boolean) {
    setBusy(true); setError("");
    try {
      await window.codeBrainApp.appConfig.set({ openAgentsOnStart: value });
      setEnabled(value);
    } catch { setError(t("settings.command.saveFailed")); }
    finally { setBusy(false); }
  }
  return (
    <>
      <div className="ui-item settings-modal-row" data-size="default">
        <div className="ui-item-content">
          <strong className="ui-item-title">{t("settings.openAgents.title")}</strong>
          <span className="ui-item-description">{t("settings.openAgents.description")}</span>
        </div>
        <div className="ui-item-actions">
          <Switch aria-label={t("settings.openAgents.title")} aria-checked={enabled} checked={enabled} disabled={busy} onCheckedChange={(value) => void change(value)} />
        </div>
      </div>
      {error ? <p role="alert" className="cb-settings-note cb-login-error">{error}</p> : null}
    </>
  );
}
