/**
 * Monitor de FPS e travamentos do Codebrain (somente modo dev).
 *
 * Sinais coletados:
 * - FPS por segundo e duração de cada frame (requestAnimationFrame);
 * - frames travados (>= 50 ms) e congelamentos (>= 250 ms), com os scripts
 *   culpados vindos do Long Animation Frames API quando o Chromium informa;
 * - duração de cada ipcRenderer.invoke e as mensagens vindas do main por canal
 *   (medidas no preload, lidas por `codeBrainApp.devPerf.drain`);
 * - atraso do event loop, bloqueios e CPU por processo do main process;
 * - tarefas marcadas com `perfTask` / `measurePerfTask`.
 *
 * Fora de `start()` todas as funções públicas são no-op, então é seguro
 * chamar `perfTask` em código que também roda no app empacotado.
 */

export const STUTTER_MS = 50;
export const FREEZE_MS = 250;
export const IPC_SLOW_MS = 100;
const HISTORY_MS = 120_000;
const MAX_EVENTS = 300;
const TICK_MS = 1_000;
/** Tempo de espera antes de fechar uma tarefa, para os frames longos chegarem. */
const TASK_SETTLE_MS = 600;

export interface SecondSample {
  at: number;
  fps: number;
  worstFrameMs: number;
  stutters: number;
  freezes: number;
  blockedMs: number;
  heapMB: number | null;
  ipcCalls: number;
  incomingMsgs: number;
  mainP99: number | null;
  mainUtil: number | null;
}

export type PerfEvent =
  | { kind: "jank"; at: number; ms: number; severity: "stutter" | "freeze"; suspects: string[] }
  | { kind: "ipc-slow"; at: number; ms: number; channel: string; ok: boolean }
  | { kind: "main-stall"; at: number; ms: number }
  | { kind: "task"; at: number; ms: number; name: string; stutters: number; worstFrameMs: number; blockedMs: number };

export interface ChannelStat { channel: string; count: number; totalMs: number; maxMs: number; errors: number }
export interface IncomingStat { channel: string; count: number; chars: number; ms: number }
export interface TaskStat { name: string; count: number; totalMs: number; maxMs: number; stutters: number }

export interface MainSample {
  loop: { mean: number; p50: number; p99: number; max: number };
  utilization: number;
  stalls: Array<{ at: number; ms: number }>;
  processes: Array<{ pid: number; type: string; name?: string; cpu: number; memMB: number }>;
}

export interface PerfSummary {
  windowSeconds: number;
  fpsNow: number | null;
  fpsAvg: number | null;
  /** FPS equivalente ao percentil 99 da duração dos frames ("1% low"). */
  fps1Low: number | null;
  worstFrameMs: number;
  stutters: number;
  freezes: number;
  blockedMs: number;
}

interface LongFrame { start: number; end: number; blockingMs: number; scripts: string[] }
interface PendingTask { name: string; start: number; end: number }

type LoafScript = {
  invoker?: string;
  sourceURL?: string;
  sourceFunctionName?: string;
  sourceCharPosition?: number;
  duration: number;
};

