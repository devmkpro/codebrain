/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */

/* Nomes de classe das primitivas `.ui-*` do OpenBot (packages/ui/src/button.tsx,
   form.tsx). Só monta a string; o CSS vem de src/styles/openbot/primitives.css.
   As telas da Área C usam isto onde ainda não há componente em
   src/components/ui/ob. */

export type ObButtonVariant =
  | "default"
  | "outline"
  | "secondary"
  | "ghost"
  | "destructive"
  | "destructive-ghost"
  | "link";

export type ObButtonSize = "default" | "xs" | "sm" | "lg" | "icon" | "icon-xs" | "icon-sm" | "icon-lg";

export function obButton(variant: ObButtonVariant = "outline", size: ObButtonSize = "sm", extra?: string): string {
  return `ui-button ui-button-variant-${variant} ui-button-size-${size}${extra ? ` ${extra}` : ""}`;
}

export function obInput(extra?: string): string {
  return extra ? `ui-input ${extra}` : "ui-input";
}

export function obSelect(extra?: string): string {
  return extra ? `ui-native-select ${extra}` : "ui-native-select";
}

export function obTextarea(extra?: string): string {
  return extra ? `ui-textarea ${extra}` : "ui-textarea";
}
