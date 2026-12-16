import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useProvidersStore } from "../../stores/providers-store";
import { useSquadsStore } from "../../stores/squads-store";
import type { CustomSquadRecord } from "../custom";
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

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  });
  setLocale("pt-BR");
  spawn = vi.fn(async (config: { paneId: string }) => ({ ok: true, paneId: config.paneId }));
  (window as any).codeBrainApp = {
    pty: { spawn },
    agents: { create: vi.fn(async (input: { name: string }) => ({ ok: true, agent: { id: `agent-${input.name}` } })), update: vi.fn(async () => ({ ok: true })), skills: vi.fn(async () => []), attachPane: vi.fn(async () => ({ ok: true })), remove: vi.fn(async () => ({ ok: true })) },
    teams: { get: vi.fn(async () => ({})), mutate: vi.fn(async () => ({ ok: true })) },
    squads: { list: vi.fn(async () => []) },
    workspaces: { recent: vi.fn(async () => []) },
    notify: vi.fn(),
  };
  useProvidersStore.setState({ providers } as any);
  useSquadsStore.setState({ squads: [], loaded: true });
  usePanesStore.setState({ panes: [] } as any);
  useNavStore.setState({ tabs: [{ id: "t1", workspacePath: "C:\\sandbox\\proj", view: { kind: "workspace" } }], activeTabIndex: 0 } as any);
  useSquadUi.setState({ install: null });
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Editar Investigador" }));
    expect((within(dialog).getByLabelText("Instruções") as HTMLTextAreaElement).value).toMatch(/Reproduza o defeito primeiro/);
    expect(within(dialog).getByText("cb-root-cause")).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "Só o projeto" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialog).getByText("Automático: Claude Code / claude-opus-4-8")).toBeTruthy();
  });

  it("muda um agente pronto antes de instalar e a mudança chega no agente criado", async () => {
    renderGallery();
    fireEvent.click(screen.getByRole("button", { name: "Instalar Correção de bug" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Editar Investigador" }));
    fireEvent.change(within(dialog).getByLabelText("Nome"), { target: { value: "Sherlock" } });
    fireEvent.change(within(dialog).getByLabelText("Instruções"), { target: { value: "Ache a causa." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tirar a skill cb-root-cause" }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Instalar squad" })); });
    const inputs = (window as any).codeBrainApp.agents.create.mock.calls.map(([input]: any[]) => input);
    const sherlock = inputs.find((input: { name: string }) => input.name === "Sherlock");
    expect(sherlock.instructions).toContain("Ache a causa.");
    expect(sherlock.skills).not.toContain("cb-root-cause");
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

describe("Squads salvos", () => {
  it("cria um squad do zero, com dois agentes, e guarda em Seus squads", async () => {
    const save = vi.fn(async (_record: CustomSquadRecord) => ({ ok: true }));
    (window as any).codeBrainApp.squads.save = save;
    render(<><SquadsPage /><SquadDialogsHost /></>);
    fireEvent.click(screen.getByRole("button", { name: "Criar squad" }));
    const dialog = await screen.findByRole("dialog", { name: "Criar squad" });
    const install = within(dialog).getByRole("button", { name: "Criar e instalar" }) as HTMLButtonElement;
    expect(install.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Nome da pasta do time"), { target: { value: "Time do app" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Adicionar agente" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Agente em branco" }));
    expect(install.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Nome"), { target: { value: "Bia" } });
    await act(async () => { fireEvent.click(install); });
    await waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[0][0]).toMatchObject({ name: "Time do app", format: "codebrain-v2", members: [{ name: "Coordenador", lead: true }, { name: "Bia", lead: false }] });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("instala um squad existente com o modelo salvo", async () => {
    const savedSquad: CustomSquadRecord = {
      id: "checkout",
      name: "Time do checkout",
      format: "codebrain-v2",
      orchestrator: {},
      agents: [],
      members: [{
        id: "lead",
        name: "Ana",
        title: "Coordenação",
        instructions: "Coordene o trabalho.",
        runtimeRole: "orchestrator",
        tier: "plan",
        lead: true,
        avatarSeed: "checkout-ana",
        skills: [],
        folders: { mode: "workspace" },
        talksTo: [],
        model: { providerId: "codex-oauth", model: "gpt-5.6-terra" },
      }],
      createdAt: 1,
    };
    useSquadsStore.setState({ squads: [savedSquad] });
    render(<><SquadsPage /><SquadDialogsHost /></>);
    fireEvent.click(screen.getByRole("button", { name: "Instalar Time do checkout" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Instalar squad" })); });
    await waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-5.6-terra" }));
  });
});
