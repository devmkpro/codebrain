// Conta elementos que tendem a virar camada própria (ou mexem no Layerize).
const counts = {};
const add = (k, el) => { counts[k] = counts[k] ?? { n: 0, sample: [] }; counts[k].n++; if (counts[k].sample.length < 4) counts[k].sample.push(`${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(" ").slice(0, 2).join(".")}`); };
for (const el of document.getElementsByTagName("*")) {
  const s = getComputedStyle(el);
  if (s.willChange !== "auto") add(`will-change:${s.willChange}`, el);
  if (s.backdropFilter && s.backdropFilter !== "none") add("backdrop-filter", el);
  if (s.filter && s.filter !== "none") add("filter", el);
  if (s.mixBlendMode && s.mixBlendMode !== "normal") add(`blend:${s.mixBlendMode}`, el);
  if (s.position === "fixed") add("fixed", el);
  if (s.maskImage && s.maskImage !== "none") add("mask", el);
  if (s.isolation === "isolate") add("isolate", el);
}
return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1].n - a[1].n));
