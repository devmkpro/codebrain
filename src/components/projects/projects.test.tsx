import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNavStore } from "../../stores/nav-store";
import { ProjectPicker, firstSuggestion, openProjectPath } from "./index";

const DATA = {
  recent: [
    { path: "D:\\proj\\loja", name: "loja", source: "recent", git: true, modifiedAt: null, exists: true },
    { path: "D:\\proj\\velho", name: "velho", source: "recent", git: false, modifiedAt: null, exists: false },
  ],
  detected: [{ path: "C:\\Users\\a\\Documents\\Projetos\\api", name: "api", source: "detected", git: true, modifiedAt: 2, exists: true }],
  roots: [],
  truncated: false,
};

let detect: ReturnType<typeof vi.fn>;
let pickFolder: ReturnType<typeof vi.fn>;
beforeEach(() => {
  detect = vi.fn(async () => DATA);
  pickFolder = vi.fn(async () => "E:\\outro");
  (window as any).codeBrainApp = { projects: { detect }, agents: { pickFolder }, workspace: { set: vi.fn(async () => {}) }, workspaces: { touch: vi.fn(async () => {}) } };
  useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true } as any);
});
afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

describe("Abrir projeto", () => {
  it("lista recentes e detectados; o recente apagado fica desabilitado", async () => {
    render(<ProjectPicker open onClose={() => {}} onPick={() => {}} />);
    await screen.findByRole("option", { name: /loja/ });
    expect(screen.getByRole("region", { name: "Recentes" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Encontrados neste computador" })).toBeTruthy();
    expect((screen.getByRole("option", { name: /velho/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Esta pasta não existe mais")).toBeTruthy();
  });

  it("busca filtra, Enter escolhe o destacado e fecha", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<ProjectPicker open onClose={onClose} onPick={onPick} />);
    await screen.findByRole("option", { name: /loja/ });
    const search = screen.getByRole("textbox", { name: "Buscar por nome ou pasta" });
    fireEvent.change(search, { target: { value: "projetos api" } });
    expect(screen.queryByRole("option", { name: /loja/ })).toBeNull();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("C:\\Users\\a\\Documents\\Projetos\\api");
    expect(onClose).toHaveBeenCalled();
  });

  it("sem resultado, mostra a frase e a ação de procurar outra pasta", async () => {
    const onPick = vi.fn();
    render(<ProjectPicker open onClose={() => {}} onPick={onPick} />);
    await screen.findByRole("option", { name: /loja/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar por nome ou pasta" }), { target: { value: "zzz" } });
    expect(screen.getByText('Nenhum projeto com "zzz".')).toBeTruthy();
    const browse = screen.getAllByRole("button", { name: "Procurar outra pasta…" });
    await act(async () => { fireEvent.click(browse[0]); });
    expect(onPick).toHaveBeenCalledWith("E:\\outro");
  });

  it("nenhum projeto no computador também oferece a ação", async () => {
    detect.mockResolvedValueOnce({ recent: [], detected: [], roots: [], truncated: false });
    render(<ProjectPicker open onClose={() => {}} onPick={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Nenhum projeto git em Documentos/)).toBeTruthy());
    expect(screen.getAllByRole("button", { name: "Procurar outra pasta…" }).length).toBeGreaterThan(0);
  });

  it("sugere o recente que existe e abre o projeto na janela", async () => {
    expect(firstSuggestion(DATA as any)).toBe("D:\\proj\\loja");
    expect(firstSuggestion({ ...DATA, recent: [DATA.recent[1]] } as any)).toBe("C:\\Users\\a\\Documents\\Projetos\\api");
    await openProjectPath("D:\\proj\\loja");
    expect((useNavStore.getState() as any).tabs[0].workspacePath).toBe("D:\\proj\\loja");
    expect((window as any).codeBrainApp.workspaces.touch).toHaveBeenCalledWith("D:\\proj\\loja");
  });
});
