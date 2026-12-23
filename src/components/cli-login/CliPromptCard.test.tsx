import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CliPromptCard, promptOptionKey } from "./CliPromptCard";

afterEach(() => cleanup());

it("asks to trust the folder with translated answers and sends the chosen index", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: true });
  render(<CliPromptCard runAction={runAction} onOpenTerminal={() => {}} prompt={{ paneId: "p", agent: "claude", kind: "trust-folder", prompt: "Do you trust the files in this folder?", options: ["Yes, proceed", "No, exit"], detectedAt: 1 }} />);
  expect(screen.getByRole("heading", { name: "Claude Code quer confirmar a pasta" })).toBeTruthy();
  expect(screen.queryByText("Do you trust the files in this folder?")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "chooseOption", index: 1 }));
  fireEvent.click(screen.getByRole("button", { name: "Confiar e continuar" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "chooseOption", index: 0 }));
});

it("offers cancellation while the trust options are still arriving", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: true });
  render(<CliPromptCard directory="C:/Projetos/loja-web" runAction={runAction} prompt={{ paneId: "p", agent: "claude", kind: "trust-folder", prompt: "Do you trust the files in this folder?", detectedAt: 1 }} />);
  expect(screen.getByText("Pasta do agente")).toBeTruthy();
  expect(screen.getByText("C:/Projetos/loja-web")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Confiar e continuar" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "cancel" }));
});

it("puts Not now first and highlighted on an update", () => {
  render(<CliPromptCard prompt={{ paneId: "p", agent: "codex", kind: "update", prompt: "Update available!", options: ["Update now (runs npm install -g @openai/codex)", "Skip", "Skip until next version"], detectedAt: 1 }} />);
  const buttons = screen.getByRole("group").querySelectorAll("button");
  expect([...buttons].map((button) => button.querySelector("span")?.firstChild?.textContent)).toEqual(["Agora não", "Atualizar", "Pular esta versão"]);
  expect(screen.getByText("npm install -g @openai/codex")).toBeTruthy();
  expect(screen.queryByText("Update available!")).toBeNull();
  expect(buttons[0].className).toContain("ui-button-variant-default");
  expect(promptOptionKey("Something")).toBeNull();
});

it("keeps the operation and target of a permission request without repeating the menu", () => {
  render(<CliPromptCard prompt={{ paneId: "p", agent: "codex", kind: "permission", prompt: "Command: npm run build\nDirectory: C:\\workspace\nDo you want to proceed?\n1. Yes\n2. No", options: ["Yes", "No"], detectedAt: 1 }} />);
  expect(screen.getByLabelText("Detalhes da decisão").textContent).toBe("Command: npm run build\nDirectory: C:\\workspace");
  expect(screen.getByRole("button", { name: "Sim" })).toBeTruthy();
});

it("offers Not now (Esc) on an update screen without a numbered menu, and sends nothing before the click", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: true });
  render(<CliPromptCard runAction={runAction} prompt={{ paneId: "p", agent: "codex", kind: "update", prompt: "Update available! 0.175.0 -> 0.176.0", detectedAt: 1 }} />);
  expect(runAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Agora não" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "cancel" }));
});

it("shows progress, not buttons, while the theme is chosen automatically, and reports errors", async () => {
  const { rerender } = render(<CliPromptCard prompt={{ paneId: "p", agent: "claude", kind: "theme", prompt: "Choose the text style", detectedAt: 1 }} />);
  expect(screen.getByText("Configurando Claude Code")).toBeTruthy();
  expect(screen.queryByRole("group")).toBeNull();
  const runAction = vi.fn().mockResolvedValue({ ok: false, error: "O agente não está esperando uma escolha agora." });
  rerender(<CliPromptCard runAction={runAction} prompt={{ paneId: "p", agent: "claude", kind: "confirm", prompt: "Overwrite? (y/n)", options: ["Yes", "No"], detectedAt: 1 }} />);
  fireEvent.click(screen.getByRole("button", { name: "Sim" }));
  expect((await screen.findByRole("alert")).textContent).toContain("não está esperando");
});

it("hands the theme back with translated options and Open terminal when the automatic Enter did not pass", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: true });
  const onOpenTerminal = vi.fn();
  render(<CliPromptCard runAction={runAction} onOpenTerminal={onOpenTerminal} prompt={{ paneId: "p", agent: "claude", kind: "theme", stuck: true, prompt: "Choose the text style", options: ["Auto (match terminal)", "Dark mode", "Light mode"], detectedAt: 1 }} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("Claude Code precisa que voc\u00ea escolha um tema.")).toBeTruthy();
  const buttons = [...screen.getByRole("group", { name: "Respostas" }).querySelectorAll("button")].map((button) => button.textContent);
  expect(buttons).toEqual(["Igual ao terminal", "Tema escuro", "Tema claro"]);
  fireEvent.click(screen.getByRole("button", { name: "Tema escuro" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "chooseOption", index: 1 }));
  fireEvent.click(screen.getByRole("button", { name: "Abrir terminal" }));
  expect(onOpenTerminal).toHaveBeenCalled();
});
