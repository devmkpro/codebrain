#!/usr/bin/env node
/**
 * Resume um .cpuprofile: funções com mais tempo próprio (self) e mais tempo
 * total (incluindo o que chamam), com arquivo e linha.
 *
 *   node scripts/dev-stress/analyze-profile.mjs <arquivo.cpuprofile> [n]
 */
import fs from "node:fs";

const [file, nArg] = process.argv.slice(2);
const N = Number(nArg) || 25;
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const nodes = new Map(profile.nodes.map(n => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);

const dt = new Map();
for (let i = 0; i < profile.samples.length; i++) {
  const id = profile.samples[i];
  dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i + 1] ?? profile.timeDeltas[i] ?? 0) / 1000);
}
const label = n => {
  const f = n.callFrame;
  const url = (f.url || "").replace(/^.*\/(out|node_modules)\//, "$1/").replace(/^file:\/\/\/?/, "");
  return `${f.functionName || "(anônima)"}  ${url}${f.lineNumber >= 0 ? `:${f.lineNumber + 1}` : ""}`;
};
const self = new Map();
const total = new Map();
for (const [id, ms] of dt) {
  const n = nodes.get(id);
  const key = label(n);
  self.set(key, (self.get(key) ?? 0) + ms);
  const seen = new Set();
  for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
    const k = label(nodes.get(cur));
    if (seen.has(k)) continue;
    seen.add(k);
    total.set(k, (total.get(k) ?? 0) + ms);
  }
}
const all = [...dt.values()].reduce((a, b) => a + b, 0);
const idle = [...self].filter(([k]) => /^\((idle|program|garbage collector)\)/.test(k)).map(([k, v]) => `${k.split("  ")[0]} ${Math.round(v)}ms`).join(" · ");
console.log(`amostrado: ${Math.round(all)} ms · ${idle}`);
const print = (title, map) => {
  console.log(`\n${title}`);
  for (const [k, v] of [...map].filter(([k]) => !/^\((idle|program|root)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, N)) {
    console.log(`  ${String(Math.round(v)).padStart(7)} ms  ${(100 * v / all).toFixed(1).padStart(5)}%  ${k}`);
  }
};
print("tempo próprio (self):", self);
print("tempo total (com chamadas):", total);
