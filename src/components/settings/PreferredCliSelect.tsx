/* Configurações › Agentes › CLI padrão.
   Lista todos os CLIs do registro do app (Claude, Codex, Gemini, Kiro, Copilot,
   Antigravity, OpenClaude…), instalados ou não, e os providers próprios, com logo
   e estado de login. Mesma fonte do ProviderModelPicker: o registro (`cli.registry`)
   e o providers-store; o login vem de useCliLogin.

   Gravação: `codebrain.preferredAgent` continua guardando só o CLI (todo o app lê
   esse valor como host). Um provider próprio grava também
   `codebrain.preferredProvider` com o id dele, e o CLI que o roda. */
import React from "react";
import { SlidersHorizontal } from "lucide-react";
import { useT } from "../../i18n";
import { Select, type SelectOption } from "../ui/ob";
import { ProviderLogo } from "../cli-login/ProviderLogo";
import { LoginIndicator } from "../cli-login/LoginIndicator";
import { useCliLogin } from "../cli-login/use-cli-login";
import { useCustomAcpAgents } from "../agents/use-custom-acp";
import { normalizeRegistry, type CliEntry } from "../central/cli-registry";
import type { CliLoginStatus } from "../../types/chat";

export const PREFERRED_AGENT_KEY = "codebrain.preferredAgent";
export const PREFERRED_PROVIDER_KEY = "codebrain.preferredProvider";

export interface PreferredProvider {
  id: string;
  label?: string;
  host?: string;
  type?: string;
}

export interface PreferredChoice {
  /** "" = automático; "cli:<id>"; "provider:<id>". */
  value: string;
  kind: "auto" | "cli" | "provider";
  id: string;
  label: string;
  /** CLI que roda a escolha. */
  host: string | null;
  installed: boolean;
}

const CUSTOM_TYPES = new Set(["openai-compat", "anthropic-compat"]);

/** Providers criados pelo usuário (endpoint compatível com OpenAI ou Anthropic). */
export function isCustomProvider(provider: PreferredProvider): boolean {
  return Boolean(provider?.id) && CUSTOM_TYPES.has(provider.type ?? "");
}

/** Lista pura: CLIs instalados primeiro, depois os não instalados, depois providers próprios. */
export function preferredChoices(registry: readonly CliEntry[], providers: readonly PreferredProvider[]): PreferredChoice[] {
  const clis = registry
    .map((entry): PreferredChoice => ({ value: `cli:${entry.id}`, kind: "cli", id: entry.id, label: entry.label || entry.id, host: entry.id, installed: entry.found }))
    .sort((a, b) => Number(b.installed) - Number(a.installed));
  const found = new Map(registry.map((entry) => [entry.id, entry.found]));
  const custom = providers.filter(isCustomProvider).map((provider): PreferredChoice => ({
    value: `provider:${provider.id}`, kind: "provider", id: provider.id, label: provider.label || provider.id,
    host: provider.host ?? null,
    // Um provider próprio só funciona se o CLI que o roda estiver instalado.
    installed: provider.host ? found.get(provider.host) !== false : true,
  }));
  return [...clis, ...custom];
}

/** Valor atual do seletor a partir do que está salvo. */
export function currentPreferredValue(agent: string | null, providerId: string | null, choices: readonly PreferredChoice[]): string {
  if (providerId && choices.some((choice) => choice.value === `provider:${providerId}`)) return `provider:${providerId}`;
  return agent ? `cli:${agent}` : "";
}

/** O que gravar para um valor escolhido. */
export function preferenceFor(value: string, choices: readonly PreferredChoice[]): { agent: string | null; providerId: string | null } {
  const choice = choices.find((item) => item.value === value);
  if (!choice) return { agent: null, providerId: null };
  return choice.kind === "provider" ? { agent: choice.host, providerId: choice.id } : { agent: choice.id, providerId: null };
}

