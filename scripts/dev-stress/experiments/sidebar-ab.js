// Variações de CSS na lista de agentes, 4 s cada.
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
const off = (sel) => `${sel} { animation: none !important; }`;
const variants = {
  base: "",
  hideSidebar: ".sidebar-agent-item { display: none !important; }",
  allOff: off("*, *::before, *::after"),
  rowsOff: off(".sidebar-agent-item *, .sidebar-agent-item *::before, .sidebar-agent-item *::after"),
  noRings: off(".agent-avatar::before, .agent-avatar::after"),
  noBreathe: off(".agent-avatar[data-breathe], .agent-avatar[data-breathe] .bloub-avatar-svg"),
  noDots: off(".agent-row-thinking-dots i"),
  noSvg: off(".agent-avatar svg, .agent-avatar svg *"),
  noCV: ".sidebar-agent-item { content-visibility: visible !important; }",
  base2: "",
};
const style = document.createElement("style");
document.head.appendChild(style);
const out = {};
for (const [name, css] of Object.entries(variants)) {
  style.textContent = css;
  await new Promise((r) => setTimeout(r, 400));
  out[name] = await measure(4000);
}
style.remove();
out.rows = document.querySelectorAll(".sidebar-agent-item").length;
return out;
