import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRouter, getLocation, navigate } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useShellStore } from "../../stores/shell-store";
import { __resetAgentsStore } from "../../stores/agents-store";
import { useChatViewStore } from "../chat/chat-view-store";
import { useAgentsUi } from "../agents/use-agents";
import { ingestMissionPane } from "../missions/mission-association";
import { ShellV2, chatPaneFor } from "./ShellV2";

const stub = vi.hoisted(() => (name: string) => () => React.createElement("div", { "data-testid": name }));
vi.mock("../terminal/TerminalPane", () => ({
  TerminalPane: ({ pane, onClick, isActive }: { pane: { id: string }; onClick: () => void; isActive: boolean }) =>
    <button type="button" aria-pressed={isActive} onClick={onClick} data-testid={`terminal-${pane.id}`} />,
}));
vi.mock("../../views/usage/UsagePage", () => ({ UsagePage: stub("dashboard") }));
vi.mock("../../views/home/SettingsPage", () => ({ SettingsPage: stub("settings") }));
vi.mock("../clarify/ClarifyPrompt", () => ({ ClarifyPrompt: stub("clarify") }));
vi.mock("../palette/CommandPalette", () => ({ CommandPalette: stub("palette") }));
vi.mock("../session/SessionHistoryPanel", () => ({ SessionHistoryPanel: stub("sessions") }));
// Tarefas, Rotinas, Memória, Skills, Findings e Spec moram em src/pages (FAZ TUDO 2).
vi.mock("../../pages", () => ({ PageRoutes: stub("page-routes"), PagesHost: stub("pages-host") }));
vi.mock("../ui/AppHeader", () => ({ GlobalModalsHost: stub("modals") }));
vi.mock("./McpRouteStatus", () => ({ McpRouteStatus: stub("mcp") }));
vi.mock("../ui/MissionsMenu", () => ({ MissionsMenu: stub("missions") }));
vi.mock("../../squads", () => ({ SquadGallery: stub("squad-gallery"), SquadsPage: stub("squads-page"), SquadDialogsHost: stub("squad-dialogs") }));
vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));

const nav = () => useNavStore.getState() as any;

beforeEach(() => {
  __resetRouter();
  useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true, history: [] } as any);
  usePanesStore.setState({ panes: [], activePaneId: null } as any);
  useChatViewStore.setState({ sidePanel: null, sshPaneId: null, sshPaneIds: [], maximized: false });
  useShellStore.setState({ sshPanelWidth: null });
  useAgentsUi.getState().closeNewAgent();
  useAgentsUi.getState().setTrashOpen(false);
});
afterEach(cleanup);

