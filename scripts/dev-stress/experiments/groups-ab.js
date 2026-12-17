// Desliga um grupo de animações por vez, em rodadas alternadas, e devolve a
// mediana de FPS de cada variação (o rodízio tira o ruído dos agentes falando).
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
const off = (sel) => `${sel} { animation: none !important; }`;
const variants = {
  base: "",
  all: off("*, *::before, *::after"),
  rings: off(".agent-avatar::before, .agent-avatar::after"),
  breathe: off(".agent-avatar[data-breathe], .agent-avatar[data-breathe] > svg, .agent-avatar[data-breathe] > img"),
  breatheSvg: off(".agent-avatar[data-breathe] > svg"),
  breatheSpan: off(".agent-avatar[data-breathe]"),
  dots: off(".agent-row-thinking-dots i, .agent-avatar-indicator *"),
  sparks: off(".agent-avatar-spark"),
  flames: off(".agent-avatar-flame, .agent-avatar-fire-glow"),
  svgInner: off(".bloub-avatar-svg *"),
  shine: off(".agent-activity-shine, .agent-activity-shine-text, .agent-activity *"),
};
const style = document.createElement("style");
document.head.appendChild(style);
const out = Object.fromEntries(Object.keys(variants).map((k) => [k, []]));
for (let round = 0; round < 5; round++) {
  for (const [name, css] of Object.entries(variants)) {
    style.textContent = css;
    await new Promise((r) => setTimeout(r, 250));
    out[name].push(await measure(2000));
  }
}
style.remove();
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, median(v)]));
