/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createPortal } from "react-dom";
import { cx } from "./utils";

/**
 * Diálogo do OpenBot (packages/ui/src/complex.tsx: `Dialog.Overlay` +
 * `Dialog.Content`), reescrito em React sem Kobalte.
 *
 * Mantido do original: as classes `ui-dialog-overlay`/`ui-dialog-content`, o
 * `data-dialog-surface`, fechar no Escape e devolver o foco a quem abriu.
 * Não há bloqueio de foco completo (focus trap) — isto é a primitiva de
 * superfície, como no OpenBot, onde a armadilha vem do Kobalte.
 */

const FOCUSABLE = [
  "button:not([disabled])",
  "a[href]",
  "input:not([type='hidden']):not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export interface DialogProps {
  open: boolean;
  /** Chamado no Escape e no clique fora. Quem controla o estado decide fechar. */
  onClose: () => void;
  /** Nome acessível do diálogo. Use `labelledBy` quando o título já está na tela. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  className?: string;
  overlayClassName?: string;
  /** `unstyled` tira raio e anel, como no original. */
  surface?: "default" | "unstyled";
  role?: "dialog" | "alertdialog";
  closeOnOverlayClick?: boolean;
  closeOnEscape?: boolean;
  /** Atributos extras do elemento de conteúdo, como o `data-tone` do ConfirmDialog. */
  contentProps?: React.HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>;
  children: React.ReactNode;
}

export function Dialog({
  open,
  onClose,
  label,
  labelledBy,
  describedBy,
  className,
  overlayClassName,
  surface = "default",
  role = "dialog",
  closeOnOverlayClick = true,
  closeOnEscape = true,
  contentProps,
  children,
}: DialogProps): React.ReactElement | null {
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    openerRef.current = opener instanceof HTMLElement && opener !== document.body ? opener : null;
    const content = contentRef.current;
    const target = content?.querySelector<HTMLElement>(FOCUSABLE) ?? content;
    target?.focus({ preventScroll: true });
    return () => {
      const back = openerRef.current;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [open]);

  React.useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeOnEscape, onClose, open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={cx("ui-dialog-overlay", overlayClassName)}
      onMouseDown={(event) => {
        if (!closeOnOverlayClick || event.target !== event.currentTarget) return;
        onClose();
      }}
    >
      <div
        {...contentProps}
        ref={contentRef}
        role={role}
        aria-modal="true"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cx("ui-dialog-content", className)}
        data-dialog-surface={surface === "unstyled" ? "unstyled" : undefined}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
