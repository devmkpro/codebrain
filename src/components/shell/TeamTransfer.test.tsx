import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TeamTransfer } from "./TeamTransfer";
import { useAgentsStore } from "../../stores/agents-store";
import { useTeamsStore } from "../../stores/teams-store";

vi.mock("../projects", () => ({ ProjectPicker: ({ open, onPick, onClose }: any) => open ? <div role="dialog" aria-label="Escolher projeto de destino"><button onClick={() => { onPick("D:/fixture"); onClose(); }}>Projeto fixture</button></div> : null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (window as any).codeBrainApp; });

it("copia todos os membros, preserva destino após erro e mostra pastas externas", async () => {
  useTeamsStore.setState({ layout: { revision: 0, sections: [{ id: "time", name: "Time", parentId: null, collapsed: false }], agentAssignments: {}, agentOrder: [] } });
  const copy = vi.fn().mockResolvedValueOnce({ ok: false, error: "falhou" }).mockResolvedValueOnce({ ok: true, externalFolders: ["D:/externo"], layout: { revision: 1, sections: [], agentAssignments: {}, agentOrder: [] } });
  (window as any).codeBrainApp = { teams: { copy } };
  vi.spyOn(useAgentsStore.getState(), "load").mockResolvedValue();
  render(<TeamTransfer mode="copy" sectionId="time" onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Escolher projeto de destino" }));
  fireEvent.click(screen.getByRole("button", { name: "Projeto fixture" }));
  fireEvent.click(screen.getByRole("button", { name: "Copiar time para outro projeto…" }));
  expect((await screen.findByRole("alert")).textContent).toContain("falhou");
  expect(screen.getByText("D:/fixture")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Copiar time para outro projeto…" }));
  await waitFor(() => expect(screen.getByText("D:/externo")).toBeTruthy());
  expect(copy).toHaveBeenCalledWith({ sectionId: "time", workspacePath: "D:/fixture" });
});

it("copia somente agentes escolhidos e mantém a seleção após falha", async () => {
  useTeamsStore.setState({ layout: { revision: 0, sections: [{ id: "time", name: "Time", parentId: null, collapsed: false }, { id: "sub", name: "Sub", parentId: "time", collapsed: false }], agentAssignments: { a: "time", b: "sub" }, agentOrder: ["a", "b"] } });
  useAgentsStore.setState({ agents: [{ id: "a", name: "Investigador" }, { id: "b", name: "Verificador" }] as any });
  const copy = vi.fn().mockResolvedValue({ ok: false, error: "erro" });
  (window as any).codeBrainApp = { teams: { copy } };
  render(<TeamTransfer mode="copy" sectionId="time" onClose={() => {}} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Verificador" }));
  fireEvent.click(screen.getByRole("button", { name: "Escolher projeto de destino" }));
  fireEvent.click(screen.getByRole("button", { name: "Projeto fixture" }));
  fireEvent.click(screen.getByRole("button", { name: "Copiar time para outro projeto…" }));
  await screen.findByRole("alert");
  expect(copy).toHaveBeenCalledWith({ sectionId: "time", workspacePath: "D:/fixture", agentIds: ["a"] });
  expect((screen.getByRole("checkbox", { name: "Verificador" }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole("checkbox", { name: "Investigador" }));
  expect((screen.getByRole("button", { name: "Copiar time para outro projeto…" }) as HTMLButtonElement).disabled).toBe(true);
});

it("não inclui novo membro automaticamente quando a lista muda após a seleção", async () => {
  const section = { id: "time", name: "Time", parentId: null, collapsed: false };
  useTeamsStore.setState({ layout: { revision: 0, sections: [section], agentAssignments: { a: "time", b: "time" }, agentOrder: ["a", "b"] } });
  useAgentsStore.setState({ agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }] as any });
  const copy = vi.fn().mockResolvedValue({ ok: false, error: "erro" });
  (window as any).codeBrainApp = { teams: { copy } };
  render(<TeamTransfer mode="copy" sectionId="time" onClose={() => {}} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "B" }));
  act(() => useTeamsStore.setState({ layout: { revision: 1, sections: [section], agentAssignments: { a: "time", c: "time" }, agentOrder: ["a", "c"] } }));
  fireEvent.click(screen.getByRole("button", { name: "Escolher projeto de destino" }));
  fireEvent.click(screen.getByRole("button", { name: "Projeto fixture" }));
  fireEvent.click(screen.getByRole("button", { name: "Copiar time para outro projeto…" }));
  await waitFor(() => expect(copy).toHaveBeenCalledWith({ sectionId: "time", workspacePath: "D:/fixture", agentIds: ["a"] }));
});

it("importa o arquivo escolhido para o destino", async () => {
  const importTeam = vi.fn(async () => ({ ok: true, externalFolders: [] }));
  (window as any).codeBrainApp = { teams: { import: importTeam } };
  vi.spyOn(useAgentsStore.getState(), "load").mockResolvedValue();
  render(<TeamTransfer mode="import" sectionId="time" onClose={() => {}} />);
  const file = new File(["{}"], "fixture.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => '{"fixture":true}' });
  fireEvent.change(screen.getByLabelText("Arquivo do time"), { target: { files: [file] } });
  await screen.findByText("fixture.json");
  fireEvent.click(screen.getByRole("button", { name: "Escolher projeto de destino" }));
  expect(screen.getAllByRole("dialog").map((dialog) => dialog.getAttribute("aria-label"))).toEqual(["Escolher projeto de destino"]);
  fireEvent.click(screen.getByRole("button", { name: "Projeto fixture" }));
  expect(screen.getByText("fixture.json")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Escolher projeto de destino" }));
  fireEvent.click(screen.getByRole("button", { name: "Importar para o projeto" }));
  await waitFor(() => expect(importTeam).toHaveBeenCalledWith({ text: '{"fixture":true}', workspacePath: "D:/fixture" }));
});

it("avisa sobre instruções antes de exportar", async () => {
  const exportTeam = vi.fn(async () => ({ ok: false, error: "falha na exportação" }));
  (window as any).codeBrainApp = { teams: { export: exportTeam } };
  render(<TeamTransfer mode="export" sectionId="time" onClose={() => {}} />);
  expect(screen.getByText(/instruções livres podem conter dados sensíveis/i)).toBeTruthy();
  expect(exportTeam).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Exportar time…" }));
  expect((await screen.findByRole("alert")).textContent).toContain("falha na exportação");
});
