/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { Button, type ButtonProps, type ObButtonSize } from "./Button";
import { Tooltip, type TooltipPlacement } from "./Tooltip";
import { cx } from "./utils";

/**
 * Botão de ícone do OpenBot (packages/ui/src/button.tsx), reescrito em React.
 *
 * `label` é obrigatório e vira `aria-label` e texto do tooltip — no original é
 * a mesma regra, e é o que impede um botão só de ícone sem nome acessível.
 */

export type IconButtonSize = Extract<ObButtonSize, "icon" | "icon-xs" | "icon-sm" | "icon-lg">;

export interface IconButtonProps extends Omit<ButtonProps, "children" | "fullWidth" | "size" | "loadingLabel"> {
  label: string;
  children: React.ReactNode;
  /** Texto do tooltip quando ele difere do `label`. */
  tooltip?: React.ReactNode;
  tooltipPlacement?: TooltipPlacement;
  /** Desliga o tooltip, mantendo o `aria-label`. */
  hideTooltip?: boolean;
  size?: IconButtonSize;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, tooltip, tooltipPlacement = "top", hideTooltip = false, size = "icon-sm", className, children, ...props },
  ref,
) {
  const button = (
    <Button {...props} ref={ref} className={cx("ui-icon-button", className)} size={size} aria-label={label}>
      {children}
    </Button>
  );

  if (hideTooltip) return button;

  return (
    <Tooltip content={tooltip ?? label} placement={tooltipPlacement}>
      {button}
    </Tooltip>
  );
});
