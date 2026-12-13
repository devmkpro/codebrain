import React from "react";
import { useT } from "../i18n";
import { CodebrainMark, CodebrainWordmark } from "../components/ui/AppLogo";
import "./startup-loading.css";

export function StartupLoading() {
  const t = useT();
  return (
    <div className="cb-startup" role="status" aria-label={t("common.loading")}>
      <div className="cb-startup-content">
        <div className="cb-startup-brand" aria-hidden="true">
          <span className="cb-startup-mark"><CodebrainMark size={48} /></span>
          <CodebrainWordmark className="cb-startup-wordmark" />
        </div>
        <div className="cb-startup-status">
          <span className="cb-startup-spinner" aria-hidden="true" />
          <span>{t("common.loading")}</span>
        </div>
      </div>
    </div>
  );
}
