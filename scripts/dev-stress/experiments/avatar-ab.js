// Desliga um grupo de animações por vez via CSS e mede FPS e p95 do frame.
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
  setTimeout(() => resolve({ fps: frames.length, p95: -1, timeout: true }), ms + 2000);
});
const off = (sel) => `${sel} { animation: none !important; }`;
const variants = {
  base: "",
  all: off("*, *::before, *::after"),
  fire: off(".agent-avatar-flame, .agent-avatar-spark, .agent-avatar-fire *"),
  avatarSvgInside: off(".agent-avatar svg *"),
  breathe: off(".agent-avatar .bloub-avatar-svg, .agent-avatar > img"),
  rings: off(".agent-avatar::before, .agent-avatar::after"),
  rowDots: off(".agent-row-thinking-dots i"),
  allAvatar: off(".agent-avatar, .agent-avatar *, .agent-avatar::before, .agent-avatar::after"),
  notAvatar: off(":not(.agent-avatar):not(.agent-avatar *)"),
  base2: "",
};
const style = document.createElement("style");
document.head.appendChild(style);
const out = {};
for (const [name, css] of Object.entries(variants)) {
  style.textContent = css;
  await new Promise((r) => setTimeout(r, 400));
  out[name] = await measure(3000);
}
style.remove();
return out;
