// Um `ui-action-menu` sem `data-expanded` toca a animação de saída e fica
// invisível na hora em que abre. Todo menu montado à mão precisa da marca.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = Object.keys(import.meta.glob("/src/**/*.tsx")).filter((file) => !file.endsWith(".test.tsx"));

describe("ui-action-menu", () => {
  it("todo menu montado à mão abre visível", () => {
    const missing: string[] = [];
    for (const file of files) {
      const source = readFileSync(`.${file}`, "utf8");
      for (const match of source.matchAll(/<div\b[^>]*className=["{][^>]*\bui-action-menu\b[^>]*>/g)) {
        if (!/data-expanded/.test(match[0])) missing.push(`${file}: ${match[0].slice(0, 60)}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
