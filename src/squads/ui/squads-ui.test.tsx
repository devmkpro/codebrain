import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useProvidersStore } from "../../stores/providers-store";
import { useSquadsStore } from "../../stores/squads-store";
import { setLocale } from "../i18n";
import { SquadGallery } from "./SquadGallery";
import { SquadDialogsHost, SquadsPage } from "./SquadsHost";
import { useSquadUi } from "./squad-ui-store";

vi.mock("../../components/shell/shell-navigation", () => ({ navigateToPane: vi.fn() }));

const providers = [
  { id: "claude-oauth", host: "claude", type: "oauth", label: "Claude Code", models: ["claude-opus-4-8"] },
  { id: "codex-oauth", host: "codex", label: "Codex", models: ["gpt-5.6-terra"] },
];

let spawn: ReturnType<typeof vi.fn>;
let saved: unknown[];

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  });
  setLocale("pt-BR");
  saved = [];
  spawn = vi.fn(async (config: { paneId: string }) => ({ ok: true, paneId: config.paneId }));
  (window as any).codeBrainApp = {
    pty: { spawn },
    agents: { create: vi.fn(async (input: { name: string }) => ({ ok: true, agent: { id: `agent-${input.name}` } })), update: vi.fn(async () => ({ ok: true })), attachPane: vi.fn(async () => ({ ok: true })), remove: vi.fn(async () => ({ ok: true })) },
    teams: { get: vi.fn(async () => ({})), mutate: vi.fn(async () => ({ ok: true })) },
    squads: {
      list: vi.fn(async () => saved),
      save: vi.fn(async (squad: unknown) => {
        saved = [...saved.filter((item: any) => item.id !== (squad as any).id), squad];
        return { ok: true };
      }),
      delete: vi.fn(async () => ({ ok: true })),
    },
    workspaces: { recent: vi.fn(async () => []) },
    notify: vi.fn(),
  };
  useProvidersStore.setState({ providers } as any);
  useSquadsStore.setState({ squads: [], loaded: true });
  usePanesStore.setState({ panes: [] } as any);
  useNavStore.setState({ tabs: [{ id: "t1", workspacePath: "C:\\sandbox\\proj", view: { kind: "workspace" } }], activeTabIndex: 0 } as any);
  useSquadUi.setState({ install: null, builder: null });
});

afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
  vi.unstubAllGlobals();
});

function renderGallery() {
  return render(
    <>
      <SquadGallery onSeeAll={() => {}} />
      <SquadDialogsHost />
    </>,
  );
}

