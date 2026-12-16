import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, AgentCreateInput, AgentPatch } from "../../types/agents";
import { __resetAgentsStore, useAgentsStore } from "../../stores/agents-store";
import { useProvidersStore } from "../../stores/providers-store";
import { usePanesStore } from "../../stores/panes-store";
import { useNavStore } from "../../stores/nav-store";

const navigateToPane = vi.fn();
vi.mock("../shell/shell-navigation", () => ({ navigateToPane: (id: string) => navigateToPane(id) }));
vi.mock("../chat/chat-data", () => ({ useChatStates: () => ({}) }));
vi.mock("../cli-login/use-cli-login", () => ({
  useCliLogin: () => ({ statuses: [], statusFor: (cli?: string) => (cli === "codex" ? { agent: "codex", state: "signed-in" } : cli === "claude" ? { agent: "claude", state: "signed-out" } : undefined), refresh: async () => {} }),
}));

import { AgentDeleteUndoToast, AgentSettingsPanel, FirstAgentSetup, buildAgentSpawnConfig, cliFolderSupport, defaultCliChoice, openAgent, saveQuickAgent, useAgentsUi } from "./index";
import { AgentTrashDialog } from "./AgentTrashDialog";
import { mergedPaneIds } from "./use-agents";

/* Fake do main: o mesmo contrato da ponte window.codeBrainApp.agents. */
function fakeAgentsBridge() {
  let agents: Agent[] = [];
  let trash: Agent[] = [];
  let seq = 0;
  const listeners = new Set<(list: Agent[]) => void>();
  const emit = () => listeners.forEach((cb) => cb(agents.map((a) => ({ ...a }))));
  const bridge = {
    listTrash: vi.fn(async () => ({
      ok: true as const,
      items: trash.map(({ id, name, workspacePath }) => ({ id, name, workspacePath, expiresAt: Date.now() + 60_000 })),
    })),
    list: vi.fn(async () => agents.map((a) => ({ ...a }))),
    get: vi.fn(async ({ id }: { id: string }) => agents.find((a) => a.id === id) ?? null),
    create: vi.fn(async (input: AgentCreateInput) => {
      if (!input.name?.trim()) return { ok: false, error: "Dê um nome ao agente." };
      const agent: Agent = {
        id: `agt_${String(++seq).padStart(12, "0")}`, title: "", description: "", instructions: "", cli: "claude", providerId: null, model: null,
        backupModels: [], workspacePath: null, section: null, folderAccess: { mode: "workspace", folders: [] }, skills: [], templateId: null,
        avatar: { style: "plush", seed: "s", color: null }, createdAt: 1, updatedAt: 1, status: "offline", paneIds: [],
        ...input,
      } as Agent;
      agents.push(agent);
      emit();
      return { ok: true, agent };
    }),
    update: vi.fn(async ({ id, patch }: { id: string; patch: AgentPatch }) => {
      const index = agents.findIndex((a) => a.id === id);
      agents[index] = { ...agents[index], ...patch };
      emit();
      return { ok: true, agent: agents[index] };
    }),
    duplicate: vi.fn(async ({ id }: { id: string }) => {
      const source = agents.find((a) => a.id === id)!;
      const copy = { ...source, id: `agt_${String(++seq).padStart(12, "0")}`, name: `${source.name} (cópia)`, paneIds: [] };
      agents.push(copy);
      emit();
      return { ok: true, agent: copy };
    }),
    remove: vi.fn(async ({ id }: { id: string }) => {
      const agent = agents.find((a) => a.id === id)!;
      agents = agents.filter((a) => a.id !== id);
      trash.push(agent);
      emit();
      return { ok: true, agent };
    }),
    restore: vi.fn(async ({ id }: { id: string }) => {
      const agent = trash.find((a) => a.id === id)!;
      trash = trash.filter((a) => a.id !== id);
      agents.push(agent);
      emit();
      return { ok: true, agent };
    }),
    attachPane: vi.fn(async ({ agentId, paneId }: { agentId: string; paneId: string }) => {
      agents = agents.map((a) => (a.id === agentId ? { ...a, paneIds: [...a.paneIds, paneId] } : a));
      emit();
      return { ok: true };
    }),
    detachPane: vi.fn(async () => ({ ok: true })),
    skills: vi.fn(async () => [
      { id: "deploy", name: "deploy", description: "Publica", source: "codebrain" as const },
      { id: "review", name: "review", description: "Revisa", source: "agents" as const },
    ]),
    pickFolder: vi.fn(async () => "D:\\extra"),
    onChanged: vi.fn((cb: (list: Agent[]) => void) => { listeners.add(cb); return () => listeners.delete(cb); }),
  };
  return bridge;
}

