import { hasMod, shortcutLabel } from "@/lib/platform";
import React from "react";
import { t } from "@/i18n";
import { getActions, type Action } from "../../lib/actions";
import { useNotificationsStore } from "../../stores/notifications-store";
import { usePaletteStore } from "../../stores/palette-store";

/* ═══════════════════════════════════════════════════════════════════════════
   ATALHOS GLOBAIS DO PALETTE
   ═══════════════════════════════════════════════════════════════════════════

   Ctrl+K (e Cmd+K no mac) abre e fecha o palette.

   Também executa os atalhos declarados pelas próprias ações: em vez de cada
   feature registrar seu `keydown`, a ação declara `shortcut: ["Ctrl","T"]` e
   este handler resolve. É o que mantém o atalho exibido no palette e o
   atalho que realmente funciona sempre iguais — antes eles eram declarados em
   lugares diferentes e podiam divergir sem que ninguém percebesse.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Um evento de teclado casa com a combinação declarada? */
function matchesShortcut(event: KeyboardEvent, shortcut: string[]): boolean {
  const keys = shortcut.map((key) => key.toLowerCase());

  const wantsCtrl = keys.includes("ctrl") || keys.includes("cmd");
  const wantsShift = keys.includes("shift");
  const wantsAlt = keys.includes("alt");

  // Cmd no mac, Ctrl no resto.
  if (wantsCtrl ? !hasMod(event) : event.ctrlKey || event.metaKey) return false;
  if (wantsAlt !== event.altKey) return false;

  const main = keys.find(
    (key) => key !== "ctrl" && key !== "cmd" && key !== "shift" && key !== "alt",
  );
  if (!main) return false;

  // Teclas com alias dependem do layout para exigir Shift ou não (em ABNT2 o
  // "+" só sai com Shift), então para elas o estado do Shift não é checado.
  const layoutDependent = main in SHORTCUT_ALIASES;
  if (!layoutDependent && wantsShift !== event.shiftKey) return false;

  return (SHORTCUT_ALIASES[main] ?? [main]).includes(event.key.toLowerCase());
}

/**
 * Teclas que produzem `event.key` diferente conforme o layout.
 *
 * Em ABNT2 o "+" exige Shift; em layout US, Ctrl+= é o gesto natural de dar
 * zoom. Declarar a ação como `["Ctrl","+"]` e aceitar os dois evita ter que
 * espalhar variantes de layout por vários handlers — que era como estava,
 * com o App.tsx tratando "=", "+", "-" e "_" na mão.
 */
const SHORTCUT_ALIASES: Record<string, string[]> = {
  "+": ["+", "="],
  "-": ["-", "_"],
};

/** O foco está num campo de texto? Aí atalhos de uma tecla não valem. */
function isEditingText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

let armed: { id: string; until: number } | null = null;

/** Um atalho que encerra algo só vale na segunda vez, em até 3 segundos. */
function confirmedByRepeat(action: Action): boolean {
  const now = Date.now();
  if (armed?.id === action.id && now < armed.until) { armed = null; return true; }
  armed = { id: action.id, until: now + 3000 };
  useNotificationsStore.getState().push(t("palette.repeatToConfirm", { shortcut: shortcutLabel(...action.shortcut!), action: action.title }), undefined, "info");
  return false;
}

/** Atalhos globais, incluindo Ctrl+K. */
export function useGlobalShortcuts(): void {
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Ctrl+K / Cmd+K — funciona mesmo com foco em campo de texto, senão o
      // palette ficaria inacessível justamente enquanto se digita.
      if (
        hasMod(event) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        event.stopPropagation();
        usePaletteStore.getState().togglePalette();
        return;
      }

      // Com o palette aberto, ele cuida do próprio teclado.
      if (usePaletteStore.getState().open) return;

      // Atalhos declarados pelas ações. Um atalho sem modificador não dispara
      // enquanto se digita — inclusive dentro do terminal.
      for (const action of getActions()) {
        if (!action.shortcut) continue;
        const hasModifier = action.shortcut.some((key) =>
          ["ctrl", "cmd", "alt"].includes(key.toLowerCase()),
        );
        if (!hasModifier && isEditingText(event.target)) continue;
        if (!matchesShortcut(event, action.shortcut)) continue;
        if (action.enabled && !action.enabled()) continue;

        // Dentro do terminal, Ctrl+W apaga a palavra anterior.
        if (action.dangerous && !event.metaKey && (event.target as Element | null)?.closest?.(".xterm")) return;

        event.preventDefault();
        event.stopPropagation();
        if (action.dangerous && !confirmedByRepeat(action)) return;
        void action.run();
        return;
      }
    }

    // Capture é intencional: xterm instala seu próprio handler no elemento e
    // usa Ctrl+K como comando de readline. O app precisa interceptar primeiro,
    // senão o terminal consome o gesto antes que ele alcance `window` no bubble.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
