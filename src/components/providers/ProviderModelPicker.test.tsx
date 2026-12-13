import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProviderModelPicker } from "./ProviderModelPicker";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const providers = [
  { id: "claude-oauth", label: "Claude", host: "claude", type: "oauth", models: ["claude-opus-5-5", "claude-sonnet-5-5"] },
  { id: "codex", label: "Codex", host: "codex", type: "codex", models: ["gpt-6.2-sol"] },
  { id: "empty", label: "Local", type: "openai-compat", models: [] },
];

it("opens the provider rail and model list, searches and picks a model", () => {
  const onChange = vi.fn();
  render(<ProviderModelPicker providers={providers} value={{ providerId: "claude-oauth", model: "claude-opus-5-5" }} onChange={onChange} />);
  const trigger = screen.getByRole("button", { name: "Modelo do agente: Claude · claude-opus-5-5" });
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog", { name: "Escolher provedor e modelo" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Claude" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("option", { name: "claude-opus-5-5" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.change(screen.getByRole("textbox", { name: "Buscar modelos" }), { target: { value: "sonnet" } });
  expect(screen.queryByRole("option", { name: "claude-opus-5-5" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
  fireEvent.click(screen.getByRole("option", { name: "gpt-6.2-sol" }));
  expect(onChange).toHaveBeenCalledWith({ providerId: "codex", model: "gpt-6.2-sol" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows empty states and closes with Escape", () => {
  render(<ProviderModelPicker providers={providers} value={null} onChange={() => {}} onAddProvider={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Modelo do agente: Escolher modelo/ }));
  fireEvent.click(screen.getByRole("tab", { name: "Local" }));
  expect(screen.getByText("0 modelos")).toBeTruthy();
  expect(screen.getByText("Local ainda não listou modelos.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Adicionar provedor" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("abre fora do painel com rolagem e posiciona a lista acima quando falta espaço abaixo", () => {
  const onChange = vi.fn();
  const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
  const { container } = render(<div style={{ overflow: "hidden" }}><ProviderModelPicker providers={providers} value={null} onChange={onChange} /></div>);
  const trigger = screen.getByRole("button", { name: /Modelo do agente: Escolher modelo/ });
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({ left: 300, right: 500, top: 600, bottom: 640, width: 200, height: 40, x: 300, y: 600, toJSON: () => ({}) });
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Escolher provedor e modelo" });
  expect(container.contains(dialog)).toBe(false);
  expect(dialog.parentElement).toBe(document.body);
  expect(dialog.style.position).toBe("fixed");
  expect(dialog.style.zIndex).toBe("10000");
  expect(Number.parseFloat(dialog.style.top)).toBeLessThan(600);
  fireEvent.click(screen.getByRole("option", { name: "claude-opus-5-5" }));
  expect(onChange).toHaveBeenCalledWith({ providerId: "claude-oauth", model: "claude-opus-5-5" });
  height.mockRestore();
});
