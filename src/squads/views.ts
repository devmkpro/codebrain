import { avatarProfile } from "../components/ui/ob/agent-avatar";
import { SQUAD_CATALOG } from "./catalog";
import { hasText, textApi, type TextApi } from "./i18n";
import type { SquadAgentDefinition, SquadAvatarFace, SquadDefinition, SquadModelTier, SquadView } from "./types";

/* ── Provider e modelo por perfil ─────────────────────────────────────────
   Mesma ideia do squad-presets.ts: o squad diz a intenção, e o resolvedor
   procura entre os providers que o usuário tem, em ordem de preferência,
   caindo para qualquer modelo que combine e, por fim, para o primeiro
   provider com modelo. Assim a instalação nunca abre vazia. */

export interface SquadProvider {
  id: string;
  label?: string;
  host?: string;
  type?: string;
  models?: string[];
}

interface TierPreference {
  providers: string[];
  models: string[];
  pattern: RegExp;
}

export const TIER_PREFERENCES: Record<SquadModelTier, TierPreference> = {
  plan: {
    providers: ["claude-oauth", "anthropic", "mimo-claude", "openclaude", "antigravity-cli", "antigravity"],
    models: ["claude-opus-5-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "gemini-4-carbon-high"],
    pattern: /(opus|carbon-high|argon-high)/i,
  },
  build: {
    providers: ["codex-oauth", "codex", "claude-oauth", "anthropic", "antigravity-cli", "antigravity"],
    models: ["gpt-5.6-terra", "gpt-5.6-sol", "gpt-5.6-luna", "claude-sonnet-5-5", "claude-sonnet-4-6"],
    pattern: /(^gpt-5\.6|sonnet|carbon)/i,
  },
  review: {
    providers: ["claude-oauth", "anthropic", "mimo-claude", "codex-oauth", "codex"],
    models: ["claude-opus-5-5", "claude-opus-4-8", "claude-sonnet-5-5", "claude-sonnet-4-6", "gpt-5.6-sol", "gpt-5.6-terra"],
    pattern: /(opus|sonnet|^gpt-5\.6)/i,
  },
};

export interface ModelChoice {
  providerId: string;
  model: string;
  /** true quando nenhum provider preferido do perfil estava disponível. */
  fallback: boolean;
}

export function usableProviders(providers: readonly SquadProvider[] | null | undefined): SquadProvider[] {
  return (providers ?? []).filter((provider) => (provider.models?.length ?? 0) > 0);
}

export function resolveTier(tier: SquadModelTier, providers: readonly SquadProvider[]): ModelChoice | null {
  const usable = usableProviders(providers);
  if (usable.length === 0) return null;
  const preference = TIER_PREFERENCES[tier];
  const preferred = preference.providers
    .map((id) => usable.find((provider) => provider.id === id))
    .find((provider): provider is SquadProvider => Boolean(provider));
  const provider =
    preferred ??
    usable.find((candidate) => candidate.models?.some((model) => preference.pattern.test(model))) ??
    usable[0]!;
  const models = provider.models ?? [];
  const model =
    preference.models.find((candidate) => models.includes(candidate)) ??
    models.find((candidate) => preference.pattern.test(candidate)) ??
    models[0] ??
    "";
  return { providerId: provider.id, model, fallback: !preferred };
}

/* ── Avatar ───────────────────────────────────────────────────────────────
   O app inteiro desenha o avatar só pela semente (sidebar, conversa). Para
   que o agente do squad tenha a mesma silhueta, expressão e cor em todo
   lugar, procuramos a semente que, pelo sorteio normal, já sai assim. */

const seedCache = new Map<string, string>();

export function squadAvatarSeed(base: string, face: SquadAvatarFace): string {
  const key = `${base}|${face.silhouette}|${face.expression}|${face.color}`;
  const cached = seedCache.get(key);
  if (cached) return cached;
  let best = `${base}:avatar:0`;
  let bestScore = -1;
  for (let index = 0; index < 60_000; index += 1) {
    const candidate = `${base}:avatar:${index}`;
    const profile = avatarProfile(candidate);
    const score =
      (profile.silhouette === face.silhouette ? 4 : 0) +
      (profile.expression === face.expression ? 2 : 0) +
      (profile.color.id === face.color ? 1 : 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
      if (score === 7) break;
    }
  }
  seedCache.set(key, best);
  return best;
}

/* ── Visões com texto ─────────────────────────────────────────────────── */

export function agentTextKey(squadId: string, agentId: string, field: string): string {
  return `squads.catalog.${squadId}.agents.${agentId}.${field}`;
}

export function squadTextKey(squadId: string, field: string): string {
  return `squads.catalog.${squadId}.${field}`;
}

export function viewOf(definition: SquadDefinition, text: TextApi): SquadView {
  return {
    id: definition.id,
    category: definition.category,
    name: text.t(squadTextKey(definition.id, "name")),
    tagline: text.t(squadTextKey(definition.id, "tagline")),
    description: text.t(squadTextKey(definition.id, "description")),
    agents: definition.agents.map((agent: SquadAgentDefinition) => ({
      ...agent,
      name: text.t(agentTextKey(definition.id, agent.id, "name")),
      title: text.t(agentTextKey(definition.id, agent.id, "title")),
      description: text.t(agentTextKey(definition.id, agent.id, "description")),
      instructions: text.t(agentTextKey(definition.id, agent.id, "instructions")),
      avatarSeed: squadAvatarSeed(`codebrain-squad:${definition.id}:${agent.id}`, agent.avatar),
    })),
  };
}

export function catalogViews(text: TextApi = textApi("pt-BR")): SquadView[] {
  return SQUAD_CATALOG.map((definition) => viewOf(definition, text));
}

/** Chaves que o catálogo precisa; usado pelo teste de paridade. */
export function requiredCatalogKeys(): string[] {
  return SQUAD_CATALOG.flatMap((squad) => [
    ...["name", "tagline", "description"].map((field) => squadTextKey(squad.id, field)),
    ...squad.agents.flatMap((agent) =>
      ["name", "title", "description", "instructions"].map((field) => agentTextKey(squad.id, agent.id, field)),
    ),
  ]);
}

export function missingCatalogKeys(locale: string): string[] {
  return requiredCatalogKeys().filter((key) => !hasText(key, locale));
}

export function leadOf(squad: Pick<SquadView, "agents">): SquadView["agents"][number] | undefined {
  return squad.agents.find((agent) => agent.lead) ?? squad.agents[0];
}
