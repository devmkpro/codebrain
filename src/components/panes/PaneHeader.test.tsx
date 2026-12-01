import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PaneHeader } from "./PaneHeader";

afterEach(cleanup);

it("opens pane details when multiple clicks queue state updates before render", () => {
  render(<PaneHeader pane={{ id: "pane-1", agent: "codex" }} onDetach={vi.fn()} onKill={vi.fn()} />);
  const button = screen.getByRole("button", { name: "Detalhes do terminal" });

  fireEvent.click(button);
  expect(screen.getByRole("dialog")).toBeTruthy();

  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
  });

  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(button.getAttribute("aria-expanded")).toBe("true");
});
