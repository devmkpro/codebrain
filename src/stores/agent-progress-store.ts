import { create } from "zustand";
import { combine, persist } from "zustand/middleware";
import type { ChatAgentState } from "../types/chat";
import { useChatStatesStore } from "../components/chat/chat-data";
import { useAgentsStore } from "./agents-store";
import { appStorage } from "./persist-storage";

/* Progresso dos agentes: cada turno concluído vale XP. Só conta trabalho que
   terminou; turno interrompido ou com falha não dá nada. Níveis, sequência,
   metas e conquistas são calculados destes números. */

export const TURN_XP = 10;
const LEVEL_BASE = 30;
const MAX_DAYS = 400;
/** A partir daqui o fim do turno merece a comemoração grande. */
const LONG_TURN_MS = 5 * 60_000;

export interface AgentProgress {
  level: number;
  turns: number;
  xp: number;
  /** Quanto da barra do nível atual está cheio, de 0 a 1. */
  ratio: number;
  /** Turnos até o próximo nível. */
  remaining: number;
}

const levelFor = (xp: number) => Math.floor(Math.sqrt(xp / LEVEL_BASE)) + 1;
const startOf = (level: number) => LEVEL_BASE * (level - 1) ** 2;

/** `bonus` é o XP de missões, que vai para o time. */
export function progressFor(turns: number, bonus = 0): AgentProgress {
  const xp = turns * TURN_XP + bonus;
  const level = levelFor(xp);
  const next = startOf(level + 1);
  return { level, turns, xp, ratio: (xp - startOf(level)) / (next - startOf(level)), remaining: Math.ceil((next - xp) / TURN_XP) };
}

export type Tier = "starter" | "bronze" | "silver" | "gold" | "diamond" | "legend";
const TIERS: Array<[number, Tier]> = [[18, "legend"], [12, "diamond"], [8, "gold"], [5, "silver"], [3, "bronze"]];
export const TIER_STEPS = TIERS.map(([level, tier]) => ({ level, tier })).reverse();
/** Patente do nível: dá nome e cor ao selo. */
export const tierFor = (level: number): Tier => TIERS.find(([from]) => level >= from)?.[1] ?? "starter";

/** O que aconteceu no dia além dos turnos. */
export interface DayWork {
  tasks?: number;
  findings?: number;
  longMs?: number;
}

export interface ProgressData {
  turns: Record<string, number>;
  /** Dia local (AAAA-MM-DD) → agente → turnos. */
  days: Record<string, Record<string, number>>;
  bestStreak: number;
  longestMs: number;
  /** Conquistas já vistas na página. */
  seen: string[];
  /** Dia local → tarefas concluídas, findings resolvidos e maior turno. */
  work: Record<string, DayWork>;
  /** Dia local → missões já resgatadas. */
  claimed: Record<string, string[]>;
  bonusXp: number;
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Dia `back` dias antes; pelo calendário, para o horário de verão não pular um dia. */
export function dayBefore(now: number, back: number): string {
  const date = new Date(now);
  return dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - back, 12));
}

/** Dias seguidos com trabalho. Hoje ainda sem turno não quebra a sequência de ontem. */
export function streakFor(days: ProgressData["days"], now: number): number {
  const first = days[dayBefore(now, 0)] ? 0 : 1;
  let back = first;
  while (days[dayBefore(now, back)]) back += 1;
  return back - first;
}

export const sumTurns = (turns: Record<string, number> | undefined) => Object.values(turns ?? {}).reduce((total, value) => total + value, 0);

export interface Mission {
  id: string;
  kind: "turns" | "agents" | "long" | "tasks" | "findings";
  goal: number;
  xp: number;
  value: number;
  claimed: boolean;
}

