import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { __resetActions, registerActions } from "../../lib/actions";
import { useAgentsStore } from "../../stores/agents-store";
import { usePaletteStore } from "../../stores/palette-store";

const { openAgent } = vi.hoisted(() => ({ openAgent: vi.fn(async () => ({ ok: true })) }));
vi.mock("../agents/agent-launch", () => ({ openAgent }));
import { CommandPalette } from "./CommandPalette";

const usage = vi.fn();
beforeEach(() => {
  registerActions(
    { id: "nav.usage", title: "Uso", group: "navegação", keywords: ["token"], run: usage },
    { id: "theme", title: "Alternar tema", group: "aparência", run: vi.fn() },
  );
  useAgentsStore.setState({ agents: [{ id: "davi", name: "Davi", title: "Frontend", avatar: { seed: "davi", color: null }, paneIds: [] }] } as any);
  usePaletteStore.setState({ open: true, recent: [] });
  render(<I18nProvider locale="pt-BR"><CommandPalette /></I18nProvider>);
});
afterEach(() => { cleanup(); __resetActions(); vi.clearAllMocks(); });

const titles = () => screen.queryAllByRole("option").map((option) => option.querySelector(".cb-palette-copy > span")?.textContent);

it("junta agentes, páginas e ações, e Tab troca o filtro", () => {
  expect(titles()).toEqual(["Davi", "Uso", "Alternar tema"]);
  const input = screen.getByRole("combobox");
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Tab" });
  expect(titles()).toEqual(["Davi"]);
  fireEvent.keyDown(input, { key: "Tab" });
  expect(titles()).toEqual(["Uso"]);
});

it("acha a página por sinônimo e abre com Enter", () => {
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "token" } });
  expect(titles()).toEqual(["Uso"]);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(usage).toHaveBeenCalledOnce();
  expect(usePaletteStore.getState()).toMatchObject({ open: false, recent: ["nav.usage"] });
});

it("abre a conversa do agente escolhido", () => {
  fireEvent.click(screen.getByRole("option", { name: /Davi/ }));
  expect(openAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "davi" }));
});
