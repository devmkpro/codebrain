// Mede o ganho de parar as animações das linhas da sidebar fora da tela.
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
  setTimeout(() => resolve({ fps: frames.length, timeout: true }), ms + 2000);
});
const rows = [...document.querySelectorAll(".sidebar-agent-item")];
const vh = window.innerHeight;
const off = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.bottom < 0 || b.top > vh || b.height === 0; });
const animsIn = (els) => document.getAnimations().filter((a) => a.playState === "running" && els.some((r) => r.contains(a.effect?.target))).length;
const out = { rows: rows.length, offscreen: off.length, animsOffscreen: animsIn(off), animsOnscreen: animsIn(rows.filter((r) => !off.includes(r))), running: document.getAnimations().filter((a) => a.playState === "running").length };
out.base = await measure(4000);
const style = document.createElement("style");
style.textContent = "[data-perf-off], [data-perf-off] *, [data-perf-off] *::before, [data-perf-off] *::after { animation-play-state: paused !important; }";
document.head.appendChild(style);
off.forEach((r) => r.setAttribute("data-perf-off", ""));
await new Promise((r) => setTimeout(r, 400));
out.offscreenPaused = await measure(4000);
style.textContent = "[data-perf-off], [data-perf-off] *, [data-perf-off] *::before, [data-perf-off] *::after { animation: none !important; }";
await new Promise((r) => setTimeout(r, 400));
out.offscreenNone = await measure(4000);
off.forEach((r) => r.removeAttribute("data-perf-off"));
style.remove();
return out;
