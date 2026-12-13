/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */

/**
 * `cx` do OpenBot (packages/ui/src/utils.ts), reduzido ao que as primitivas
 * usam: junta nomes de classe e descarta falsos.
 *
 * Não é o `clsx` do projeto de propósito: as primitivas `ob` precisam ser
 * portáveis junto com o CSS, sem arrastar dependência.
 */
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

/** Vira `""` (atributo presente) quando ligado, e `undefined` quando não.
 *  É assim que o CSS do OpenBot lê estado: `[data-checked]`, `[data-disabled]`. */
export function flag(on: boolean | undefined): "" | undefined {
  return on ? "" : undefined;
}