type MissionSeed = Pick<Mission, "kind" | "goal" | "xp">;
const RHYTHM: MissionSeed[] = [{ kind: "turns", goal: 5, xp: 20 }, { kind: "turns", goal: 10, xp: 40 }, { kind: "turns", goal: 15, xp: 60 }];
const TEAM: MissionSeed[] = [{ kind: "agents", goal: 2, xp: 20 }, { kind: "long", goal: 5, xp: 30 }, { kind: "agents", goal: 3, xp: 40 }];
const DELIVERY: MissionSeed[] = [{ kind: "tasks", goal: 1, xp: 30 }, { kind: "findings", goal: 1, xp: 40 }, { kind: "tasks", goal: 3, xp: 60 }];

/** Três missões por dia, iguais para o dia inteiro. `agents` evita pedir mais agentes do que existem. */
export function missionsFor(data: Pick<ProgressData, "days" | "work" | "claimed">, agents: number, now: number): Mission[] {
  const day = dayBefore(now, 0);
  const [year, month, date] = day.split("-").map(Number);
  const index = Math.floor(Date.UTC(year!, month! - 1, date!) / 86_400_000);
  const pick = (pool: MissionSeed[], turn: number) => {
    const possible = pool.filter((item) => item.kind !== "agents" || item.goal <= agents);
    return possible[turn % possible.length]!;
  };
  const turns = data.days[day] ?? {};
  const work = data.work[day] ?? {};
  const values: Record<Mission["kind"], number> = {
    turns: sumTurns(turns),
    agents: Object.keys(turns).length,
    long: Math.floor((work.longMs ?? 0) / 60_000),
    tasks: work.tasks ?? 0,
    findings: work.findings ?? 0,
  };
  return [pick(RHYTHM, index), pick(TEAM, index), pick(DELIVERY, index)].map((seed) => {
    const id = `${seed.kind}${seed.goal}`;
    return { ...seed, id, value: values[seed.kind], claimed: Boolean(data.claimed[day]?.includes(id)) };
  });
}

export interface Achievement {
  id: string;
  value: number;
  goal: number;
}

export function achievementsFor(data: ProgressData): Achievement[] {
  const total = sumTurns(data.turns);
  const days = Object.values(data.days);
  const together = Math.max(0, ...days.map((day) => Object.keys(day).length));
  const bestDay = Math.max(0, ...days.map(sumTurns));
  const topLevel = Math.max(1, ...Object.values(data.turns).map((turns) => progressFor(turns).level));
  return [
    { id: "first", value: total, goal: 1 },
    { id: "ten", value: total, goal: 10 },
    { id: "hundred", value: total, goal: 100 },
    { id: "thousand", value: total, goal: 1000 },
    { id: "streak3", value: data.bestStreak, goal: 3 },
    { id: "streak7", value: data.bestStreak, goal: 7 },
    { id: "streak30", value: data.bestStreak, goal: 30 },
    { id: "team3", value: together, goal: 3 },
    { id: "day20", value: bestDay, goal: 20 },
    { id: "level5", value: topLevel, goal: 5 },
    { id: "level10", value: topLevel, goal: 10 },
    { id: "marathon", value: Math.floor(data.longestMs / 60_000), goal: 30 },
  ];
}

export const unlockedIds = (data: ProgressData) => achievementsFor(data).filter((item) => item.value >= item.goal).map((item) => item.id);

/** O que o último turno de cada conversa rendeu, para a comemoração. Não é salvo. */
export interface TurnReward {
  id: number;
  level: number;
  leveledUp: boolean;
  unlocked: string[];
  long: boolean;
}

const initial: ProgressData = { turns: {}, days: {}, bestStreak: 0, longestMs: 0, seen: [], work: {}, claimed: {}, bonusXp: 0 };
let rewardId = 0;
/** Missões só olham o dia atual: guardar alguns dias basta. */
const recent = <T,>(days: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(days).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 7));

