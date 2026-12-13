/**
 * Catálogo da aba "Por provedor" (C7): todos os CLIs do Codebrain e os
 * provedores configurados, com ou sem uso no período. A única fonte de tokens
 * é o token-tracker; as cotas de conta vêm de `accounts:list` e não entram
 * nestas somas.
 */
import type { UsageProviderRow } from "../../../src/types/usage";
import type { UsageSourceRow } from "./token-tracker";

export interface ProviderCatalog {
  clis: { id: string; label: string; installed: boolean; method: "protocol" | "terminal" }[];
  /** Só identificação: nunca passe env ou chaves para cá. */
  providers: { id: string; label: string; host: string }[];
  /** CLI do agente, para registros antigos que não o gravaram. */
  cliOfPane: (paneId: string) => string | undefined;
}

const QUOTA_CLIS = new Set(["claude", "codex", "antigravity"]);

export function buildProviderRows(sources: UsageSourceRow[], catalog: ProviderCatalog): UsageProviderRow[] {
  const rows = new Map<string, UsageProviderRow & { priced: number; unpriced: number; estimated: number; agentIds: Set<string> }>();
  const add = (row: Omit<UsageProviderRow, "input" | "output" | "cacheRead" | "cacheWrite" | "costUsd" | "cost" | "lastSeen" | "agents">) => {
    const full = { ...row, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, cost: "none" as const, lastSeen: 0, agents: 0, priced: 0, unpriced: 0, estimated: 0, agentIds: new Set<string>() };
    rows.set(row.key, full);
    return full;
  };
  for (const cli of catalog.clis) {
    add({ key: `cli:${cli.id}`, kind: "cli", name: cli.label, cli: cli.id, installed: cli.installed, method: cli.method, quota: QUOTA_CLIS.has(cli.id) });
  }
  const methodOf = (cli: string) => catalog.clis.find((item) => item.id === cli)?.method ?? "terminal";
  for (const provider of catalog.providers) {
    add({ key: `provider:${provider.id}`, kind: "provider", name: provider.label, cli: provider.host, installed: null, method: methodOf(provider.host), quota: false });
  }

  for (const source of sources) {
    const cli = source.cli || catalog.cliOfPane(source.paneId) || "";
    const row =
      (source.providerId ? rows.get(`provider:${source.providerId}`) : undefined) ??
      rows.get(`cli:${cli}`) ??
      add({ key: `cli:${cli}`, kind: cli ? "cli" : "unknown", name: cli, cli, installed: null, method: methodOf(cli), quota: false });
    row.input += source.input;
    row.output += source.output;
    row.cacheRead += source.cacheRead;
    row.cacheWrite += source.cacheWrite;
    row.costUsd += source.costUsd;
    row.lastSeen = Math.max(row.lastSeen, source.lastSeen);
    row.agentIds.add(source.paneId);
    if (source.costSource === "unavailable") row.unpriced += 1;
    else {
      row.priced += 1;
      // Registros antigos (sem origem) eram estimativas.
      if (source.costSource !== "reported") row.estimated += 1;
    }
  }

  return [...rows.values()]
    .map(({ priced, unpriced, estimated, agentIds, ...row }): UsageProviderRow => ({
      ...row,
      agents: agentIds.size,
      cost: !priced && !unpriced ? "none" : !priced ? "unavailable" : unpriced ? "partial" : estimated ? "estimated" : "reported",
    }))
    .sort((a, b) => b.input + b.output - (a.input + a.output) || Number(b.installed === true) - Number(a.installed === true) || a.name.localeCompare(b.name));
}
