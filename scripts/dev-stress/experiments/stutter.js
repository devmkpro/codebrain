// 30 s seguidos: FPS, quadros longos (≥ 50 ms e ≥ 100 ms), pior quadro e heap.
const frames = [];
await new Promise((resolve) => {
  let last = performance.now();
  const start = last;
  const tick = (now) => {
    frames.push(now - last);
    last = now;
    if (now - start < 30000) requestAnimationFrame(tick);
    else resolve();
  };
  requestAnimationFrame(tick);
  setTimeout(resolve, 33000);
});
const sorted = [...frames].sort((a, b) => a - b);
const pct = (p) => Math.round(sorted[Math.floor(sorted.length * p)] ?? 0);
return {
  fps: Math.round(frames.length / 30),
  p50: pct(0.5),
  p95: pct(0.95),
  p99: pct(0.99),
  over50: frames.filter((f) => f >= 50).length,
  over100: frames.filter((f) => f >= 100).length,
  worst: Math.round(sorted.at(-1) ?? 0),
  heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
  nodes: document.getElementsByTagName("*").length,
};
