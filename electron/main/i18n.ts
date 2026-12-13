/// <reference types="vite/client" />
/**
 * i18n do processo principal (contrato C3).
 *
 * Os textos do main que chegam à interface — erros de IPC, notificações
 * nativas, menus — usam o mesmo JSON do renderer e o mesmo núcleo
 * (src/i18n/core.ts), então uma frase nunca sai diferente de cada lado.
 *
 * O idioma é o que o renderer escolheu: ele avisa por `i18n:setLocale` a cada
 * troca. Antes de a janela abrir, vale o idioma do sistema.
 */
import { localeFromPath, mergeCatalogs, resolveLocale, translate, type Catalog, type TextVars } from "../../src/i18n/core";

const files = import.meta.glob<Catalog>(["../../src/**/locales/*.json", "!../../src/out/**"], {
  eager: true,
  import: "default",
});

const { catalogs } = mergeCatalogs(
  Object.entries(files).flatMap(([origin, entries]) => {
    const locale = localeFromPath(origin);
    return locale ? [{ origin, locale, entries }] : [];
  }),
);

export const mainAvailableLocales = (): string[] => Object.keys(catalogs);

let current = resolveLocale(null, [systemLocale()], Object.keys(catalogs));

function systemLocale(): string | undefined {
  try {
    // Carregado só no Electron; nos testes do main o módulo não existe.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { app } = require("electron") as typeof import("electron");
    return app?.getLocale?.();
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  }
}

/** Idioma que o main usa agora. */
export function mainLocale(): string {
  return current;
}

/** O renderer escolheu um idioma. Código sem catálogo cai na regra do C3. */
export function setMainLocale(requested: string): string {
  current = resolveLocale(requested, [systemLocale()], Object.keys(catalogs));
  return current;
}

/** Texto no idioma ativo do main. Chave ausente: pt-BR, depois a própria chave. */
export function mainT(key: string, vars?: TextVars): string {
  return translate(catalogs, current, key, vars);
}
