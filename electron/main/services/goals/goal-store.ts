import fs from "node:fs";
import path from "node:path";
import { GOAL_DEFAULT_INTERVAL, type AgentGoal } from "../../../../src/types/goals";

/* <dados>/goals.json: { schemaVersion: 1, goals: [...] }.
   Gravação por arquivo temporário; arquivo ilegível é guardado, nunca apagado. */

function valid(value: unknown): value is AgentGoal {
  const goal = value as Partial<AgentGoal> | null;
  return Boolean(goal && typeof goal === "object" && typeof goal.id === "string" && typeof goal.paneId === "string" && goal.paneId &&
    typeof goal.text === "string" && goal.text && (goal.status === "active" || goal.status === "paused" || goal.status === "achieved"));
}

export class GoalStore {
  constructor(private readonly file: string) {}

  read(): AgentGoal[] {
    let raw: string;
    try { raw = fs.readFileSync(this.file, "utf8"); } catch { return []; }
    try {
      const parsed = JSON.parse(raw) as { goals?: unknown };
      if (!Array.isArray(parsed?.goals)) throw new Error("formato");
      return parsed.goals.filter(valid).map((goal) => ({
        ...goal,
        createdAt: Number(goal.createdAt) || Date.now(),
        updatedAt: Number(goal.updatedAt) || Date.now(),
        intervalMinutes: Number(goal.intervalMinutes) > 0 ? Number(goal.intervalMinutes) : GOAL_DEFAULT_INTERVAL,
        reminders: Number(goal.reminders) || 0,
        stalls: Number(goal.stalls) || 0,
        pendingStart: goal.pendingStart === true,
      }));
    } catch {
      try { fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`); } catch { /* fica onde está */ }
      return [];
    }
  }

  write(goals: readonly AgentGoal[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, goals }, null, 2)}\n`, "utf8");
    fs.renameSync(temporary, this.file);
  }
}