const PROVIDERS = [
  { id: "claude-oauth", host: "claude", label: "Claude Code", type: "oauth", models: ["claude-opus-4-7"] },
  { id: "codex-oauth", host: "codex", label: "Codex", type: "codex", models: ["gpt-5.5", "gpt-5.5-mini"] },
  { id: "gemini-cli", host: "gemini", label: "Gemini CLI", models: ["gemini-3-pro"] },
];
const REGISTRY = [
  { id: "claude", label: "Claude Code", found: true, folderAccess: { level: "partial" as const, readOnlyFolders: true, note: "n", noteKey: "folderAccess.note.claude.windows" } },
  { id: "codex", label: "Codex", found: true, folderAccess: { level: "partial" as const, readOnlyFolders: true, note: "n", noteKey: "folderAccess.note.codex" } },
  { id: "gemini", label: "Gemini CLI", found: false, folderAccess: { level: "partial" as const, readOnlyFolders: false, note: "n", noteKey: "folderAccess.note.gemini" } },
];

let bridge: ReturnType<typeof fakeAgentsBridge>;
let spawn: ReturnType<typeof vi.fn>;

beforeEach(() => {
  __resetAgentsStore();
  bridge = fakeAgentsBridge();
  spawn = vi.fn(async (config: any) => ({ ok: true, paneId: "pane-1", agent: config.agent, providerId: config.providerId, model: config.model }));
  (window as any).codeBrainApp = { agents: bridge, pty: { spawn }, cli: { registry: async () => REGISTRY } };
  useProvidersStore.setState({ providers: PROVIDERS, loaded: true } as any);
  usePanesStore.setState({ panes: [], activePaneId: null, layouts: {} } as any);
  useNavStore.setState({ tabs: [{ workspacePath: "D:\\proj", view: { kind: "workspace" } }], activeTabIndex: 0, onHome: false } as any);
  useAgentsUi.setState({ newAgentOpen: false, newAgentTemplate: null, settingsAgentId: null, settingsPage: null, pendingUndo: null, trashOpen: false });
  navigateToPane.mockReset();
});
afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

