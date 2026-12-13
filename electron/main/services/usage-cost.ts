/**
 * Origem do custo de cada medição (página Uso). Sem preço conhecido para o
 * modelo, o custo é "indisponível": nunca se usa um preço padrão inventado.
 */
import * as path from "node:path";
import { app } from "electron";

export type CostSource = "reported" | "estimated" | "unavailable";

export type ModelCosts = Record<string, { input?: number; output?: number; cache_read?: number; cache_write?: number }>;

let table: ModelCosts | null = null;

/** Tabela de preços do Codebrain (packages/mcp/bridge/cost-tracker.js). */
export function loadModelCosts(): ModelCosts {
  if (!table) {
    try {
      const file = path.join(app.getAppPath(), "packages", "mcp", "bridge", "cost-tracker.js");
      table = (require(file).DEFAULT_MODEL_COSTS ?? {}) as ModelCosts;
    } catch {
      table = {};
    }
  }
  return table;
}

export interface TokenCountsForCost { input: number; output: number; cacheRead?: number; cacheWrite?: number; costUsd?: number }

export function resolveCost(table: ModelCosts, model: string | undefined, usage: TokenCountsForCost): { costUsd: number; costSource: CostSource } {
  if (typeof usage.costUsd === "number" && Number.isFinite(usage.costUsd) && usage.costUsd >= 0) {
    return { costUsd: usage.costUsd, costSource: "reported" };
  }
  const id = model?.toLowerCase();
  const key = id
    ? Object.keys(table)
        .filter((name) => name !== "default" && (id === name.toLowerCase() || id.startsWith(`${name.toLowerCase()}-`)))
        .sort((a, b) => b.length - a.length)[0]
    : undefined;
  if (!key) return { costUsd: 0, costSource: "unavailable" };
  const price = table[key];
  const costUsd =
    (usage.input * (price.input ?? 0) +
      usage.output * (price.output ?? 0) +
      (usage.cacheRead ?? 0) * (price.cache_read ?? 0) +
      (usage.cacheWrite ?? 0) * (price.cache_write ?? 0)) / 1_000_000;
  return { costUsd, costSource: "estimated" };
}
