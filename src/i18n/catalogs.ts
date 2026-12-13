/// <reference types="vite/client" />
/**
 * Carrega sozinho todos os catálogos de `src/**\/locales/<codigo>.json`.
 *
 * Por isso criar `es.json` em src/i18n/locales/ basta para o idioma aparecer
 * no seletor, e uma área nova (como src/squads/locales/) não precisa
 * registrar nada: o Vite encontra os arquivos no build e no dev.
 */
import { localeFromPath, mergeCatalogs, type Catalog } from "./core";

const files = import.meta.glob<Catalog>(["../**/locales/*.json", "!../out/**", "!../**/node_modules/**"], {
  eager: true,
  import: "default",
});

export const catalogSources = Object.entries(files)
  .map(([origin, entries]) => ({ origin, locale: localeFromPath(origin), entries }))
  .filter((source): source is { origin: string; locale: string; entries: Catalog } => source.locale !== null)
  // O catálogo global primeiro: uma área não sobrescreve um texto comum sem o teste acusar.
  .sort((a, b) => Number(!isGlobal(a.origin)) - Number(!isGlobal(b.origin)));

function isGlobal(origin: string): boolean {
  return /(^|\/)i18n\/locales\//.test(origin) || origin.startsWith("./locales/");
}

const merged = mergeCatalogs(catalogSources);

export const catalogs = merged.catalogs;
export const duplicateKeys = merged.duplicates;
