import { randomUUID } from "node:crypto";
import { GOAL_DEFAULT_INTERVAL, GOAL_TEXT_LIMIT, type AgentGoal, type GoalInput, type GoalPauseReason, type GoalPhase, type GoalResult, type GoalView } from "../../../../src/types/goals";
import type { GoalSnapshot } from "../chat/chat-service";
import { goalPrompt } from "./goal-prompt";

/* Meta persistente. A cada checagem, o agente que está parado há mais tempo que
   o intervalo recebe a meta de volta e revisa o que falta. Só a pessoa pausa ou
   encerra; o agente encerra apenas provando que atingiu, em duas conferências. */

const MINUTE = 60_000;
export const GOAL_TICK_MS = 15_000;
/** Teto da espera quando os lembretes não geram trabalho. */
const MAX_WAIT_MS = 2 * 60 * MINUTE;
/** Depois de abrir o app ou o agente, dá tempo de a sessão ficar pronta. */
const SETTLE_MS = 20_000;
/** Colega "trabalhando" sem dar sinal por tanto tempo não segura mais a meta. */
const TEAM_SILENCE_SECONDS = 20 * 60;
const CLAIM_MS = 30 * MINUTE;
const MIN_EVIDENCE = 60;
const NOTE_LIMIT = 4_000;

export interface GoalDeps {
  load: () => AgentGoal[];
  save: (goals: readonly AgentGoal[]) => void;
  /** Retrato da conversa, ou undefined quando o agente está encerrado. */
  snapshot: (paneId: string) => GoalSnapshot | undefined;
  remind: (paneId: string, text: string) => { ok: boolean };
  wake: (paneId: string) => Promise<{ ok: boolean; paneId?: string; error?: string }>;
  /** Atualização instalando ou app fechando: nada novo pode abrir. */
  suspended?: () => boolean;
  changed?: (goals: GoalView[]) => void;
  now?: () => number;
}

interface Watch { idleSince?: number; aliveSince?: number; checkedTurn?: number }

export interface GoalReport { satisfied: boolean; impossible?: boolean; reason?: string }
export interface GoalReportResult { ok: boolean; error?: string; achieved: boolean; reEntryCount: number; message: string }

export class GoalService {
  private readonly goals = new Map<string, AgentGoal>();
  private readonly watches = new Map<string, Watch>();
  private readonly bootAt: number;
  private timer?: ReturnType<typeof setInterval>;
  private touched?: ReturnType<typeof setTimeout>;
  private ticking = false;
  private published = "";

  constructor(private readonly deps: GoalDeps) {
    this.bootAt = this.now();
    for (const goal of deps.load()) this.goals.set(goal.paneId, goal);
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, GOAL_TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    clearTimeout(this.touched);
    this.timer = undefined;
    this.touched = undefined;
  }

  /** Uma conversa mudou de estado: confere logo, no máximo uma vez por segundo. */
  touch(): void {
    if (!this.timer || this.touched || ![...this.goals.values()].some((goal) => goal.status === "active")) return;
    this.touched = setTimeout(() => { this.touched = undefined; void this.tick(); }, 1_000);
    this.touched.unref?.();
  }

  list(): GoalView[] { return [...this.goals.values()].map((goal) => this.view(goal)); }

  get(paneId: string): GoalView | undefined {
    const goal = this.goals.get(paneId);
    return goal && this.view(goal);
  }

