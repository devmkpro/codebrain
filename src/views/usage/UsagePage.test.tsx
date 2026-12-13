import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { UsageReport } from "../../types/usage";
import { UsagePage, cacheHitRate, usageTokens } from "./UsagePage";

afterEach(() => cleanup());

const hero = (text: string) => waitFor(() => expect(document.querySelector(".agent-usage-hero")?.textContent?.replace(/\s+/g, " ")).toBe(text));

const report: UsageReport = {
  totals: { input: 1000, output: 500, cacheRead: 3000, cacheWrite: 500, costUsd: 1.25 },
  daily: [
    { date: "2026-12-12", input: 400, output: 200, cacheRead: 1000, cacheWrite: 100, costUsd: 0.5 },
    { date: "2026-12-13", input: 600, output: 300, cacheRead: 2000, cacheWrite: 400, costUsd: 0.75 },
  ],
  agents: [
    { paneId: "p1", name: "Backend", agent: "claude", workspacePath: "C:/proj/api", lastSeen: 1, input: 800, output: 400, cacheRead: 3000, cacheWrite: 500, costUsd: 1 },
    { paneId: "p2", name: "QA", agent: "codex", workspacePath: "C:/proj/web", lastSeen: 1, input: 200, output: 100, cacheRead: 0, cacheWrite: 0, costUsd: 0.25 },
  ],
  workspaces: [
    { workspacePath: "C:/proj/api", agents: 1, input: 800, output: 400, cacheRead: 3000, cacheWrite: 500, costUsd: 1 },
    { workspacePath: "C:/proj/web", agents: 1, input: 200, output: 100, cacheRead: 0, cacheWrite: 0, costUsd: 0.25 },
  ],
  firstSeen: Date.UTC(2026, 11, 12, 12),
  lastSeen: Date.UTC(2026, 11, 13, 12),
};

it("counts tokens without cache reads and the cache hit rate like OpenBot", () => {
  expect(usageTokens(report.totals)).toBe(2000);
  expect(cacheHitRate(report.totals)).toBeCloseTo(3000 / 4500);
  expect(cacheHitRate({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 })).toBeNull();
});