describe("SquadGallery", () => {
  it("oferece reabrir os agentes salvos sem duplicar após falha de todas as sessões", async () => {
    const app = (window as any).codeBrainApp;
    spawn.mockImplementation(async (config: { paneId: string }) => ({ ok: false, paneId: config.paneId, error: "offline" }));
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Instalar Correção de bug" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Instalar squad" })); });
    expect(within(dialog).getByRole("alert").textContent).toContain("todos os agentes foram salvos");
    const ids = app.agents.create.mock.calls.map(([input]: any[]) => `agent-${input.name}`);
    app.teams.get.mockResolvedValue({ agentAssignments: Object.fromEntries(ids.map((id: string) => [id, "team"])) });
    spawn.mockImplementation(async (config: { paneId: string }) => ({ ok: true, paneId: config.paneId }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Reabrir agentes salvos" })); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(app.agents.create).toHaveBeenCalledTimes(3);
    expect(app.teams.mutate).toHaveBeenCalledTimes(1);
  });
  it("mostra os seis squads prontos em pt-BR", () => {
    renderGallery();
    for (const name of ["Desenvolvimento full-stack", "Correção de bug", "Revisão de PR e segurança", "Pesquisa e documentação", "Lançamento e deploy", "Design e UI"]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Ver todos os squads" })).toBeTruthy();
  });

  it("instala com um clique após a confirmação: cria os 5 agentes no projeto ativo", async () => {
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Instalar Desenvolvimento full-stack" }));
    const dialog = await screen.findByRole("dialog", { name: "Instalar Desenvolvimento full-stack" });
    expect(within(dialog).getByText("proj")).toBeTruthy();
    const folder = within(dialog).getByLabelText("Nome da pasta do time") as HTMLInputElement;
    expect(folder.value).toBe("Desenvolvimento full-stack");
    fireEvent.change(folder, { target: { value: "Meu time" } });
    for (const name of ["Orquestrador", "Backend", "Frontend", "QA de UI", "Revisor"]) expect(within(dialog).getByText(name)).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Instalar squad" }));
    });
    await waitFor(() => expect(spawn).toHaveBeenCalledTimes(5));
    expect((window as any).codeBrainApp.teams.mutate).toHaveBeenCalledWith(expect.objectContaining({ name: "Meu time" }));
    expect(spawn.mock.calls.every(([config]) => config.cwd === "C:\\sandbox\\proj")).toBe(true);
    const panes = (usePanesStore.getState() as any).panes as { label: string }[];
    expect(panes.map((pane) => pane.label).sort()).toEqual(["Backend", "Frontend", "Orquestrador", "QA de UI", "Revisor"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByText("Instalado").length).toBeGreaterThan(0);
  });

  it("detalhes do agente mostram instruções, skills, pastas e o modelo escolhido", async () => {
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Ver Correção de bug" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mostrar detalhes de Investigador" }));
    expect(within(dialog).getByText(/Reproduza o defeito primeiro/)).toBeTruthy();
    expect(within(dialog).getByText("cb-root-cause")).toBeTruthy();
    expect(within(dialog).getByText("Só a pasta do projeto")).toBeTruthy();
    const select = within(dialog).getByRole("combobox", { name: "CLI e modelo de Investigador" }) as HTMLSelectElement;
    expect(select.options[0]!.textContent).toBe("Automático: Claude Code / claude-opus-4-8");
  });

  it("sem projeto aberto, pede para abrir um e não instala", async () => {
    useNavStore.setState({ tabs: [], activeTabIndex: 0 } as any);
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Instalar Design e UI" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Abra um projeto para instalar o squad nele.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Instalar squad" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sem CLI com modelo, avisa e oferece configurar", async () => {
    useProvidersStore.setState({ providers: [] } as any);
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Instalar Design e UI" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Nenhum CLI com modelo foi encontrado neste computador.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Configurar CLIs" })).toBeTruthy();
  });

  it("Esc fecha o diálogo", async () => {
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Ver Design e UI" }));
    await screen.findByRole("dialog");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("troca para inglês sem recarregar", async () => {
    renderGallery();
    act(() => setLocale("en"));
    expect(await screen.findByRole("heading", { name: "Full-stack development" })).toBeTruthy();
    expect(screen.queryByText("Desenvolvimento full-stack")).toBeNull();
  });
});

describe("Squad personalizado", () => {
  it("instala o squad criado na pasta escolhida", async () => {
    render(<><SquadsPage /><SquadDialogsHost /></>);
    fireEvent.click(screen.getByRole("button", { name: "Montar squad personalizado" }));
    const dialog = await screen.findByRole("dialog", { name: "Squad personalizado" });
    fireEvent.change(within(dialog).getByLabelText("Nome do squad"), { target: { value: "Squad novo" } });
    const folder = within(dialog).getByLabelText("Nome da pasta do time") as HTMLInputElement;
    expect(folder.value).toBe("Squad novo");
    fireEvent.change(folder, { target: { value: "Equipe escolhida" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Adicionar agente" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Agente em branco/ }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: /Salvar e instalar/ })); });
    await waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
    expect((window as any).codeBrainApp.teams.mutate).toHaveBeenCalledWith(expect.objectContaining({ name: "Equipe escolhida" }));
  });
  it("monta a partir de papéis prontos, salva e aparece em Seus squads", async () => {
    render(
      <>
        <SquadsPage />
        <SquadDialogsHost />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Montar squad personalizado" }));
    const dialog = await screen.findByRole("dialog", { name: "Squad personalizado" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar squad" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Dê um nome ao squad.");
    fireEvent.change(within(dialog).getByLabelText("Nome do squad"), { target: { value: "Time do checkout" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Adicionar agente" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Orquestrador · Desenvolvimento full-stack/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Adicionar agente" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Agente em branco/ }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Salvar squad" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const record = saved[0] as any;
    expect(record).toMatchObject({ name: "Time do checkout", format: "codebrain-v2" });
    expect(record.members.map((member: any) => [member.name, member.lead])).toEqual([
      ["Orquestrador", true],
      ["Agente 2", false],
    ]);
    act(() => useSquadsStore.setState({ squads: saved as any }));
    expect(await screen.findByRole("heading", { name: "Seus squads 1" })).toBeTruthy();
  });
});
