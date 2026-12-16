import React from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registerActions } from "../../lib/actions";
import { useGlobalShortcuts } from "./usePaletteShortcut";
import { usePaletteStore } from "../../stores/palette-store";

afterEach(() => { cleanup(); usePaletteStore.setState({ open: false }); });
it("abre e fecha a paleta com Ctrl+K mesmo ao digitar", () => {
  function App() { useGlobalShortcuts(); return <input aria-label="texto" />; }
  const { getByLabelText } = render(<App />);
  const field = getByLabelText("texto");
  fireEvent.keyDown(field, { key: "k", ctrlKey: true });
  expect(usePaletteStore.getState().open).toBe(true);
  fireEvent.keyDown(field, { key: "k", ctrlKey: true });
  expect(usePaletteStore.getState().open).toBe(false);
});

it("no Mac, Cmd+K abre e Ctrl+K fica para o terminal", () => {
  vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel" });
  function App() { useGlobalShortcuts(); return <input aria-label="texto" />; }
  const field = render(<App />).getByLabelText("texto");
  fireEvent.keyDown(field, { key: "k", ctrlKey: true });
  expect(usePaletteStore.getState().open).toBe(false);
  fireEvent.keyDown(field, { key: "k", metaKey: true });
  expect(usePaletteStore.getState().open).toBe(true);
  vi.unstubAllGlobals();
});

it("encerrar pelo teclado pede o atalho duas vezes e não vale dentro do terminal", () => {
  const run = vi.fn();
  const off = registerActions({ id: "teste.encerrar", title: "Encerrar", group: "agentes", shortcut: ["Ctrl", "Y"], dangerous: true, run });
  function App() { useGlobalShortcuts(); return <><input aria-label="texto" /><div className="xterm"><textarea aria-label="terminal" /></div></>; }
  const { getByLabelText } = render(<App />);
  for (let i = 0; i < 3; i++) fireEvent.keyDown(getByLabelText("terminal"), { key: "y", ctrlKey: true });
  fireEvent.keyDown(getByLabelText("texto"), { key: "y", ctrlKey: true });
  expect(run).not.toHaveBeenCalled();
  fireEvent.keyDown(getByLabelText("texto"), { key: "y", ctrlKey: true });
  expect(run).toHaveBeenCalledTimes(1);
  off();
});
