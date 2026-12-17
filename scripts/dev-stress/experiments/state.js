// Retrato do renderer para comparar antes e depois de recarregar.
const running = document.getAnimations().filter((a) => a.playState === "running");
const byName = {};
for (const a of running) byName[a.animationName ?? a.constructor.name] = (byName[a.animationName ?? a.constructor.name] ?? 0) + 1;
const rows = [...document.querySelectorAll(".sidebar-agent-item")];
const vh = innerHeight;
const onScreen = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.bottom > 0 && b.top < vh && b.height > 0; }).length;
const animatedOffscreen = running.filter((a) => { const t = a.effect?.target; const row = t?.closest?.(".sidebar-agent-item"); if (!row) return false; const b = row.getBoundingClientRect(); return b.bottom < 0 || b.top > vh; }).length;
const outsideRows = running.filter((a) => !a.effect?.target?.closest?.(".sidebar-agent-item"));
const outsideWhere = {};
for (const a of outsideRows) { const t = a.effect.target; const k = `${a.animationName}@${(t.closest("[class]")?.className?.baseVal ?? t.closest("[class]")?.className ?? "").toString().split(" ")[0]}`; outsideWhere[k] = (outsideWhere[k] ?? 0) + 1; }
return {
  running: running.length, byName, rows: rows.length, onScreen,
  marked: rows.filter((r) => r.hasAttribute("data-offscreen")).length,
  animatedOffscreen, outsideWhere,
  xterm: document.querySelectorAll(".xterm").length, canvases: document.querySelectorAll("canvas").length,
  nodes: document.getElementsByTagName("*").length, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
};
