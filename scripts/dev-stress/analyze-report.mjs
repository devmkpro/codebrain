#!/usr/bin/env node
/**
 * Resume um relatório do monitor de desempenho (report-latest.json ou um
 * JSON exportado pelo overlay): FPS, travamentos, suspeitos mais frequentes,
 * IPC lento e canais do main que mais custam no renderer.
 *
 *   node scripts/dev-stress/analyze-report.mjs <arquivo.json>
 */
import fs from "node:fs";

const file = process.argv[2];
if (!file) { console.error("uso: analyze-report.mjs <arquivo.json>"); process.exit(1); }
const r = JSON.parse(fs.readFileSync(file, "utf8"));
const top = (map, n = 12) => [...map].sort((a, b) => b[1].ms - a[1].ms).slice(0, n);

console.log(`sessão ${r.startedAt} → ${r.exportedAt} · atribuição ${r.attribution}`);
console.log("resumo 60s:", JSON.stringify(r.summary60s));
console.log("resumo 120s:", JSON.stringify(r.summary120s));
const visible = r.samples.length;
console.log(`segundos visíveis: ${visible} · FPS médio ${Math.round(r.samples.reduce((s, x) => s + x.fps, 0) / Math.max(1, visible))}`);
console.log(`heap JS: ${r.samples.at(0)?.heapMB} → ${r.samples.at(-1)?.heapMB} MiB · mensagens do main/s: ${Math.round(r.samples.reduce((s, x) => s + x.incomingMsgs, 0) / Math.max(1, visible))} · IPC invoke/s: ${Math.round(r.samples.reduce((s, x) => s + x.ipcCalls, 0) / Math.max(1, visible))}`);

const janks = r.events.filter(e => e.kind === "jank");
const totalJankMs = janks.reduce((s, e) => s + e.ms, 0);
console.log(`\ntravamentos no buffer: ${janks.length} (${janks.filter(j => j.severity === "freeze").length} congelamentos), ${totalJankMs} ms no total`);
const suspects = new Map();
for (const j of janks) {
  const names = j.suspects.length ? j.suspects : ["(sem atribuição)"];
  for (const s of names) {
    const key = s.replace(/\s\d+ms$/, "").replace(/:\d+\)/, ")");
    const cur = suspects.get(key) ?? { n: 0, ms: 0 };
    cur.n++; cur.ms += j.ms;
    suspects.set(key, cur);
  }
}
console.log("suspeitos (por tempo de travamento):");
for (const [k, v] of top(suspects, 15)) console.log(`  ${String(v.ms).padStart(6)} ms  ${String(v.n).padStart(4)}x  ${k}`);

console.log("\nmensagens do main (tempo nos handlers do renderer):");
for (const c of r.incoming.slice(0, 12)) console.log(`  ${String(Math.round(c.ms)).padStart(6)} ms  ${String(c.count).padStart(7)}x  ${String(Math.round(c.chars / 1024)).padStart(7)} KiB  ${c.channel}`);
console.log("\nIPC invoke (por tempo total):");
for (const c of [...r.ipc].sort((a, b) => b.totalMs - a.totalMs).slice(0, 12)) console.log(`  total ${String(Math.round(c.totalMs)).padStart(7)} ms  máx ${String(Math.round(c.maxMs)).padStart(5)}  ${String(c.count).padStart(6)}x  ${c.channel}`);
const stalls = r.events.filter(e => e.kind === "main-stall");
console.log(`\nbloqueios do main: ${stalls.length}, maior ${Math.max(0, ...stalls.map(s => s.ms))} ms · loop p99 atual ${r.main?.loop?.p99} ms`);
