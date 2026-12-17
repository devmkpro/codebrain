import React, { useEffect, useState, useSyncExternalStore } from "react";
import { devPerfMonitor, FREEZE_MS, IPC_SLOW_MS, STUTTER_MS, type PerfEvent, type SecondSample } from "./monitor";

const HIDDEN_KEY = "codebrain.devperf.hidden";
const EXPANDED_KEY = "codebrain.devperf.expanded";

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean): void {
  try { localStorage.setItem(key, value ? "1" : "0"); } catch { /* ignore */ }
}

function fpsColor(fps: number | null): string {
  if (fps === null) return "text-slate-500";
  if (fps >= 50) return "text-emerald-400";
  if (fps >= 30) return "text-amber-400";
  return "text-red-400";
}

function msColor(ms: number | null, warn: number, bad: number): string {
  if (ms === null) return "text-slate-500";
  if (ms >= bad) return "text-red-400";
  if (ms >= warn) return "text-amber-400";
  return "text-emerald-400";
}

function Sparkline({ samples, pick, max, color }: { samples: SecondSample[]; pick: (s: SecondSample) => number | null; max: number; color: string }) {
  const width = 260;
  const height = 36;
  const values = samples.slice(-120).map(pick);
  if (values.length < 2) return <div className="h-9 text-[9px] text-slate-600">coletando…</div>;
  const top = Math.max(max, ...values.map(v => v ?? 0));
  const step = width / (values.length - 1);
  const points = values.map((v, i) => `${(i * step).toFixed(1)},${(height - ((v ?? 0) / top) * height).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} className="block">
      <line x1={0} x2={width} y1={height - (max / top) * height} y2={height - (max / top) * height} stroke="rgba(255,255,255,0.08)" />
      <polyline points={points} fill="none" stroke={color} strokeWidth={1.2} />
    </svg>
  );
}

function time(at: number): string {
  return new Date(at).toLocaleTimeString("pt-BR", { hour12: false });
}

function describe(event: PerfEvent): { label: string; detail: string; color: string } {
  switch (event.kind) {
    case "jank":
      return {
        label: event.severity === "freeze" ? `congelou ${event.ms}ms` : `travou ${event.ms}ms`,
        detail: event.suspects.length ? event.suspects.join(" · ") : "sem atribuição",
        color: event.severity === "freeze" ? "text-red-400" : "text-amber-400",
      };
    case "ipc-slow":
      return { label: `IPC ${event.ms}ms`, detail: `${event.channel}${event.ok ? "" : " (erro)"}`, color: "text-sky-400" };
    case "main-stall":
      return { label: `main ${event.ms}ms`, detail: "event loop do main process bloqueado", color: "text-fuchsia-400" };
    case "task":
      return {
        label: `${event.name} ${event.ms}ms`,
        detail: `${event.stutters} travadas · pior frame ${event.worstFrameMs}ms · bloqueado ${event.blockedMs}ms`,
        color: event.stutters > 0 ? "text-amber-300" : "text-slate-300",
      };
  }
}

function downloadSession(): void {
  const data = JSON.stringify(devPerfMonitor.exportSession(), null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `codebrain-perf-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-2 border-t border-white/5 pt-1.5">
      <div className="mb-1 text-[9px] uppercase tracking-widest text-slate-600">{title}</div>
      {children}
    </div>
  );
}