it("shows tokens instead of cost when no model has a price", async () => {
  const codex = { key: "cli:codex", name: "Codex", cli: "codex", kind: "cli" as const, installed: true, method: "protocol" as const, quota: true, cost: "unavailable" as const, agents: 1, lastSeen: 1, input: 53000, output: 900, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
  const data = { ...report, totals: { ...codex }, providers: [codex] };
  render(<UsagePage load={vi.fn().mockResolvedValue({ ok: true, data })} />);
  await hero("53,9 mil");
  const provider = document.querySelector(".agent-usage-provider");
  expect(provider?.textContent?.replace(/\s+/g, " ")).toContain("53,9 mil");
  expect(document.body.textContent).not.toContain("Não disponível");
  expect(provider?.textContent).not.toContain("US$");
  expect(screen.queryByRole("columnheader", { name: "Custo" })).toBeNull();
});

it("shows every connected account quota separately from API cost", async () => {
  const accounts = vi.fn().mockResolvedValue({ ok: true, accounts: [{ cli: "codex", label: "Padrão", loggedIn: true, windows: [{ id: "5h", usedPct: 40, resetsAt: null }, { id: "7d", usedPct: 75, resetsAt: null }] }, { cli: "claude", label: "Claude (padrão)", loggedIn: true, windows: [{ id: "7d", usedPct: 13, resetsAt: null }] }, { cli: "antigravity", label: "Antigravity · Gemini Models", loggedIn: true, windows: [{ id: "5h", usedPct: 2, resetsAt: null }] }, { cli: "codex", label: "Saiu", loggedIn: false, windows: [] }] });
  render(<UsagePage load={vi.fn().mockResolvedValue({ ok: true, data: report })} loadAccounts={accounts} />);
  const quota = await screen.findByRole("region", { name: "Cotas das contas" });
  await waitFor(() => expect(quota.textContent).toContain("60% restante"));
  expect(quota.textContent).toContain("25% restante");
  expect(quota.textContent).toContain("87% restante");
  expect(quota.textContent).toContain("98% restante");
  expect(quota.textContent).not.toContain("Saiu");
});

it("shows unavailable and partial daily costs without inventing zero", async () => {
  const daily = [
    { date: "2026-12-12", input: 100, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0, costStatus: "unavailable" as const },
    { date: "2026-12-13", input: 100, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 1, costStatus: "partial" as const },
  ];
  render(<UsagePage load={vi.fn().mockResolvedValue({ ok: true, data: { ...report, daily } })} />);
  await hero("US$ 1,25");
  fireEvent.click(screen.getByRole("tab", { name: "Dia" }));
  const table = screen.getByRole("table", { name: "Uso e custo por dia" });
  expect(table.textContent).toContain("—");
  expect(table.textContent).toContain("Incompleto: há modelos sem preço");
});

it("distinguishes the provider quota from the last valid local Codex record", async () => {
  const accounts = [
    { cli: "codex", label: "Atual", loggedIn: true, windows: [{ id: "5h", usedPct: 40, resetsAt: null, origin: "provider" }] },
    { cli: "codex", label: "Histórico", loggedIn: true, windows: [{ id: "7d", usedPct: 75, resetsAt: null, origin: "session" }] },
    { cli: "codex", label: "Expirado", loggedIn: true, windows: [{ id: "7d", usedPct: 99, resetsAt: 1, origin: "session" }] },
  ];
  render(<UsagePage load={vi.fn().mockResolvedValue({ ok: true, data: report })} loadAccounts={vi.fn().mockResolvedValue({ ok: true, accounts })} />);
  expect(await screen.findByText("Consultado no provedor")).toBeTruthy();
  expect(screen.getAllByText("Último registro local · pode estar desatualizado")).toHaveLength(1);
  expect(screen.queryByText("1% restante")).toBeNull();
});

it("shows cost, per-CLI shares, totals and the agent breakdown", async () => {
  const load = vi.fn().mockResolvedValue({ ok: true, data: report });
  render(<UsagePage load={load} now={() => Date.UTC(2026, 11, 13, 13)} />);
  await hero("US$ 1,25");
  expect(load).toHaveBeenCalledWith(30);
  expect(screen.getByText(/2 agentes · Estimativa da API · USD/)).toBeTruthy();
  expect(screen.getByText("80,0% do custo total conhecido · 1,7 mil tokens")).toBeTruthy();
  expect(screen.getByText("Tokens usados")).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Agente" })).toBeTruthy();
  expect(screen.getAllByText("Backend").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("tab", { name: "Projeto" }));
  expect(screen.getAllByText("api").length).toBeGreaterThan(0);
});

it("reloads with the chosen period", async () => {
  const load = vi.fn().mockResolvedValue({ ok: true, data: report });
  render(<UsagePage load={load} />);
  await hero("US$ 1,25");
  fireEvent.click(screen.getByRole("button", { name: /Intervalo de uso/ }));
  fireEvent.click(await screen.findByRole("option", { name: "7 dias" }));
  await waitFor(() => expect(load).toHaveBeenLastCalledWith(7));
});

it("ignores older usage responses after switching periods", async () => {
  let completeOld!: (value: { ok: boolean; data: UsageReport }) => void;
  const old = new Promise<{ ok: boolean; data: UsageReport }>((resolve) => { completeOld = resolve; });
  const newer = { ...report, totals: { ...report.totals, costUsd: 9 } };
  const load = vi.fn((days: number | null) => days === 30 ? old : Promise.resolve({ ok: true, data: newer }));
  render(<UsagePage load={load} />);
  fireEvent.click(screen.getByRole("button", { name: /Intervalo de uso/ }));
  fireEvent.click(await screen.findByRole("option", { name: "7 dias" }));
  await hero("US$ 9,00");
  await act(async () => completeOld({ ok: true, data: report }));
  await hero("US$ 9,00");
});

it("explains an empty range and offers an action", async () => {
  const empty: UsageReport = { totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, daily: [], agents: [], workspaces: [], firstSeen: 0, lastSeen: 0 };
  render(<UsagePage load={vi.fn().mockResolvedValue({ ok: true, data: empty })} />);
  expect(await screen.findByText("Sem uso registrado neste período.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Abrir os agentes" })).toBeTruthy();
});

it("shows an error with retry", async () => {
  const load = vi.fn().mockResolvedValueOnce({ ok: false, error: "db" }).mockResolvedValue({ ok: true, data: report });
  render(<UsagePage load={load} />);
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await hero("US$ 1,25");
});

it("lists every provider, with and without data, and the account quota", async () => {
  const row = { cacheRead: 0, cacheWrite: 0, agents: 0, lastSeen: 0, installed: true, method: "protocol" as const, kind: "cli" as const };
  const providers = [
    { ...row, key: "cli:claude", name: "Claude Code", cli: "claude", quota: true, cost: "unavailable" as const, input: 100, output: 50, costUsd: 0 },
    { ...row, key: "cli:kimi", name: "Kimi Code", cli: "kimi", quota: false, cost: "none" as const, input: 0, output: 0, costUsd: 0 },
  ];
  const loadAccounts = vi.fn().mockResolvedValue({ ok: true, accounts: [{ cli: "claude", label: "Padrão", loggedIn: true, windows: [{ id: "5h", usedPct: 40, resetsAt: null }] }] });
  render(<UsagePage load={vi.fn().mockResolvedValue({ ok: true, data: { ...report, providers } })} loadAccounts={loadAccounts} />);
  await hero("US$ 1,25");
  fireEvent.click(screen.getByRole("tab", { name: "Por provedor" }));
  expect(screen.getByRole("region", { name: "Sem dados no período" }).textContent).toContain("Kimi Code");
  expect(screen.getByRole("region", { name: "Com uso no período" }).textContent).not.toContain("Não disponível");
  await waitFor(() => expect(screen.getByText("40%")).toBeTruthy());
});
