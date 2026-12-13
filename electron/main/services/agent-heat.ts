/**
 * Calor do avatar: quanto o agente trabalhou nos últimos dias.
 *
 * Cada registro do token-tracker é uma resposta do CLI. A pontuação soma as
 * respostas dos últimos 7 dias com meia-vida de 2 dias, então um agente
 * parado esfria sozinho, mais ou menos um nível a cada 2 dias. O nível sai de
 * faixas absolutas, e o agente mais usado da semana sobe para o máximo quando
 * já está na penúltima faixa.
 */
import type { AgentHeatLevel, AgentHeatReport } from "../../../src/types/usage";
import type { UsageHeatRow } from "./token-tracker";

export const HEAT_WINDOW_DAYS = 7;
export const HEAT_HALF_LIFE_DAYS = 2;
/** Pontuação mínima de cada nível, de 1 a 4. */
export const HEAT_THRESHOLDS: readonly [number, number, number, number] = [0.01, 8, 40, 120];

export function heatScore(turns: number, ageDays: number): number {
  if (!(turns > 0)) return 0;
  const age = Math.max(0, ageDays);
  return turns * 0.5 ** (age / HEAT_HALF_LIFE_DAYS);
}

export function heatLevel(score: number): AgentHeatLevel {
  if (score >= HEAT_THRESHOLDS[3]) return 4;
  if (score >= HEAT_THRESHOLDS[2]) return 3;
  if (score >= HEAT_THRESHOLDS[1]) return 2;
  if (score >= HEAT_THRESHOLDS[0]) return 1;
  return 0;
}

const normalizePath = (value: unknown): string =>
  typeof value === "string" ? value.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase() : "";

/**
 * Agente salvo de um pane. O vínculo vivo vence. Para registros gravados
 * antes da coluna agent_id (panes já fechados), usa o registro de atores: se
 * um único agente salvo tem o mesmo CLI e o mesmo projeto do pane, o uso é
 * dele. Com dois ou mais candidatos, não atribui a ninguém.
 */
export function heatAgentResolver(
  live: (paneId: string) => string | null,
  agents: ReadonlyArray<{ id: string; cli: string; workspacePath: string | null }>,
  actorOf: (paneId: string) => { agent?: string | null; workspace?: string | null; cwd?: string | null } | null,
): (paneId: string) => string | null {
  const cache = new Map<string, string | null>();
  return (paneId) => {
    const attached = live(paneId);
    if (attached) return attached;
    if (cache.has(paneId)) return cache.get(paneId) ?? null;
    let found: string | null = null;
    try {
      const actor = actorOf(paneId);
      const folder = normalizePath(actor?.workspace || actor?.cwd);
      if (actor?.agent && folder) {
        const matches = agents.filter((agent) => agent.cli === actor.agent && normalizePath(agent.workspacePath) === folder);
        found = matches.length === 1 ? matches[0]!.id : null;
      }
    } catch {
      found = null;
    }
    cache.set(paneId, found);
    return found;
  };
}

/**
 * Níveis por agente salvo e por pane. `agentOfPane` cobre registros antigos,
 * gravados antes da coluna agent_id existir, cujos panes ainda estão abertos.
 */
export function buildHeatReport(rows: readonly UsageHeatRow[], agentOfPane: (paneId: string) => string | null = () => null, now = Date.now()): AgentHeatReport {
  const agentScores = new Map<string, number>();
  const paneScores = new Map<string, number>();
  const paneAgent = new Map<string, string>();

  for (const row of rows) {
    if (row.age >= HEAT_WINDOW_DAYS) continue;
    const score = heatScore(Number(row.turns) || 0, Number(row.age) || 0);
    if (score <= 0) continue;
    paneScores.set(row.paneId, (paneScores.get(row.paneId) ?? 0) + score);
    let agentId = row.agentId || "";
    if (!agentId) {
      try {
        agentId = agentOfPane(row.paneId) ?? "";
      } catch {
        agentId = "";
      }
    }
    if (agentId) {
      agentScores.set(agentId, (agentScores.get(agentId) ?? 0) + score);
      paneAgent.set(row.paneId, agentId);
    }
  }

  // O mais usado concorre entre agentes salvos e panes avulsos (sem agente).
  let topKey: string | null = null;
  let topScore = 0;
  for (const [id, score] of agentScores) if (score > topScore) [topKey, topScore] = [`agent:${id}`, score];
  for (const [id, score] of paneScores) if (!paneAgent.has(id) && score > topScore) [topKey, topScore] = [`pane:${id}`, score];

  const level = (key: string, score: number): AgentHeatLevel => {
    const base = heatLevel(score);
    return base === 3 && key === topKey ? 4 : base;
  };
  const agents: Record<string, AgentHeatLevel> = {};
  const panes: Record<string, AgentHeatLevel> = {};
  for (const [id, score] of agentScores) {
    const value = level(`agent:${id}`, score);
    if (value > 0) agents[id] = value;
  }
  for (const [id, score] of paneScores) {
    const owner = paneAgent.get(id);
    const value = owner ? agents[owner] ?? 0 : level(`pane:${id}`, score);
    if (value > 0) panes[id] = value;
  }
  return { agents, panes, updatedAt: now };
}