export function DevPerfOverlay() {
  useSyncExternalStore(devPerfMonitor.subscribe, devPerfMonitor.getVersion);
  const [hidden, setHidden] = useState(() => readFlag(HIDDEN_KEY, false));
  const [expanded, setExpanded] = useState(() => readFlag(EXPANDED_KEY, false));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setHidden(value => {
          writeFlag(HIDDEN_KEY, !value);
          return !value;
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (hidden) return null;

  const s = devPerfMonitor.summary(60);
  const main = devPerfMonitor.lastMain;
  const toggleExpanded = () => {
    writeFlag(EXPANDED_KEY, !expanded);
    setExpanded(!expanded);
  };

  return (
    <div className="pointer-events-auto fixed bottom-2 left-2 z-[10000] select-none rounded-lg border border-white/10 bg-black/90 font-mono text-[10px] text-slate-300 shadow-2xl backdrop-blur-sm">
      <button type="button" onClick={toggleExpanded} title="Ctrl+Alt+P oculta" className="flex items-center gap-2 px-2 py-1">
        <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-500">dev</span>
        <span>FPS <b className={fpsColor(s.fpsNow)}>{s.fpsNow ?? "–"}</b></span>
        <span>1% <b className={fpsColor(s.fps1Low)}>{s.fps1Low ?? "–"}</b></span>
        <span>trav <b className={s.stutters + s.freezes > 0 ? "text-amber-400" : "text-slate-400"}>{s.stutters + s.freezes}</b></span>
        <span>main <b className={msColor(main?.loop.p99 ?? null, 30, 100)}>{main ? `${main.loop.p99}ms` : "–"}</b></span>
      </button>

      {expanded && (
        <div className="w-[300px] px-3 pb-3">
          <Section title="Renderer · últimos 60 s">
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              <span>FPS médio <b className={fpsColor(s.fpsAvg)}>{s.fpsAvg ?? "–"}</b></span>
              <span>1% low <b className={fpsColor(s.fps1Low)}>{s.fps1Low ?? "–"}</b></span>
              <span>travadas (≥{STUTTER_MS}ms) <b>{s.stutters}</b></span>
              <span>congelou (≥{FREEZE_MS}ms) <b className={s.freezes ? "text-red-400" : ""}>{s.freezes}</b></span>
              <span>pior frame <b className={msColor(s.worstFrameMs, STUTTER_MS, FREEZE_MS)}>{s.worstFrameMs}ms</b></span>
              <span>bloqueado <b>{s.blockedMs}ms</b></span>
              <span>heap JS <b>{devPerfMonitor.samples.at(-1)?.heapMB ?? "–"} MiB</b></span>
              <span className="text-slate-500">atrib. {devPerfMonitor.attribution === "long-animation-frame" ? "LoAF" : devPerfMonitor.attribution}</span>
            </div>
            <div className="mt-1"><Sparkline samples={devPerfMonitor.samples} pick={x => x.fps} max={60} color="#34d399" /></div>
          </Section>

          <Section title="Main process">
            {main ? (
              <>
                <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                  <span>loop p99 <b className={msColor(main.loop.p99, 30, 100)}>{main.loop.p99}ms</b></span>
                  <span>loop máx <b className={msColor(main.loop.max, 50, 200)}>{main.loop.max}ms</b></span>
                  <span>ocupado <b>{Math.round(main.utilization * 100)}%</b></span>
                </div>
                <div className="mt-1"><Sparkline samples={devPerfMonitor.samples} pick={x => x.mainP99} max={50} color="#e879f9" /></div>
                <div className="mt-1 space-y-0.5">
                  {[...main.processes].sort((a, b) => b.cpu - a.cpu).slice(0, 4).map(p => (
                    <div key={p.pid} className="flex justify-between">
                      <span className="truncate text-slate-400">{p.name || p.type} <span className="text-slate-600">{p.pid}</span></span>
                      <span>{p.cpu}% · {p.memMB} MiB</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-slate-600">sem dados do main (canal devperf:main)</div>
            )}
          </Section>

          <Section title={`IPC mais lento (alerta ≥${IPC_SLOW_MS}ms)`}>
            {devPerfMonitor.ipcStats().slice(0, 5).map(c => (
              <div key={c.channel} className="flex justify-between">
                <span className="truncate text-slate-400">{c.channel}</span>
                <span className={msColor(c.maxMs, IPC_SLOW_MS, 500)}>máx {Math.round(c.maxMs)} · méd {Math.round(c.totalMs / c.count)} · {c.count}x</span>
              </div>
            ))}
          </Section>

          <Section title="Mensagens do main (tempo nos handlers)">
            {devPerfMonitor.incomingStats().slice(0, 5).map(c => (
              <div key={c.channel} className="flex justify-between">
                <span className="truncate text-slate-400">{c.channel}</span>
                <span>{Math.round(c.ms)}ms · {c.count}x · {Math.round(c.chars / 1024)} KiB</span>
              </div>
            ))}
          </Section>

          {devPerfMonitor.taskStats().length > 0 && (
            <Section title="Tarefas">
              {devPerfMonitor.taskStats().slice(0, 5).map(t => (
                <div key={t.name} className="flex justify-between">
                  <span className="truncate text-slate-400">{t.name}</span>
                  <span>máx {Math.round(t.maxMs)} · méd {Math.round(t.totalMs / t.count)} · trav {t.stutters}</span>
                </div>
              ))}
            </Section>
          )}

          <Section title="Eventos recentes">
            <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
              {devPerfMonitor.events.slice(-12).reverse().map((event, index) => {
                const d = describe(event);
                return (
                  <div key={`${event.at}-${index}`} className="leading-tight">
                    <span className="text-slate-600">{time(event.at)} </span>
                    <span className={d.color}>{d.label}</span>
                    <div className="break-all text-[9px] text-slate-500">{d.detail}</div>
                  </div>
                );
              })}
              {devPerfMonitor.events.length === 0 && <div className="text-slate-600">nenhum travamento</div>}
            </div>
          </Section>

          <div className="mt-2 flex gap-2">
            <button type="button" onClick={downloadSession} className="rounded border border-white/10 px-2 py-0.5 hover:bg-white/10">Exportar JSON</button>
            <button type="button" onClick={() => devPerfMonitor.reset()} className="rounded border border-white/10 px-2 py-0.5 hover:bg-white/10">Limpar</button>
          </div>
        </div>
      )}
    </div>
  );
}
