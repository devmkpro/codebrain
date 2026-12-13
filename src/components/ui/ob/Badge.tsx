/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { cx } from "./utils";

/**
 * Badge do OpenBot (packages/ui/src/badge.tsx), reescrito em React.
 *
 * As classes são `z-badge*` mesmo — é o prefixo que o OpenBot usa para este
 * componente, e o CSS portado depende dele. O padrão é `secondary`, como no
 * original, e o `role` padrão é `presentation` porque badge é decoração:
 * quem usa um badge como estado anunciado passa `role="status"`.
 */

export type BadgeVariant =
  | "default"
  | "secondary"
  | "destructive"
  | "outline"
  | "ghost"
  | "link"
  | "primary-light"
  | "destructive-light"
  | "success-light"
  | "warning-light"
  | "info-light"
  | "new"
  | "primary-outline"
  | "destructive-outline"
  | "success-outline"
  | "warning-outline"
  | "info-outline";

export function badgeVariants(variant: BadgeVariant = "secondary"): string {
  return cx("z-badge", `z-badge-variant-${variant}`);
}

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { variant = "secondary", className, role = "presentation", children, ...props },
  ref,
) {
  return (
    <span
      {...props}
      ref={ref}
      className={cx(badgeVariants(variant), className)}
      data-slot="badge"
      data-variant={variant}
      role={role}
    >
      {children}
    </span>
  );
});
