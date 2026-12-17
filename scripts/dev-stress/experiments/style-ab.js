// Mede FPS e frames longos por 6 s em cada variação de CSS, para achar o que
// pesa no recálculo de estilo. Roda no renderer pela ponte de eval.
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
      resolve({
        fps: Math.round((frames.length * 1000) / (now - start)),
        p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
        long: frames.filter((f) => f >= 50).length,
      });
    }
  };
  requestAnimationFrame(tick);
  // Sem frames (janela oculta), devolve o que houver em vez de esperar para sempre.
  setTimeout(() => resolve({ fps: frames.length, p95: -1, long: -1, timeout: true }), ms + 2000);
});

const root = document.documentElement;
const style = document.createElement("style");
document.head.appendChild(style);
const variants = {
  base: "",
  noAnimations: "*, *::before, *::after { animation: none !important; transition: none !important; }",
  noAnimationsRoot: "", // agents-animated off
  noHas: "",
  noBackdrop: "*, *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; filter: none !important; }",
  hideSidebar: ".cb-workspace-sidebar, .workspace-sidebar, aside { display: none !important; }",
  hideChat: ".cb-shell-main { display: none !important; }",
};
const out = {};
for (const [name, css] of Object.entries(variants)) {
  style.textContent = css;
  const animated = root.classList.contains("agents-animated");
  if (name === "noAnimationsRoot") root.classList.remove("agents-animated");
  await new Promise((r) => setTimeout(r, 500));
  out[name] = await measure(4000);
  if (name === "noAnimationsRoot" && animated) root.classList.add("agents-animated");
}
style.remove();
out.nodes = document.getElementsByTagName("*").length;
return out;