// ── Funções puras (testadas em monitor.test.ts) ───────────────────────────

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** Rótulo curto de um script do Long Animation Frames: `função (arquivo:pos) 120ms`. */
export function scriptLabel(script: LoafScript): string {
  let file = "";
  if (script.sourceURL) {
    try {
      const url = new URL(script.sourceURL);
      file = url.pathname.split("/").filter(Boolean).slice(-2).join("/");
    } catch {
      file = script.sourceURL.split(/[?#]/)[0].split("/").slice(-2).join("/");
    }
  }
  const fn = script.sourceFunctionName || script.invoker || "anônimo";
  const where = file ? ` (${file}${script.sourceCharPosition && script.sourceCharPosition > 0 ? `:${script.sourceCharPosition}` : ""})` : "";
  return `${fn}${where} ${Math.round(script.duration)}ms`;
}

export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function summarizeFrames(frameMs: readonly number[], samples: readonly SecondSample[], windowSeconds: number): PerfSummary {
  const recent = samples.slice(-windowSeconds);
  const p99 = percentile(frameMs, 99);
  return {
    windowSeconds,
    fpsNow: recent.length ? recent[recent.length - 1].fps : null,
    fpsAvg: recent.length ? Math.round(recent.reduce((sum, s) => sum + s.fps, 0) / recent.length) : null,
    fps1Low: frameMs.length ? Math.round(1000 / Math.max(p99, 1)) : null,
    worstFrameMs: Math.round(frameMs.reduce((max, ms) => Math.max(max, ms), 0)),
    stutters: recent.reduce((sum, s) => sum + s.stutters, 0),
    freezes: recent.reduce((sum, s) => sum + s.freezes, 0),
    blockedMs: Math.round(recent.reduce((sum, s) => sum + s.blockedMs, 0)),
  };
}

// ── Monitor ───────────────────────────────────────────────────────────────

const epoch = (perfTime: number) => performance.timeOrigin + perfTime;

/** Animações rodando agora, agrupadas por nome, alvo e propriedades animadas. */
function domStats() {
  if (typeof document === "undefined") return null;
  const groups = new Map<string, { count: number; name: string; target: string; properties: string }>();
  for (const animation of document.getAnimations()) {
    if (animation.playState !== "running") continue;
    const effect = animation.effect as KeyframeEffect | null;
    const target = effect?.target as Element | null | undefined;
    const name = (animation as CSSAnimation).animationName ?? (animation as CSSTransition).transitionProperty ?? animation.constructor.name;
    const where = target ? `${target.tagName.toLowerCase()}.${String(target.getAttribute("class") ?? "").trim().split(/\s+/).slice(0, 2).join(".")}` : "?";
    let properties = "";
    try {
      properties = [...new Set(effect?.getKeyframes().flatMap(frame => Object.keys(frame).filter(key => !["offset", "easing", "composite", "computedOffset"].includes(key))) ?? [])].join(",");
    } catch { /* sem keyframes legíveis */ }
    const key = `${name}|${where}|${properties}`;
    const group = groups.get(key) ?? { count: 0, name, target: where, properties };
    group.count++;
    groups.set(key, group);
  }
  return {
    nodes: document.getElementsByTagName("*").length,
    runningAnimations: [...groups.values()].reduce((sum, g) => sum + g.count, 0),
    animations: [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 40),
  };
}

class DevPerfMonitor {
  started = false;
  startedAt = 0;
  version = 0;
  samples: SecondSample[] = [];
  events: PerfEvent[] = [];
  lastMain: MainSample | null = null;
  attribution: "long-animation-frame" | "longtask" | "none" = "none";

  private frames: Array<{ at: number; ms: number }> = [];
  private longFrames: LongFrame[] = [];
  private ipc = new Map<string, ChannelStat>();
  private incoming = new Map<string, IncomingStat>();
  private tasks = new Map<string, TaskStat>();
  private pendingTasks: PendingTask[] = [];
  private unresolvedJanks: Array<{ event: Extract<PerfEvent, { kind: "jank" }>; tries: number }> = [];
  private listeners = new Set<() => void>();

  private raf = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private observer: PerformanceObserver | undefined;
  private lastFrame: number | null = null;
  private secStart = 0;
  private sec = { frames: 0, worst: 0, stutters: 0, freezes: 0, blocked: 0 };
  private ticking = false;

  start(): void {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    this.startedAt = Date.now();
    this.secStart = performance.now();
    this.raf = requestAnimationFrame(this.onFrame);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.observeLongFrames();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    cancelAnimationFrame(this.raf);
    clearInterval(this.timer);
    this.observer?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  reset(): void {
    this.samples = [];
    this.events = [];
    this.frames = [];
    this.longFrames = [];
    this.ipc.clear();
    this.incoming.clear();
    this.tasks.clear();
    this.unresolvedJanks = [];
    this.startedAt = Date.now();
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  finishTask(name: string, start: number, end: number): void {
    if (this.started) this.pendingTasks.push({ name, start, end });
  }

  summary(windowSeconds = 60): PerfSummary {
    const since = Date.now() - windowSeconds * 1000;
    const frameMs = this.frames.filter(f => f.at >= since).map(f => f.ms);
    return summarizeFrames(frameMs, this.samples, windowSeconds);
  }

  ipcStats(): ChannelStat[] {
    return [...this.ipc.values()].sort((a, b) => b.maxMs - a.maxMs);
  }

  incomingStats(): IncomingStat[] {
    return [...this.incoming.values()].sort((a, b) => b.ms - a.ms || b.count - a.count);
  }

  taskStats(): TaskStat[] {
    return [...this.tasks.values()].sort((a, b) => b.maxMs - a.maxMs);
  }

  exportSession() {
    return {
      app: "codebrain",
      startedAt: new Date(this.startedAt).toISOString(),
      exportedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      attribution: this.attribution,
      thresholds: { stutterMs: STUTTER_MS, freezeMs: FREEZE_MS, ipcSlowMs: IPC_SLOW_MS },
      summary60s: this.summary(60),
      summary120s: this.summary(120),
      samples: this.samples,
      events: this.events,
      ipc: this.ipcStats(),
      incoming: this.incomingStats(),
      tasks: this.taskStats(),
      main: this.lastMain,
      dom: domStats(),
    };
  }

  // ── coleta ──

  private onFrame = (now: number): void => {
    if (this.lastFrame !== null && document.visibilityState === "visible") {
      const ms = now - this.lastFrame;
      const at = epoch(now);
      this.frames.push({ at, ms });
      this.sec.frames++;
      if (ms > this.sec.worst) this.sec.worst = ms;
      if (ms >= STUTTER_MS) {
        const severity = ms >= FREEZE_MS ? "freeze" : "stutter";
        if (severity === "freeze") this.sec.freezes++;
        else this.sec.stutters++;
        const event: PerfEvent = { kind: "jank", at: epoch(this.lastFrame), ms: Math.round(ms), severity, suspects: [] };
        this.pushEvent(event);
        this.unresolvedJanks.push({ event, tries: 0 });
      }
    }
    this.lastFrame = now;
    this.raf = requestAnimationFrame(this.onFrame);
  };

  private onVisibility = (): void => {
    // Janela oculta não desenha: o intervalo não conta como travamento.
    this.lastFrame = null;
  };

  private observeLongFrames(): void {
    const supported = (PerformanceObserver as unknown as { supportedEntryTypes?: string[] }).supportedEntryTypes ?? [];
    const type = supported.includes("long-animation-frame") ? "long-animation-frame" : supported.includes("longtask") ? "longtask" : null;
    if (!type) return;
    this.attribution = type;
    this.observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const loaf = entry as PerformanceEntry & { blockingDuration?: number; scripts?: LoafScript[] };
        const blockingMs = loaf.blockingDuration ?? Math.max(0, entry.duration - 50);
        const scripts = (loaf.scripts ?? [])
          .filter(s => s.duration >= 5)
          .sort((a, b) => b.duration - a.duration)
          .slice(0, 3)
          .map(scriptLabel);
        this.longFrames.push({ start: epoch(entry.startTime), end: epoch(entry.startTime + entry.duration), blockingMs, scripts });
        this.sec.blocked += blockingMs;
      }
    });
    try {
      this.observer.observe({ type, buffered: false });
    } catch {
      this.attribution = "none";
    }
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const nowPerf = performance.now();
      const elapsed = Math.max(1, nowPerf - this.secStart);
      this.secStart = nowPerf;
      const visible = document.visibilityState === "visible";
      const sec = this.sec;
      this.sec = { frames: 0, worst: 0, stutters: 0, freezes: 0, blocked: 0 };

      const bridge = window.codeBrainApp?.devPerf;
      const drained = bridge?.drain() ?? { calls: [], incoming: [] };
      for (const call of drained.calls) this.recordIpc(call);
      let incomingMsgs = 0;
      for (const msg of drained.incoming) {
        incomingMsgs += msg.count;
        const stat = this.incoming.get(msg.channel) ?? { channel: msg.channel, count: 0, chars: 0, ms: 0 };
        stat.count += msg.count;
        stat.chars += msg.chars;
        stat.ms += msg.ms;
        this.incoming.set(msg.channel, stat);
      }

      let main: MainSample | null = null;
      try {
        main = (await bridge?.main()) ?? null;
      } catch {
        main = null;
      }
      if (main) {
        this.lastMain = main;
        for (const stall of main.stalls) this.pushEvent({ kind: "main-stall", at: stall.at, ms: stall.ms });
      }

      if (visible) {
        const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
        this.samples.push({
          at: Date.now(),
          fps: Math.round((sec.frames * 1000) / elapsed),
          worstFrameMs: Math.round(sec.worst),
          stutters: sec.stutters,
          freezes: sec.freezes,
          blockedMs: Math.round(sec.blocked),
          heapMB: memory ? Math.round(memory.usedJSHeapSize / 1048576) : null,
          ipcCalls: drained.calls.length,
          incomingMsgs,
          mainP99: main?.loop.p99 ?? null,
          mainUtil: main?.utilization ?? null,
        });
      }

      this.resolveJanks();
      this.settleTasks();
      this.prune();
      this.emit();
    } finally {
      this.ticking = false;
    }
  }

  private recordIpc(call: { channel: string; start: number; ms: number; ok: boolean }): void {
    const stat = this.ipc.get(call.channel) ?? { channel: call.channel, count: 0, totalMs: 0, maxMs: 0, errors: 0 };
    stat.count++;
    stat.totalMs += call.ms;
    stat.maxMs = Math.max(stat.maxMs, call.ms);
    if (!call.ok) stat.errors++;
    this.ipc.set(call.channel, stat);
    if (call.ms >= IPC_SLOW_MS) {
      this.pushEvent({ kind: "ipc-slow", at: epoch(call.start), ms: Math.round(call.ms), channel: call.channel, ok: call.ok });
    }
  }

  /** Liga cada frame travado aos scripts do frame longo e às tarefas em andamento. */
  private resolveJanks(): void {
    const remaining: typeof this.unresolvedJanks = [];
    for (const item of this.unresolvedJanks) {
      const { event } = item;
      const end = event.at + event.ms;
      const suspects = new Set<string>();
      for (const frame of this.longFrames) {
        if (overlaps(event.at, end, frame.start, frame.end)) frame.scripts.forEach(s => suspects.add(s));
      }
      for (const task of this.pendingTasks) {
        if (overlaps(event.at, end, task.start, task.end)) suspects.add(`tarefa: ${task.name}`);
      }
      event.suspects = [...suspects].slice(0, 5);
      item.tries++;
      if (event.suspects.length === 0 && item.tries < 3) remaining.push(item);
    }
    this.unresolvedJanks = remaining;
  }

  private settleTasks(): void {
    const now = Date.now();
    const keep: PendingTask[] = [];
    for (const task of this.pendingTasks) {
      if (now - task.end < TASK_SETTLE_MS) {
        keep.push(task);
        continue;
      }
      const frames = this.frames.filter(f => f.at - f.ms < task.end && f.at > task.start);
      const stutters = frames.filter(f => f.ms >= STUTTER_MS).length;
      const worstFrameMs = Math.round(frames.reduce((max, f) => Math.max(max, f.ms), 0));
      const blockedMs = Math.round(
        this.longFrames.filter(f => overlaps(task.start, task.end, f.start, f.end)).reduce((sum, f) => sum + f.blockingMs, 0),
      );
      const ms = task.end - task.start;
      this.pushEvent({ kind: "task", at: task.start, ms, name: task.name, stutters, worstFrameMs, blockedMs });
      const stat = this.tasks.get(task.name) ?? { name: task.name, count: 0, totalMs: 0, maxMs: 0, stutters: 0 };
      stat.count++;
      stat.totalMs += ms;
      stat.maxMs = Math.max(stat.maxMs, ms);
      stat.stutters += stutters;
      this.tasks.set(task.name, stat);
    }
    this.pendingTasks = keep;
  }

  private prune(): void {
    const cutoff = Date.now() - HISTORY_MS;
    const firstFrame = this.frames.findIndex(f => f.at >= cutoff);
    if (firstFrame > 0) this.frames.splice(0, firstFrame);
    else if (firstFrame === -1) this.frames = [];
    this.longFrames = this.longFrames.filter(f => f.end >= cutoff);
    if (this.samples.length > HISTORY_MS / TICK_MS) this.samples.splice(0, this.samples.length - HISTORY_MS / TICK_MS);
  }

  private pushEvent(event: PerfEvent): void {
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  private emit(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

export const devPerfMonitor = new DevPerfMonitor();

const noop = () => {};

/** Marca o início de uma tarefa. Chame a função devolvida quando ela terminar. */
export function perfTask(name: string): () => void {
  if (!devPerfMonitor.started) return noop;
  const start = Date.now();
  return () => devPerfMonitor.finishTask(name, start, Date.now());
}

/** Mede uma tarefa síncrona ou assíncrona e devolve o resultado dela. */
export async function measurePerfTask<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  const end = perfTask(name);
  try {
    return await fn();
  } finally {
    end();
  }
}
