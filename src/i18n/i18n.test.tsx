import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { catalogSources, catalogs, duplicateKeys } from "./catalogs";
import { DEFAULT_LOCALE, matchLocale, placeholders, pluralBase, resolveLocale, translate } from "./core";
import { getLocale, I18nProvider, savedLocalePreference, setLocale, t, useFormat, useT } from "./runtime";
import { LanguageSelect } from "./LanguageSelect";
import { Button } from "../components/ui/ob/Button";
import { ConfirmDialog } from "../components/ui/ob/ConfirmDialog";
import { ScrollArea } from "../components/ui/ob/ScrollArea";
import { SettingsPanel } from "../components/ui/ob/SettingsPanel";
import { Toaster } from "../components/ui/ob/Toast";
import { AgentAvatarChoice } from "../components/ui/ob/AgentAvatar";

/* Garantias 1 (paridade) e 3 (troca) do I18N.md, mais o comportamento do
   núcleo: escolha do idioma, plural, interpolação e fallback. */

afterEach(() => {
  cleanup();
  setLocale(DEFAULT_LOCALE);
});

describe("paridade dos catálogos", () => {
  const locales = Object.keys(catalogs);
  const base = catalogs[DEFAULT_LOCALE]!;

  it("há pt-BR e en, e o pt-BR é o padrão", () => {
    expect(locales).toEqual(expect.arrayContaining(["pt-BR", "en"]));
    expect(Object.keys(base).length).toBeGreaterThan(0);
  });

  it("cada área tem os mesmos arquivos de idioma", () => {
    const byArea = new Map<string, Set<string>>();
    for (const source of catalogSources) {
      const area = source.origin.replace(/[\\/][^\\/]+\.json$/, "");
      const set = byArea.get(area) ?? new Set();
      set.add(source.locale);
      byArea.set(area, set);
    }
    for (const [area, set] of byArea) expect([area, [...set].sort()]).toEqual([area, [...locales].sort()]);
  });

  for (const locale of locales.filter((code) => code !== DEFAULT_LOCALE)) {
    it(`${locale} tem exatamente as chaves do pt-BR`, () => {
      const target = catalogs[locale]!;
      const missing = Object.keys(base).filter((key) => target[key] === undefined);
      const extra = Object.keys(target).filter((key) => base[key] === undefined);
      // Plural pode ter formas diferentes por idioma (o russo tem `few`), desde que a frase exista.
      const missingPhrases = missing.filter((key) => !Object.keys(target).some((k) => pluralBase(k) === pluralBase(key)));
      const extraPhrases = extra.filter((key) => !Object.keys(base).some((k) => pluralBase(k) === pluralBase(key)));
      expect({ missing: missingPhrases, extra: extraPhrases }).toEqual({ missing: [], extra: [] });
    });

    it(`${locale} usa os mesmos {placeholders} do pt-BR`, () => {
      const target = catalogs[locale]!;
      const different = Object.keys(base)
        .filter((key) => target[key] !== undefined)
        .filter((key) => placeholders(base[key]!).sort().join() !== placeholders(target[key]!).sort().join());
      expect(different).toEqual([]);
    });

    it(`${locale} não tem texto vazio`, () => {
      expect(Object.entries(catalogs[locale]!).filter(([, value]) => !value.trim()).map(([key]) => key)).toEqual([]);
    });
  }

  it("nenhuma chave é definida em dois arquivos do mesmo idioma", () => {
    expect(duplicateKeys).toEqual([]);
  });

  it("toda chave segue a convenção dominio.area.item", () => {
    // Segmentos em camelCase; um segmento pode ser um id de dado com hífen ou
    // sublinhado (`squads.catalog.release.agents.prod-verifier.name`,
    // `findings.status.needs_decision`), porque o id vem do banco ou do catálogo.
    const bad = Object.keys(base).filter((key) => !/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+([-_][a-zA-Z0-9]+)*)+$/.test(key));
    expect(bad).toEqual([]);
  });
});

