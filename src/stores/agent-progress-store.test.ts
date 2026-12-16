import { beforeEach, describe, expect, it } from "vitest";
import { useChatStatesStore } from "../components/chat/chat-data";
import { useAgentsStore } from "./agents-store";
import { achievementsFor, dayBefore, missionsFor, progressFor, skipInterruptedTurn, streakFor, tierFor, unlockedIds, useAgentProgressStore } from "./agent-progress-store";

const put = (paneId: string, status: string, extra = {}) => useChatStatesStore.getState().put({ paneId, status, ...extra } as any);
const store = () => useAgentProgressStore.getState();
const now = new Date(2026, 11, 16, 12).getTime();

describe("progresso dos agentes", () => {
  beforeEach(() => {
    useChatStatesStore.setState({ states: {} });
    useAgentProgressStore.setState({ turns: {}, days: {}, bestStreak: 0, longestMs: 0, seen: [], work: {}, claimed: {}, bonusXp: 0, rewards: {} });
    useAgentsStore.setState({ agents: [{ id: "davi", paneIds: ["a", "b"] }] } as any);
  });

  it("sobe de nível conforme os turnos", () => {
    expect(progressFor(0)).toMatchObject({ level: 1, ratio: 0, remaining: 3 });
    expect(progressFor(3)).toMatchObject({ level: 2, ratio: 0 });
    expect(progressFor(12).level).toBe(3);
  });

  it("soma no agente os turnos concluídos em qualquer conversa", () => {
    put("a", "working"); put("a", "idle"); put("a", "idle");
    put("b", "working"); put("b", "waiting"); put("b", "working"); put("b", "idle");
    expect(store().turns).toEqual({ davi: 2 });
  });

  it("não conta turno interrompido, com falha ou encerrado", () => {
    put("a", "working"); skipInterruptedTurn("a"); put("a", "idle");
    put("a", "working"); put("a", "exited");
    put("a", "working"); put("a", "idle", { protocolFailure: {} });
    expect(store().turns).toEqual({});
  });

  it("a sequência aceita hoje ainda vazio e quebra com um dia sem trabalho", () => {
    const days = (...back: number[]) => Object.fromEntries(back.map((item) => [dayBefore(now, item), { davi: 1 }]));
    expect(streakFor(days(0, 1, 2), now)).toBe(3);
    expect(streakFor(days(1, 2), now)).toBe(2);
    expect(streakFor(days(0, 2, 3), now)).toBe(1);
    expect(streakFor({}, now)).toBe(0);
  });

  it("a recompensa diz se subiu de nível, o que desbloqueou e se foi longo", () => {
    store().finishTurn("davi", "a", 1_000, now);
    expect(store().rewards.a).toMatchObject({ leveledUp: false, unlocked: ["first"], long: false });
    store().finishTurn("davi", "a", 1_000, now);
    expect(store().rewards.a).toMatchObject({ leveledUp: false, unlocked: [] });
    store().finishTurn("davi", "a", 31 * 60_000, now);
    expect(store().rewards.a).toMatchObject({ leveledUp: true, level: 2, unlocked: ["marathon"], long: true });
    expect(unlockedIds(store())).toEqual(["first", "marathon"]);
    expect(achievementsFor(store()).find((item) => item.id === "ten")).toMatchObject({ value: 3, goal: 10 });
  });

  it("missão só paga uma vez, no dia e depois de cumprida", () => {
    const mission = missionsFor(store(), 2, now)[0];
    store().claimMission(mission.id, 2, now);
    expect(store().bonusXp).toBe(0);
    for (let i = 0; i < mission.goal; i += 1) store().finishTurn("davi", "a", 1_000, now);
    store().claimMission(mission.id, 2, now);
    store().claimMission(mission.id, 2, now);
    expect(store().bonusXp).toBe(mission.xp);
    expect(missionsFor(store(), 2, now)[0].claimed).toBe(true);
    expect(missionsFor(store(), 2, now + 3 * 86_400_000)[0]).toMatchObject({ id: mission.id, claimed: false, value: 0 });
  });

  it("não pede mais agentes do que o time tem e guarda o maior número de entregas do dia", () => {
    for (let day = 0; day < 6; day += 1) expect(missionsFor(store(), 1, now + day * 86_400_000).some((item) => item.kind === "agents")).toBe(false);
    store().noteWork("tasks", 3, now); store().noteWork("tasks", 1, now);
    expect(Object.values(store().work)[0].tasks).toBe(3);
  });

  it("a patente acompanha o nível", () => {
    expect([1, 3, 5, 8, 12, 18].map(tierFor)).toEqual(["starter", "bronze", "silver", "gold", "diamond", "legend"]);
  });
});
