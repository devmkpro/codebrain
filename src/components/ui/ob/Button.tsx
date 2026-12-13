/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { cx, flag } from "./utils";

/**
 * Botão do OpenBot (packages/ui/src/button.tsx), reescrito em React.
 *
 * As classes e os `data-*` são os mesmos do original, porque é o CSS portado
 * em src/styles/openbot/primitives.css que desenha tudo. O que ficou de fora
 * é só o que depende do Solid/Kobalte: polimorfismo via `as` e as marcas de
 * telemetria `data-cuelume-*`.
 */

export type ObButtonVariant =
  | "default"
  | "outline"
  | "secondary"
  | "ghost"
  | "destructive"
  | "destructive-ghost"
  | "link";

export type ObButtonSize = "default" | "xs" | "sm" | "lg" | "icon" | "icon-xs" | "icon-sm" | "icon-lg";

export interface ButtonVariantOptions {
  variant?: ObButtonVariant;
  size?: ObButtonSize;
  fullWidth?: boolean;
}

/** Monta a classe do botão. Exportada para quem só precisa do visual
 *  (um `<a>` com cara de botão, por exemplo), como o `buttonVariants` do OpenBot. */
export function buttonVariants({ variant = "default", size = "default", fullWidth = false }: ButtonVariantOptions = {}): string {
  return cx("ui-button", `ui-button-variant-${variant}`, `ui-button-size-${size}`, fullWidth && "ui-button-full");
}

export interface SpinnerProps extends React.HTMLAttributes<HTMLSpanElement> {
  size?: "sm" | "default" | "lg";
}

export function Spinner({ size = "default", className, ...props }: SpinnerProps): React.ReactElement {
  return <span {...props} className={cx("ui-spinner", className)} data-size={size} aria-hidden="true" />;
}

export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: ObButtonVariant;
  size?: ObButtonSize;
  /** Mostra o spinner e bloqueia o clique, sem desabilitar o botão para leitores de tela. */
  loading?: boolean;
  /** Texto que substitui o conteúdo enquanto carrega. */
  loadingLabel?: string;
  fullWidth?: boolean;
  children?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "default",
    size = "default",
    loading = false,
    loadingLabel,
    fullWidth = false,
    className,
    type = "button",
    disabled,
    onClick,
    children,
    ...props
  },
  ref,
) {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      className={cx(buttonVariants({ variant, size, fullWidth }), className)}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      disabled={Boolean(disabled)}
      data-disabled={flag(Boolean(disabled) || loading)}
      aria-busy={loading ? "true" : undefined}
      onClick={(event) => {
        // Carregando, o botão continua focável e anunciado, mas não dispara:
        // é o mesmo contrato do original, que intercepta o clique na captura.
        if (loading) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {loading ? <Spinner size="sm" /> : null}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
});