export const useAgentProgressStore = create(persist(combine({ ...initial, rewards: {} as Record<string, TurnReward> }, (set, get) => ({
  finishTurn: (key: string, paneId: string, durationMs = 0, now = Date.now()) => {
    const before = get();
    const today = dayBefore(now, 0);
    const turns = { ...before.turns, [key]: (before.turns[key] ?? 0) + 1 };
    const kept = Object.entries(before.days).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, MAX_DAYS);
    const days = { ...Object.fromEntries(kept), [today]: { ...before.days[today], [key]: (before.days[today]?.[key] ?? 0) + 1 } };
    const work = { ...recent(before.work), [today]: { ...before.work[today], longMs: Math.max(before.work[today]?.longMs ?? 0, durationMs) } };
    const data: ProgressData = { turns, days, work, claimed: before.claimed, bonusXp: before.bonusXp, bestStreak: Math.max(before.bestStreak, streakFor(days, now)), longestMs: Math.max(before.longestMs, durationMs), seen: before.seen };
    const had = new Set(unlockedIds(before));
    const level = progressFor(turns[key]).level;
    const reward: TurnReward = {
      id: ++rewardId,
      level,
      leveledUp: level > progressFor(turns[key] - 1).level,
      unlocked: unlockedIds(data).filter((id) => !had.has(id)),
      long: durationMs >= LONG_TURN_MS,
    };
    set({ ...data, rewards: { ...before.rewards, [paneId]: reward } });
  },
  /** Entregas do dia, lidas das listas do projeto. Limpar a lista não tira o que já contou. */
  noteWork: (kind: "tasks" | "findings", count: number, now = Date.now()) => {
    const today = dayBefore(now, 0);
    const { work } = get();
    if (count <= (work[today]?.[kind] ?? 0)) return;
    set({ work: { ...recent(work), [today]: { ...work[today], [kind]: count } } });
  },
  claimMission: (id: string, agents: number, now = Date.now()) => {
    const state = get();
    const mission = missionsFor(state, agents, now).find((item) => item.id === id);
    if (!mission || mission.claimed || mission.value < mission.goal) return;
    const today = dayBefore(now, 0);
    set({ claimed: { ...recent(state.claimed), [today]: [...(state.claimed[today] ?? []), id] }, bonusXp: state.bonusXp + mission.xp });
  },
  markSeen: () => set((state) => ({ seen: unlockedIds(state) })),
})), {
  name: "codebrain.agent-progress",
  storage: appStorage,
  version: 1,
  partialize: ({ turns, days, bestStreak, longestMs, seen, work, claimed, bonusXp }) => ({ turns, days, bestStreak, longestMs, seen, work, claimed, bonusXp }),
}));

/** O agente salvo acumula em todas as conversas; sem agente salvo, vale a sessão. */
export function progressKey(paneId: string): string {
  return useAgentsStore.getState().agents.find((agent) => agent.paneIds?.includes(paneId))?.id ?? paneId;
}

const interrupted = new Set<string>();
const startedAt = new Map<string, number>();
export function skipInterruptedTurn(paneId: string): void { interrupted.add(paneId); }

export function countFinishedTurns(next: Record<string, ChatAgentState>, previous: Record<string, ChatAgentState>, now = Date.now()): void {
  for (const [paneId, state] of Object.entries(next)) {
    const before = previous[paneId];
    if (before === state) continue;
    if (state.status === "working") {
      if (!startedAt.has(paneId)) startedAt.set(paneId, now);
      continue;
    }
    // Aprovação no meio do turno: ele continua depois.
    if (state.status === "waiting") continue;
    const started = startedAt.get(paneId) ?? now;
    startedAt.delete(paneId);
    if (before?.status !== "working") continue;
    const stopped = interrupted.delete(paneId);
    if (state.status === "idle" && !stopped && !state.protocolFailure && !state.login) {
      useAgentProgressStore.getState().finishTurn(progressKey(paneId), paneId, now - started, now);
    }
  }
}

// A janela destacada da conversa vê os mesmos eventos: só a principal conta.
if (typeof window !== "undefined" && !/[?&](chatPane|detachedPane)=/.test(window.location.search)) {
  useChatStatesStore.subscribe((state, previous) => countFinishedTurns(state.states, previous.states));
}
