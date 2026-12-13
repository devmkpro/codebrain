import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DetectedClis } from "./DetectedClis";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("lists the installed CLIs without asking the user to pick a provider first", async () => {
  const registry = vi.fn().mockResolvedValue([
    { id: "claude", label: "Claude Code", found: true, version: "2.1.292 (Claude Code)", verified: true },
    { id: "kiro", label: "Kiro CLI", found: true, version: "detected", verified: false },
    { id: "kimi", label: "Kimi Code", found: false, verified: true },
  ]);
  const redetect = vi.fn().mockResolvedValue([]);
  vi.stubGlobal("codeBrainApp", { cli: { registry, redetect } });
  render(<DetectedClis />);
  await screen.findByText("Claude Code");
  expect(screen.getByText("Versão 2.1.292")).toBeTruthy();
  expect(screen.getByText("Experimental")).toBeTruthy();
  expect(screen.getByText("2 CLIs encontrados para usar em agentes.")).toBeTruthy();
  expect(screen.getByText(/Também funcionam com o Codebrain: Kimi Code\./)).toBeTruthy();
  expect(redetect).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Procurar CLIs de novo" }));
  await waitFor(() => expect(redetect).toHaveBeenCalledTimes(1));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await waitFor(() => expect(redetect).toHaveBeenCalledTimes(2));
});

it("shows an empty state with an action and reports detection errors", async () => {
  const registry = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("detector indisponível"));
  vi.stubGlobal("codeBrainApp", { cli: { registry, redetect: vi.fn().mockResolvedValue([]) } });
  render(<DetectedClis />);
  await screen.findByText("Nenhum CLI de agente instalado ainda.");
  fireEvent.click(screen.getByRole("button", { name: "Procurar CLIs de novo" }));
  expect((await screen.findByRole("alert")).textContent).toContain("detector indisponível");
});
