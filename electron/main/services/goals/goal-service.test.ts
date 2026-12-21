// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AgentGoal } from "../../../../src/types/goals";
import type { GoalSnapshot } from "../chat/chat-service";
import { goalReminderNumber } from "./goal-prompt";
import { GoalService } from "./goal-service";
import { GoalStore } from "./goal-store";

const MINUTE = 60_000;
const PROOF = "login: teste e2e passou; cadastro: tela aberta e registro criado; relatório: PDF conferido";
const idle = (patch: Partial<GoalSnapshot> = {}): GoalSnapshot => ({ status: "idle", structured: true, held: false, queued: 0, askedUser: false, team: [], ...patch });

function setup(initial: AgentGoal[] = [], live: GoalSnapshot | null = idle()) {
  let now = 10_000_000;
  let saved: readonly AgentGoal[] = initial;
  const world: { snapshot?: GoalSnapshot; suspended: boolean } = { snapshot: live ?? undefined, suspended: false };
  const remind = vi.fn((_paneId: string, _text: string) => ({ ok: true }));
  const wake = vi.fn(async (paneId: string): Promise<{ ok: boolean; paneId?: string; error?: string }> => { world.snapshot = idle({ status: "starting" }); return { ok: true, paneId }; });
  const changed = vi.fn();
  const service = new GoalService({ load: () => [...saved], save: (goals) => { saved = goals; }, snapshot: () => world.snapshot, remind, wake, suspended: () => world.suspended, changed, now: () => now });
  const pass = async (ms: number) => { now += ms; await service.tick(); };
  /** Tempo corrido em passos do relógio real. */
  const run = async (minutes: number) => { for (let step = 0; step < minutes * 4; step += 1) await pass(15_000); };
  return { service, world, remind, wake, changed, pass, run, now: () => now, saved: () => saved };
}
const start = async (ctx: ReturnType<typeof setup>, minutes = 5) => {
  await ctx.pass(MINUTE);
  expect(ctx.service.set({ paneId: "p", text: "Fazer o SaaS", intervalMinutes: minutes }).ok).toBe(true);
  await ctx.pass(0);
};

