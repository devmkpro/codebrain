// Pausa uma animação (por nome) de cada vez e mede o FPS, para achar qual
// força o recálculo de estilo a cada frame. Roda no renderer pela ponte de eval.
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
const nameOf = (a) => a.animationName ?? (a.transitionProperty ? `transition:${a.transitionProperty}` : a.constructor.name);
const where = (a) => {
  const t = a.effect?.target;
  return t ? `${t.tagName.toLowerCase()}.${String(t.getAttribute("class") ?? "").trim().split(/\s+/).slice(0, 3).join(".")}` : "?";
};

const running = document.getAnimations().filter((a) => a.playState === "running");
const groups = new Map();
for (const a of running) {
  const key = nameOf(a);
  const g = groups.get(key) ?? { count: 0, targets: new Set(), props: new Set() };
  g.count++;
  g.targets.add(where(a));
  try { for (const f of a.effect.getKeyframes()) for (const k of Object.keys(f)) if (!["offset", "easing", "composite", "computedOffset"].includes(k)) g.props.add(k); } catch {}
  groups.set(key, g);
}
const out = { base: await measure(3000), running: running.length, byName: {} };
for (const [name, g] of groups) {
  const anims = document.getAnimations().filter((a) => a.playState === "running" && nameOf(a) === name);
  anims.forEach((a) => a.pause());
  await new Promise((r) => setTimeout(r, 300));
  const result = await measure(3000);
  anims.forEach((a) => { try { a.play(); } catch {} });
  out.byName[name] = { ...result, count: g.count, targets: [...g.targets].slice(0, 4), props: [...g.props] };
}
return out;
