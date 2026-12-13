/* Logo do serviço de cada acesso, no mesmo desenho do ProviderLogo
   (src/components/cli-login, portado do OpenBot): um SVG de cor única. */
import React from "react";
import { SERVICE_LOGO_PATHS } from "./service-logo-paths";

/** gh e glab usam as marcas do GitHub e do GitLab. */
const KIND_LOGO: Record<string, string> = {
  gh: "github",
  glab: "gitlab",
  gcloud: "gcloud",
  aws: "aws",
  docker: "docker",
  kubectl: "kubectl",
};

export function hasServiceLogo(kind: string): boolean {
  const key = KIND_LOGO[kind];
  return Boolean(key && SERVICE_LOGO_PATHS[key]);
}

export function ServiceLogo({ kind, className }: { kind: string; className?: string }) {
  const d = SERVICE_LOGO_PATHS[KIND_LOGO[kind] ?? ""];
  if (!d) return null;
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" data-service={KIND_LOGO[kind]} fill="currentColor">
      <path d={d} />
    </svg>
  );
}
