// Conta, por 5 s, onde o DOM muda: região e tipo de mudança.
const counts = {};
const region = (node) => {
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el) return "?";
  if (el.closest(".sidebar-agent-item")) return "sidebar-row";
  if (el.closest(".window-sidebar, aside, .cb-sidebar")) return "sidebar";
  if (el.closest(".window-rail")) return "rail";
  if (el.closest(".cb-shell-main")) return "main";
  return (el.className && String(el.className).split(" ")[0]) || el.tagName;
};
const observer = new MutationObserver((list) => {
  for (const m of list) {
    const key = `${region(m.target)}:${m.type}${m.type === "attributes" ? ":" + m.attributeName : ""}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
});
observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
await new Promise((r) => setTimeout(r, 5000));
observer.disconnect();
return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 25));
