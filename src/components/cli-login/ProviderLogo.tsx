/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/brand/src/ProviderLogo.tsx, em React. */
import React from "react";
import { type ProviderLogoVariant, providerLogoShape } from "./provider-logo-shape";

/** Logo do OpenBot para cada CLI do Codebrain. Gemini e Antigravity usam a marca Gemini. */
const CLI_LOGO: Record<string, ProviderLogoVariant> = {
  claude: "claude",
  openclaude: "claude",
  codex: "codex",
  gemini: "antigravity",
  "gemini-cli": "antigravity",
  antigravity: "antigravity",
  copilot: "copilot",
  cursor: "cursor",
  kimi: "kimi",
  opencode: "opencode",
  grok: "grok",
  hermes: "hermes",
  muse: "muse",
  openrouter: "openrouter",
  mistral: "mistral",
  deepseek: "deepseek",
};

export function cliLogoVariant(agent: string | undefined): ProviderLogoVariant {
  return (agent && CLI_LOGO[agent]) || "unknown";
}

export function ProviderLogo({ agent, className }: { agent: string | undefined; className?: string }) {
  const variant = cliLogoVariant(agent);
  const shape = providerLogoShape(variant);
  return (
    <svg className={className} viewBox={shape.viewBox} aria-hidden="true" data-provider={variant} fill="currentColor">
      {shape.paths.map((path, index) => (
        <path key={index} d={path.d} opacity={path.opacity} fillRule={path.evenOdd ? "evenodd" : undefined} />
      ))}
    </svg>
  );
}
