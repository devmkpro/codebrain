import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountStatus } from "../../types/electron";
import { RailUsage, accountRemaining, includeConnectedRings, usageRings, usageTone, windowRemaining } from "./RailUsage";

const NOW = 1_000_000;
const account = (id: string, cli: string, session: number | null, week: number | null, patch: Partial<AccountStatus> = {}) =>
  ({
    id,
    cli,
    label: id,
    locked: false,
    loggedIn: true,
    usedPct: null,
    windows: [
      { id: "5h", usedPct: session, resetsAt: null },
      { id: "7d", usedPct: week, resetsAt: null },
    ],
    ...patch,
  }) as unknown as AccountStatus;

afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

describe("cotas do trilho", () => {
  it("oculta Antigravity sem cota e exibe se houver leitura disponível", () => {
    const loggedIn = [{ agent: "antigravity", state: "signed-in", via: "file" }] as const;
    const unavailable = usageRings([account("agy", "antigravity", null, null)], NOW);
    expect(includeConnectedRings(unavailable, loggedIn)).toEqual([]);
    expect(includeConnectedRings([], loggedIn)).toEqual([]);
    const available = usageRings([account("agy", "antigravity", 25, null)], NOW);
    expect(includeConnectedRings(available, loggedIn).map((ring) => ring.remaining)).toEqual([75]);
  });
  it("oculta Gemini e Kiro do trilho e mantém outros provedores sem duplicação", () => {
    const rings = usageRings([account("pessoal", "claude", 20, 40)], NOW);
    const all = includeConnectedRings([...rings, { cli: "kiro", remaining: null, accounts: [] }], [{ agent: "gemini", state: "signed-in", via: "file" }, { agent: "gemini-cli", state: "signed-in", via: "file" }, { agent: "claude", state: "signed-in", via: "file" }, { agent: "kiro", state: "signed-in", via: "file" }]);
    expect(all.map((ring) => ring.cli)).toEqual(["claude"]);
  });
  it("mostra a janela mais apertada e ignora a que o provedor não informou", () => {
    expect(accountRemaining(account("a", "claude", 20, 85), NOW)).toBe(15);
    expect(accountRemaining(account("a", "claude", null, 40), NOW)).toBe(60);
    expect(accountRemaining(account("a", "claude", null, null), NOW)).toBeNull();
  });

  it("janela que já renovou volta a 100", () => {
    expect(windowRemaining({ id: "5h", usedPct: 97, resetsAt: NOW - 1 } as any, NOW)).toBe(100);
    expect(windowRemaining({ id: "5h", usedPct: 97, resetsAt: NOW + 1 } as any, NOW)).toBe(3);
  });

  it("famílias de modelos da mesma conta mostram o limite mais apertado", () => {
    const rings = usageRings([account("gemini", "antigravity", 80, 10, { modelGroup: true }), account("3p", "antigravity", 0, 0, { modelGroup: true })], NOW);
    expect(rings.map((ring) => [ring.remaining, ring.accounts.length])).toEqual([[20, 2]]);
  });

  it("muda de tom em 30% e 10%", () => {
    expect([null, 30, 29, 10, 9].map(usageTone)).toEqual(["neutral", "neutral", "warning", "warning", "critical"]);
  });

  it("um anel por CLI conectado: vale a conta fixada; sem ela, a mais folgada", () => {
    const rings = usageRings(
      [account("cheia", "claude", 90, 10), account("livre", "claude", 10, 10), account("x", "codex", 5, 5), account("fixa", "codex", 70, 5, { locked: true }), account("fora", "gemini", 0, 0, { loggedIn: false })],
      NOW,
    );
    expect(rings.map((ring) => [ring.cli, ring.accounts[0].id, ring.remaining])).toEqual([["claude", "livre", 90], ["codex", "fixa", 30]]);
  });
});

describe("RailUsage", () => {
  it("recupera a cota do Claude sem abrir configurações e sem duplicar consultas", async () => {
    vi.useFakeTimers();
    try {
      const list = vi.fn()
        .mockResolvedValueOnce({ ok: true, accounts: [account("pessoal", "claude", null, null)] })
        .mockResolvedValue({ ok: true, accounts: [account("pessoal", "claude", 25, 40)] });
      (window as any).codeBrainApp = { accounts: { list } };
      await act(async () => { render(<RailUsage onOpenUsage={() => {}} />); });
      fireEvent.click(screen.getByRole("button", { name: /uso não informado/ }));
      expect(screen.getByRole("status").textContent).toContain("atualização é automática");
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
      expect(screen.getByRole("button", { name: /60\s?% restante/ })).toBeTruthy();
      fireEvent.focus(window);
      expect(list).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("abre o cartão com as janelas e leva à página Uso", async () => {
    (window as any).codeBrainApp = { accounts: { list: async () => ({ ok: true, accounts: [account("pessoal", "claude", 25, 40)] }) } };
    const onOpenUsage = vi.fn();
    render(<RailUsage onOpenUsage={onOpenUsage} />);
    fireEvent.click(await screen.findByRole("button", { name: /60\s?% restante/ }));
    const card = screen.getByRole("dialog", { name: "Uso do plano" });
    expect(card.textContent).toContain("restante na sessão");
    expect(card.textContent).toContain("restante na semana");
    fireEvent.click(screen.getByRole("button", { name: "Abrir a página Uso" }));
    expect(onOpenUsage).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("avisa que a sessão caiu e abre o login com um clique", async () => {
    const ended = account("claude-default", "claude", null, null, { loggedIn: false, sessionEnded: true, isDefault: true, windows: [] });
    const startLogin = vi.fn(async () => ({ id: "l1", agent: "claude", status: "running" }));
    const list = vi.fn(async () => ({ ok: true, accounts: [ended] }));
    (window as any).codeBrainApp = { accounts: { list }, chat: { startLogin, stopLogin: vi.fn(async () => ({ ok: true })), onLoginSession: () => () => {} } };
    render(<RailUsage onOpenUsage={() => {}} />);
    expect(await screen.findByText("Sessão do Claude Code encerrada")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Claude Code: sessão encerrada" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Entrar" })); });
    expect(startLogin).toHaveBeenCalledWith({ agent: "claude" });
    expect(screen.queryByText("Sessão do Claude Code encerrada")).toBeNull();
  });

  it("conta que nunca entrou não gera aviso", async () => {
    const never = account("claude-default", "claude", null, null, { loggedIn: false, isDefault: true, windows: [] });
    (window as any).codeBrainApp = { accounts: { list: async () => ({ ok: true, accounts: [never] }) } };
    await act(async () => { render(<RailUsage onOpenUsage={() => {}} />); });
    expect(screen.queryByText(/encerrada/)).toBeNull();
  });

  it("sem a ponte, o trilho fica sem anéis", () => {
    const { container } = render(<RailUsage onOpenUsage={() => {}} />);
    expect(container.querySelector("button")).toBeNull();
  });
});
