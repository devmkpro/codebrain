/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { t } from "@/i18n";

/* Moldura da janela, no lugar do WorkspaceFrame do OpenBot.

   `.app-frame` é uma grade: barra lateral | divisor | conteúdo (com o trilho
   de servidores opcional à esquerda). A largura da barra vem de `--left-panel-width`, que o divisor
   arrasta; fechada, a coluna vai a zero e a barra some sem desmontar. */

export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_DEFAULT_WIDTH = 280;
/** Barra só com avatares (LEFT_PANEL_COMPACT do OpenBot). */
export const SIDEBAR_COMPACT_WIDTH = 88;
/** Abaixo desta largura de janela a barra lateral vira compacta sozinha. */
export const SIDEBAR_COMPACT_BELOW = 1000;

/** A janela está estreita demais para a barra lateral inteira? */
export function useNarrowWindow(breakpoint = SIDEBAR_COMPACT_BELOW): boolean {
  const query = `(max-width: ${breakpoint - 1}px)`;
  const [narrow, setNarrow] = React.useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const change = () => setNarrow(list.matches);
    change();
    list.addEventListener?.("change", change);
    return () => list.removeEventListener?.("change", change);
  }, [query]);
  return narrow;
}
const WIDTH_KEY = "codebrain.shell.sidebarWidth";

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

function readWidth(): number {
  try {
    const saved = Number(window.localStorage.getItem(WIDTH_KEY));
    return saved ? clampSidebarWidth(saved) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

function LeftPanelResizer({ width, onWidth }: { width: number; onWidth: (width: number) => void }) {
  const [dragging, setDragging] = React.useState(false);
  const start = React.useRef<{ x: number; width: number } | null>(null);
  return (
    <div
      className="left-panel-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("shell.frame.resize")}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      data-dragging={dragging ? "" : undefined}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        start.current = { x: event.clientX, width };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        onWidth(clampSidebarWidth(start.current.width + event.clientX - start.current.x));
      }}
      onPointerUp={(event) => {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        start.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => onWidth(SIDEBAR_DEFAULT_WIDTH)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 40 : 10;
        if (event.key === "ArrowLeft") onWidth(clampSidebarWidth(width - step));
        else if (event.key === "ArrowRight") onWidth(clampSidebarWidth(width + step));
        else return;
        event.preventDefault();
      }}
    />
  );
}

interface WorkspaceFrameProps {
  /** Trilho de servidores do OpenBot; o Codebrain v2 não usa (projetos ficam na barra lateral). */
  rail?: React.ReactNode;
  sidebar: React.ReactNode;
  sidebarClosed: boolean;
  /** Barra só com avatares (janela estreita). */
  compact?: boolean;
  /** "home" ou "workspace": vira `data-window-page-kind`, como no OpenBot. */
  pageKind: string;
  children: React.ReactNode;
}

export function WorkspaceFrame({ rail, sidebar, sidebarClosed, compact = false, pageKind, children }: WorkspaceFrameProps) {
  const [width, setWidth] = React.useState(readWidth);
  React.useEffect(() => {
    try {
      window.localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // Sem storage a largura vale só para esta sessão.
    }
  }, [width]);

  const platform = typeof navigator !== "undefined" && /mac/i.test(navigator.platform) ? " app-frame-platform-darwin" : "";

  return (
    <div
      className={`app-frame app-frame-edge${rail ? " app-frame-with-server-rail" : ""}${sidebarClosed ? " app-frame-sidebar-closed" : ""}${compact && !sidebarClosed ? " app-frame-sidebar-compact" : ""}${platform}`}
      data-window-page-kind={pageKind}
      style={{ "--left-panel-width": `${sidebarClosed ? 0 : compact ? SIDEBAR_COMPACT_WIDTH : width}px` } as React.CSSProperties}
    >
      {rail}
      <div className="cb-sidebar-slot" aria-hidden={sidebarClosed ? "true" : undefined} inert={sidebarClosed ? true : undefined}>
        {sidebar}
      </div>
      {sidebarClosed || compact ? <div className="left-panel-resizer" aria-hidden /> : <LeftPanelResizer width={width} onWidth={setWidth} />}
      <div className="app-frame-panes server-connection-workspace">
        <div className="server-connection-content cb-terminal-shell">{children}</div>
      </div>
    </div>
  );
}
