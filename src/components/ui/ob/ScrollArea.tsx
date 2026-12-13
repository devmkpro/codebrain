/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { IconButton } from "./IconButton";
import { cx, flag } from "./utils";
import { useT } from "../../../i18n/runtime";

/**
 * Área de rolagem com setas de borda do OpenBot
 * (packages/ui/src/components/ScrollEdges.tsx), reescrita em React.
 *
 * Mantido: as classes `scroll-edges`, `scroll-edges-view` e
 * `scroll-edges-edge` com `data-edge`/`data-visible`, o passo de 80% da
 * viewport e o `tabindex` só quando a área realmente rola.
 *
 * Fora: o cálculo do meio visível (`--scroll-edges-middle`), que depende de
 * observar os ancestrais que cortam o conteúdo. Sem ele as setas ficam
 * centradas na área, o que é o padrão do CSS.
 */

export type ScrollAreaAxis = "x" | "y";

const EDGE_EPSILON = 1;
const SHORT_AREA = 56;
const STEP = 0.8;

export interface ScrollAreaProps {
  axis?: ScrollAreaAxis;
  /** Nome acessível da região rolável. */
  label?: string;
  className?: string;
  viewClassName?: string;
  children?: React.ReactNode;
}

export function ScrollArea({ axis = "y", label, className, viewClassName, children }: ScrollAreaProps): React.ReactElement {
  const t = useT();
  const horizontal = axis === "x";
  const viewRef = React.useRef<HTMLElement | null>(null);
  const [state, setState] = React.useState({ start: false, end: false, short: false, scrolls: false });

  const measure = React.useCallback(() => {
    const element = viewRef.current;
    if (!element) return;
    const offset = Math.abs(horizontal ? element.scrollLeft : element.scrollTop);
    const range = horizontal
      ? element.scrollWidth - element.clientWidth
      : element.scrollHeight - element.clientHeight;
    setState({
      start: offset > EDGE_EPSILON,
      end: offset < range - EDGE_EPSILON,
      short: (horizontal ? element.clientHeight : element.clientWidth) < SHORT_AREA,
      scrolls: range > EDGE_EPSILON,
    });
  }, [horizontal]);

  React.useEffect(() => {
    const element = viewRef.current;
    if (!element) return;
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [measure]);

  const step = (direction: 1 | -1) => {
    const element = viewRef.current;
    if (!element) return;
    const distance = direction * STEP * (horizontal ? element.clientWidth : element.clientHeight);
    element.scrollBy(horizontal ? { left: distance, behavior: "smooth" } : { top: distance, behavior: "smooth" });
  };

  const edge = (direction: 1 | -1) => {
    const arrow = horizontal ? (direction === -1 ? "left" : "right") : direction === -1 ? "up" : "down";
    const labels = { up: t("ui.scroll.up"), down: t("ui.scroll.down"), left: t("ui.scroll.left"), right: t("ui.scroll.right") };
    const icons = { up: <ChevronUp />, down: <ChevronDown />, left: <ChevronLeft />, right: <ChevronRight /> };
    return (
      <div
        className="scroll-edges-edge"
        data-edge={direction === -1 ? "start" : "end"}
        data-visible={flag(direction === -1 ? state.start : state.end)}
      >
        <IconButton
          className="scroll-edges-arrow"
          variant="secondary"
          size={state.short ? "icon-xs" : "icon-sm"}
          label={labels[arrow]}
          hideTooltip
          tabIndex={-1}
          onClick={() => step(direction)}
        >
          {icons[arrow]}
        </IconButton>
      </div>
    );
  };

  return (
    <div
      className={cx("scroll-edges", className)}
      data-axis={axis}
      data-start-visible={flag(state.start)}
      data-end-visible={flag(state.end)}
    >
      <section
        ref={(element) => {
          viewRef.current = element;
        }}
        className={cx("scroll-edges-view", viewClassName)}
        aria-label={label}
        tabIndex={state.scrolls ? 0 : undefined}
      >
        {children}
      </section>
      {edge(-1)}
      {edge(1)}
    </div>
  );
}