  set(input: GoalInput): GoalResult {
    const paneId = typeof input?.paneId === "string" ? input.paneId : "";
    const text = typeof input?.text === "string" ? input.text.trim() : "";
    const minutes = Number(input?.intervalMinutes ?? GOAL_DEFAULT_INTERVAL);
    if (!paneId) return { ok: false, error: "Escolha um agente." };
    if (!text) return { ok: false, error: "Escreva a meta." };
    if (text.length > GOAL_TEXT_LIMIT) return { ok: false, error: `A meta passa de ${GOAL_TEXT_LIMIT.toLocaleString("pt-BR")} caracteres.` };
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) return { ok: false, error: "Intervalo inválido." };
    const now = this.now();
    const current = this.goals.get(paneId);
    // Trocar só o intervalo não interrompe nem repete a meta.
    if (current?.status === "active" && current.text === text) return this.put({ ...current, intervalMinutes: minutes, updatedAt: now });
    return this.put({
      id: randomUUID(), paneId, text, intervalMinutes: minutes, status: "active",
      createdAt: now, updatedAt: now, pendingStart: true, reminders: 0, stalls: 0,
    }, true);
  }

  pause(paneId: string, pauseReason: GoalPauseReason = "user"): GoalResult {
    const goal = this.goals.get(paneId);
    if (goal?.status !== "active") return { ok: false, error: "Não há meta ativa." };
    return this.put({ ...goal, status: "paused", pauseReason, updatedAt: this.now() });
  }

  resume(paneId: string): GoalResult {
    const goal = this.goals.get(paneId);
    if (!goal || goal.status === "active") return { ok: false, error: "Não há meta pausada." };
    const { pauseReason: _reason, achievedAt: _at, evidence: _evidence, claim: _claim, ...rest } = goal;
    return this.put({ ...rest, status: "active", pendingStart: true, stalls: 0, updatedAt: this.now() }, true);
  }

  clear(paneId: string): GoalResult {
    if (!this.goals.delete(paneId)) return { ok: false, error: "Não há meta nesta conversa." };
    this.watches.delete(paneId);
    this.commit();
    return { ok: true };
  }

  /** O agente revisou a meta. "Pronto" só vale na segunda conferência, com provas. */
  report(paneId: string, report: GoalReport): GoalReportResult {
    const goal = this.goals.get(paneId);
    const reason = (report.reason ?? "").trim().slice(0, NOTE_LIMIT);
    const reply = (ok: boolean, message: string, achieved = false): GoalReportResult => ({ ok, achieved, message, reEntryCount: goal?.reminders ?? 0, ...(ok ? {} : { error: message }) });
    if (!goal) return reply(false, "Esta conversa não tem meta.");
    if (goal.status === "achieved") return reply(true, "Esta meta já foi dada como atingida.", true);
    const now = this.now();
    if (!report.satisfied) {
      const { claim: _claim, missing: _missing, blocked: _blocked, ...rest } = goal;
      this.put({ ...rest, ...(reason ? { missing: reason } : {}), ...(report.impossible ? { blocked: true } : {}), updatedAt: now });
      return reply(true, report.impossible
        ? "Registrado para a pessoa ver. A meta continua ativa: avance agora em tudo que não depende dela."
        : "Registrado. A meta continua ativa: faça agora o que falta em vez de encerrar o turno.");
    }
    const working = this.workingTeam(this.deps.snapshot(paneId));
    if (working.length) return reply(false, `Ainda não: ${working.map((member) => member.name).join(", ")} continua trabalhando. Espere o resultado e confira antes de concluir.`);
    if (reason.length < MIN_EVIDENCE) return reply(false, "Faltou a prova. Liste em reason cada requisito da meta e o que mostra que ele funciona (arquivo, teste rodado, resultado visto).");
    if (!goal.claim || now - goal.claim.at > CLAIM_MS) {
      this.put({ ...goal, claim: { at: now, evidence: reason }, updatedAt: now });
      return reply(true, "Quase lá: falta a segunda conferência. Releia a meta como um revisor que não acredita em você, abra ou rode cada entrega de novo e procure o requisito esquecido. Se tudo se confirmar, chame goal_judge outra vez com satisfied: true e o resultado dessa nova conferência. Se algo faltar, faça agora.");
    }
    if (goal.claim.evidence === reason) return reply(false, "Esta é a mesma resposta da primeira conferência. Confira de novo e diga o que você viu desta vez.");
    const { claim: _claim, missing: _missing, blocked: _blocked, pauseReason: _pause, ...rest } = goal;
    this.put({ ...rest, status: "achieved", evidence: reason, achievedAt: now, pendingStart: false, updatedAt: now });
    return reply(true, "Meta atingida. Os lembretes pararam. Conte à pessoa o que ficou pronto.", true);
  }

  async tick(): Promise<void> {
    if (this.ticking || this.deps.suspended?.()) return;
    this.ticking = true;
    try {
      for (const { paneId } of [...this.goals.values()]) {
        const goal = this.goals.get(paneId);
        if (goal?.status !== "active") continue;
        try { await this.check(goal); } catch (error) { console.error("[goals]", error); }
      }
    } finally {
      this.ticking = false;
      this.publish();
    }
  }

  private async check(goal: AgentGoal): Promise<void> {
    const now = this.now();
    const snapshot = this.deps.snapshot(goal.paneId);
    const phase = this.observe(goal, snapshot, now);
    if (phase !== "idle" && phase !== "stopped") return;
    const current = snapshot ? this.countProgress(goal, snapshot) : goal;
    if (now < this.dueAt(current, now) || now - this.bootAt < SETTLE_MS) return;
    if (!snapshot) { await this.open(current); return; }
    const reminder = current.pendingStart && current.reminders === 0 ? 0 : current.reminders + 1;
    const sent = this.deps.remind(goal.paneId, goalPrompt({
      paneId: goal.paneId, text: current.text, reminder, missing: current.missing, blocked: current.blocked,
      askedUser: snapshot.askedUser, stalls: current.stalls, team: snapshot.team,
    }));
    if (!sent.ok) return;
    const watch = this.watch(goal.paneId);
    watch.idleSince = undefined;
    // Sem prova de trabalho até a próxima checagem, este lembrete conta como parado.
    this.put({ ...current, pendingStart: false, reminders: reminder, lastReminderAt: now, stalls: current.stalls + 1, updatedAt: now });
  }

  private async open(goal: AgentGoal): Promise<void> {
    const opened = await this.deps.wake(goal.paneId);
    const current = this.goals.get(goal.paneId);
    if (current?.status !== "active") return;
    const now = this.now();
    if (!opened.ok) {
      // Conversa apagada ou agente que não foi salvo: não há o que reabrir.
      if (opened.error === "pane not found") this.put({ ...current, status: "paused", pauseReason: "closed", updatedAt: now });
      else this.put({ ...current, pendingStart: false, stalls: current.stalls + 1, lastReminderAt: now, updatedAt: now });
      return;
    }
    if (opened.paneId && opened.paneId !== goal.paneId) {
      this.goals.delete(goal.paneId);
      this.watches.delete(goal.paneId);
      this.put({ ...current, paneId: opened.paneId, pendingStart: true });
      return;
    }
    this.put({ ...current, pendingStart: true });
  }

  /** Um turno com ferramentas depois do lembrete, ou uma mensagem da pessoa, zera a espera. */
  private countProgress(goal: AgentGoal, snapshot: GoalSnapshot): AgentGoal {
    if (!goal.stalls || !goal.lastReminderAt) return goal;
    const watch = this.watch(goal.paneId);
    const turn = snapshot.lastTurn;
    const worked = turn && turn.at >= goal.lastReminderAt && turn.at !== watch.checkedTurn && turn.status !== "failed" && turn.steps > 0;
    const talked = snapshot.lastUserAt !== undefined && snapshot.lastUserAt > goal.lastReminderAt;
    // Terminal sem protocolo não informa os passos: conta como trabalho.
    if (!worked && !talked && snapshot.structured) return goal;
    if (turn) watch.checkedTurn = turn.at;
    const next = { ...goal, stalls: 0 };
    this.goals.set(goal.paneId, next);
    return next;
  }

  private watch(paneId: string): Watch {
    let watch = this.watches.get(paneId);
    if (!watch) this.watches.set(paneId, watch = {});
    return watch;
  }

  private workingTeam(snapshot: GoalSnapshot | undefined) {
    return (snapshot?.team ?? []).filter((member) => member.status === "working" && (member.idleSeconds ?? 0) < TEAM_SILENCE_SECONDS);
  }

  private phase(snapshot: GoalSnapshot | undefined): GoalPhase {
    if (!snapshot) return "stopped";
    if (snapshot.held) return "needs-user";
    if (snapshot.status === "working" || snapshot.queued > 0) return "working";
    return this.workingTeam(snapshot).length ? "team" : "idle";
  }

  /** Marca desde quando o agente está parado. */
  private observe(goal: AgentGoal, snapshot: GoalSnapshot | undefined, now: number): GoalPhase {
    const watch = this.watch(goal.paneId);
    const phase = this.phase(snapshot);
    watch.aliveSince = snapshot ? watch.aliveSince ?? now : undefined;
    if (phase === "idle" || phase === "stopped") watch.idleSince ??= now;
    else watch.idleSince = undefined;
    return phase;
  }

  private dueAt(goal: AgentGoal, now: number): number {
    const watch = this.watches.get(goal.paneId);
    if (goal.pendingStart) {
      // Recém-aberto: espera a sessão ficar pronta antes de escrever nela.
      return watch?.aliveSince !== undefined && watch.aliveSince > this.bootAt && goal.updatedAt < watch.aliveSince ? watch.aliveSince + SETTLE_MS : 0;
    }
    const interval = goal.intervalMinutes * MINUTE;
    // O primeiro lembrete sem resposta não pune; do segundo em diante a espera dobra.
    const wait = Math.min(interval * 2 ** Math.min(Math.max(0, goal.stalls - 1), 10), Math.max(interval, MAX_WAIT_MS));
    return Math.max(watch?.idleSince ?? now, goal.lastReminderAt ?? 0) + wait;
  }

  private view(goal: AgentGoal): GoalView {
    if (goal.status !== "active") return { ...goal };
    const phase = this.phase(this.deps.snapshot(goal.paneId));
    return { ...goal, phase, ...(phase === "idle" || phase === "stopped" ? { nextAt: this.dueAt(goal, this.now()) || this.now() } : {}) };
  }

  private put(goal: AgentGoal, checkNow = false): GoalResult {
    this.goals.set(goal.paneId, goal);
    this.commit();
    if (checkNow) void this.tick();
    return { ok: true, goal: this.view(goal) };
  }

  private commit(): void {
    try { this.deps.save([...this.goals.values()]); } catch (error) { console.error("[goals] não foi possível gravar", error); }
    this.publish();
  }

  private publish(): void {
    const goals = this.list();
    // nextAt anda com o relógio enquanto nada muda; não vale redesenhar por isso.
    const signature = JSON.stringify(goals.map((goal) => ({ ...goal, nextAt: goal.nextAt && Math.round(goal.nextAt / 5_000) })));
    if (signature === this.published) return;
    this.published = signature;
    this.deps.changed?.(goals);
  }
}
