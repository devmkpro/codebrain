import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getAppPath: () => "" } }));

import { buildProviderRows, type ProviderCatalog } from "./usage-providers";
import { resolveCost } from "./usage-cost";

const catalog: ProviderCatalog = {
  clis: [
    { id: "claude", label: "Claude Code", installed: true, method: "protocol" },
    { id: "codex", label: "Codex", installed: false, method: "protocol" },
  ],
  providers: [{ id: "my-proxy", label: "Meu proxy", host: "claude" }],
  cliOfPane: (paneId) => (paneId === "old" ? "claude" : undefined),
};
const source = (patch: object) => ({ paneId: "p", cli: "claude", providerId: "", costSource: "reported", input: 10, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 1, lastSeen: 1, ...patch });

describe("buildProviderRows", () => {
  it("lists every CLI and provider and counts each record in one row only", () => {
    const rows = buildProviderRows([
      source({}),
      source({ paneId: "old", cli: "", costSource: "" }),
      source({ paneId: "x", providerId: "my-proxy", costSource: "unavailable", costUsd: 0 }),
      source({ paneId: "y", cli: "", costUsd: 0 }),
    ], catalog);
    expect(rows.reduce((sum, row) => sum + row.input, 0)).toBe(40);
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
    expect(byKey["cli:claude"]).toMatchObject({ input: 20, agents: 2, cost: "estimated", quota: true });
    expect(byKey["provider:my-proxy"]).toMatchObject({ input: 10, cost: "unavailable", method: "protocol" });
    expect(byKey["cli:codex"]).toMatchObject({ input: 0, cost: "none", installed: false });
    expect(byKey["cli:"]).toMatchObject({ kind: "unknown" });
  });
});

describe("resolveCost", () => {
  const table = { "claude-4.6-sonnet": { input: 3, output: 15 }, default: { input: 3, output: 15 } };
  it("keeps the CLI value, estimates known models and never invents a price", () => {
    expect(resolveCost(table, "whatever", { input: 1, output: 1, costUsd: 0.2 })).toEqual({ costUsd: 0.2, costSource: "reported" });
    expect(resolveCost(table, "claude-4.6-sonnet-20260101", { input: 1_000_000, output: 0 })).toEqual({ costUsd: 3, costSource: "estimated" });
    expect(resolveCost(table, "modelo-novo", { input: 1_000_000, output: 0 })).toEqual({ costUsd: 0, costSource: "unavailable" });
    expect(resolveCost(table, undefined, { input: 1, output: 1 }).costSource).toBe("unavailable");
  });
});
