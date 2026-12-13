/**
 * Núcleo do i18n do Codebrain (contrato C3 em contracts.md).
 *
 * Puro de propósito: sem React, sem DOM, sem `import.meta.glob`. O renderer
 * (src/i18n/index.tsx) e o processo principal (electron/main/i18n.ts) usam
 * exatamente estas funções sobre o mesmo JSON, para um texto nunca sair
 * diferente de um lado e do outro.
 *
 * Inspirado em packages/i18n/src (message.ts, plural.ts, locale.ts) do
 * OpenBot, com catálogos em JSON em vez de TS, como pedido no I18N.md.
 */

export type Catalog = Record<string, string>;
export type Catalogs = Record<string, Catalog>;
export type TextVars = Record<string, string | number>;

/** Idioma padrão e fonte da verdade: toda chave existe aqui primeiro. */
export const DEFAULT_LOCALE = "pt-BR";

/** Valor salvo que significa "seguir o idioma do sistema". */
export const SYSTEM_LOCALE = "system";

/** Mesma chave do `t()` provisório de src/squads/i18n.ts: a preferência sobrevive à troca. */
export const LOCALE_STORAGE_KEY = "codebrain.locale";

/** Plural do Intl.PluralRules. `zero`, `two`, `few` e `many` só quando o idioma usa. */
const PLURAL_FORMS = new Set(["zero", "one", "two", "few", "many", "other"]);

/**
 * Escolhe o catálogo para um código pedido. Aceita o código exato, a mesma
 * língua em outra região (`pt-PT` → `pt-BR`, `en-US` → `en`) e devolve null
 * quando não há catálogo daquela língua.
 */
export function matchLocale(requested: string | null | undefined, available: readonly string[]): string | null {
  if (!requested || requested === SYSTEM_LOCALE) return null;
  const exact = available.find((code) => code.toLowerCase() === requested.toLowerCase());
  if (exact) return exact;
  const language = requested.split(/[-_]/)[0]?.toLowerCase();
  if (!language) return null;
  // Prefere o código sem região (`en`); senão, a primeira região da língua.
  return (
    available.find((code) => code.toLowerCase() === language) ??
    available.find((code) => code.split("-")[0]?.toLowerCase() === language) ??
    null
  );
}

/** Ordem do C3: preferência salva, depois o idioma do sistema, depois pt-BR. */
export function resolveLocale(
  saved: string | null | undefined,
  system: readonly (string | null | undefined)[],
  available: readonly string[],
): string {
  const fromSaved = matchLocale(saved, available);
  if (fromSaved) return fromSaved;
  for (const candidate of system) {
    const match = matchLocale(candidate, available);
    if (match) return match;
  }
  return available.includes(DEFAULT_LOCALE) ? DEFAULT_LOCALE : (available[0] ?? DEFAULT_LOCALE);
}

/** `{nome}` → valor. Variável que não veio fica como está, para o erro aparecer. */
export function interpolate(template: string, vars?: TextVars, locale?: string): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in vars)) return match;
    const value = vars[name];
    // Números saem formatados no idioma: "1.234" em pt-BR, "1,234" em en.
    return typeof value === "number" && locale ? new Intl.NumberFormat(locale).format(value) : String(value);
  });
}

/** Nomes `{x}` usados num texto, na ordem, sem repetir. Usado pelo teste de paridade. */
export function placeholders(template: string): string[] {
  return [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!))];
}

export interface TranslateOptions {
  /** Chamado uma vez por chave ausente no idioma pedido. */
  onMissing?: (key: string, locale: string, fellBackTo: string | null) => void;
}

function pluralKey(catalog: Catalog | undefined, locale: string, key: string, count: number): string | undefined {
  if (!catalog) return undefined;
  if (count === 0 && catalog[`${key}.zero`] !== undefined) return catalog[`${key}.zero`];
  let form = "other";
  try {
    form = new Intl.PluralRules(locale).select(count);
  } catch {
    /* código de idioma inválido: usa "other" */
  }
  return catalog[`${key}.${form}`] ?? catalog[`${key}.other`];
}

/**
 * Texto de uma chave. Com `vars.count` numérico, escolhe `chave.one`,
 * `chave.other` etc. Ordem de busca: idioma pedido, pt-BR, a própria chave.
 */
export function translate(
  catalogs: Catalogs,
  locale: string,
  key: string,
  vars?: TextVars,
  options: TranslateOptions = {},
): string {
  const count = typeof vars?.count === "number" ? vars.count : undefined;
  const find = (code: string): string | undefined => {
    const catalog = catalogs[code];
    if (!catalog) return undefined;
    if (count !== undefined) {
      const plural = pluralKey(catalog, code, key, count);
      if (plural !== undefined) return plural;
    }
    return catalog[key];
  };

  let found = find(locale);
  if (found === undefined) {
    const fallback = locale === DEFAULT_LOCALE ? undefined : find(DEFAULT_LOCALE);
    options.onMissing?.(key, locale, fallback === undefined ? null : DEFAULT_LOCALE);
    found = fallback;
  }
  if (found === undefined) return key;
  return interpolate(found, vars, locale);
}

/** Funde catálogos de várias pastas (`src/<area>/locales/*.json`) por código de idioma. */
export function mergeCatalogs(sources: ReadonlyArray<{ locale: string; entries: Catalog; origin: string }>): {
  catalogs: Catalogs;
  /** Mesma chave definida em mais de um arquivo do mesmo idioma: o teste de paridade acusa. */
  duplicates: Array<{ key: string; locale: string; origins: string[] }>;
} {
  const catalogs: Catalogs = {};
  const owners = new Map<string, string[]>();
  for (const source of sources) {
    const target = (catalogs[source.locale] ??= {});
    for (const [key, value] of Object.entries(source.entries)) {
      if (typeof value !== "string") continue;
      const id = `${source.locale}\u0000${key}`;
      const list = owners.get(id) ?? [];
      list.push(source.origin);
      owners.set(id, list);
      target[key] = value;
    }
  }
  const duplicates = [...owners.entries()]
    .filter(([, origins]) => origins.length > 1)
    .map(([id, origins]) => {
      const [locale = "", key = ""] = id.split("\u0000");
      return { key, locale, origins };
    });
  return { catalogs, duplicates };
}

/** Código do idioma a partir do caminho `…/locales/pt-BR.json`. */
export function localeFromPath(file: string): string | null {
  const match = /[\\/]locales[\\/]([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.json$/.exec(file);
  return match ? match[1]! : null;
}

/** Remove o sufixo de plural, para comparar a mesma frase entre idiomas. */
export function pluralBase(key: string): string {
  const parts = key.split(".");
  const last = parts[parts.length - 1];
  return last && PLURAL_FORMS.has(last) ? parts.slice(0, -1).join(".") : key;
}

/** Nome de um idioma escrito nele mesmo ("Português (Brasil)", "English"). */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    /* sem suporte a DisplayNames */
  }
  return code;
}
