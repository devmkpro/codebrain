/// <reference types="vite/client" />
/**
 * i18n do renderer (contrato C3). Uso:
 *
 *   import { t, useT, useLocale, useFormat } from "@/i18n";  (ou "./runtime" dentro de src/i18n e das primitivas)
 *   const t = useT();                       // em componente
 *   t("chat.composer.placeholder", { name })
 *
 * Os textos ficam em src/i18n/locales/<codigo>.json e em qualquer
 * src/<area>/locales/<codigo>.json; veja catalogs.ts.
 */
import React from "react";
import { catalogs } from "./catalogs";
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  SYSTEM_LOCALE,
  languageName,
  resolveLocale,
  translate,
  type TextVars,
} from "./core";

export { DEFAULT_LOCALE, SYSTEM_LOCALE, type TextVars } from "./core";

/** Evento do `t()` provisório de src/squads/i18n.ts: mantém as telas dele em sincronia. */
const LEGACY_EVENT = "codebrain:locale";

export interface LocaleOption {
  code: string;
  /** Nome do idioma escrito nele mesmo. */
  name: string;
}

/** Idiomas com catálogo, pt-BR primeiro e o resto em ordem alfabética do nome. */
export function availableLocales(): LocaleOption[] {
  return Object.keys(catalogs)
    .map((code) => ({ code, name: languageName(code) }))
    .sort((a, b) => (a.code === DEFAULT_LOCALE ? -1 : b.code === DEFAULT_LOCALE ? 1 : a.name.localeCompare(b.name)));
}

/**
 * Preferência em memória quando não há storage (janela sem origem, modo
 * restrito, cota cheia e o Node 26 sob vitest, que expõe um `localStorage`
 * global vazio; ver src/stores/persist-storage.ts). A troca vale para a
 * sessão e só não sobrevive à recarga.
 */
let memoryPreference: string | null = null;

function storage(): Storage | null {
  try {
    const store = typeof window !== "undefined" ? window.localStorage : undefined;
    if (!store || typeof store.getItem !== "function") return null;
    store.getItem(LOCALE_STORAGE_KEY);
    return store;
  } catch {
    return null;
  }
}

/** O valor salvo: um código, `system` ou nada. */
export function savedLocalePreference(): string | null {
  const store = storage();
  if (!store) return memoryPreference;
  try {
    return store.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return memoryPreference;
  }
}

function systemLocales(): string[] {
  // Sob o vitest, o jsdom diz `en-US`. O padrão do Codebrain é pt-BR, e é
  // nele que os testes de interface são escritos; os testes de troca de
  // idioma chamam setLocale("en") explicitamente.
  if (import.meta.env?.MODE === "test" || import.meta.env?.VITEST) return [];
  if (typeof navigator === "undefined") return [];
  return [...(navigator.languages ?? []), navigator.language].filter(Boolean);
}

function computeLocale(): string {
  return resolveLocale(savedLocalePreference(), systemLocales(), Object.keys(catalogs));
}

let current = computeLocale();
const listeners = new Set<() => void>();
const warned = new Set<string>();

function notifyMain(locale: string): void {
  try {
    const bridge = (window as unknown as { codeBrainApp?: { i18n?: { setLocale?: (code: string) => unknown } } }).codeBrainApp?.i18n;
    // A chamada ao main é assíncrona: o try só pega erro síncrono. Um main sem
    // o handler (versão antiga, janela que abriu antes) não pode virar erro
    // não tratado na tela.
    Promise.resolve(bridge?.setLocale?.(locale)).catch(() => {});
  } catch {
    /* fora do Electron (testes, vitrine): sem processo principal */
  }
}

function apply(next: string): void {
  if (next === current) return;
  current = next;
  if (typeof document !== "undefined") document.documentElement.lang = next;
  notifyMain(next);
  for (const listener of listeners) listener();
}

if (typeof document !== "undefined") document.documentElement.lang = current;
notifyMain(current);

if (typeof window !== "undefined") {
  // Outra janela, ou o setLocale provisório dos squads, mudou a preferência.
  const sync = () => apply(computeLocale());
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === LOCALE_STORAGE_KEY) sync();
  });
  window.addEventListener(LEGACY_EVENT, sync);
  window.addEventListener("languagechange", sync);
}

/** Idioma ativo agora. */
export function getLocale(): string {
  return current;
}

