// Mede quadros longos com e sem regras :has() ancoradas em contêineres da
// sidebar. As regras removidas voltam ao fim.
const measure = (ms) => new Promise((resolve) => {
  const frames = [];
  let last = performance.now();
  const start = last;
  const tick = (now) => {
    frames.push(now - last);
    last = now;
    if (now - start < ms) requestAnimationFrame(tick);
    else resolve({ fps: Math.round((frames.length * 1000) / (now - start)), long: frames.filter((f) => f >= 50).length, worst: Math.round(Math.max(...frames)) });
  };
  requestAnimationFrame(tick);
  setTimeout(() => resolve({ fps: frames.length, long: -1 }), ms + 2000);
});
const removed = [];
const pattern = new RegExp(PATTERN);
for (const sheet of document.styleSheets) {
  let rules;
  try { rules = sheet.cssRules; } catch { continue; }
  const walk = (list, owner) => {
    for (let i = list.length - 1; i >= 0; i--) {
      const rule = list[i];
      if (rule.cssRules && !rule.selectorText) walk(rule.cssRules, rule);
      else if (rule.selectorText && pattern.test(rule.selectorText)) removed.push({ owner, text: rule.cssText, index: i, selector: rule.selectorText });
    }
  };
  walk(rules, sheet);
}
const before = [];
for (let i = 0; i < 3; i++) before.push(await measure(3000));
for (const r of removed) r.owner.deleteRule(r.index);
await new Promise((r) => setTimeout(r, 300));
const after = [];
for (let i = 0; i < 3; i++) after.push(await measure(3000));
for (const r of [...removed].reverse()) { try { r.owner.insertRule(r.text, r.index); } catch {} }
return { removed: removed.length, sample: removed.slice(0, 12).map((r) => r.selector.slice(0, 120)), before, after };
