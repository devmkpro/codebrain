import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRouter, RouterProvider } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useChatViewStore } from "../chat/chat-view-store";
import { openWorkspacePanel } from "../chat/ChatView";
import { navigateToPane } from "./shell-navigation";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));

beforeEach(() => {
  __resetRouter();
  useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true, history: [] } as any);
  usePanesStore.setState({
    panes: [
      { id: "a1", agent: "claude", label: "Revisor", cwd: "D:/repo", workspacePath: "D:/repo" },
      { id: "a2", agent: "codex", label: "Backend", cwd: "D:/repo", workspacePath: "D:/repo" },
    ],
    activePaneId: "a1",
    layouts: {},
  } as any);
  useChatViewStore.setState({ sidePanel: null, sshPaneId: null, sshPaneIds: [], maximized: false });
});
afterEach(cleanup);

describe("abrir um agente nunca abre o terminal", () => {
  it("navigateToPane (sidebar, openAgent, instalação de time, Tarefas) não abre o painel do terminal", () => {
    navigateToPane("a2");
    expect(useChatViewStore.getState().sidePanel).toBeNull();
    expect((usePanesStore.getState() as any).activePaneId).toBe("a2");
    expect((useNavStore.getState() as any).onHome).toBe(false);
  });

  it("com o Terminal de um agente aberto, abrir outro agente fecha o terminal e mostra a conversa", () => {
    act(() => useChatViewStore.getState().openSshTerminal("ssh"));
    expect(useChatViewStore.getState().sidePanel).toBe("ssh");
    render(<RouterProvider><WorkspaceSidebar appVersion={null} /></RouterProvider>);
    fireEvent.click(screen.getByRole("button", { name: /^Backend\./ }));
    expect(useChatViewStore.getState().sidePanel).toBeNull();
    expect((usePanesStore.getState() as any).activePaneId).toBe("a2");
  });

  it("os Arquivos também fecham; outros painéis (configurações, navegador) ficam", () => {
    act(() => openWorkspacePanel("a1", "files"));
    navigateToPane("a2");
    expect(useChatViewStore.getState().sidePanel).toBeNull();
    act(() => useChatViewStore.getState().setSidePanel("agent"));
    navigateToPane("a1");
    expect(useChatViewStore.getState().sidePanel).toBe("agent");
  });

});
