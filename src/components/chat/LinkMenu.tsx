import React from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { Copy, ExternalLink, PanelRight } from "lucide-react";
import { useT } from "@/i18n";
import { notify } from "../../lib/notify";
import { usePanesStore } from "../../stores/panes-store";
import { openInAgentBrowser } from "./AgentBrowserPanel";
import "./link-menu.css";

/* Link no chat: em vez de abrir sozinho, pergunta onde. O navegador do
   Codebrain fica ao lado da conversa; o do sistema é o padrão da pessoa. */

interface LinkMenuState {
  url: string | null;
  x: number;
  y: number;
  show: (url: string, x: number, y: number) => void;
  close: () => void;
}

export const useLinkMenu = create<LinkMenuState>((set) => ({
  url: null,
  x: 0,
  y: 0,
  show: (url, x, y) => set({ url, x, y }),
  close: () => set({ url: null }),
}));

export function askWhereToOpen(event: React.MouseEvent<HTMLAnchorElement>, url: string): void {
  event.preventDefault();
  event.stopPropagation();
  const rect = event.currentTarget.getBoundingClientRect();
  const fromKeyboard = event.clientX === 0 && event.clientY === 0;
  useLinkMenu.getState().show(url, fromKeyboard ? rect.left : event.clientX, fromKeyboard ? rect.bottom : event.clientY);
}

function host(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

export function LinkMenu() {
  const t = useT();
  const { url, x, y, close } = useLinkMenu();
  const menu = React.useRef<HTMLDivElement>(null);
  const [active, setActive] = React.useState(0);
  const [place, setPlace] = React.useState<{ left: number; top: number } | null>(null);

  React.useLayoutEffect(() => {
    if (!url || !menu.current) return setPlace(null);
    const { width, height } = menu.current.getBoundingClientRect();
    setPlace({ left: Math.max(8, Math.min(x, innerWidth - width - 8)), top: y + 6 + height > innerHeight - 8 ? Math.max(8, y - height - 6) : y + 6 });
    setActive(0);
    menu.current.focus({ preventScroll: true });
  }, [url, x, y]);

  React.useEffect(() => {
    if (!url) return;
    const outside = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node)) close(); };
    document.addEventListener("mousedown", outside);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [url, close]);

  if (!url) return null;
  const items = [
    { id: "inside", icon: <PanelRight aria-hidden />, label: t("chat.link.inside"), run: () => {
      const paneId = usePanesStore.getState().activePaneId;
      if (paneId) openInAgentBrowser(paneId, url);
      else void window.codeBrainApp?.browser?.open?.(url);
    } },
    { id: "outside", icon: <ExternalLink aria-hidden />, label: t("chat.link.outside"), run: () => {
      void window.codeBrainApp?.app?.openExternal?.(url).then((ok) => { if (!ok) notify(t("chat.link.failed"), undefined, "error"); });
    } },
    { id: "copy", icon: <Copy aria-hidden />, label: t("chat.link.copy"), run: () => {
      void (window.codeBrainApp?.app?.copyToClipboard?.(url) ?? navigator.clipboard.writeText(url)).then(() => notify(t("chat.link.copied")));
    } },
  ];
  const choose = (index: number) => { close(); items[index].run(); };

  return createPortal(
    <div
      ref={menu}
      className="ui-action-menu cb-link-menu"
      role="menu"
      tabIndex={-1}
      aria-label={t("chat.link.menu")}
      data-expanded=""
      style={place ? { left: place.left, top: place.top } : { left: x, top: y, visibility: "hidden" }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setActive((value) => (value + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          choose(active);
        } else if (event.key === "Escape" || event.key === "Tab") {
          event.preventDefault();
          close();
        }
      }}
    >
      <p className="cb-link-menu-host" title={url}>{host(url)}</p>
      {items.map((item, index) => (
        <button key={item.id} type="button" role="menuitem" data-highlighted={index === active ? "" : undefined} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}>
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
