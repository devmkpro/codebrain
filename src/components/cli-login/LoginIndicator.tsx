/** C4: selo de login para a sidebar, o seletor de modelo e Configurações › Providers. */
import React from "react";
import { useT } from "../../i18n";
import type { CliLoginStatus } from "../../types/chat";
import { cliDisplayName } from "./LoginCard";
import "./cli-login.css";

export interface LoginIndicatorProps {
  status: CliLoginStatus | undefined;
  /** "tag": selo com texto; "dot": ponto discreto, só quando falta login. */
  variant?: "tag" | "dot";
  className?: string;
}

/** Nada aparece quando o estado é desconhecido: o cartão no chat cobre esse caso. */
export function LoginIndicator({ status, variant = "tag", className }: LoginIndicatorProps) {
  const t = useT();
  if (!status || status.state === "unknown") return null;
  const name = cliDisplayName(status.agent);
  const signedIn = status.state === "signed-in";
  const label = signedIn
    ? t(`cliLogin.status.signedInVia.${status.via ?? "file"}`, { name })
    : t("cliLogin.indicator.signedOut", { name });
  if (variant === "dot") {
    if (signedIn) return null;
    return <span className={className ? `cb-login-dot ${className}` : "cb-login-dot"} role="img" aria-label={label} title={label} />;
  }
  return (
    <span className={className ? `cb-ob-tag cb-login-tag ${className}` : "cb-ob-tag cb-login-tag"} data-tone={signedIn ? "success" : "warning"} title={label}>
      {signedIn ? t("cliLogin.status.signedIn") : t("cliLogin.status.signedOut")}
    </span>
  );
}
