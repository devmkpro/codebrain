// Lista as regras :has() cujo elemento-âncora, na tela atual, tem a maior
// subárvore: inserir ou remover nós ali obriga o navegador a reavaliar o :has.
const out = [];
for (const sheet of document.styleSheets) {
  let rules;
  try { rules = sheet.cssRules; } catch { continue; }
  const walk = (list) => {
    for (const rule of list) {
      if (rule.cssRules && !rule.selectorText) { walk(rule.cssRules); continue; }
      const text = rule.selectorText;
      if (!text || !text.includes(":has(")) continue;
      for (const part of text.split(/,(?![^(]*\))/)) {
        const at = part.indexOf(":has(");
        if (at < 0) continue;
        const before = part.slice(0, at);
        const compound = before.split(/[\s>+~]+/).filter(Boolean).pop() || "*";
        let anchors = [];
        try { anchors = [...document.querySelectorAll(compound.replace(/:has\(.*$/, "") || "*")]; } catch { continue; }
        const size = anchors.reduce((sum, el) => sum + el.getElementsByTagName("*").length, 0);
        if (size > 300) out.push({ size, anchors: anchors.length, selector: part.trim().slice(0, 160) });
      }
    }
  };
  walk(rules);
}
return out.sort((a, b) => b.size - a.size).slice(0, 30);
