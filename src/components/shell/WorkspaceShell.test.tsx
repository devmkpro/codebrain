import React from "react";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRouter, getLocation, RouterProvider } from "../../lib/router";
import { toLocation } from "../../lib/router-core";
import { useCronStore } from "../../stores/cron-store";
import { useMemoryStore } from "../../stores/memory-store";
import { useNavStore } from "../../stores/nav-store";
import { usePaletteStore } from "../../stores/palette-store";
import { usePanesStore } from "../../stores/panes-store";
import { useShellStore } from "../../stores/shell-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { useTasksStore } from "../../stores/tasks-store";
import { useChatViewStore } from "../chat/chat-view-store";
import { __resetChatBridge, useChatStatesStore } from "../chat/chat-data";
import { useAgentsUi } from "../agents/use-agents";
import { useAgentsStore } from "../../stores/agents-store";
import { useTeamsStore } from "../../stores/teams-store";
import { useSidebarAgentPreferences } from "../../stores/sidebar-agent-preferences";
import { appStorage } from "../../stores/persist-storage";
import { WorkspaceFrame, clampSidebarWidth } from "./WorkspaceFrame";
import { WorkspacePageRail } from "./WorkspacePageRail";
import { indicatorKind, rowActivity, sectionsForSidebar, WorkspaceSidebar } from "./WorkspaceSidebar";

vi.mock("./McpRouteStatus", () => ({ McpRouteStatus: () => <span>mcp</span> }));
vi.mock("../ui/MissionsMenu", () => ({ MissionsMenu: ({ activeWorkspace }: { activeWorkspace: string }) => <span>missões de {activeWorkspace}</span> }));
vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));

const nav = () => useNavStore.getState() as any;

function withRouter(node: React.ReactNode) {
  return render(<RouterProvider>{node}</RouterProvider>);
}

beforeEach(() => {
  __resetRouter();
  useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true, history: [] } as any);
  usePanesStore.setState({ panes: [], activePaneId: null } as any);
  useTasksStore.setState({ visible: false } as any);
  useCronStore.setState({ visible: false });
  useMemoryStore.setState({ visible: false });
  useShellStore.setState({ railCollapsed: false });
  useChatViewStore.setState({ sidePanel: null, maximized: false, openingAgent: null });
  __resetChatBridge();
  useAgentsUi.setState({ newAgentOpen: false, newAgentTemplate: null } as any);
  useAgentsStore.setState({ agents: [], loaded: true } as any);
  useTeamsStore.setState({ layout: null, loaded: false });
  useSidebarAgentPreferences.setState({ pinned: [], unread: [], hidden: [], expandedHelpers: [], lastReplies: {} });
});
afterEach(cleanup);

