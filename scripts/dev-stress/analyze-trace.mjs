#!/usr/bin/env node
/**
 * Resume um trace do Chromium: tempo por tipo de evento no thread principal
 * do renderer (layout, estilo, pintura, scripts) e as tarefas mais longas.
 *
 *   node scripts/dev-stress/analyze-trace.mjs <trace.json>
 */
import fs from "node:fs";

const raw = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const events = Array.isArray(raw) ? raw : raw.traceEvents;
// Eventos B/E viram X com duração, para somar junto com os completos.
const stacks = new Map();
for (const e of [...events]) {
  const key = `${e.pid}:${e.tid}`;
  if (e.ph === "B") { const s = stacks.get(key) ?? []; s.push(e); stacks.set(key, s); }
  else if (e.ph === "E") { const b = stacks.get(key)?.pop(); if (b) events.push({ ...b, ph: "X", dur: e.ts - b.ts }); }
}
const names = new Map();
for (const e of events) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args?.name);
const isMain = e => names.get(`${e.pid}:${e.tid}`) === "CrRendererMain";
const pids = new Set(events.filter(isMain).map(e => e.pid));
console.log(`processos de renderer: ${[...pids].join(", ")}`);

for (const pid of pids) {
  const byName = new Map();
  const tasks = [];
  for (const e of events) {
    if (e.pid !== pid || !isMain(e) || e.ph !== "X" || typeof e.dur !== "number") continue;
    const cur = byName.get(e.name) ?? { n: 0, ms: 0 };
    cur.n++; cur.ms += e.dur / 1000;
    byName.set(e.name, cur);
    if (e.name === "RunTask" || e.name === "ThreadControllerImpl::RunTask") tasks.push(e.dur / 1000);
  }
  const span = events.filter(e => e.pid === pid && e.ts).reduce((acc, e) => [Math.min(acc[0], e.ts), Math.max(acc[1], e.ts)], [Infinity, 0]);
  console.log(`\nrenderer ${pid} · janela ${((span[1] - span[0]) / 1e6).toFixed(1)} s · tarefas ≥50ms: ${tasks.filter(t => t >= 50).length}`);
  const interesting = [...byName].filter(([n]) => !/^(RunTask|ThreadControllerImpl::RunTask|ThreadPool|TaskGraph)/.test(n)).sort((a, b) => b[1].ms - a[1].ms).slice(0, 25);
  for (const [n, v] of interesting) console.log(`  ${String(Math.round(v.ms)).padStart(7)} ms  ${String(v.n).padStart(6)}x  ${n}`);
}

// Estatísticas de seletor (categoria disabled-by-default-blink.debug).
const selectors = new Map();
for (const e of events) {
  const stats = e.name === "SelectorStats" ? e.args?.selector_stats?.selector_timings : null;
  if (!Array.isArray(stats)) continue;
  for (const s of stats) {
    const cur = selectors.get(s.selector) ?? { ms: 0, attempts: 0, matches: 0 };
    cur.ms += (s["elapsed (us)"] ?? 0) / 1000;
    cur.attempts += s.match_attempts ?? 0;
    cur.matches += s.match_count ?? 0;
    selectors.set(s.selector, cur);
  }
}
if (selectors.size) {
  console.log(`\nseletores mais caros (${selectors.size} medidos):`);
  for (const [sel, v] of [...selectors].sort((a, b) => b[1].ms - a[1].ms).slice(0, 30)) {
    console.log(`  ${v.ms.toFixed(0).padStart(6)} ms  tent ${String(v.attempts).padStart(9)}  ok ${String(v.matches).padStart(7)}  ${sel.slice(0, 150)}`);
  }
}

// Motivos de invalidação de estilo.
const reasons = new Map();
for (const e of events) {
  const data = e.args?.data;
  if (!data || !/Invalidation|ScheduleStyleRecalculation|StyleRecalcInvalidationTracking/.test(e.name)) continue;
  const key = `${e.name}: ${data.reason ?? data.changedAttribute ?? data.changedClass ?? data.changedPseudo ?? data.invalidationSet ?? ""} ${data.nodeName ?? ""}`.trim();
  reasons.set(key, (reasons.get(key) ?? 0) + 1);
}
if (reasons.size) {
  console.log("\ninvalidações mais frequentes:");
  for (const [k, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${String(n).padStart(6)}x  ${String(k).slice(0, 170)}`);
}
