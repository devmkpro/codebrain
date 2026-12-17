// Alterna variações várias vezes para tirar o ruído dos agentes falando.
const measure = (ms) => new Promise((resolve) => {
  const frames = [];
  let last = performance.now();
  const start = last;
  const tick = (now) => {
    frames.push(now - last);
    last = now;
    if (now - start < ms) requestAnimationFrame(tick);
    else resolve(Math.round((frames.length * 1000) / (now - start)));
  };
  requestAnimationFrame(tick);
  setTimeout(() => resolve(frames.length), ms + 2000);
});
const variants = {
  base: "",
  viewBox: ".agent-avatar-flame, .agent-avatar-spark, .agent-avatar-fire-glow { transform-box: view-box !important; }",
  willChange: ".agent-avatar-flame, .agent-avatar-spark { will-change: transform, opacity; }",
  noSpark: ".agent-avatar-spark { animation: none !important; }",
  noFlicker: ".agent-avatar-flame { animation: none !important; }",};
const style = document.createElement("style");
document.head.appendChild(style);
const out = Object.fromEntries(Object.keys(variants).map((k) => [k, []]));
for (let round = 0; round < 4; round++) {
  for (const [name, css] of Object.entries(variants)) {
    style.textContent = css;
    await new Promise((r) => setTimeout(r, 300));
    out[name].push(await measure(2500));
  }
}
style.remove();
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { median: median(v), runs: v }]));