describe("WorkspacePageRail", () => {
  it("Agentes volta para a conversa e fecha os painéis", () => {
    __resetRouter(toLocation("/settings"));
    useTasksStore.setState({ visible: true } as any);
    withRouter(<WorkspacePageRail appVersion="2.0.16" />);
    fireEvent.click(screen.getByRole("button", { name: "Agentes" }));
    expect(getLocation().path).toBe("/");
    expect((useTasksStore.getState() as any).visible).toBe(false);
  });

  it("a barra de paginas nao oferece um terminal para agentes", () => {
    act(() => usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", cwd: "D:/repo" }], activePaneId: "p1" } as any));
    withRouter(<WorkspacePageRail appVersion={null} />);
    expect(screen.queryByRole("button", { name: "Terminal" })).toBeNull();
  });

  it("marca o painel aberto com aria-current e abre Uso e Configurações como páginas", () => {
    withRouter(<WorkspacePageRail appVersion="2.0.16" />);
    const tasks = screen.getByRole("button", { name: "Tarefas" });
    fireEvent.click(tasks);
    // Tarefas virou página (src/pages, FAZ TUDO 2): a rail navega e marca a rota.
    expect(getLocation().path).toBe("/tarefas");
    expect(tasks.getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Uso" }));
    expect(getLocation().path).toBe("/uso");
    expect(tasks.getAttribute("aria-current")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configurações · v2.0.16" }));
    expect(getLocation().path).toBe("/settings");
  });

  it("mostra o nome do botão como tooltip ao passar o mouse", async () => {
    vi.useFakeTimers();
    try {
      withRouter(<WorkspacePageRail appVersion={null} />);
      fireEvent.pointerEnter(screen.getByRole("button", { name: "Tarefas" }));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole("tooltip").textContent).toBe("Tarefas");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("WorkspaceSidebar", () => {
  it("fecha projeto mantendo-o nos recentes e sem encerrar agentes", async () => {
    const previous = (window as any).codeBrainApp;
    (window as any).codeBrainApp = { ...previous, workspaces: { recent: async () => ["D:/um", "D:/dois"] } };
    useNavStore.setState({ tabs: [{ workspacePath: "D:/um" }, { workspacePath: "D:/dois" }], activeTabIndex: 0, onHome: false } as any);
    useWorkspaceStore.setState({ path: "D:/um" } as any);
    usePanesStore.setState({ panes: [{ id: "p", cwd: "D:/um", agent: "claude" }] } as any);
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      fireEvent.click(screen.getByRole("tab", { name: "Projetos" }));
      fireEvent.click(screen.getByRole("button", { name: "Fechar um" }));
      expect(nav().tabs.map((tab: any) => tab.workspacePath)).toEqual(["D:/dois"]);
      expect((useWorkspaceStore.getState() as any).path).toBe("D:/dois");
      expect(usePanesStore.getState().panes).toHaveLength(1);
      expect(within(screen.getByRole("region", { name: "Recentes" })).getByText("um")).toBeTruthy();
    } finally { (window as any).codeBrainApp = previous; }
  });

  it("desvincula somente após confirmação e preserva o projeto se o serviço falhar", async () => {
    const previous = (window as any).codeBrainApp;
    const remove = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true });
    (window as any).codeBrainApp = { ...previous, workspaces: { recent: async () => ["D:/um", "D:/dois"], remove } };
    useNavStore.setState({ tabs: [{ workspacePath: "D:/um" }, { workspacePath: "D:/dois" }], activeTabIndex: 0, onHome: false } as any);
    useWorkspaceStore.setState({ path: "D:/um" } as any);
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      fireEvent.click(screen.getByRole("tab", { name: "Projetos" }));
      fireEvent.click(screen.getByRole("button", { name: "Desvincular um" }));
      expect(remove).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Desvincular" }));
      expect(await screen.findByText("Não foi possível desvincular o projeto. Tente novamente.")).toBeTruthy();
      expect(nav().tabs).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "Desvincular" }));
      await waitFor(() => expect(nav().tabs.map((tab: any) => tab.workspacePath)).toEqual(["D:/dois"]));
      expect((useWorkspaceStore.getState() as any).path).toBe("D:/dois");
      expect(remove).toHaveBeenCalledWith("D:/um");
    } finally { (window as any).codeBrainApp = previous; }
  });
  it("abre ações na seção automática de projeto e cria pasta com os agentes desse projeto", async () => {
    const agent = { id: "project-a", name: "Backend", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/Projetos", paneIds: [] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    const original = useTeamsStore.getState().mutate;
    const mutate = vi.fn(async () => ({ ok: true }));
    useTeamsStore.setState({ layout: { revision: 1, sections: [], agentAssignments: {}, agentOrder: [] }, loaded: true, mutate });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      const folder = within(screen.getByRole("region", { name: "Projetos" })).getByRole("button", { name: /Projetos/ });
      fireEvent.contextMenu(folder);
      fireEvent.click(screen.getByRole("menuitem", { name: "Criar pasta de time" }));
      fireEvent.change(screen.getByLabelText("Nome da pasta"), { target: { value: "Minha equipe" } });
      fireEvent.click(screen.getByRole("button", { name: "Criar pasta" }));
      await waitFor(() => expect(mutate).toHaveBeenCalledWith({ type: "create-with-agents", name: "Minha equipe", agentIds: [agent.id] }));
    } finally { useTeamsStore.setState({ mutate: original }); }
  });
  it("renomeia pasta pelo teclado sem recolher a seção", async () => {
    const original = useTeamsStore.getState().mutate;
    const mutate = vi.fn(async () => ({ ok: true }));
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "t", name: "Equipe", parentId: null, collapsed: false }], agentAssignments: {}, agentOrder: [] }, loaded: true, mutate });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      const toggle = within(screen.getByRole("region", { name: "Equipe" })).getByRole("button", { name: /Equipe/ });
      fireEvent.keyDown(toggle, { key: "F10", shiftKey: true });
      fireEvent.click(screen.getByRole("menuitem", { name: "Renomear pasta" }));
      fireEvent.change(screen.getByLabelText("Nome da pasta"), { target: { value: "Nova equipe" } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(mutate).toHaveBeenCalledWith({ type: "rename", id: "t", name: "Nova equipe" }));
    } finally { useTeamsStore.setState({ mutate: original }); }
  });
  it("duplica pasta, subpasta e agentes nas respectivas cópias", async () => {
    const agent = { id: "source-agent", name: "Revisor", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: [] };
    const initial = { revision: 1, sections: [{ id: "root", name: "Equipe", parentId: null, collapsed: false }, { id: "child", name: "Sub", parentId: "root", collapsed: false }], agentAssignments: { [agent.id]: "child" }, agentOrder: [] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    const originalDuplicate = useAgentsStore.getState().duplicate;
    const originalMutate = useTeamsStore.getState().mutate;
    const duplicate = vi.fn(async () => ({ ok: true, agent: { ...agent, id: "copy-agent" } as any }));
    const mutate = vi.fn(async (action: any) => {
      const current = useTeamsStore.getState().layout!;
      if (action.type === "create") {
        const added = { id: action.parentId === null ? "copy-root" : "copy-child", name: action.name, parentId: action.parentId, collapsed: false };
        const next = { ...current, sections: [...current.sections, added] };
        useTeamsStore.setState({ layout: next });
        return { ok: true, layout: next };
      }
      return { ok: true, layout: current };
    });
    useAgentsStore.setState({ duplicate });
    useTeamsStore.setState({ layout: initial, loaded: true, mutate });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      fireEvent.contextMenu(within(screen.getByRole("region", { name: "Equipe" })).getByRole("button", { name: /Equipe/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Duplicar pasta e agentes" }));
      await waitFor(() => expect(mutate).toHaveBeenCalledWith({ type: "assign", agentId: "copy-agent", sectionId: "copy-child", beforeAgentId: null }));
      expect(mutate).toHaveBeenCalledWith({ type: "create", name: "Sub", parentId: "copy-root" });
      expect(duplicate).toHaveBeenCalledWith(agent.id);
    } finally { useAgentsStore.setState({ duplicate: originalDuplicate }); useTeamsStore.setState({ mutate: originalMutate }); }
  });
  it("oferece ações da pasta por botão direito e confirma exclusão com agentes", async () => {
    const agent = { id: "folder-agent", name: "Revisor", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: [] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    const removeOriginal = useAgentsStore.getState().remove;
    const mutateOriginal = useTeamsStore.getState().mutate;
    const remove = vi.fn(async () => ({ ok: true }));
    const mutate = vi.fn(async () => ({ ok: true }));
    useAgentsStore.setState({ remove });
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "team", name: "Equipe", parentId: null, collapsed: false }], agentAssignments: { [agent.id]: "team" }, agentOrder: [] }, loaded: true, mutate });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      fireEvent.contextMenu(within(screen.getByRole("region", { name: "Equipe" })).getByRole("button", { name: /Equipe/ }));
      expect(screen.getByRole("menuitem", { name: "Duplicar pasta e agentes" })).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitem", { name: "Excluir pasta…" }));
      expect(remove).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Excluir pasta e agentes" }));
      await waitFor(() => expect(mutate).toHaveBeenCalledWith({ type: "remove", id: "team" }));
      expect(remove).toHaveBeenCalledWith(agent.id);
    } finally { useAgentsStore.setState({ remove: removeOriginal }); useTeamsStore.setState({ mutate: mutateOriginal }); }
  });
  it("exclui a pasta cujos agentes já estão na lixeira, sem tentar excluí-los de novo", async () => {
    useAgentsStore.setState({ agents: [], loaded: true } as any);
    const removeOriginal = useAgentsStore.getState().remove;
    const mutateOriginal = useTeamsStore.getState().mutate;
    const remove = vi.fn(async () => ({ ok: false, error: "Este agente não existe mais." }));
    const mutate = vi.fn(async () => ({ ok: true }));
    useAgentsStore.setState({ remove });
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "team", name: "Equipe", parentId: null, collapsed: false }], agentAssignments: { "na-lixeira": "team" }, agentOrder: [] }, loaded: true, mutate });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      fireEvent.contextMenu(within(screen.getByRole("region", { name: "Equipe" })).getByRole("button", { name: /Equipe/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Excluir pasta…" }));
      expect(screen.getByText("Esta pasta não tem agentes.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Só a pasta" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Excluir pasta" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(mutate).toHaveBeenCalledExactlyOnceWith({ type: "remove", id: "team" });
      expect(remove).not.toHaveBeenCalled();
    } finally { useAgentsStore.setState({ remove: removeOriginal }); useTeamsStore.setState({ mutate: mutateOriginal }); }
  });
  it("mostra o erro da exclusão e ainda fecha com Escape", async () => {
    useAgentsStore.setState({ agents: [], loaded: true } as any);
    const mutateOriginal = useTeamsStore.getState().mutate;
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "team", name: "Equipe", parentId: null, collapsed: false }], agentAssignments: {}, agentOrder: [] }, loaded: true, mutate: vi.fn(async () => ({ ok: false })) });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      fireEvent.contextMenu(within(screen.getByRole("region", { name: "Equipe" })).getByRole("button", { name: /Equipe/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Excluir pasta…" }));
      fireEvent.click(screen.getByRole("button", { name: "Excluir pasta" }));
      expect(await screen.findByRole("alert")).toBeTruthy();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(screen.queryByRole("alertdialog")).toBeNull();
    } finally { useTeamsStore.setState({ mutate: mutateOriginal }); }
  });
  it("exclui o agente num diálogo próprio e fecha o painel de edição quando ele some", async () => {
    const agent = { id: "gone", name: "Revisor", title: "", description: "", instructions: "", cli: "claude", model: null, skills: [], backupModels: [], folderAccess: { mode: "workspace", folders: [] }, avatar: { style: "plush", seed: "s", color: null }, workspacePath: "D:/repo", paneIds: [] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    const removeOriginal = useAgentsStore.getState().remove;
    const remove = vi.fn(async (id: string) => { useAgentsStore.setState((state) => ({ agents: state.agents.filter((item) => item.id !== id) })); return { ok: true }; });
    useAgentsStore.setState({ remove });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      const openMenu = () => fireEvent.contextMenu(screen.getByRole("button", { name: /^Revisor\./ }));
      openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: "Excluir agente" }));
      expect(screen.getByRole("alertdialog", { name: "Excluir Revisor?" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
      expect(remove).not.toHaveBeenCalled();
      openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: "Editar agente" }));
      expect(screen.getByRole("dialog", { name: "Editar agente" })).toBeTruthy();
      await act(async () => { await useAgentsUi.getState().removeWithUndo(agent.id); });
      expect(screen.queryByRole("dialog", { name: "Editar agente" })).toBeNull();
    } finally { useAgentsStore.setState({ remove: removeOriginal }); useAgentsUi.setState({ pendingUndo: null }); }
  });
  it("silencia e abre janela da sessão existente sem criar outra", async () => {
    const agent = { id: "menu-agent", name: "Revisor", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: ["p-menu"], notificationsMuted: false };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    usePanesStore.setState({ panes: [{ id: "p-menu", agentId: agent.id, agent: "claude", label: "Revisor", cwd: "D:/repo" }] } as any);
    const previousBridge = (window as any).codeBrainApp;
    const updateOriginal = useAgentsStore.getState().update;
    const update = vi.fn(async () => ({ ok: true }));
    const openWindow = vi.fn(async () => ({ ok: true }));
    useAgentsStore.setState({ update });
    (window as any).codeBrainApp = { ...previousBridge, chat: { ...previousBridge?.chat, openWindow } };
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      const row = screen.getByRole("button", { name: /^Revisor\./ });
      fireEvent.contextMenu(row);
      fireEvent.click(screen.getByRole("menuitem", { name: "Silenciar agente" }));
      await waitFor(() => expect(update).toHaveBeenCalledWith(agent.id, { notificationsMuted: true }));
      fireEvent.contextMenu(row);
      fireEvent.click(screen.getByRole("menuitem", { name: "Abrir em nova janela" }));
      await waitFor(() => expect(openWindow).toHaveBeenCalledWith({ paneId: "p-menu" }));
    } finally { useAgentsStore.setState({ update: updateOriginal }); (window as any).codeBrainApp = previousBridge; }
  });
  it("oferece somente encerrar para conversa rápida sem cadastro", () => {
    usePanesStore.setState({ panes: [{ id: "quick", agent: "claude", cwd: "D:/repo" }] } as any);
    withRouter(<WorkspaceSidebar appVersion={null} />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Claude Code\./ }));
    expect(screen.getByRole("menuitem", { name: "Encerrar Claude Code" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Fixar" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("persiste fixação, não lido e ocultação, e recupera o agente sem mudar seu time", () => {
    const agent = { id: "prefs-agent", name: "Revisor", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: ["prefs-pane"] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    usePanesStore.setState({ panes: [{ id: "prefs-pane", agentId: agent.id, agent: "claude", label: "Revisor", cwd: "D:/repo" }] } as any);
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "t", name: "Time", parentId: null, collapsed: false }], agentAssignments: { [agent.id]: "t" }, agentOrder: [] }, loaded: true });
    withRouter(<WorkspaceSidebar appVersion={null} />);
    const menu = () => fireEvent.contextMenu(screen.getByRole("button", { name: /^Revisor\./ }));
    menu(); fireEvent.click(screen.getByRole("menuitem", { name: "Fixar" }));
    expect(within(screen.getByRole("region", { name: "Fixados" })).getByText("Revisor")).toBeTruthy();
    menu(); fireEvent.click(screen.getByRole("menuitem", { name: "Marcar como não lido" }));
    expect(screen.getByRole("button", { name: /^Revisor\..*Não lido/ })).toBeTruthy();
    expect((appStorage!.getItem("codebrain.sidebar-agent-preferences") as any).state.unread).toContain(agent.id);
    fireEvent.click(screen.getByRole("button", { name: /^Revisor\./ }));
    expect(useSidebarAgentPreferences.getState().unread).not.toContain(agent.id);
    menu(); fireEvent.click(screen.getByRole("menuitem", { name: "Ocultar agente" }));
    expect(screen.queryByRole("button", { name: /^Revisor\./ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Agentes ocultos (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Mostrar Revisor" }));
    expect(screen.getByRole("button", { name: /^Revisor\./ })).toBeTruthy();
    expect(useTeamsStore.getState().layout?.agentAssignments[agent.id]).toBe("t");
  });
  it("separa respostas reais dos ajudantes ociosos e limpa a aba sem encerrar sessões", () => {
    const helper = { id: "helper", parentPaneId: "gone", agent: "codex", label: "Ajudante", cwd: "D:/Projetos", status: "running" };
    usePanesStore.setState({ panes: [helper], activePaneId: null } as any);
    const view = withRouter(<WorkspaceSidebar />);
    expect(screen.getByRole("tab", { name: "Não lidos" })).toBeTruthy();
    const group = screen.getByRole("button", { name: /Ajudantes/ });
    expect(group.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(group);
    expect(screen.getByRole("button", { name: /^Ajudante,/ })).toBeTruthy();
    act(() => useChatStatesStore.getState().put({ paneId: "helper", status: "idle", lastReplyAt: 20, preview: "Feito" } as any));
    fireEvent.click(screen.getByRole("tab", { name: /Não lidos.*1/ }));
    expect(screen.getByRole("button", { name: /^Ajudante,.*Não lido/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Marcar todos como lidos" }));
    expect(screen.getByText("Nenhuma conversa não lida")).toBeTruthy();
    view.unmount();
    withRouter(<WorkspaceSidebar />);
    expect(screen.getByRole("tab", { name: "Não lidos" })).toBeTruthy();
    expect((appStorage!.getItem("codebrain.sidebar-agent-preferences") as any).state.lastReplies.helper).toBe(20);
    expect(screen.getByRole("button", { name: /Ajudantes/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /^Ajudante,/ })).toBeTruthy();
    act(() => useChatStatesStore.getState().put({ paneId: "helper", status: "idle", lastReplyAt: 21, preview: "Nova" } as any));
    expect(screen.getByRole("tab", { name: /Não lidos.*1/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Ajudante,/ }));
    expect(screen.getByRole("tab", { name: "Não lidos" })).toBeTruthy();
  });
  it("mantém o ajudante salvo na própria pasta e agrupa os delegados temporários no time do pai", () => {
    const agent = { id: "lia", name: "Lia", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: ["p"] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    usePanesStore.setState({ panes: [
      { id: "p", agentId: "lia", agent: "codex", parentPaneId: "atlas", label: "Lia", cwd: "D:/repo" },
      { id: "q", agent: "codex", parentPaneId: "p", label: "Temporário", cwd: "D:/Projetos" },
    ] } as any);
    useTeamsStore.setState({ loaded: true, layout: { revision: 1, sections: [{ id: "team", name: "Time", parentId: null, collapsed: false }], agentAssignments: { lia: "team" }, agentOrder: ["lia"] } });
    withRouter(<WorkspaceSidebar />);
    const team = within(screen.getByRole("region", { name: "Time" }));
    expect(team.getByRole("button", { name: /^Lia,/ })).toBeTruthy();
    expect(team.getByRole("button", { name: /Ajudantes/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Projetos" })).toBeNull();
  });
  it("abre ações reais por clique direito e teclado, e move o agente pelo C8", async () => {
    const agent = { id: "agent-menu", name: "Revisor", title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: [] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    const mutate = vi.fn(async () => ({ ok: true }));
    const originalMutate = useTeamsStore.getState().mutate;
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "team", name: "Time A", parentId: null, collapsed: false }], agentAssignments: {}, agentOrder: [] }, loaded: true, mutate });
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      const row = screen.getByRole("button", { name: /^Revisor\./ });
      fireEvent.contextMenu(row, { clientX: 20, clientY: 40 });
      expect(screen.getByRole("menuitem", { name: "Editar agente" })).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitem", { name: "Mover para…" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Time A" }));
      expect(mutate).toHaveBeenCalledWith({ type: "assign", agentId: "agent-menu", sectionId: "team", beforeAgentId: null });
      fireEvent.keyDown(row, { key: "F10", shiftKey: true });
      expect(screen.getByRole("menuitem", { name: "Excluir agente" })).toBeTruthy();
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
    } finally { useTeamsStore.setState({ mutate: originalMutate }); }
  });
  it("arrasta agente parado para outra pasta e cria pasta nova pelo menu dele", async () => {
    const base = { title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo", paneIds: [] };
    useAgentsStore.setState({ agents: [{ ...base, id: "a1", name: "Lia" }], loaded: true } as any);
    const layout = { revision: 1, sections: [{ id: "t1", name: "Origem", parentId: null, collapsed: false }, { id: "t2", name: "Destino", parentId: "t1", collapsed: true }], agentAssignments: { a1: "t1" }, agentOrder: ["a1"] };
    const mutate = vi.fn(async (action: any) => ({ ok: true, layout: action.type === "create" ? { ...layout, sections: [...layout.sections, { id: "novo", name: action.name, parentId: null, collapsed: false }] } : layout }));
    const original = useTeamsStore.getState().mutate;
    useTeamsStore.setState({ layout, loaded: true, mutate } as any);
    try {
      withRouter(<WorkspaceSidebar appVersion={null} />);
      const row = screen.getByRole("button", { name: /^Lia\./ });
      const dataTransfer = { setData: vi.fn(), getData: () => "", types: [], effectAllowed: "", dropEffect: "" };
      fireEvent.dragStart(row.closest("[draggable]")!, { dataTransfer });
      await screen.findByText("Solte aqui para tirar da pasta");
      const target = screen.getByRole("button", { name: "Destino" });
      expect(screen.getByRole("region", { name: "Destino" }).dataset.depth).toBe("1");
      fireEvent.dragOver(target, { dataTransfer });
      expect(target.dataset.drop).toBe("into");
      fireEvent.drop(target, { dataTransfer });
      expect(mutate).toHaveBeenCalledWith({ type: "assign", agentId: "a1", sectionId: "t2", beforeAgentId: null });
      await waitFor(() => expect(screen.queryByText("Solte aqui para tirar da pasta")).toBeNull());

      fireEvent.contextMenu(row);
      fireEvent.click(screen.getByRole("menuitem", { name: "Mover para…" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Nova pasta…" }));
      fireEvent.change(screen.getByLabelText("Nome da pasta"), { target: { value: "Clientes" } });
      fireEvent.click(screen.getByRole("button", { name: "Criar pasta" }));
      await waitFor(() => expect(mutate).toHaveBeenCalledWith({ type: "assign", agentId: "a1", sectionId: "novo", beforeAgentId: null }));
      expect(mutate).toHaveBeenCalledWith({ type: "create", name: "Clientes", parentId: null });
    } finally { useTeamsStore.setState({ mutate: original }); }
  });
  it("mostra membros ativos e inativos na pasta C8, respeitando IDs e estado recolhido", () => {
    const base = { title: "", description: "", avatar: { seed: "s", color: null }, workspacePath: "D:/repo" };
    useAgentsStore.setState({ agents: [
      { ...base, id: "a1", name: "Ativo", paneIds: ["p1"] },
      { ...base, id: "a2", name: "Inativo", paneIds: [] },
      { ...base, id: "a3", name: "Outro", paneIds: [] },
    ], loaded: true } as any);
    usePanesStore.setState({ panes: [{ id: "p1", agentId: "a1", label: "Ativo", cwd: "D:/repo", squadId: "legado", squadName: "Nome antigo" }] } as any);
    useTeamsStore.setState({ layout: { revision: 1, sections: [{ id: "t1", name: "Nome escolhido", parentId: null, collapsed: false }, { id: "t2", name: "Subtime", parentId: "t1", collapsed: true }], agentAssignments: { a1: "t1", a2: "t1", a3: "t2" }, agentOrder: ["a1", "a2", "a3"] }, loaded: true });
    withRouter(<WorkspaceSidebar appVersion={null} />);
    const team = screen.getByRole("region", { name: "Nome escolhido" });
    expect(within(team).getByText("Ativo")).toBeTruthy();
    expect(within(team).getByText("Inativo")).toBeTruthy();
    expect(within(team).getByRole("button", { name: /Subtime/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Nome antigo")).toBeNull();
    act(() => useTeamsStore.setState((state) => ({ layout: { ...state.layout!, revision: 2, sections: state.layout!.sections.map((section) => section.id === "t2" ? { ...section, collapsed: false } : section) } })));
    expect(within(team).getByRole("button", { name: /Subtime/ }).getAttribute("aria-expanded")).toBe("true");
    expect(within(team).getByText("Outro")).toBeTruthy();
  });
  it("agrupa os agentes por projeto, com avatar, prévia e selo de estado", () => {
    usePanesStore.setState({
      panes: [
        { id: "p1", agent: "claude", label: "Revisor", status: "running", live: "waiting", cwd: "D:/repo", workspacePath: "D:/repo" },
        { id: "p2", agent: "codex", status: "exited", exitCode: 1, cwd: "D:/outro", workspacePath: "D:/outro" },
      ],
      activePaneId: "p2",
    } as any);
    const { container } = withRouter(<WorkspaceSidebar appVersion={null} />);
    expect(screen.getByRole("region", { name: "repo" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "outro" })).toBeTruthy();
    const waiting = screen.getByRole("button", { name: /^Revisor\..*Esperando você$/ });
    expect(waiting.querySelector(".agent-avatar")).toBeTruthy();
    expect(waiting.querySelector(".agent-row-agent-status-waiting")).toBeTruthy();
    // Um "?" só: o selo do avatar; a hora continua à direita.
    expect(waiting.querySelector(".agent-row-wait-chip")).toBeNull();
    const failed = screen.getByRole("button", { name: /^Codex\..*Falhou$/ });
    // Sem mensagem ainda, a prévia é neutra: nunca o modelo.
    expect(failed.querySelector(".agent-row-preview")?.textContent).toBe("Nenhuma mensagem ainda");
    expect(failed.getAttribute("aria-pressed")).toBe("true");
    expect(failed.querySelector(".agent-row-agent-status-routine-failed")).toBeTruthy();
    expect(container.querySelector(".sidebar-folder-unread")?.textContent).toBe("1");
    fireEvent.click(waiting);
    expect(getLocation()).toEqual(toLocation("/workspace", { query: { path: "D:/repo" } }));
    expect((usePanesStore.getState() as any).activePaneId).toBe("p1");
  });

  it("recolhe uma seção pelo cabeçalho sem desmontar as linhas", () => {
    usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", cwd: "D:/repo", workspacePath: "D:/repo" }] } as any);
    withRouter(<WorkspaceSidebar appVersion={null} />);
    const toggle = within(screen.getByRole("region", { name: "repo" })).getByRole("button", { name: /repo/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("(1)");
  });

  it("sem agentes, a primeira linha abre o diálogo de novo agente (C2)", () => {
    withRouter(<WorkspaceSidebar appVersion={null} />);
    fireEvent.click(screen.getByRole("button", { name: /Novo agente.*Nenhum agente ainda/ }));
    expect(useAgentsUi.getState().newAgentOpen).toBe(true);
  });

  it("seleciona o agente antes do CLI abrir e não rouba o foco quando a abertura termina", async () => {
    const agent = { id: "agt_x", name: "Revisor de PR", title: "Revisa PRs", description: "", instructions: "", avatar: { style: "plush", seed: "s", color: null }, cli: "claude", providerId: null, model: null, backupModels: [], workspacePath: "D:/repo", section: null, folderAccess: { mode: "workspace", folders: [] }, skills: [], templateId: null, createdAt: 1, updatedAt: 1, status: "offline", paneIds: [] };
    useAgentsStore.setState({ agents: [agent], loaded: true } as any);
    usePanesStore.setState({ panes: [{ id: "p1", agent: "codex", label: "Outro agente", cwd: "D:/outro" }], activePaneId: "p1" });
    withRouter(<WorkspaceSidebar appVersion={null} />);
    const row = screen.getByRole("button", { name: /^Revisor de PR\. Revisa PRs\. Sem sessão aberta$/ });
    expect(within(screen.getByRole("region", { name: "repo" })).getByText("Revisor de PR")).toBeTruthy();
    expect(row).toBeTruthy();
    const previousBridge = window.codeBrainApp;
    let finish!: (result: { ok: boolean; paneId: string }) => void;
    const spawn = vi.fn((_config: { paneId: string }) => new Promise<{ ok: boolean; paneId: string }>((resolve) => { finish = resolve; }));
    Object.assign(window, { codeBrainApp: { pty: { spawn } } });
    try {
      fireEvent.click(row);
      const selected = screen.getByRole("button", { name: /^Revisor de PR\./ });
      expect(selected.getAttribute("aria-pressed")).toBe("true");
      expect(nav().onHome).toBe(false);
      fireEvent.click(selected);
      await waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
      const paneId = spawn.mock.calls[0][0].paneId;
      fireEvent.click(screen.getByRole("button", { name: /^Outro agente\./ }));
      await act(async () => finish({ ok: true, paneId }));
      expect(usePanesStore.getState().panes.some((pane) => pane.id === paneId)).toBe(true);
      expect(usePanesStore.getState().activePaneId).toBe("p1");
      expect(useChatViewStore.getState().openingAgent).toBeNull();
    } finally {
      window.codeBrainApp = previousBridge;
    }
  });

  it("busca abre o palette e + cria um agente", () => {
    withRouter(<WorkspaceSidebar appVersion={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
    expect(usePaletteStore.getState().open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Novo agente" }));
    expect(useAgentsUi.getState().newAgentOpen).toBe(true);
  });

  it("abre o seletor da sidebar e ativa o projeto escolhido", async () => {
    const previousBridge = (window as any).codeBrainApp;
    (window as any).codeBrainApp = { projects: { detect: async () => ({ recent: [{ path: "D:/demo", name: "demo", source: "recent", git: true, exists: true }], detected: [], roots: [], truncated: false }) }, workspace: { set: vi.fn(async () => {}) }, workspaces: { recent: async () => [], touch: vi.fn(async () => {}) } };
    withRouter(<WorkspaceSidebar appVersion={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Projetos" }));
    fireEvent.click(screen.getByRole("button", { name: /Abrir projeto/ }));
    fireEvent.click(await screen.findByRole("option", { name: /demo/ }));
    expect(nav().tabs[0].workspacePath).toBe("D:/demo");
    expect((window as any).codeBrainApp.workspaces.touch).toHaveBeenCalledWith("D:/demo");
    (window as any).codeBrainApp = previousBridge;
  });

  it("a aba Projetos lista os abertos e sempre oferece abrir um projeto", () => {
    useNavStore.setState({ onHome: false, activeTabIndex: 0, tabs: [{ workspacePath: "D:/finder-dashboard", view: { kind: "workspace" } }] } as any);
    withRouter(<WorkspaceSidebar appVersion={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Projetos" }));
    expect(screen.getByRole("tab", { name: "Projetos" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: /finder-dashboard/, pressed: true }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Abrir projeto/ })).toBeTruthy();
  });

  it("não mostra o id interno da missão na seção do projeto", () => {
    useNavStore.setState({ onHome: false, activeTabIndex: 0, tabs: [{ workspacePath: "D:/repo", view: { kind: "workspace" } }] } as any);
    withRouter(<WorkspaceSidebar appVersion={null} />);
    expect(screen.getByRole("region", { name: "repo" })).toBeTruthy();
    expect(screen.queryByText("missões de D:/repo")).toBeNull();
  });

  it("usa a prévia da última mensagem e o mesmo estado do chat", () => {
    usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", status: "running", live: "thinking", cwd: "D:/repo", workspacePath: "D:/repo" }] } as any);
    useChatStatesStore.setState({
      started: true,
      states: { p1: { paneId: "p1", agent: "claude", status: "waiting", queued: [], awaiting: [], transcript: "native", preview: "Pronto, ajustei o rodapé.", lastActivityAt: Date.now(), cliPrompt: { paneId: "p1", agent: "claude", kind: "theme", detectedAt: Date.now(), prompt: "Choose the text style" }, capabilities: { parallelTurns: false, queue: true, images: true, interrupt: true, resume: true, mcp: true, folderRestriction: true, nativeTranscript: true, modelSwitch: false } } as any },
    });
    withRouter(<WorkspaceSidebar appVersion={null} />);
    const row = screen.getByRole("button", { name: /^Claude Code\. Pronto, ajustei o rodapé\. Esperando você$/ });
    expect(row.querySelector(".agent-row-agent-status-waiting")).toBeTruthy();
    expect(row.querySelector(".agent-row-agent-status-working")).toBeNull();
  });

  it("compacta (janela estreita): só avatares, sem abas, busca vira ícone", () => {
    usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", label: "Revisor", cwd: "D:/repo", workspacePath: "D:/repo" }] } as any);
    const { container } = withRouter(<WorkspaceSidebar appVersion={null} compact />);
    expect(container.querySelector("#agent-sidebar")?.className).toContain("sidebar-compact");
    expect(screen.queryByRole("tab", { name: "Projetos" })).toBeNull();
    const search = container.querySelector(".sidebar-compact-search") as HTMLButtonElement;
    expect(search.getAttribute("aria-hidden")).toBeNull();
    fireEvent.click(search);
    expect(usePaletteStore.getState().open).toBe(true);
    expect(screen.getByRole("button", { name: /^Revisor\./ })).toBeTruthy();
  });

  it("recolher fecha a barra pelo shell-store", () => {
    withRouter(<WorkspaceSidebar appVersion={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Recolher barra lateral" }));
    expect(useShellStore.getState().railCollapsed).toBe(true);
  });
});

describe("regras da barra lateral", () => {
  it("põe o projeto ativo primeiro e mantém projetos vazios só quando ativos", () => {
    const sections = sectionsForSidebar(
      [
        { id: "a", workspacePath: "D:/b" },
        { id: "b", cwd: "D:/a" },
      ],
      ["D:/a", "D:/c"],
      "D:/c",
    );
    expect(sections.map((section) => [section.name, section.panes.length])).toEqual([
      ["c", 0],
      ["a", 1],
      ["b", 1],
    ]);
  });

  it("agrupa os agentes de cada instalação de time numa seção com o nome do time, depois do projeto", () => {
    const sections = sectionsForSidebar(
      [
        { id: "solo", workspacePath: "D:/a" },
        { id: "b1", workspacePath: "D:/a", squadId: "bugfix:1", squadName: "Correção de bug" },
        { id: "b2", workspacePath: "D:/a", squadId: "bugfix:1", squadName: "Correção de bug" },
        { id: "b3", workspacePath: "D:/a", squadId: "bugfix:2", squadName: "Correção de bug" },
      ] as any,
      ["D:/a"],
      "D:/a",
    );
    expect(sections.map((section) => [section.name, section.panes.map((pane) => pane.id)])).toEqual([
      ["a", ["solo"]],
      ["Correção de bug", ["b1", "b2"]],
      ["Correção de bug", ["b3"]],
    ]);
  });

  it("estado do chat vence o derivado do PTY", () => {
    const pane = { id: "p", status: "idle" };
    const base = { paneId: "p", agent: "claude", queued: [], awaiting: [], capabilities: { parallelTurns: false, queue: true, images: true, interrupt: true, resume: true, mcp: true, folderRestriction: true, nativeTranscript: true, modelSwitch: false } } as const;
    expect(rowActivity(pane, { ...base, status: "waiting", transcript: "none" } as any)).toBe("waiting");
    expect(rowActivity(pane, { ...base, status: "working", transcript: "native" } as any)).toBe("thinking");
    expect(rowActivity({ id: "p", status: "running", live: "thinking" } as any, { ...base, status: "working", transcript: "native", login: { paneId: "p", agent: "claude", reason: "select-method", detectedAt: 1 } } as any)).toBe("waiting");
    expect(rowActivity(pane)).toBe("idle");
    expect(indicatorKind("idle")).toBeNull();
    expect(indicatorKind("running")).toBe("working");
  });
});

describe("WorkspaceFrame", () => {
  it("monta barra e conteúdo na grade do OpenBot, sem trilho de servidores", () => {
    const { container } = render(
      <WorkspaceFrame sidebar={<aside>bar</aside>} sidebarClosed={false} pageKind="agents">
        <p>conteúdo</p>
      </WorkspaceFrame>,
    );
    const frame = container.querySelector(".app-frame") as HTMLElement;
    expect(frame.className).not.toContain("app-frame-with-server-rail");
    expect(frame.dataset.windowPageKind).toBe("agents");
    expect(frame.style.getPropertyValue("--left-panel-width")).toMatch(/px$/);
    expect(frame.querySelector(".server-connection-content")?.textContent).toBe("conteúdo");
    expect(screen.getByRole("separator", { name: "Redimensionar barra lateral" })).toBeTruthy();
  });

  it("compacta, usa 88 px e tira o divisor de arrastar", () => {
    const { container } = render(
      <WorkspaceFrame sidebar={<aside>bar</aside>} sidebarClosed={false} compact pageKind="agents">
        <p />
      </WorkspaceFrame>,
    );
    const frame = container.querySelector(".app-frame") as HTMLElement;
    expect(frame.className).toContain("app-frame-sidebar-compact");
    expect(frame.style.getPropertyValue("--left-panel-width")).toBe("88px");
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("fechada, zera a coluna sem desmontar a barra", () => {
    const { container } = render(
      <WorkspaceFrame sidebar={<aside>bar</aside>} sidebarClosed pageKind="page">
        <p />
      </WorkspaceFrame>,
    );
    const frame = container.querySelector(".app-frame") as HTMLElement;
    expect(frame.className).toContain("app-frame-sidebar-closed");
    expect(frame.style.getPropertyValue("--left-panel-width")).toBe("0px");
    expect(screen.getByText("bar")).toBeTruthy();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("limita a largura da barra", () => {
    expect(clampSidebarWidth(10)).toBe(220);
    expect(clampSidebarWidth(9999)).toBe(420);
    expect(clampSidebarWidth(Number.NaN)).toBe(280);
  });
});
