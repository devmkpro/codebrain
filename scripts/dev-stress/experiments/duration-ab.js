// Testa se a duração vinda de var() no `animation` encarece o recálculo de
// estilo das animações (rodadas alternadas, mediana).
const measure = (ms) => new Promise((resolve) => {
  let frames = 0;
  const start = performance.now();
  const tick = (now) => {
    frames++;
    if (now - start < ms) requestAnimationFrame(tick);
    else resolve(Math.round((frames * 1000) / (now - start)));
  };
  requestAnimationFrame(tick);
  setTimeout(() => resolve(frames), ms + 2000);
});
const sel = ".agent-avatar[data-heat] .agent-avatar-fire-html";
const variants = {
  base: "",
  noCV: ".sidebar-agent-item { content-visibility: visible !important; contain-intrinsic-size: none !important; }",
  noContain: ".agent-row-avatar .agent-avatar { contain: none !important; }",
  noFire: ".agent-avatar-fire-html, .agent-avatar-fire-html * { animation: none !important; }",};
const style = document.createElement("style");
document.head.appendChild(style);
const out = Object.fromEntries(Object.keys(variants).map((k) => [k, []]));
for (let round = 0; round < 6; round++) {
  for (const [name, css] of Object.entries(variants)) {
    style.textContent = css;
    await new Promise((r) => setTimeout(r, 250));
    out[name].push(await measure(2000));
  }
}
style.remove();
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { median: median(v), runs: v }]));
