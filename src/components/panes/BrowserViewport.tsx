import React from "react";
import { FileText, RotateCw } from "lucide-react";
import { useT } from "@/i18n";

const snapshotScript = `(() => {
  const lines = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (node.matches('script,style,noscript,template,input[type=hidden],textarea,select,[hidden],[aria-hidden=true],[contenteditable=true]')) return NodeFilter.FILTER_REJECT;
      const style = getComputedStyle(node);
      return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    }
  });
  let length = 0;
  let node;
  while ((node = walker.nextNode())) {
    const text = node.nodeType === Node.TEXT_NODE
      ? node.nodeValue
      : [node.getAttribute('role') || (/^(A|BUTTON|H[1-6]|INPUT|IMG)$/.test(node.tagName) ? node.localName : ''), node.getAttribute('aria-label') || node.getAttribute('alt') || node.getAttribute('placeholder')].filter(Boolean).join(' ');
    const line = text?.replace(/\\s+/g, ' ').trim();
    if (!line) continue;
    if (length + line.length > 30000 || lines.length >= 600) {
      lines.push(line.slice(0, Math.max(0, 30000 - length)) + '…');
      break;
    }
    lines.push(node.nodeType === Node.TEXT_NODE ? line : '[' + line + ']');
    length += line.length;
  }
  return lines.join('\\n');
})()`;

type View = HTMLElement & { executeJavaScript(script: string): Promise<string> };

export function BrowserViewport({ view, children }: { view: React.RefObject<View>; children: React.ReactNode }) {
  const t = useT();
  const host = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const [preset, setPreset] = React.useState("");
  const [snapshot, setSnapshot] = React.useState<string | null>(null);
  const request = React.useRef(0);
  React.useLayoutEffect(() => {
    const element = host.current;
    const guest = view.current;
    const clear = () => {
      request.current++;
      setSnapshot(null);
    };
    guest?.addEventListener("did-start-loading", clear);
    guest?.addEventListener("did-navigate-in-page", clear);
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      request.current++;
      observer?.disconnect();
      guest?.removeEventListener("did-start-loading", clear);
      guest?.removeEventListener("did-navigate-in-page", clear);
    };
  }, [view]);

  const read = async () => {
    const id = ++request.current;
    try {
      const result = await view.current.executeJavaScript(snapshotScript);
      if (request.current === id) setSnapshot(typeof result === "string" && result.trim() ? result : t("browser.noText"));
    } catch {
      if (request.current === id) setSnapshot(t("browser.readError"));
    }
  };

  const [width, height] = preset ? preset.split("x").map(Number) : [size.width, size.height];
  const scale = preset ? Math.min(1, size.width / width, size.height / height) : 1;
  return <div className="cb-browser-viewport">
    <div className="cb-browser-controls">
      <select aria-label={t("browser.viewport")} value={preset} onChange={event => setPreset(event.target.value)}>
        <option value="">{t("browser.fit")} · {size.width} × {size.height}</option>
        {["1280x720", "1440x900", "1920x1080", "768x1024", "390x844"].map(value => <option key={value} value={value}>{value.replace("x", " × ")}</option>)}
      </select>
      {preset && <span>{Math.round(scale * 100)}%</span>}
      <button type="button" aria-pressed={snapshot !== null} onClick={() => {
        if (snapshot === null) void read();
        else { request.current++; setSnapshot(null); }
      }}><FileText size={14} /> DOM</button>
      {snapshot !== null && <button type="button" aria-label={t("browser.reload")} onClick={() => void read()}><RotateCw size={14} /></button>}
    </div>
    <div ref={host} className="cb-browser-stage">
      <div style={preset ? { width, height, transform: `scale(${scale})`, transformOrigin: "top left", marginLeft: (size.width - width * scale) / 2 } : { width: "100%", height: "100%" }}>
        {children}
      </div>
      {snapshot !== null && <pre tabIndex={0} className="cb-browser-snapshot">{snapshot}</pre>}
    </div>
  </div>;
}