describe("núcleo", () => {
  const sample = {
    "pt-BR": { "x.agents.one": "{count} agente", "x.agents.other": "{count} agentes", "x.hi": "Olá, {name}", "x.only": "só pt" },
    en: { "x.agents.one": "{count} agent", "x.agents.other": "{count} agents", "x.hi": "Hi, {name}" },
  };

  it("escolhe o idioma: salvo, sistema, pt-BR", () => {
    const available = ["pt-BR", "en"];
    expect(resolveLocale("en", ["pt-BR"], available)).toBe("en");
    expect(resolveLocale(null, ["en-GB"], available)).toBe("en");
    expect(resolveLocale("system", ["pt-PT"], available)).toBe("pt-BR");
    expect(resolveLocale(null, ["ja-JP"], available)).toBe("pt-BR");
    expect(resolveLocale("klingon", [], available)).toBe("pt-BR");
    expect(matchLocale("EN-us", available)).toBe("en");
  });

  it("plural, interpolação com número no idioma e fallback para pt-BR", () => {
    expect(translate(sample, "pt-BR", "x.agents", { count: 1 })).toBe("1 agente");
    expect(translate(sample, "pt-BR", "x.agents", { count: 1234 })).toBe("1.234 agentes");
    expect(translate(sample, "en", "x.agents", { count: 1234 })).toBe("1,234 agents");
    expect(translate(sample, "en", "x.hi", { name: "Ana" })).toBe("Hi, Ana");
    const missing: string[] = [];
    expect(translate(sample, "en", "x.only", undefined, { onMissing: (key) => missing.push(key) })).toBe("só pt");
    expect(missing).toEqual(["x.only"]);
    expect(translate(sample, "en", "x.nada")).toBe("x.nada");
  });
});

describe("troca de idioma", () => {
  function Probe(): React.ReactElement {
    const tr = useT();
    const f = useFormat();
    return (
      <p>
        {tr("common.close")}|{f.number(1234.5)}
      </p>
    );
  }

  it("setLocale troca na hora, sem recarregar, e é salvo", () => {
    render(<Probe />);
    expect(screen.getByText("Fechar|1.234,5")).toBeTruthy();
    React.act(() => setLocale("en"));
    expect(screen.getByText("Close|1,234.5")).toBeTruthy();
    expect(getLocale()).toBe("en");
    expect(savedLocalePreference()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(t("common.cancel")).toBe("Cancel");
  });

  it("I18nProvider força um idioma só na subárvore", () => {
    render(
      <>
        <I18nProvider locale="en">
          <Probe />
        </I18nProvider>
        <Probe />
      </>,
    );
    expect(screen.getByText("Close|1,234.5")).toBeTruthy();
    expect(screen.getByText("Fechar|1.234,5")).toBeTruthy();
  });

  it("as primitivas em en não mostram português", () => {
    React.act(() => setLocale("en"));
    const { container } = render(
      <>
        <ConfirmDialog open onCancel={() => {}} onConfirm={() => {}} title="Delete agent?" confirmLabel="Delete" />
        <SettingsPanel title="Agent settings" onBack={() => {}} onClose={() => {}} />
        <ScrollArea label="List">
          <p>row</p>
        </ScrollArea>
        <Toaster entries={[{ id: "a", title: "Saved" }]} onDismiss={() => {}} />
        <AgentAvatarChoice seed="x" onSelect={() => {}} />
        <Button>Ok</Button>
        <LanguageSelect />
      </>,
    );
    const visible = [
      document.body.textContent ?? "",
      ...[...document.body.querySelectorAll("[aria-label],[title],[placeholder]")].map((element) =>
        ["aria-label", "title", "placeholder"].map((name) => element.getAttribute(name) ?? "").join(" "),
      ),
    ].join(" ");
    const portuguese = ["Cancelar", "Fechar", "Voltar", "Avisos", "Rolar", "Usar este avatar", "Idioma"];
    expect(portuguese.filter((word) => visible.includes(word))).toEqual([]);
    expect(container).toBeTruthy();
  });

  it("o seletor lista os idiomas pelo nome deles e o do sistema", () => {
    render(<LanguageSelect />);
    const trigger = screen.getByRole("button", { name: "Idioma" });
    React.act(() => trigger.click());
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options[0]).toBe("Idioma do sistema");
    expect(options).toEqual(expect.arrayContaining(["English", "Português (Brasil)"]));
  });
});
