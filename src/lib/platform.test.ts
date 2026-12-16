import { afterEach, describe, expect, it, vi } from "vitest";
import { hasMod, shortcutKeys, shortcutLabel } from "./platform";

const on = (platform: string) => vi.stubGlobal("navigator", { ...navigator, platform });
afterEach(() => vi.unstubAllGlobals());

describe("atalhos por sistema", () => {
  it("no Mac mostra os símbolos na ordem da Apple e só aceita Cmd", () => {
    on("MacIntel");
    expect(shortcutLabel("Ctrl", "T")).toBe("⌘T");
    expect(shortcutKeys(["Ctrl", "Shift", "M"])).toEqual(["⇧", "⌘", "M"]);
    expect(hasMod({ metaKey: true, ctrlKey: false })).toBe(true);
    expect(hasMod({ metaKey: false, ctrlKey: true })).toBe(false);
  });

  it.each(["Win32", "Linux x86_64"])("em %s mostra e aceita Ctrl, não a tecla Super", (platform) => {
    on(platform);
    expect(shortcutLabel("Ctrl", "Shift", "M")).toBe("Ctrl+Shift+M");
    expect(hasMod({ metaKey: false, ctrlKey: true })).toBe(true);
    expect(hasMod({ metaKey: true, ctrlKey: false })).toBe(false);
  });
});
