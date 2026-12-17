// Mediana de FPS em 8 janelas de 3 s, com o fogo e as animações contados.
const measure = (ms) => new Promise((resolve) => {
  const frames = [];
  let last = performance.now();
  const start = last;
  const tick = (now) => {
    frames.push(now - last);
    last = now;
    if (now - start < ms) requestAnimationFrame(tick);
    else {
      const sorted = [...frames].sort((a, b) => a - b);
      resolve({ fps: Math.round((frames.length * 1000) / (now - start)), p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0) });
    }
  };
  requestAnimationFrame(tick);
  setTimeout(() => resolve({ fps: frames.length / (ms / 1000), p95: 999 }), ms + 2000);
});
const runs = [];
for (let i = 0; i < 8; i++) runs.push(await measure(3000));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const running = document.getAnimations().filter((a) => a.playState === "running");
const visibleRows = [...document.querySelectorAll(".sidebar-agent-item:not([data-offscreen])")];
return {
  medianFps: median(runs.map((r) => r.fps)),
  medianP95: median(runs.map((r) => r.p95)),
  runs: runs.map((r) => r.fps),
  rows: document.querySelectorAll(".sidebar-agent-item").length,
  visibleRows: visibleRows.length,
  heated: document.querySelectorAll(".agent-avatar[data-heat]").length,
  visibleFlames: visibleRows.reduce((n, r) => n + r.querySelectorAll(".agent-avatar-flame").length, 0),
  runningAnimations: running.length,
  runningFire: running.filter((a) => /flicker|spark|fire-glow/.test(a.animationName ?? "")).length,
};
