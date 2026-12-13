/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createPortal } from "react-dom";
import { cx } from "./utils";

/**
 * Tooltip de rótulo do OpenBot (packages/ui/src/tooltip.tsx), reescrito em
 * React sem Kobalte.
 *
 * Duas diferenças de implementação, não de aparência:
 * 1. O posicionamento é calculado do retângulo do gatilho e resolvido só com
 *    `transform`, em vez do popper do Kobalte. Não há flip automático: quem
 *    precisa de outro lado passa `placement`.
 * 2. O gatilho é o próprio filho, clonado com os handlers — é por isso que ele
 *    precisa aceitar `ref` (as primitivas `ob` aceitam).
 */

export type TooltipPlacement = "top" | "right" | "bottom" | "left";

const GUTTER = 8;

export interface TooltipProps {
  content: React.ReactNode;
  placement?: TooltipPlacement;
  openDelay?: number;
  closeDelay?: number;
  disabled?: boolean;
  className?: string;
  children: React.ReactElement;
}

type AnchorOffset = { left: number; top: number; transform: string };

function anchorOffset(rect: DOMRect, placement: TooltipPlacement): AnchorOffset {
  switch (placement) {
    case "bottom":
      return { left: rect.left + rect.width / 2, top: rect.bottom + GUTTER, transform: "translate(-50%, 0)" };
    case "left":
      return { left: rect.left - GUTTER, top: rect.top + rect.height / 2, transform: "translate(-100%, -50%)" };
    case "right":
      return { left: rect.right + GUTTER, top: rect.top + rect.height / 2, transform: "translate(0, -50%)" };
    default:
      return { left: rect.left + rect.width / 2, top: rect.top - GUTTER, transform: "translate(-50%, -100%)" };
  }
}

export function Tooltip({
  content,
  placement = "top",
  openDelay = 250,
  closeDelay = 75,
  disabled = false,
  className,
  children,
}: TooltipProps): React.ReactElement {
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const [offset, setOffset] = React.useState<AnchorOffset | null>(null);
  const describedBy = React.useId();

  const clearTimer = React.useCallback(() => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  React.useEffect(() => clearTimer, [clearTimer]);

  const show = React.useCallback(
    (delay: number) => {
      if (disabled) return;
      clearTimer();
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        const element = triggerRef.current;
        if (!element) return;
        setOffset(anchorOffset(element.getBoundingClientRect(), placement));
      }, delay);
    },
    [clearTimer, disabled, placement],
  );

  const hide = React.useCallback(
    (delay: number) => {
      clearTimer();
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        setOffset(null);
      }, delay);
    },
    [clearTimer],
  );

  const childProps = children.props as Record<string, unknown>;
  const compose = <E,>(theirs: unknown, ours: (event: E) => void) => (event: E) => {
    (theirs as ((event: E) => void) | undefined)?.(event);
    ours(event);
  };

  const trigger = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    ref: (element: HTMLElement | null) => {
      triggerRef.current = element;
      const theirRef = (children as unknown as { ref?: unknown }).ref;
      if (typeof theirRef === "function") (theirRef as (value: HTMLElement | null) => void)(element);
      else if (theirRef && typeof theirRef === "object") {
        (theirRef as { current: HTMLElement | null }).current = element;
      }
    },
    "aria-describedby": offset ? describedBy : (childProps["aria-describedby"] as string | undefined),
    onPointerEnter: compose<React.PointerEvent>(childProps.onPointerEnter, () => show(openDelay)),
    onPointerLeave: compose<React.PointerEvent>(childProps.onPointerLeave, () => hide(closeDelay)),
    onPointerDown: compose<React.PointerEvent>(childProps.onPointerDown, () => hide(0)),
    onFocus: compose<React.FocusEvent>(childProps.onFocus, () => show(0)),
    onBlur: compose<React.FocusEvent>(childProps.onBlur, () => hide(0)),
  } as Record<string, unknown>);

  return (
    <>
      {trigger}
      {offset && typeof document !== "undefined"
        ? createPortal(
            <div
              className="ob-floating-anchor"
              style={{ left: `${offset.left}px`, top: `${offset.top}px`, transform: offset.transform }}
            >
              <div id={describedBy} role="tooltip" className={cx("ui-tooltip", className)} data-placement={placement}>
                {content}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
