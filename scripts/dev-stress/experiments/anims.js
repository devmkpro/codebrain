// Agrupa as animações e transições em execução por nome e estado, para comparar instâncias.
const groups = {};
for (const a of document.getAnimations()) {
  const name = a.animationName ?? a.transitionProperty ?? a.constructor.name;
  const el = a.effect?.target;
  const where = el?.closest?.("#agent-sidebar") ? "sidebar" : el?.closest?.(".chat-shell, .chat-view, main") ? "main" : "other";
  const key = `${a.constructor.name}:${name}:${a.playState}:${where}`;
  groups[key] = (groups[key] ?? 0) + 1;
}
const sheets = [...document.styleSheets].map((s) => s.href?.split("/").pop() ?? `inline(${s.cssRules.length})`);
return {
  total: document.getAnimations().length,
  groups: Object.fromEntries(Object.entries(groups).sort((a, b) => b[1] - a[1])),
  sheets: sheets.length,
  adopted: document.adoptedStyleSheets.length,
  inert: [...document.querySelectorAll("[inert]")].map((e) => e.id || e.className).slice(0, 5),
  htmlAttrs: [...document.documentElement.attributes].map((a) => `${a.name}=${a.value}`.slice(0, 60)),
  bodyAttrs: [...document.body.attributes].map((a) => `${a.name}=${a.value}`.slice(0, 60)),
  focus: document.activeElement?.tagName + "." + (document.activeElement?.className?.toString?.() ?? "").slice(0, 40),
  hasFocus: document.hasFocus(),
  vis: document.visibilityState,
  dpr: devicePixelRatio,
  size: `${innerWidth}x${innerHeight}`,
};