describe("ShellV2", () => {
  it("abre a lixeira pela lateral e pelo menu global", async () => {
    const app = window.codeBrainApp;
    const listTrash = vi.fn(async () => ({ ok: true, items: [] }));
    Object.assign(window, { codeBrainApp: { agents: { listTrash, list: async () => [], onChanged: () => () => {} } } });
    try {
      render(<ShellV2 appVersion={null} />);
      fireEvent.click(screen.getByRole("button", { name: "Lixeira" }));
      const dialog = screen.getByRole("dialog", { name: "Lixeira" });
      expect(await within(dialog).findByText("A lixeira está vazia")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Fechar" }));
      expect(screen.queryByRole("dialog", { name: "Lixeira" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Mais" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Lixeira" }));
      expect(await screen.findByRole("dialog", { name: "Lixeira" })).toBeTruthy();
      expect(listTrash).toHaveBeenCalledTimes(2);
    } finally {
      __resetAgentsStore();
      Object.assign(window, { codeBrainApp: app });
    }
  });

  it("redireciona a Central legada para o início", () => {
    render(<ShellV2 appVersion={null} />);
    act(() => navigate("/central", { query: { s: "diario" } }));
    expect(getLocation().path).toBe("/");
  });
  it("abre projetos na barra lateral em vez da página legada", () => {
    render(<ShellV2 appVersion={null} />);
    act(() => { nav().goHome(); navigate("/workspaces"); });
    expect(screen.getByRole("tab", { name: "Projetos" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "Abrir projeto" })).toBeTruthy();
    expect(screen.queryByTestId("workspaces")).toBeNull();
  });
  it("abre novo agente na área principal, sem sobrepor a conversa, e permite cancelar", () => {
    act(() => {
      nav().openWorkspace("D:/a");
      usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", label: "Revisor", cwd: "D:/a" }], activePaneId: "p1" } as any);
    });
    const { container } = render(<ShellV2 appVersion={null} />);
    expect(screen.getByRole("main", { name: "Conversa com Revisor" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("complementary", { name: "Barra lateral" })).getByRole("button", { name: "Novo agente" }));
    expect(container.querySelector(".cb-shell-main .first-agent-setup-panel[data-mode='additional']")).toBeTruthy();
    expect(screen.queryByRole("main", { name: "Conversa com Revisor" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Novo agente" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.getByRole("main", { name: "Conversa com Revisor" })).toBeTruthy();
  });

  it("com a barra recolhida, o trilho oferece expandir em Novo agente e nas páginas, sem repetir o da conversa", () => {
    try {
      act(() => {
        nav().openWorkspace("D:/repo");
        usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", cwd: "D:/repo", workspacePath: "D:/repo" }], activePaneId: "p1" } as any);
      });
      render(<ShellV2 appVersion={null} />);
      act(() => useShellStore.getState().setRailCollapsed(true));
      expect(screen.getAllByRole("button", { name: "Mostrar barra lateral" })).toHaveLength(1);
      act(() => useAgentsUi.getState().openNewAgent());
      fireEvent.click(screen.getByRole("button", { name: "Mostrar barra lateral" }));
      expect(useShellStore.getState().railCollapsed).toBe(false);
      expect(screen.queryByRole("button", { name: "Mostrar barra lateral" })).toBeNull();
      act(() => { useShellStore.setState({ railCollapsed: true }); nav().goHome(); navigate("/tarefas"); });
      expect(screen.getByRole("button", { name: "Mostrar barra lateral" })).toBeTruthy();
    } finally { useShellStore.setState({ railCollapsed: false }); }
  });

  it("volta ao início pelo logo sem encerrar a conversa e permite reabri-la", () => {
    act(() => {
      nav().openWorkspace("D:/a");
      usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", label: "Revisor", cwd: "D:/a" }], activePaneId: "p1" } as any);
    });
    const { container } = render(<ShellV2 appVersion={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Início" }));
    expect(container.querySelector(".cb-first-run")).toBeTruthy();
    expect(screen.queryByRole("main", { name: "Conversa com Revisor" })).toBeNull();
    expect(usePanesStore.getState().panes).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Todos" }));
    fireEvent.click(screen.getByRole("button", { name: /^Revisor\./ }));
    expect(screen.getByRole("main", { name: "Conversa com Revisor" })).toBeTruthy();
  });
  it("monta a janela do OpenBot: trilho de páginas, barra lateral e o primeiro agente no centro", () => {
    const { container } = render(<ShellV2 appVersion="2.0.16" />);
    const windowEl = container.querySelector(".app-window") as HTMLElement;
    expect(windowEl.querySelector(":scope > .window-rail")).toBeTruthy();
    expect(windowEl.querySelector(":scope > .app-frame #agent-sidebar.sidebar")).toBeTruthy();
    expect(windowEl.querySelector(".server-rail")).toBeNull();
    // Sem agentes: o primeiro agente do C2 e os times prontos no centro.
    expect(container.querySelector(".cb-first-run .first-agent-setup-panel")).toBeTruthy();
    expect(screen.getByTestId("squad-gallery")).toBeTruthy();
    expect(screen.queryByText(/timeline ·/)).toBeNull();
    for (const id of ["pages-host", "sessions", "palette", "clarify", "modals"]) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
  });

  it("monta somente o terminal SSH selecionado e fecha ao voltar para o agente", () => {
    act(() => {
      nav().openWorkspace("D:/a");
      usePanesStore.setState({ panes: [
        { id: "p1", agent: "claude", label: "Revisor", cwd: "D:/a" },
        { id: "server", agent: "shell", ssh: true, cwd: "D:/a" },
      ], activePaneId: "p1" } as any);
    });
    render(<ShellV2 appVersion={null} />);
    expect(screen.getByRole("main", { name: "Conversa com Revisor" })).toBeTruthy();
    act(() => useChatViewStore.getState().openSshTerminal("p1"));
    expect(screen.queryByRole("complementary", { name: "Terminal SSH" })).toBeNull();
    expect(screen.queryByTestId("terminal-p1")).toBeNull();

    act(() => useChatViewStore.getState().openSshTerminal("server"));
    expect(screen.getByRole("complementary", { name: "Terminal SSH" })).toBeTruthy();
    expect(screen.getByTestId("terminal-server")).toBeTruthy();
    expect(screen.queryByTestId("terminal-p1")).toBeNull();
    expect(screen.getByRole("main", { name: "Conversa com Revisor" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar Terminal SSH" }));
    expect(screen.queryByTestId("terminal-server")).toBeNull();
  });

  it("mantém o painel de arquivos da conversa aberto", () => {
    act(() => {
      nav().openWorkspace("D:/a");
      usePanesStore.setState({ panes: [{ id: "p1", agent: "claude", cwd: "D:/a" }], activePaneId: "p1" } as any);
    });
    render(<ShellV2 appVersion={null} />);
    expect(screen.queryByTestId("view-D:/a")).toBeNull();
    act(() => useChatViewStore.getState().setSidePanel("files"));
    expect(screen.queryByTestId("view-D:/a")).toBeNull();
    expect(useChatViewStore.getState().sidePanel).toBe("files");
    expect(screen.getByRole("complementary", { name: "Arquivos" })).toBeTruthy();
    expect(screen.queryByTestId("terminal-p1")).toBeNull();
  });

  it("redimensiona o painel SSH e mantém a largura depois de maximizar", () => {
    const measure = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    try {
      act(() => {
        nav().openWorkspace("D:/a");
        usePanesStore.setState({
          panes: [
            { id: "p1", agent: "codex", label: "Revisor", cwd: "D:/a" },
            { id: "ssh1", agent: "shell", ssh: true, cwd: "D:/a" },
          ],
          activePaneId: "p1",
        } as any);
        useChatViewStore.getState().openSshTerminal("ssh1");
      });
      render(<ShellV2 appVersion={null} />);
      const separator = () => screen.getByRole("separator", { name: "Ajustar largura entre o chat e os terminais SSH" });
      expect(separator().getAttribute("aria-valuenow")).toBe("560");
      const terminal = screen.getByTestId("terminal-ssh1");
      fireEvent.keyDown(separator(), { key: "ArrowRight", shiftKey: true });
      expect(separator().getAttribute("aria-valuenow")).toBe("520");
      expect(useShellStore.getState().sshPanelWidth).toBe(520);
      expect(screen.getByTestId("terminal-ssh1")).toBe(terminal);
      fireEvent.click(screen.getByRole("button", { name: "Maximizar painel" }));
      expect(screen.queryByRole("separator", { name: "Ajustar largura entre o chat e os terminais SSH" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Restaurar painel" }));
      expect(separator().getAttribute("aria-valuenow")).toBe("520");
      expect(screen.getByTestId("terminal-ssh1")).toBe(terminal);
    } finally {
      measure.mockRestore();
    }
  });

  it("adiciona e remove sessões da grade sem trocar de conversa", async () => {
    act(() => {
      nav().openWorkspace("D:/a");
      usePanesStore.setState({ panes: [
        { id: "p1", agent: "claude", label: "Primeiro agente", cwd: "D:/a" },
        { id: "p2", agent: "codex", label: "Agente atual", cwd: "D:/a" },
      ], activePaneId: "p2" });
    });
    render(<ShellV2 appVersion={null} />);
    expect(screen.queryByRole("button", { name: "Terminal SSH" })).toBeNull();

    act(() => ingestMissionPane({ paneId: "first-ssh", agent: "shell", ssh: true, label: "SSH · Teste A", cwd: "D:/a" }));
    expect(screen.getByRole("main", { name: "Conversa com Agente atual" })).toBeTruthy();
    expect(usePanesStore.getState().activePaneId).toBe("p2");
    expect(screen.queryByTestId("terminal-first-ssh")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Terminal SSH" }));
    const first = screen.getByTestId("terminal-first-ssh");
    expect(screen.getByRole("main", { name: "Conversa com Agente atual" })).toBeTruthy();

    act(() => ingestMissionPane({ paneId: "second-ssh", agent: "shell", ssh: true, label: "SSH · Teste B", cwd: "D:/a" }));
    act(() => ingestMissionPane({ paneId: "third-ssh", agent: "shell", ssh: true, label: "SSH · Teste C", cwd: "D:/a" }));
    fireEvent.click(screen.getByRole("button", { name: "Adicionar terminal SSH" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "SSH · Teste B" }));
    expect(screen.getByRole("complementary", { name: "Terminais SSH" })).toBeTruthy();
    expect(screen.getByTestId("terminal-second-ssh")).toBeTruthy();
    expect(screen.getByTestId("terminal-first-ssh")).toBe(first);
    fireEvent.click(screen.getByRole("button", { name: "Maximizar painel" }));
    fireEvent.click(screen.getByRole("button", { name: "Adicionar terminal SSH" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "SSH · Teste C" }));
    expect(screen.getByTestId("terminal-third-ssh")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restaurar painel" })).toBeTruthy();
    fireEvent.click(first);
    expect(first.getAttribute("aria-pressed")).toBe("true");
    expect(usePanesStore.getState().activePaneId).toBe("p2");
    act(() => usePanesStore.getState().removePane("second-ssh"));
    await waitFor(() => expect(useChatViewStore.getState().sshPaneIds).toEqual(["first-ssh", "third-ssh"]));
    expect(screen.queryByTestId("terminal-second-ssh")).toBeNull();
    expect(screen.getByTestId("terminal-third-ssh")).toBeTruthy();
    expect(screen.getByRole("main", { name: "Conversa com Agente atual" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar Terminais SSH" }));
    expect(screen.queryByTestId("terminal-first-ssh")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Terminal SSH" }));
    expect(screen.getByTestId("terminal-first-ssh")).toBeTruthy();
    expect(screen.getByTestId("terminal-third-ssh")).toBeTruthy();
  });

  it("em Configurações a navegação da página ocupa o lugar da barra lateral", async () => {
    const { container } = render(<ShellV2 appVersion={null} />);
    act(() => {
      nav().goHome();
      navigate("/settings");
    });
    const frame = container.querySelector(".app-frame") as HTMLElement;
    expect(frame.className).toContain("app-frame-sidebar-closed");
    expect(await screen.findByTestId("settings")).toBeTruthy();
  });

  it("escolhe a conversa pelo pane ativo, depois pelo projeto, depois o primeiro", () => {
    const panes = [
      { id: "a", workspacePath: "D:/x" },
      { id: "b", workspacePath: "D:/y" },
    ];
    expect(chatPaneFor(panes, "b", null)?.id).toBe("b");
    expect(chatPaneFor(panes, null, "D:/y")?.id).toBe("b");
    expect(chatPaneFor(panes, "zz", null)?.id).toBe("a");
    expect(chatPaneFor([], null, null)).toBeNull();
  });
});
