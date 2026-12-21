/** Meta de uma conversa: o Codebrain lembra o agente dela enquanto não for atingida.
 *  O processo main importa estes tipos também. */

export type GoalStatus = "active" | "paused" | "achieved";
/** O que o agente está fazendo agora, visto pela meta. */
export type GoalPhase = "working" | "team" | "needs-user" | "idle" | "stopped";
export type GoalPauseReason = "user" | "interrupted" | "closed";

export interface AgentGoal {
  id: string;
  paneId: string;
  text: string;
  /** Quanto tempo o agente pode ficar parado antes do próximo lembrete. */
  intervalMinutes: number;
  status: GoalStatus;
  createdAt: number;
  updatedAt: number;
  /** A meta nova, editada ou retomada ainda não foi mandada ao agente. */
  pendingStart: boolean;
  reminders: number;
  lastReminderAt?: number;
  /** Lembretes seguidos sem o agente trabalhar: cada um dobra a espera. */
  stalls: number;
  /** O que falta, dito pelo agente na última revisão. */
  missing?: string;
  /** O agente disse que depende da pessoa. */
  blocked?: boolean;
  /** Primeira declaração de "pronto", à espera da segunda conferência. */
  claim?: { at: number; evidence: string };
  evidence?: string;
  achievedAt?: number;
  pauseReason?: GoalPauseReason;
}

export interface GoalView extends AgentGoal {
  phase?: GoalPhase;
  /** Quando sai o próximo lembrete, se o agente continuar parado. */
  nextAt?: number;
}

export interface GoalInput { paneId: string; text: string; intervalMinutes: number }
export interface GoalResult { ok: boolean; goal?: GoalView; error?: string }

export interface GoalsBridge {
  list: () => Promise<GoalView[]>;
  set: (input: GoalInput) => Promise<GoalResult>;
  pause: (args: { paneId: string }) => Promise<GoalResult>;
  resume: (args: { paneId: string }) => Promise<GoalResult>;
  clear: (args: { paneId: string }) => Promise<GoalResult>;
  onChanged: (callback: (goals: GoalView[]) => void) => () => void;
}

export const GOAL_TEXT_LIMIT = 6_000;
export const GOAL_INTERVALS = [2, 5, 10, 15, 30, 60, 120] as const;
export const GOAL_DEFAULT_INTERVAL = 5;
