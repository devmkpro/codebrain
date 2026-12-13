import { ipcMain } from "electron";
import type { AppContext } from "../context";
import { mainAvailableLocales, mainLocale, setMainLocale } from "../i18n";

/**
 * Idioma da interface (contrato C3). O renderer avisa a cada troca, para os
 * textos do main (erros, notificações, menus) saírem no mesmo idioma.
 */
export function registerI18nHandlers(_ctx: AppContext): void {
  ipcMain.handle("i18n:setLocale", (_event, code: unknown) =>
    typeof code === "string" && code.length <= 35 ? setMainLocale(code) : mainLocale(),
  );
  ipcMain.handle("i18n:getLocale", () => ({ locale: mainLocale(), available: mainAvailableLocales() }));
}