function ChoiceLabel({ choice, status, typeLabel }: { choice: PreferredChoice; status: CliLoginStatus | undefined; typeLabel?: string }) {
  return (
    <span className="cb-preferred-option">
      {choice.kind === "provider"
        ? <SlidersHorizontal className="cb-preferred-logo" aria-hidden="true" />
        : <ProviderLogo agent={choice.id} className="cb-preferred-logo" />}
      <span className="cb-preferred-name">{choice.label}</span>
      {typeLabel && <span className="cb-preferred-meta">{typeLabel}</span>}
      {choice.installed && <LoginIndicator status={status} />}
    </span>
  );
}

export function PreferredCliSelect({
  providers,
  agent,
  providerId,
  onChange,
}: {
  providers: readonly PreferredProvider[];
  agent: string | null;
  providerId: string | null;
  onChange: (next: { agent: string | null; providerId: string | null }) => void;
}) {
  const t = useT();
  const { statusFor } = useCliLogin();
  const [registry, setRegistry] = React.useState<CliEntry[]>([]);
  const customAgents = useCustomAcpAgents();

  React.useEffect(() => {
    let alive = true;
    void Promise.resolve(window.codeBrainApp?.cli?.registry?.())
      .then((raw) => { if (alive) setRegistry(normalizeRegistry(raw) ?? []); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const choices = React.useMemo(() => {
    const hasCustomKiro = customAgents.some((entry) => entry.kind === "kiro");
    return [
      ...preferredChoices(registry, providers).filter((choice) => !hasCustomKiro || choice.host !== "kiro"),
      ...customAgents.map((agent): PreferredChoice => ({ value: `cli:${agent.id}`, kind: "cli", id: agent.id, label: agent.name, host: agent.id, installed: true })),
    ];
  }, [registry, providers, customAgents]);
  const options: SelectOption<string>[] = [
    { value: "", label: t("settings.preferred.auto"), textValue: t("settings.preferred.auto") },
    ...choices.map((choice) => ({
      value: choice.value,
      textValue: choice.label,
      disabled: !choice.installed,
      reason: choice.installed ? undefined : choice.kind === "provider"
        ? t("settings.preferred.providerHostMissing", { cli: registry.find((entry) => entry.id === choice.host)?.label ?? choice.host ?? "" })
        : t("settings.cli.missing"),
      label: (
        <ChoiceLabel
          choice={choice}
          status={statusFor(choice.host ?? undefined)}
          typeLabel={choice.kind === "provider" ? t("settings.preferred.customProvider") : undefined}
        />
      ),
    })),
  ];
  // Um valor salvo que sumiu do registro (CLI removido) continua visível.
  const value = currentPreferredValue(agent, providerId, choices);
  if (value && !options.some((option) => option.value === value)) {
    const id = value.replace(/^(cli|provider):/, "");
    options.push({ value, label: id, textValue: id, disabled: true, reason: t("settings.cli.missing") });
  }

  return (
    <Select
      aria-label={t("settings.preferred.label")}
      className="w-full"
      value={value}
      options={options}
      onChange={(picked) => onChange(preferenceFor(picked, choices))}
    />
  );
}

/** Grava a preferência onde o app lê: localStorage, evento e appConfig. */
export function savePreferred(next: { agent: string | null; providerId: string | null }): void {
  try {
    if (next.agent) localStorage.setItem(PREFERRED_AGENT_KEY, next.agent);
    else localStorage.removeItem(PREFERRED_AGENT_KEY);
    if (next.providerId) localStorage.setItem(PREFERRED_PROVIDER_KEY, next.providerId);
    else localStorage.removeItem(PREFERRED_PROVIDER_KEY);
  } catch { /* armazenamento indisponível */ }
  window.dispatchEvent(new CustomEvent("preferred-agent-changed", { detail: { preferredAgent: next.agent, preferredProvider: next.providerId } }));
  const appConfig = (window as unknown as { codeBrainApp?: { appConfig?: { get?: () => Promise<Record<string, unknown>>; set?: (cfg: Record<string, unknown>) => unknown } } }).codeBrainApp?.appConfig;
  appConfig?.get?.().then((cfg) => {
    appConfig.set?.({ ...cfg, preferredAgent: next.agent ?? undefined, preferredProvider: next.providerId ?? undefined });
  }).catch(() => {});
}
