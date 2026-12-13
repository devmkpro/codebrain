// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mainAvailableLocales, mainLocale, mainT, setMainLocale } from "./i18n";

/* O main lê o mesmo JSON do renderer e segue o idioma que o renderer escolheu. */

describe("i18n do processo principal", () => {
  it("carrega os mesmos catálogos do renderer", () => {
    expect(mainAvailableLocales()).toEqual(expect.arrayContaining(["pt-BR", "en"]));
  });

  it("segue o idioma escolhido e cai no pt-BR para código sem catálogo", () => {
    expect(setMainLocale("en-US")).toBe("en");
    expect(mainT("errors.unknown")).toBe("Something went wrong. Try again.");
    expect(setMainLocale("pt")).toBe("pt-BR");
    expect(mainLocale()).toBe("pt-BR");
    expect(mainT("errors.unknown")).toBe("Algo deu errado. Tente de novo.");
  });

  it("chave ausente volta como a própria chave", () => {
    expect(mainT("nao.existe")).toBe("nao.existe");
  });
});
