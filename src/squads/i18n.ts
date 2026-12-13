import React from "react";
import {
  getLocale,
  hasText as c3HasText,
  setLocale as c3SetLocale,
  translateIn,
  useActiveLocale,
  type TextVars,
} from "../i18n/runtime";

/* Textos dos squads e das páginas do FAZ TUDO 2, sobre o i18n do C3.

   Os catálogos ficam em src/squads/locales/*.json (e nos `locales/` de cada
   página) e o C3 os carrega sozinho. Aqui só um pacote de conveniência:
   `t` + formatadores do idioma ativo, num objeto estável por idioma, que as
   funções puras (views.ts, custom.ts) recebem para não depender de React. */

export type { TextVars } from "../i18n/runtime";

export function currentLocale(): string {
  return getLocale();
}

export function setLocale(locale: string): void {
  c3SetLocale(locale);
}

export function translate(locale: string, key: string, vars?: TextVars): string {
  return translateIn(locale, key, vars);
}

export function hasText(key: string, locale = getLocale()): boolean {
  return c3HasText(key, locale);
}

export const t = (key: string, vars?: TextVars): string => translateIn(getLocale(), key, vars);

export interface TextApi {
  locale: string;
  t: (key: string, vars?: TextVars) => string;
  formatNumber: (value: number) => string;
  formatDateTime: (value: number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatRelative: (value: number) => string;
}

function relativeTime(locale: string, value: number, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const seconds = Math.round((value - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 7 * 86_400) return rtf.format(Math.round(seconds / 86_400), "day");
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(value);
}

export function textApi(locale: string): TextApi {
  return {
    locale,
    t: (key, vars) => translateIn(locale, key, vars),
    formatNumber: (value) => new Intl.NumberFormat(locale).format(value),
    formatDateTime: (value, options) =>
      new Intl.DateTimeFormat(locale, options ?? { dateStyle: "short", timeStyle: "short" }).format(value),
    formatRelative: (value) => relativeTime(locale, value),
  };
}

/** Hook: re-renderiza quando o idioma muda (C3). */
export function useText(): TextApi {
  const locale = useActiveLocale();
  return React.useMemo(() => textApi(locale), [locale]);
}
