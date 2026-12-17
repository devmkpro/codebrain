// FPS e p95 do frame em 3 janelas de 5 s, mais as animações rodando agora.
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
      resolve({ fps: Math.round((frames.length * 1000) / (now - start)), p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0), long: frames.filter((f) => f >= 50).length });
    }
  };
  requestAnimationFrame(tick);
  setTimeout(() => resolve({ fps: frames.length, timeout: true }), ms + 2000);
});
const runs = [];
for (let i = 0; i < 3; i++) runs.push(await measure(5000));
const byName = {};
for (const a of document.getAnimations()) if (a.playState === "running") byName[a.animationName ?? a.constructor.name] = (byName[a.animationName ?? a.constructor.name] ?? 0) + 1;
return { runs, running: byName, nodes: document.getElementsByTagName("*").length };
