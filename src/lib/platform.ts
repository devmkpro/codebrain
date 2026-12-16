/* Sistema em que a interface roda. Um lugar só decide qual tecla é o
   modificador (Cmd no Mac, Ctrl no resto) e como escrever um atalho. */
export function isMac(): boolean {
  return typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
}

type KeyState = Pick<KeyboardEvent, "ctrlKey" | "metaKey">;

/** Cmd no Mac, Ctrl no Windows e no Linux. A outra tecla não conta: no Mac o Ctrl pertence ao terminal. */
export function hasMod(event: KeyState): boolean {
  return isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

const MAC_ORDER = ["Alt", "Shift", "Ctrl"];
const MAC_KEYS: Record<string, string> = { Ctrl: "⌘", Cmd: "⌘", Shift: "⇧", Alt: "⌥", Enter: "↩", Backspace: "⌫", Tab: "⇥", Esc: "⎋" };

/** Teclas de um atalho declarado com "Ctrl", do jeito que este sistema mostra. No Mac: ⌥⇧⌘ e a letra. */
export function shortcutKeys(keys: readonly string[]): string[] {
  if (!isMac()) return [...keys];
  const modifiers = MAC_ORDER.filter((key) => keys.includes(key));
  return [...modifiers, ...keys.filter((key) => !MAC_ORDER.includes(key))].map((key) => MAC_KEYS[key] ?? key);
}

/** "Ctrl+T" no Windows e no Linux, "⌘T" no Mac. */
export function shortcutLabel(...keys: string[]): string {
  return shortcutKeys(keys).join(isMac() ? "" : "+");
}
