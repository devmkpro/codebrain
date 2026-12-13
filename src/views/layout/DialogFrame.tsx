/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Moldura de diálogo com a marcação de `.ui-dialog-overlay`, `.ui-dialog-content`
   e `.ui-confirm-dialog-*` (packages/ui/src/confirm-dialog.tsx), em React.
   Usada pelos modais grandes do Codebrain (Providers, Squads, Skills…). */
import React from "react";
import { X } from "lucide-react";
import { obButton } from "./ob";
import "./area-c.css";

export interface DialogFrameProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  /** Nome acessível quando o título não é texto. */
  label?: string;
  onClose?: () => void;
  /** Fecha ao clicar fora. Padrão: true quando há onClose. */
  closeOnBackdrop?: boolean;
  /** Fecha com Esc. Padrão: true quando há onClose. */
  closeOnEscape?: boolean;
  footer?: React.ReactNode;
  /** Conteúdo entre o cabeçalho e o corpo (abas, passos). */
  toolbar?: React.ReactNode;
  width?: number | string;
  height?: number | string;
  /** Camada do overlay; mantém a ordem de empilhamento de cada modal. */
  zIndex?: number | string;
  tone?: "default" | "destructive";
  className?: string;
  bodyClassName?: string;
  /** Sem padding no corpo, para listas e grades de ponta a ponta. */
  flush?: boolean;
  children: React.ReactNode;
}

export function DialogFrame({
  title,
  description,
  icon,
  label,
  onClose,
  closeOnBackdrop,
  closeOnEscape,
  footer,
  toolbar,
  width,
  height,
  zIndex,
  tone = "default",
  className,
  bodyClassName,
  flush,
  children,
}: DialogFrameProps) {
  const titleId = React.useId();
  const descriptionId = React.useId();
  const escape = closeOnEscape ?? Boolean(onClose);
  React.useEffect(() => {
    if (!escape || !onClose) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [escape, onClose]);

  const backdrop = closeOnBackdrop ?? Boolean(onClose);
  const size = {
    ...(width !== undefined ? { width: typeof width === "number" ? `min(${width}px, 100%)` : width } : {}),
    ...(height !== undefined ? { height: typeof height === "number" ? `min(${height}px, 100%)` : height } : {}),
  } as React.CSSProperties;
  return (
    <div
      className="ui-dialog-overlay cb-dialog-overlay"
      style={zIndex !== undefined ? { zIndex } : undefined}
      onMouseDown={(event) => {
        if (backdrop && event.target === event.currentTarget) onClose?.();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={label ? undefined : titleId}
        aria-label={label}
        aria-describedby={description ? descriptionId : undefined}
        data-tone={tone}
        className={className ? `ui-dialog-content cb-dialog ${className}` : "ui-dialog-content cb-dialog"}
        style={size}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="cb-dialog-header">
          {icon && <span className="ui-confirm-dialog-icon cb-dialog-icon" aria-hidden="true">{icon}</span>}
          <div className="cb-dialog-heading">
            <h2 id={titleId} className="ui-confirm-dialog-title cb-dialog-title">{title}</h2>
            {description && <p id={descriptionId} className="ui-confirm-dialog-description cb-dialog-description">{description}</p>}
          </div>
          {onClose && (
            <button type="button" className={obButton("ghost", "icon-sm", "cb-dialog-close")} aria-label="Fechar" onClick={onClose}>
              <X aria-hidden="true" />
            </button>
          )}
        </header>
        {toolbar && <div className="cb-dialog-toolbar">{toolbar}</div>}
        <div className={`cb-dialog-body${flush ? " cb-dialog-body-flush" : ""}${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>
        {footer && <footer className="ui-confirm-dialog-actions cb-dialog-footer">{footer}</footer>}
      </section>
    </div>
  );
}
