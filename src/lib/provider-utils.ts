export const DEFAULT_MIMO_ANTHROPIC_BASE_URL = "https://token-plan-sgp.xiaomimimo.com/anthropic";

export const MIMO_ANTHROPIC_ROUTES = [
  { label: "SGP", url: DEFAULT_MIMO_ANTHROPIC_BASE_URL },
  { label: "CN", url: "https://token-plan-cn.xiaomimimo.com/anthropic" },
  { label: "AMS", url: "https://token-plan-ams.xiaomimimo.com/anthropic" },
];

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function isValidHttpBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function resolveIntegrationBaseUrl(
  template: { id: string },
  integration: { type: string; baseUrl: string },
  customBaseUrl: string,
): string {
  const custom = normalizeBaseUrl(customBaseUrl);
  if (!custom) return integration.baseUrl;
  if (template.id === "mimo" && (integration.type === "anthropic-compat" || integration.type === "mimo-compat")) return custom;
  // 9Router: custom URL points at the user's own instance — self-host
  // (http://localhost:20128) or a remote deployment (VPS/Railway/tunnel).
  // Strip a trailing /v1 (users copy the OpenAI-endpoint form of the URL);
  // Claude CLI appends /v1/messages itself.
  if (template.id === "9router") return custom.replace(/\/v1$/, "");
  // Ollama (local or self-hosted): OPENAI_BASE_URL must include /v1 —
  // users often paste the bare origin (e.g. https://my-ollama.example.com).
  if (template.id === "ollama") return custom.endsWith("/v1") ? custom : `${custom}/v1`;
  return integration.baseUrl;
}

const CATALOG_TYPE = { anthropic: "anthropic-compat", gemini: "gemini-compat", openai: "openai-compat" } as const;

/** Consulta o catálogo pelo processo principal: a CSP da janela bloqueia APIs externas. Lança o erro da consulta. */
export async function fetchModelsFromEndpoint(
  baseUrl: string,
  token: string,
  kind: keyof typeof CATALOG_TYPE,
): Promise<string[]> {
  const result = await window.codeBrainApp?.providers?.listModels({ baseUrl, apiKey: token, type: CATALOG_TYPE[kind] });
  if (!result?.ok) throw new Error(result?.error ?? "catálogo de modelos indisponível");
  return result.models ?? [];
}

export const URL_REGEX = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[?::1\]?)(?::\d+)?(?:\/[^\s\x1b]*)?/gi;

export function extractLocalUrl(text: string): string | null {
  const matches = text.match(URL_REGEX);
  if (!matches || matches.length === 0) return null;
  return matches[matches.length - 1].replace(/[)\]>'"`,.;]+$/, "");
}