/**
 * Troca o idioma na hora, sem recarregar, e salva a escolha. `system` volta
 * a seguir o idioma do computador.
 */
export function setLocale(preference: string): void {
  memoryPreference = preference;
  try {
    storage()?.setItem(LOCALE_STORAGE_KEY, preference);
  } catch {
    /* sem storage: troca só nesta sessão */
  }
  const next = resolveLocale(preference, systemLocales(), Object.keys(catalogs));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LEGACY_EVENT, { detail: next }));
  apply(next);
}

function warnMissing(key: string, locale: string, fellBackTo: string | null): void {
  if (!import.meta.env?.DEV) return;
  const id = `${locale}:${key}`;
  if (warned.has(id)) return;
  warned.add(id);
  // eslint-disable-next-line no-console
  console.warn(
    fellBackTo
      ? `[i18n] "${key}" não existe em ${locale}; usando ${fellBackTo}.`
      : `[i18n] "${key}" não existe em nenhum catálogo.`,
  );
}

/** Texto num idioma específico (prévias, testes). */
export function translateIn(locale: string, key: string, vars?: TextVars): string {
  return translate(catalogs, locale, key, vars, { onMissing: warnMissing });
}

/** Texto no idioma ativo. Fora de componente; dentro, prefira `useT()` para re-renderizar na troca. */
export function t(key: string, vars?: TextVars): string {
  return translateIn(current, key, vars);
}

/** A chave existe no idioma (sem cair no pt-BR). */
export function hasText(key: string, locale: string = current): boolean {
  return catalogs[locale]?.[key] !== undefined;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Idioma forçado por um `<I18nProvider locale>`; null segue o global. */
const OverrideContext = React.createContext<string | null>(null);

export interface I18nProviderProps {
  /** Força um idioma nesta subárvore (testes, prévias). Sem ele, segue o global. */
  locale?: string;
  children?: React.ReactNode;
}

/** Opcional: o app funciona sem ele. Serve para forçar um idioma numa parte da árvore. */
export function I18nProvider({ locale, children }: I18nProviderProps): React.ReactElement {
  return <OverrideContext.Provider value={locale ?? null}>{children}</OverrideContext.Provider>;
}

/** Idioma que esta parte da árvore deve usar. */
export function useActiveLocale(): string {
  const override = React.useContext(OverrideContext);
  const global = React.useSyncExternalStore(subscribe, getLocale, getLocale);
  return override ?? global;
}

export type TFunction = (key: string, vars?: TextVars) => string;

/** `t` do idioma ativo; o componente re-renderiza quando o idioma muda. */
export function useT(): TFunction {
  const locale = useActiveLocale();
  return React.useCallback((key: string, vars?: TextVars) => translateIn(locale, key, vars), [locale]);
}

export interface LocaleApi {
  locale: string;
  /** Valor salvo: um código, `system` ou null. */
  preference: string | null;
  locales: LocaleOption[];
  setLocale: (preference: string) => void;
}

export function useLocale(): LocaleApi {
  const locale = useActiveLocale();
  return React.useMemo(
    () => ({ locale, preference: savedLocalePreference(), locales: availableLocales(), setLocale }),
    [locale],
  );
}

export interface Formatters {
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
  percent: (value: number) => string;
  dateTime: (value: number | Date, options?: Intl.DateTimeFormatOptions) => string;
  date: (value: number | Date) => string;
  time: (value: number | Date) => string;
  /** "há 5 minutos", "em 2 dias", "ontem". */
  relative: (value: number | Date, now?: number) => string;
  /** "a, b e c" / "a, b, and c". */
  list: (items: readonly string[]) => string;
}

export function formatters(locale: string): Formatters {
  return {
    number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    percent: (value) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(value),
    dateTime: (value, options) =>
      new Intl.DateTimeFormat(locale, options ?? { dateStyle: "short", timeStyle: "short" }).format(value),
    date: (value) => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(value),
    time: (value) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(value),
    relative: (value, now = Date.now()) => relativeTime(locale, typeof value === "number" ? value : value.getTime(), now),
    list: (items) => new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items),
  };
}

function relativeTime(locale: string, value: number, now: number): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const seconds = Math.round((value - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 7 * 86_400) return rtf.format(Math.round(seconds / 86_400), "day");
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(value);
}

/** Formatadores do idioma ativo. */
export function useFormat(): Formatters {
  const locale = useActiveLocale();
  return React.useMemo(() => formatters(locale), [locale]);
}
