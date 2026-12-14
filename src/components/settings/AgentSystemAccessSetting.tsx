import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { Switch } from "../ui/ob";

export function AgentSystemAccessSetting() {
  const t = useT();
  const [enabled, setEnabled] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"readFailed" | "saveFailed">();

  useEffect(() => {
    let mounted = true;
    window.codeBrainApp.appConfig.get().then(config => {
      if (mounted) setEnabled(config.agentFullSystemAccess !== false);
    }).catch(() => {
      if (mounted) setError("readFailed");
    });
    return () => { mounted = false; };
  }, []);

  async function save(value: boolean) {
    setSaving(true);
    setError(undefined);
    try {
      await window.codeBrainApp.appConfig.set({ agentFullSystemAccess: value });
      setEnabled(value);
    } catch {
      setError("saveFailed");
    } finally {
      setSaving(false);
    }
  }

  const title = t("settings.agentSystemAccess.title");
  return (
    <>
      <div className="ui-item settings-modal-row" data-size="default">
        <div className="ui-item-content">
          <strong className="ui-item-title">{title}</strong>
          <span className="ui-item-description">{t("settings.agentSystemAccess.description")}</span>
        </div>
        <div className="ui-item-actions">
          <Switch aria-label={title} checked={enabled ?? false} disabled={enabled === undefined || saving} onCheckedChange={value => void save(value)} />
        </div>
      </div>
      {error && <p role="alert" className="cb-settings-note cb-login-error">{t(`settings.agentSystemAccess.${error}`)}</p>}
    </>
  );
}
