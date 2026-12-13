import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ImportedHistory } from "./ImportedHistory";

const conversation = { id: "private-id", provider: "claude" as const, importedAt: 1700000000000, messages: [{ id: "message-id", paneId: "private-pane", role: "user" as const, text: "Olá, histórico", createdAt: 1, source: "native" as const }] };
const list = vi.fn();
const read = vi.fn();
const choose = vi.fn();
beforeEach(() => {
  list.mockReset().mockResolvedValue([]); read.mockReset(); choose.mockReset();
  (window as any).codeBrainApp = { chat: { listImportedHistory: list, readImportedHistory: read, chooseClaudeHistory: choose } };
});
afterEach(() => { cleanup(); delete (window as any).codeBrainApp; });

it("importa arquivo selecionado e mostra mensagens sem identificadores ou entrada de chat", async () => {
  choose.mockResolvedValue({ cancelled: false, conversation });
  render(<ImportedHistory />);
  fireEvent.click(await screen.findByRole("button", { name: "Importar do Claude" }));
  await screen.findByText("Olá, histórico");
  expect(choose).toHaveBeenCalledWith({ provider: "claude" });
  expect(screen.getByText(/Somente leitura/)).toBeTruthy();
  expect(screen.queryByText(/private-id|private-pane|message-id/)).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("abre uma conversa existente e preserva a seleção ao cancelar ou falhar", async () => {
  list.mockResolvedValue([{ id: conversation.id, provider: "claude", importedAt: conversation.importedAt, messageCount: 1 }]);
  read.mockResolvedValue(conversation);
  choose.mockResolvedValueOnce({ cancelled: true }).mockRejectedValueOnce(new Error("erro privado"));
  render(<ImportedHistory />);
  fireEvent.click(await screen.findByRole("button", { name: /Claude.*1 mensagens/ }));
  await screen.findByText("Olá, histórico");
  fireEvent.click(screen.getByRole("button", { name: "Importar do OpenClaude" }));
  await waitFor(() => expect(choose).toHaveBeenCalledWith({ provider: "openclaude" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Importar do OpenClaude" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Importar do OpenClaude" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível importar");
  expect(screen.getByText("Olá, histórico")).toBeTruthy();
  expect(screen.queryByText("erro privado")).toBeNull();
});

it("informa erro quando o histórico não está mais disponível", async () => {
  list.mockResolvedValue([{ id: conversation.id, provider: "claude", importedAt: conversation.importedAt, messageCount: 1 }]);
  read.mockResolvedValue(null);
  render(<ImportedHistory />);
  fireEvent.click(await screen.findByRole("button", { name: /Claude.*1 mensagens/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível abrir");
});

it("importa e identifica histórico Codex em modo somente leitura", async () => {
  choose.mockResolvedValue({ cancelled: false, conversation: { ...conversation, provider: 'codex' } });
  render(<ImportedHistory />);
  fireEvent.click(await screen.findByRole('button', { name: 'Importar do Codex' }));
  await screen.findByText('Olá, histórico');
  expect(choose).toHaveBeenCalledWith({ provider: 'codex' });
  expect(screen.getByRole('button', { name: /Codex.*1 mensagens/ })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
});
