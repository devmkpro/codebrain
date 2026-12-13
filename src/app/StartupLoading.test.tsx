import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { I18nProvider } from "../i18n";
import { StartupLoading } from "./StartupLoading";

afterEach(cleanup);

it.each([["pt-BR", "Carregando…"], ["en", "Loading…"]])("exibe o texto do catálogo em %s", (locale, text) => {
  render(<I18nProvider locale={locale}><StartupLoading /></I18nProvider>);
  const status = screen.getByRole("status", { name: text });
  expect(status.textContent).toContain(text);
  expect(status.querySelector(".cb-startup-mark svg")).toBeTruthy();
});