describe("regras do C2", () => {
  it("autodetecta o CLI conectado e instalado, na ordem de preferência", () => {
    const signedIn = (cli: string) => (cli === "codex" ? true : cli === "claude" ? false : undefined);
    expect(defaultCliChoice(PROVIDERS, REGISTRY, signedIn)).toEqual({ cli: "codex", providerId: "codex-oauth", model: "gpt-5.5" });
    expect(defaultCliChoice(PROVIDERS, REGISTRY)).toEqual({ cli: "claude", providerId: "claude-oauth", model: "claude-opus-4-7" });
    expect(defaultCliChoice([], REGISTRY)).toBeNull();
  });

  it("monta o pty.spawn com folderAccess do C5, sem flags de pasta em args", () => {
    const agent = {
      id: "agt_x", name: "Backend", title: "APIs", description: "Faz APIs", instructions: "Rode os testes.", cli: "codex", providerId: "codex-oauth", model: "gpt-5.5",
      backupModels: [], workspacePath: "D:\\proj", section: null, skills: ["deploy"], templateId: "backend", avatar: { style: "plush", seed: "s", color: null },
      folderAccess: { mode: "workspace+folders", folders: [{ path: "D:\\docs", write: false }, { path: "D:\\out", write: true }] },
      createdAt: 1, updatedAt: 1, status: "offline", paneIds: [],
    } as Agent;
    const config = buildAgentSpawnConfig(agent, { providers: PROVIDERS, workspace: "D:\\proj" });
    expect(config).toMatchObject({
      agent: "codex", cwd: "D:\\proj", providerId: "codex-oauth", model: "gpt-5.5", label: "Backend", allowedSkills: ["deploy"],
      folderAccess: { mode: "workspace-plus", folders: [{ path: "D:\\docs", access: "read" }, { path: "D:\\out", access: "write" }] },
    });
    expect(config.sessionContext).toContain("Rode os testes.");
    expect(config.args).toBeUndefined();
    expect(buildAgentSpawnConfig({ ...agent, folderAccess: { mode: "all", folders: [] }, skills: [] }, { providers: PROVIDERS, workspace: "D:\\p" })).toMatchObject({ folderAccess: { mode: "full", folders: [] } });
  });

  it("o CLI escolhido manda: providerId de outro CLI não troca Kiro por Claude", () => {
    const agent = {
      id: "agt_k", name: "Backend", title: "", description: "", instructions: "", cli: "kiro", providerId: "claude-oauth", model: "claude-opus-5.5",
      backupModels: [], workspacePath: "D:\\proj", section: null, skills: [], templateId: null, avatar: { style: "plush", seed: "s", color: null },
      folderAccess: { mode: "workspace", folders: [] }, createdAt: 1, updatedAt: 1, status: "offline", paneIds: [],
    } as Agent;
    const providers = [...PROVIDERS, { id: "kiro", host: "kiro", models: ["claude-opus-5.5"] }];
    const config = buildAgentSpawnConfig(agent, { providers, workspace: "D:\\proj" });
    expect(config.agent).toBe("kiro");
    expect(config.providerId).toBe("kiro");
    expect(config.model).toBe("claude-opus-5.5");
  });

  it("não associa provider de outro CLI ao Antigravity sem catálogo próprio", () => {
    const agent = { id: "agt_a", name: "teste", title: "", description: "", instructions: "", cli: "antigravity", providerId: "claude-oauth", model: "claude-opus-4-7", backupModels: [], workspacePath: "D:\\proj", section: null, skills: [], templateId: null, avatar: { style: "plush", seed: "s", color: null }, folderAccess: { mode: "workspace", folders: [] }, createdAt: 1, updatedAt: 1, status: "offline", paneIds: [] } as Agent;
    const config = buildAgentSpawnConfig(agent, { providers: PROVIDERS, workspace: "D:\\proj" });
    expect(config.agent).toBe("antigravity");
    expect(config.providerId).toBeUndefined();
    expect(config.model).toBe("claude-opus-4-7");
    expect(config.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  });

  it("lê o nível de pastas do cli:registry e cai na tabela do C5 sem ele", () => {
    expect(cliFolderSupport("gemini", REGISTRY).readOnlyFolders).toBe(false);
    expect(cliFolderSupport("codex", REGISTRY).level).toBe("partial");
    expect(cliFolderSupport("codex", null).level).toBe("partial");
    expect(cliFolderSupport("kiro", null)).toMatchObject({ level: "none", noteKey: "folderAccess.note.none" });
  });
});

describe("Novo agente", () => {
  it("permite escolher ACP personalizado no cadastro", async () => {
    const id = "custom-acp:11111111-1111-4111-8111-111111111111";
    (window as any).codeBrainApp.customAcp = { list: vi.fn(async () => [{ id, name: "ACP Exemplo" }]) };
    render(<FirstAgentSetup mode="additional" onCancel={() => {}} />);
    await screen.findByText("gpt-5.5");
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    fireEvent.click(await screen.findByRole("option", { name: "ACP Exemplo" }));
    fireEvent.click(screen.getByRole("button", { name: /^Revisor:/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar agente" })); });
    await waitFor(() => expect(bridge.create).toHaveBeenCalled());
    expect(bridge.create.mock.calls[0][0]).toMatchObject({ cli: id, providerId: null, model: null });
    expect(spawn.mock.calls[0][0].agent).toBe(id);
  });

  it("mostra os modelos ACP do Kiro antes de criar ou abrir o agente", async () => {
    const id = "custom-acp:22222222-2222-4222-8222-222222222222";
    const models = vi.fn(async () => ["auto", "kiro-modelo-de-teste"]);
    Object.assign(window.codeBrainApp, { customAcp: { list: async () => [{ id, name: "Kiro CLI", kind: "kiro" }], models } });
    render(<FirstAgentSetup mode="additional" onCancel={() => {}} />);
    await screen.findByText("gpt-5.5");
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    fireEvent.click(await screen.findByRole("option", { name: "Kiro CLI" }));
    const selector = await screen.findByRole("button", { name: "Escolha um modelo" });
    await waitFor(() => expect((selector as HTMLButtonElement).disabled).toBe(false));
    expect(models).toHaveBeenCalledExactlyOnceWith(id, undefined);
    expect(spawn).not.toHaveBeenCalled();
    fireEvent.click(selector);
    fireEvent.click(await screen.findByRole("option", { name: "kiro-modelo-de-teste" }));
    fireEvent.click(screen.getByRole("button", { name: /^Revisor:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Criar agente" }));
    await waitFor(() => expect(bridge.create).toHaveBeenCalledWith(expect.objectContaining({ cli: id, providerId: null, model: "kiro-modelo-de-teste" })));
    await waitFor(() => expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: id, model: "kiro-modelo-de-teste" })));
  });
  it("vem com CLI, modelo e projeto ativo; um modelo preenche tudo; criar inicia o agente com as regras", async () => {
    render(<FirstAgentSetup mode="additional" onCancel={() => {}} />);
    await waitFor(() => expect(screen.getByText("gpt-5.5")).toBeTruthy());
    expect(screen.getByText("D:\\proj")).toBeTruthy();
    const create = screen.getByRole("button", { name: "Criar agente" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^Revisor:/ }));
    expect((screen.getByRole("textbox", { name: "Nome" }) as HTMLInputElement).value).toBe("Revisor");
    expect(screen.getByRole("button", { name: /^Revisor:/ }).getAttribute("aria-pressed")).toBe("true");
    expect(create.disabled).toBe(false);

    await act(async () => { fireEvent.click(create); });
    await waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
    const input = bridge.create.mock.calls[0][0];
    expect(input).toMatchObject({ name: "Revisor", cli: "codex", providerId: "codex-oauth", model: "gpt-5.5", workspacePath: "D:\\proj", templateId: "reviewer" });
    expect(input.instructions).toMatch(/sem editar arquivos/);
    expect(spawn.mock.calls[0][0]).toMatchObject({ agent: "codex", label: "Revisor", folderAccess: { mode: "workspace", folders: [] } });
    await waitFor(() => expect(bridge.attachPane).toHaveBeenCalledWith({ agentId: "agt_000000000001", paneId: "pane-1" }));
    expect(navigateToPane).toHaveBeenCalledWith("pane-1");
    expect((usePanesStore.getState() as any).panes[0]).toMatchObject({ id: "pane-1", agentId: "agt_000000000001", label: "Revisor" });
  });

  it("entrega o projeto escolhido no primeiro uso", async () => {
    (window as any).codeBrainApp.projects = { detect: async () => ({ recent: [{ path: "D:/demo", name: "demo", source: "recent", git: true, exists: true }], detected: [], roots: [], truncated: false }) };
    const onProjectPick = vi.fn();
    render(<FirstAgentSetup mode="first" onProjectPick={onProjectPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Trocar" }));
    fireEvent.click(await screen.findByRole("option", { name: /demo/ }));
    expect(onProjectPick).toHaveBeenCalledWith("D:/demo");
    expect(screen.getByText("D:/demo")).toBeTruthy();
  });

  it("primeiro uso não tem Cancelar; nome em branco não cria", async () => {
    render(<FirstAgentSetup mode="first" />);
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect((screen.getByRole("button", { name: "Criar agente" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("projeto do agente e linha única (bug 13/12)", () => {
  it("sem projeto ativo, sugere o recente; criar grava o projeto e inicia nele", async () => {
    useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true } as any);
    (window as any).codeBrainApp.projects = { detect: async () => ({ recent: [{ path: "D:\\recente", name: "recente", source: "recent", git: true, modifiedAt: null, exists: true }], detected: [], roots: [], truncated: false }) };
    render(<FirstAgentSetup mode="additional" onCancel={() => {}} />);
    await waitFor(() => expect(screen.getByText("D:\\recente")).toBeTruthy());
    expect(screen.getByText(/Sugerido: o projeto mais recente/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Backend:/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar agente" })); });
    await waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(bridge.create.mock.calls[0][0].workspacePath).toBe("D:\\recente");
    expect(spawn.mock.calls[0][0].cwd).toBe("D:\\recente");
  });

  it("sem projeto nenhum, Criar fica desligado e pede o projeto", async () => {
    useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true } as any);
    (window as any).codeBrainApp.projects = { detect: async () => ({ recent: [], detected: [], roots: [], truncated: false }) };
    render(<FirstAgentSetup mode="additional" onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Revisor:/ }));
    await waitFor(() => expect(screen.getByText("Escolha o projeto em que o agente vai trabalhar.")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Criar agente" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("registro e pane se fundem pelo agentId, mesmo sem attach no main", () => {
    const agent = { id: "agt_a", paneIds: [] as string[] };
    const panes = [{ id: "p1", agentId: "agt_a", status: "running" }, { id: "p2", status: "running" }];
    expect(mergedPaneIds(agent, panes)).toEqual(["p1"]);
    expect(mergedPaneIds({ id: "agt_a", paneIds: ["sumiu"] }, panes)).toEqual(["p1"]);
  });

  it("falha do main vira texto traduzido com motivo, nunca a mensagem crua", async () => {
    spawn.mockResolvedValueOnce({ ok: false, error: "Agente \u0027Backend\u0027 ausente ou desativado." });
    const { agent } = await useAgentsStore.getState().create({ name: "Backend", workspacePath: "D:\\proj" });
    const result = await openAgent(agent!);
    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect(result.error).not.toMatch(/ausente/);
    useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true } as any);
    const { agent: noProject } = await useAgentsStore.getState().create({ name: "Sem" });
    expect(await openAgent(noProject!)).toMatchObject({ ok: false, reason: "noProject" });
  });
});

describe("abrir e salvar agentes", () => {
  it("clicar num agente com pane vivo só foca a conversa", async () => {
    usePanesStore.setState({ panes: [{ id: "p9", status: "running", agent: "claude", cwd: "D:\\proj" }] } as any);
    const { agent } = await useAgentsStore.getState().create({ name: "A" });
    const result = await openAgent({ ...agent!, paneIds: ["p9"] });
    expect(result).toEqual({ ok: true, paneId: "p9" });
    expect(spawn).not.toHaveBeenCalled();
    expect(navigateToPane).toHaveBeenCalledWith("p9");
  });

  it("novo t?pico cria sess?o sem fechar a anterior", async () => {
    usePanesStore.setState({ panes: [{ id: "p9", status: "running", agent: "claude", cwd: "D:\\proj" }] } as any);
    const { agent } = await useAgentsStore.getState().create({ name: "A", workspacePath: "D:\\proj" });
    const result = await openAgent({ ...agent!, paneIds: ["p9"] }, { newTopic: true });
    expect(result.ok).toBe(true);
    expect(result.paneId).not.toBe("p9");
    expect(spawn).toHaveBeenCalledOnce();
    expect(usePanesStore.getState().panes.some((pane: any) => pane.id === "p9")).toBe(true);
    expect(bridge.attachPane).toHaveBeenCalledWith({ agentId: agent!.id, paneId: result.paneId });
  });

  it("retoma o tópico salvo pelo mesmo ID e com a sessão do provedor", async () => {
    const { agent } = await useAgentsStore.getState().create({ name: "A", workspacePath: "D:\\proj" });
    const session = { provider: "codex", id: "native-1", capturedAt: 2, confidence: "high", source: "test" };
    const conversationSession = vi.fn(async () => ({ session, agent: "codex", cwd: "D:\\proj", providerId: "codex-oauth" }));
    Object.assign(bridge, { conversationSession });
    spawn.mockImplementationOnce(async (config) => ({ ok: true, paneId: config.paneId, agent: config.agent }));

    expect(await openAgent({ ...agent!, conversations: [{ paneId: "existing", workspacePath: "D:\\proj", createdAt: 1 }] }))
      .toEqual({ ok: true, paneId: "existing" });
    expect(conversationSession).toHaveBeenCalledWith({ agentId: agent!.id, paneId: "existing" });
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ paneId: "existing", session, agent: "codex", sessionContext: undefined }));
    expect(navigateToPane).toHaveBeenCalledWith("existing");
  });

  it("sem projeto, avisa em vez de abrir", async () => {
    useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true } as any);
    const { agent } = await useAgentsStore.getState().create({ name: "A" });
    const result = await openAgent(agent!);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Abra um projeto/);
  });

  it("salvar um agente rápido mantém CLI, modelo, projeto e acesso atual", async () => {
    usePanesStore.setState({ panes: [{ id: "q1", status: "running", agent: "codex", label: "Pesquisa", model: "gpt-5.5", providerId: "codex-oauth", cwd: "D:\\proj", workspacePath: "D:\\proj" }] } as any);
    const result = await saveQuickAgent("q1");
    expect(result.ok).toBe(true);
    expect(bridge.create.mock.calls[0][0]).toMatchObject({ name: "Pesquisa", cli: "codex", model: "gpt-5.5", workspacePath: "D:\\proj", folderAccess: { mode: "all", folders: [] } });
    expect(bridge.attachPane).toHaveBeenCalledWith({ agentId: result.agent!.id, paneId: "q1" });
  });
});

describe("Configurações do agente", () => {
  async function seed() {
    await useAgentsStore.getState().load();
    const { agent } = await useAgentsStore.getState().create({ name: "Backend", cli: "gemini", providerId: "gemini-cli", model: "gemini-3-pro" });
    return agent!;
  }

  it("perfil salva o nome ao sair do campo e mostra as páginas", async () => {
    const agent = await seed();
    render(<AgentSettingsPanel agentId={agent.id} onClose={() => {}} />);
    const name = screen.getByRole("textbox", { name: "Nome" });
    fireEvent.change(name, { target: { value: "Backend API" } });
    fireEvent.blur(name);
    await waitFor(() => expect(bridge.update).toHaveBeenCalledWith({ id: agent.id, patch: { name: "Backend API" } }));
    for (const label of ["Modelo", "Instruções", "Pastas e acesso", "Skills", "Excluir agente", "Duplicar agente"]) {
      expect(screen.getByRole("button", { name: new RegExp(`^${label}`) })).toBeTruthy();
    }
  });

  it("pastas: troca o modo, adiciona pasta e desliga só-leitura no Gemini com o motivo", async () => {
    const agent = await seed();
    (window as any).codeBrainApp.cli.registry = async () => REGISTRY;
    render(<AgentSettingsPanel agentId={agent.id} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Pastas e acesso/ }));
    expect(screen.getByRole("heading", { name: "Pastas e acesso" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Pasta do projeto e pastas escolhidas/ }));
    await waitFor(() => expect(bridge.update).toHaveBeenLastCalledWith({ id: agent.id, patch: { folderAccess: { mode: "workspace+folders", folders: [] } } }));
    await waitFor(() => expect(screen.getByText(/Gemini não separa leitura de escrita/)).toBeTruthy());
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Adicionar pasta/ })); });
    await waitFor(() => expect(bridge.update).toHaveBeenLastCalledWith({ id: agent.id, patch: { folderAccess: { mode: "workspace+folders", folders: [{ path: "D:\\extra", write: true }] } } }));
    fireEvent.click(screen.getByRole("button", { name: "Voltar às configurações" }));
    expect(screen.getByRole("heading", { name: "Configurações do agente" })).toBeTruthy();
  });

  it("skills: desligar 'todas' libera a lista atual, e cada skill liga ou desliga", async () => {
    const agent = await seed();
    render(<AgentSettingsPanel agentId={agent.id} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Skills/ }));
    const all = await screen.findByRole("switch", { name: "Usar todas as skills" });
    await waitFor(() => expect((all as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(all);
    await waitFor(() => expect(bridge.update).toHaveBeenLastCalledWith({ id: agent.id, patch: { skills: ["deploy", "review"] } }));
    fireEvent.click(await screen.findByRole("switch", { name: "review" }));
    await waitFor(() => expect(bridge.update).toHaveBeenLastCalledWith({ id: agent.id, patch: { skills: ["deploy"] } }));
  });

  it("excluir tira da lista e o aviso desfaz", async () => {
    const agent = await seed();
    render(<><AgentSettingsPanel agentId={agent.id} onClose={() => {}} /><AgentDeleteUndoToast /></>);
    fireEvent.click(screen.getByRole("button", { name: /^Excluir agente/ }));
    expect(screen.getByText("Excluir Backend?")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Excluir" })); });
    await waitFor(() => expect(useAgentsStore.getState().agents).toHaveLength(0));
    expect(screen.getByText("Backend foi excluído")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Desfazer" })); });
    await waitFor(() => expect(useAgentsStore.getState().agents.map((a) => a.name)).toEqual(["Backend"]));
    expect(bridge.restore).toHaveBeenCalledWith({ id: agent.id });
    expect(screen.queryByText("Backend foi excluído")).toBeNull();
  });

  it("duplicar abre a cópia", async () => {
    const agent = await seed();
    render(<AgentSettingsPanel agentId={agent.id} onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Duplicar agente/ })); });
    await waitFor(() => expect(useAgentsUi.getState().settingsAgentId).toBe("agt_000000000002"));
    expect(useAgentsStore.getState().agents.map((a) => a.name)).toEqual(["Backend", "Backend (cópia)"]);
  });

  it("separa agentes e conversas na lixeira, restaura a conversa e só apaga de vez depois de confirmar", async () => {
    const expiresAt = Date.now() + 2 * 86_400_000 - 1_000;
    const agentItem = { id: "a1", name: "Rascunho", title: "Testa compras", workspacePath: "C:/proj", expiresAt };
    const talk = { id: "p9", name: "Corrigir o scroll", workspacePath: "C:/proj", expiresAt, conversationOf: { agentId: "a2", agentName: "Davi" } };
    let items: unknown[] = [agentItem, talk];
    const restoreConversation = vi.fn(async () => { items = [agentItem]; return { ok: true }; });
    const purge = vi.fn(async () => { items = []; return { ok: true }; });
    const before = useAgentsStore.getState();
    useAgentsStore.setState({ listTrash: async () => items, restoreConversation, purge } as never);
    try {
      useAgentsUi.getState().setTrashOpen(true);
      render(<AgentTrashDialog />);
      expect(await screen.findByRole("region", { name: /^Conversas/ })).toBeTruthy();
      expect(screen.getAllByText("2 dias")).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "Restaurar Corrigir o scroll" }));
      expect(await screen.findByText("“Corrigir o scroll” voltou para as conversas de Davi.")).toBeTruthy();
      expect(restoreConversation).toHaveBeenCalledWith("a2", "p9");
      fireEvent.click(screen.getByRole("button", { name: "Apagar Rascunho de vez" }));
      expect(purge).not.toHaveBeenCalled();
      fireEvent.click(await screen.findByRole("button", { name: "Apagar de vez" }));
      expect(await screen.findByText("A lixeira está vazia")).toBeTruthy();
      expect(purge).toHaveBeenCalledWith(["a1"]);
    } finally {
      useAgentsStore.setState({ listTrash: before.listTrash, restoreConversation: before.restoreConversation, purge: before.purge });
    }
  });

  it("restaura um agente da lixeira quando o aviso de desfazer já sumiu", async () => {
    const agent = await seed();
    await useAgentsUi.getState().removeWithUndo(agent.id);
    useAgentsUi.getState().dismissUndo();
    useAgentsUi.getState().setTrashOpen(true);
    render(<><AgentTrashDialog /><AgentDeleteUndoToast /></>);
    expect(screen.queryByRole("button", { name: "Desfazer" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: `Restaurar ${agent.name}` }));
    expect(await screen.findByText(`${agent.name} voltou para a lista de agentes.`)).toBeTruthy();
    expect(bridge.restore).toHaveBeenCalledWith({ id: agent.id });
    expect(useAgentsStore.getState().agents.find((record) => record.id === agent.id)?.instructions).toBe(agent.instructions);
    expect(spawn).not.toHaveBeenCalled();
  });
});
