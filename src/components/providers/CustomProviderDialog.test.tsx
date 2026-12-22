import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const save = vi.fn();
vi.mock("../../stores/providers-store", () => ({
  useProvidersStore: (selector: (state: unknown) => unknown) => selector({ providers: [{ id: "taken" }], save }),
}));
const listModels = vi.fn();

import { CustomProviderDialog, draftFromProvider, providerFromDraft } from "./CustomProviderDialog";

beforeEach(() => { save.mockReset().mockResolvedValue({ ok: true }); listModels.mockReset(); (window as any).codeBrainApp = { providers: { listModels } }; });
afterEach(() => { cleanup(); delete (window as any).codeBrainApp; });

it("validates, finds models and saves an OpenAI-compatible provider in Codebrain's format", async () => {
  const onClose = vi.fn();
  render(<CustomProviderDialog open onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
  expect(screen.getByText("Use de 2 a 40 letras minúsculas, números ou hífen.")).toBeTruthy();
  expect(screen.getByText("Adicione pelo menos um modelo.").getAttribute("role")).toBe("alert");
  expect(save).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Identificador/), { target: { value: "taken" } });
  expect(screen.getByText("Já existe um provedor com este identificador.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Identificador/), { target: { value: "Minha-API" } });
  fireEvent.change(screen.getByLabelText(/^Nome/), { target: { value: "Minha API" } });
  fireEvent.change(screen.getByLabelText(/Endereço da API/), { target: { value: "https://api.exemplo.com/v1/" } });
  fireEvent.change(screen.getByLabelText(/Chave de API/), { target: { value: "sk-qa" } });
  listModels.mockResolvedValue({ ok: true, models: ["m-1", "m-2"] });
  fireEvent.click(screen.getByRole("button", { name: "Buscar modelos" }));
  await screen.findByText("2 modelos encontrados e adicionados.");
  expect(listModels).toHaveBeenCalledWith({ baseUrl: "https://api.exemplo.com/v1", apiKey: "sk-qa", type: "openai-compat" });
  fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(save).toHaveBeenCalledWith({ id: "minha-api", label: "Minha API", type: "openai-compat", host: "openclaude", env: { OPENAI_BASE_URL: "https://api.exemplo.com/v1", OPENAI_API_KEY: "sk-qa" }, models: ["m-1", "m-2"] });
});

it("keeps the saved key when editing and switches protocol keys", () => {
  const current = { id: "loc", label: "Local", type: "anthropic-compat", host: "claude", env: { ANTHROPIC_BASE_URL: "http://localhost:4000", ANTHROPIC_AUTH_TOKEN: "segredo" }, models: ["a"] };
  const draft = draftFromProvider(current);
  expect(draft).toMatchObject({ id: "loc", protocol: "anthropic-compat", baseUrl: "http://localhost:4000", apiKey: "", models: ["a"] });
  expect(providerFromDraft({ ...draft, apiKey: "********" }, current).env).toEqual({ ANTHROPIC_BASE_URL: "http://localhost:4000", ANTHROPIC_AUTH_TOKEN: "segredo" });
  expect(providerFromDraft({ ...draft, protocol: "openai-compat" }, current)).toMatchObject({ type: "openai-compat", host: "openclaude", env: { OPENAI_BASE_URL: "http://localhost:4000" } });
});

it("reports a failed save without closing", async () => {
  save.mockResolvedValue({ ok: false, error: "disco cheio" });
  const onClose = vi.fn();
  render(<CustomProviderDialog open onClose={onClose} provider={{ id: "loc", label: "Local", type: "openai-compat", env: { OPENAI_BASE_URL: "http://localhost:1234/v1" }, models: ["x"] }} />);
  expect(screen.getByRole("heading", { name: "Editar provedor" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  expect((await screen.findByText("disco cheio")).getAttribute("role")).toBe("alert");
  expect(onClose).not.toHaveBeenCalled();
});

it.each([
  ["HTTP 401", /recusou a chave \(HTTP 401\)/],
  ["HTTP 404", /não existe neste endereço/],
  ["tempo esgotado", /Não foi possível buscar os modelos: tempo esgotado/],
])("shows why the model search failed: %s", async (error, text) => {
  listModels.mockResolvedValue({ ok: false, error });
  render(<CustomProviderDialog open onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText(/Endereço da API/), { target: { value: "https://api.exemplo.com/v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Buscar modelos" }));
  expect((await screen.findByText(text)).getAttribute("role")).toBe("alert");
});
