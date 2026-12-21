// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createGoalHandlers } from "./goal-handlers.js";

describe("ferramentas da meta", () => {
  const goal = { paneId: "p", text: "Meta", status: "active" };
  const setup = (current) => {
    const goals = {
      get: () => current,
      set: vi.fn(() => ({ ok: true, goal })),
      report: vi.fn((_id, { reason }) => ({ ok: true, achieved: reason === "fim", message: "m", reEntryCount: 1 })),
    };
    const memoryStore = { clearGoal: vi.fn(), getGoal: vi.fn(), setGoal: vi.fn(), recordJudgeVerdict: vi.fn(() => ({ ok: false, error: "No goal" })) };
    return { goals, memoryStore, tools: createGoalHandlers({ goals, memoryStore }) };
  };

  it("o agente não apaga nem troca a meta da pessoa", async () => {
    const { tools, goals, memoryStore } = setup(goal);
    expect((await tools.goalClear({ paneId: "p" })).ok).toBe(false);
    expect((await tools.goalSet({ paneId: "p", goal: "mais fácil" })).ok).toBe(false);
    expect(goals.set).not.toHaveBeenCalled();
    expect(memoryStore.clearGoal).not.toHaveBeenCalled();
  });

  it("só libera a parada quando o app aceita a prova", async () => {
    const { tools } = setup(goal);
    expect(await tools.goalJudge({ paneId: "p", satisfied: true, reason: "acho" })).toMatchObject({ shouldStop: false, shouldContinue: true });
    expect(await tools.goalJudge({ paneId: "p", satisfied: false, impossible: true })).toMatchObject({ shouldStop: false });
    expect(await tools.goalJudge({ paneId: "p", satisfied: true, reason: "fim" })).toMatchObject({ shouldStop: true });
  });

  it("sem meta, cria a pedido e mantém o comportamento antigo do juiz", async () => {
    const { tools, goals, memoryStore } = setup(undefined);
    expect((await tools.goalSet({ paneId: "p", goal: "Meta" })).ok).toBe(true);
    expect(goals.set).toHaveBeenCalledWith({ paneId: "p", text: "Meta", intervalMinutes: 5 });
    await tools.goalJudge({ paneId: "p", satisfied: false });
    expect(memoryStore.recordJudgeVerdict).toHaveBeenCalled();
  });
});