describe("meta do agente", () => {
  it("manda a meta na hora e relembra só depois do tempo parado", async () => {
    const ctx = setup();
    await start(ctx);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
    expect(goalReminderNumber(ctx.remind.mock.calls[0][1])).toBe(0);
    ctx.world.snapshot = idle({ status: "working" });
    await ctx.run(30);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
    ctx.world.snapshot = idle({ lastTurn: { status: "completed", steps: 3, at: ctx.now() } });
    await ctx.run(4);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
    await ctx.run(2);
    expect(ctx.remind).toHaveBeenCalledTimes(2);
    expect(ctx.remind.mock.calls[1][1]).toContain("Fazer o SaaS");
    expect(goalReminderNumber(ctx.remind.mock.calls[1][1])).toBe(1);
  });

  it("não interrompe quem espera a pessoa ou a equipe, mas não espera colega mudo para sempre", async () => {
    const ctx = setup();
    await start(ctx);
    ctx.world.snapshot = idle({ held: true });
    await ctx.run(20);
    ctx.world.snapshot = idle({ team: [{ paneId: "w", name: "Lia", status: "working", idleSeconds: 30 }] });
    await ctx.run(20);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
    ctx.world.snapshot = idle({ team: [{ paneId: "w", name: "Lia", status: "working", idleSeconds: 3_600 }] });
    await ctx.run(6);
    expect(ctx.remind).toHaveBeenCalledTimes(2);
    expect(ctx.remind.mock.calls[1][1]).toContain("Lia");
  });

  it("aumenta a espera sem trabalho, nunca desiste e volta ao normal com trabalho", async () => {
    const ctx = setup();
    await start(ctx);
    await ctx.run(60);
    const slow = ctx.remind.mock.calls.length;
    expect(slow).toBeLessThan(6);
    await ctx.run(600);
    expect(ctx.remind.mock.calls.length).toBeGreaterThan(slow + 3);
    ctx.world.snapshot = idle({ lastTurn: { status: "completed", steps: 2, at: ctx.now() + 1 } });
    await ctx.pass(15_000);
    const before = ctx.remind.mock.calls.length;
    await ctx.run(6);
    expect(ctx.remind.mock.calls.length).toBe(before + 1);
  });

  it("abre o agente parado e espera a sessão antes de escrever", async () => {
    const ctx = setup([], null);
    await ctx.pass(MINUTE);
    ctx.service.set({ paneId: "p", text: "Meta", intervalMinutes: 5 });
    await ctx.pass(0);
    expect(ctx.wake).toHaveBeenCalledWith("p");
    await ctx.pass(1_000);
    expect(ctx.remind).not.toHaveBeenCalled();
    await ctx.run(1);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
  });

  it("pausa quando não há o que reabrir e tenta de novo quando a abertura falha", async () => {
    const ctx = setup([], null);
    await ctx.pass(MINUTE);
    ctx.wake.mockResolvedValue({ ok: false, error: "não abriu a tempo" });
    ctx.service.set({ paneId: "p", text: "Meta", intervalMinutes: 5 });
    await ctx.run(8);
    expect(ctx.service.get("p")?.status).toBe("active");
    expect(ctx.wake.mock.calls.length).toBeGreaterThan(1);
    ctx.wake.mockResolvedValue({ ok: false, error: "pane not found" });
    await ctx.run(15);
    expect(ctx.service.get("p")).toMatchObject({ status: "paused", pauseReason: "closed" });
  });

  it("só aceita a meta atingida na segunda conferência, com provas e sem equipe trabalhando", async () => {
    const ctx = setup();
    await start(ctx);
    expect(ctx.service.report("p", { satisfied: true, reason: "pronto" }).ok).toBe(false);
    ctx.world.snapshot = idle({ team: [{ paneId: "w", name: "Lia", status: "working" }] });
    expect(ctx.service.report("p", { satisfied: true, reason: PROOF })).toMatchObject({ ok: false, achieved: false });
    ctx.world.snapshot = idle({ status: "working" });
    expect(ctx.service.report("p", { satisfied: true, reason: PROOF })).toMatchObject({ ok: true, achieved: false });
    expect(ctx.service.report("p", { satisfied: true, reason: PROOF })).toMatchObject({ ok: false, achieved: false });
    expect(ctx.service.report("p", { satisfied: true, reason: `${PROOF}. Rodei tudo de novo e passou.` })).toMatchObject({ ok: true, achieved: true });
    ctx.world.snapshot = idle();
    await ctx.run(60);
    expect(ctx.service.get("p")?.status).toBe("achieved");
    expect(ctx.remind).toHaveBeenCalledTimes(1);
  });

  it("uma falta declarada anula a conferência e volta no lembrete; travado não encerra", async () => {
    const ctx = setup();
    await start(ctx);
    ctx.service.report("p", { satisfied: true, reason: PROOF });
    ctx.service.report("p", { satisfied: false, impossible: true, reason: "chave do gateway" });
    expect(ctx.service.get("p")).toMatchObject({ status: "active", blocked: true, missing: "chave do gateway" });
    expect(ctx.service.report("p", { satisfied: true, reason: `${PROOF} de novo` }).achieved).toBe(false);
    ctx.service.report("p", { satisfied: false, reason: "falta o relatório" });
    expect(ctx.service.get("p")?.blocked).toBeUndefined();
    await ctx.run(6);
    expect(ctx.remind.mock.calls.at(-1)?.[1]).toContain("falta o relatório");
  });

  it("pausar para os lembretes, retomar manda de novo e encerrar apaga", async () => {
    const ctx = setup();
    await start(ctx);
    ctx.service.pause("p", "interrupted");
    await ctx.run(60);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
    ctx.service.resume("p");
    await ctx.pass(0);
    expect(ctx.remind).toHaveBeenCalledTimes(2);
    expect(ctx.service.clear("p").ok).toBe(true);
    expect(ctx.saved()).toEqual([]);
  });

  it("trocar o intervalo não reenvia a meta; trocar o texto sim", async () => {
    const ctx = setup();
    await start(ctx);
    ctx.service.set({ paneId: "p", text: "Fazer o SaaS", intervalMinutes: 30 });
    await ctx.pass(1_000);
    expect(ctx.remind).toHaveBeenCalledTimes(1);
    ctx.service.set({ paneId: "p", text: "Outra meta", intervalMinutes: 30 });
    await ctx.pass(1_000);
    expect(ctx.remind).toHaveBeenCalledTimes(2);
  });

  it("não age durante a atualização e recusa entradas inválidas", async () => {
    const ctx = setup();
    ctx.world.suspended = true;
    await start(ctx);
    await ctx.run(30);
    expect(ctx.remind).not.toHaveBeenCalled();
    for (const input of [{ paneId: "", text: "x", intervalMinutes: 5 }, { paneId: "p", text: "  ", intervalMinutes: 5 }, { paneId: "p", text: "x", intervalMinutes: 0 }, { paneId: "p", text: "x".repeat(6_001), intervalMinutes: 5 }]) {
      expect(ctx.service.set(input).ok).toBe(false);
    }
  });

  it("a meta sobrevive ao reinício e um arquivo ilegível é guardado", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "goals-"));
    try {
      const file = path.join(folder, "goals.json");
      const store = new GoalStore(file);
      const ctx = setup();
      await start(ctx);
      store.write(ctx.saved());
      const again = setup(new GoalStore(file).read());
      expect(again.service.get("p")).toMatchObject({ text: "Fazer o SaaS", status: "active", pendingStart: false });
      await again.run(4);
      expect(again.remind).not.toHaveBeenCalled();
      await again.run(3);
      expect(again.remind).toHaveBeenCalledTimes(1);
      fs.writeFileSync(file, "{quebrado");
      expect(store.read()).toEqual([]);
      expect(fs.readdirSync(folder).some((name) => name.includes(".corrupt-"))).toBe(true);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
