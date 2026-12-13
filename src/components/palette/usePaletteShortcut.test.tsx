import React from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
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
