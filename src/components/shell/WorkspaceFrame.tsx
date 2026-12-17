/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import { isMac } from "@/lib/platform";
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

interface PanelWidthResizerProps {
  className: string;
  label: string;
  width: number;
  min: number;
  max: number;
  defaultWidth: number;
  growsTo?: "left" | "right";
  onWidth: (width: number) => void;
  onCommit?: (width: number) => void;
  onCancel?: () => void;
}

export function PanelWidthResizer({ className, label, width, min, max, defaultWidth, growsTo = "right", onWidth, onCommit, onCancel }: PanelWidthResizerProps) {
  const [dragging, setDragging] = React.useState(false);
  const start = React.useRef<{ x: number; width: number; pointerId: number } | null>(null);
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)));
  const direction = growsTo === "right" ? 1 : -1;
  const pointerWidth = (event: React.PointerEvent) => {
    const drag = start.current;
    return drag?.pointerId === event.pointerId ? clamp(drag.width + direction * (event.clientX - drag.x)) : null;
  };
  const finish = (next: number) => {
    onWidth(next);
    onCommit?.(next);
  };
  const cancel = (event: React.PointerEvent) => {
    if (start.current?.pointerId !== event.pointerId) return;
    const initial = start.current.width;
    start.current = null;
    setDragging(false);
    if (onCancel) onCancel();
    else onWidth(clamp(initial));
  };
  return (
    <div
      className={className}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      data-dragging={dragging ? "" : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || start.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture?.(event.pointerId);
        start.current = { x: event.clientX, width, pointerId: event.pointerId };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const next = pointerWidth(event);
        if (next !== null) onWidth(next);
      }}
      onPointerUp={(event) => {
        const next = pointerWidth(event);
        if (next === null) return;
        start.current = null;
        setDragging(false);
        finish(next);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => finish(clamp(defaultWidth))}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 40 : 10;
        if (event.key === "ArrowLeft") finish(clamp(width - direction * step));
        else if (event.key === "ArrowRight") finish(clamp(width + direction * step));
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

  const platform = isMac() ? " app-frame-platform-darwin" : "";
  // Marca a raiz para o CSS que esconde o logo do rail no macOS, sem :has() na janela inteira.
  React.useLayoutEffect(() => {
    if (isMac()) document.documentElement.setAttribute("data-platform", "darwin");
  }, []);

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
      {sidebarClosed || compact ? <div className="left-panel-resizer" aria-hidden /> : (
        <PanelWidthResizer className="left-panel-resizer" label={t("shell.frame.resize")} width={width} min={SIDEBAR_MIN_WIDTH} max={SIDEBAR_MAX_WIDTH} defaultWidth={SIDEBAR_DEFAULT_WIDTH} onWidth={setWidth} />
      )}
      <div className="app-frame-panes server-connection-workspace">
        <div className="server-connection-content cb-terminal-shell">{children}</div>
      </div>
    </div>
  );
}
