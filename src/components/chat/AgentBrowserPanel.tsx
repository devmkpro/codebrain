/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ArrowLeft, ArrowRight, Globe, RotateCw, X } from "lucide-react";
import { useT } from "@/i18n";
import { useChatViewStore } from "./chat-view-store";
import { BrowserViewport } from "../panes/BrowserViewport";

/* Navegador do agente no painel lateral, no desenho do BrowserPreviewSidebar
   do OpenBot: barra com voltar, avançar, recarregar e endereço, e a página
   numa <webview> do Electron ao lado da conversa. O endereço fica guardado
   por agente enquanto o app estiver aberto. */

const lastUrl = new Map<string, string>();

export function normalizeAddress(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(value)) return `http://${value}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(value)) return `https://${value}`;
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}

/** Abre o endereço no navegador ao lado da conversa do agente. */
export function openInAgentBrowser(paneId: string, url: string): void {
  lastUrl.set(paneId, url);
  const store = useChatViewStore.getState();
  if (store.sidePanel === "browser") window.dispatchEvent(new CustomEvent("cb:agent-browser-go", { detail: { paneId, url } }));
  else store.setSidePanel("browser");
}

export function AgentBrowserPanel({ paneId }: { paneId: string }) {
  return <AgentBrowser key={paneId} paneId={paneId} />;
}

function AgentBrowser({ paneId }: { paneId: string }) {
  const t = useT();
  const setSidePanel = useChatViewStore((state) => state.setSidePanel);
  const [initialUrl, setInitialUrl] = React.useState(() => lastUrl.get(paneId) ?? "");
  const [input, setInput] = React.useState(initialUrl);
  const view = React.useRef<any>(null);
  const panel = React.useRef<HTMLElement>(null);
  const [width, setWidth] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const container = panel.current.parentElement;
    if (!container || width === null) return;
    container.style.setProperty("--cb-browser-width", `min(${width}px, max(50%, 100% - 300px))`);
    return () => { container.style.removeProperty("--cb-browser-width"); };
  }, [width]);

  React.useEffect(() => {
    const element = view.current;
    if (!element) return;
    const onNavigate = (event: any) => {
      if (!event?.url || event.isMainFrame === false) return;
      lastUrl.set(paneId, event.url);
      setInput(event.url);
    };
    element.addEventListener("did-navigate", onNavigate);
    element.addEventListener("did-navigate-in-page", onNavigate);
    return () => {
      element.removeEventListener("did-navigate", onNavigate);
      element.removeEventListener("did-navigate-in-page", onNavigate);
    };
  }, [paneId, initialUrl]);

  const go = async (value: string) => {
    const next = normalizeAddress(value);
    if (!next) return;
    setInput(next);
    if (!initialUrl) {
      setInitialUrl(next);
      return;
    }
    // Keep the webview and its history; src only opens its initial page.
    try {
      await view.current?.loadURL?.(next);
    } catch {
      // The webview may still be loading or may have closed.
    }
  };
  const goRef = React.useRef(go);
  goRef.current = go;
  React.useEffect(() => {
    const onGo = (event: Event) => {
      const detail = (event as CustomEvent<{ paneId: string; url: string }>).detail;
      if (detail?.paneId === paneId) void goRef.current(detail.url);
    };
    window.addEventListener("cb:agent-browser-go", onGo);
    return () => window.removeEventListener("cb:agent-browser-go", onGo);
  }, [paneId]);
  const call = (method: string) => {
    try {
      view.current?.[method]?.();
    } catch {
      // A webview ainda não terminou de carregar.
    }
  };

  return (
    <aside ref={panel} className="browser-panel cb-agent-browser" aria-label={t("sidePanel.pane.browser")}>
      <div className="cb-browser-divider" role="separator" aria-orientation="vertical" aria-label={t("browser.resize")}
        tabIndex={0} onDoubleClick={() => setWidth(null)}
        onPointerDown={event => {
          if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          setWidth(Math.max(280, Math.round(panel.current.getBoundingClientRect().right - event.clientX)));
        }}
        onKeyDown={event => {
          if (event.key === "Home") setWidth(null);
          else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            setWidth(Math.max(280, panel.current.offsetWidth + (event.key === "ArrowLeft" ? 32 : -32)));
          }
        }} />
      <header className="file-preview-header cb-agent-browser-bar">
        <button type="button" className="browser-toolbar-button" aria-label={t("browser.back")} title={t("browser.back")} disabled={!initialUrl} onClick={() => call("goBack")}>
          <ArrowLeft className="browser-toolbar-icon" aria-hidden />
        </button>
        <button type="button" className="browser-toolbar-button" aria-label={t("browser.forward")} title={t("browser.forward")} disabled={!initialUrl} onClick={() => call("goForward")}>
          <ArrowRight className="browser-toolbar-icon" aria-hidden />
        </button>
        <button type="button" className="browser-toolbar-button" aria-label={t("browser.reload")} title={t("browser.reload")} disabled={!initialUrl} onClick={() => call("reload")}>
          <RotateCw className="browser-toolbar-icon" aria-hidden />
        </button>
        <form
          className="cb-agent-browser-form"
          onSubmit={(event) => {
            event.preventDefault();
            void go(input);
          }}
        >
          <input
            className="ui-input cb-agent-browser-address"
            value={input}
            aria-label={t("browser.address")}
            placeholder={t("browser.placeholder")}
            onChange={(event) => setInput(event.target.value)}
          />
        </form>
        <button type="button" className="browser-toolbar-button" aria-label={t("sidePanel.close", { name: t("sidePanel.pane.browser") })} onClick={() => setSidePanel(null)}>
          <X className="browser-toolbar-icon" aria-hidden />
        </button>
      </header>
      <div className="cb-agent-browser-body">
        {initialUrl ? (
          <BrowserViewport view={view}>
            {React.createElement("webview", { ref: view, src: initialUrl, className: "cb-agent-browser-view", partition: "persist:codebrain-agent-browser" })}
          </BrowserViewport>
        ) : (
          <div className="cb-agent-browser-empty">
            <Globe aria-hidden />
            <p>{t("browser.empty")}</p>
          </div>
        )}
      </div>
    </aside>
  );
}
