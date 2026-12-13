import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRouter, RouterProvider } from "../../lib/router";
import { toLocation } from "../../lib/router-core";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useChatViewStore } from "../chat/chat-view-store";
import { chatPaneFor } from "./ShellV2";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

/* Bug do usuário (13/12): "clicar em cima do agente não está indo para a
   conversa". O clique na linha precisa deixar a conversa daquele agente no
   centro, vindo de qualquer página, e marcar a linha como ativa. */

vi.mock("./McpRouteStatus", () => ({ McpRouteStatus: () => null }));
vi.mock("../ui/MissionsMenu", () => ({ MissionsMenu: () => null }));
vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));

beforeEach(() => {
  __resetRouter(toLocation("/settings"));
  useNavStore.setState({ tabs: [], activeTabIndex: 0, onHome: true, history: [] } as any);
  usePanesStore.setState({
    panes: [
      { id: "a1", agent: "claude", label: "Revisor", cwd: "D:/repo", workspacePath: "D:/repo" },
      { id: "a2", agent: "codex", label: "Backend", cwd: "D:/outro", workspacePath: "D:/outro" },
    ],
    activePaneId: "a1",
    layouts: {},
  } as any);
  useChatViewStore.setState({ sidePanel: null, maximized: false });
});
afterEach(cleanup);

describe("clique no agente da sidebar", () => {
  it("sai da página e mostra a conversa do agente clicado no centro, com a linha ativa", () => {
    render(<RouterProvider><WorkspaceSidebar appVersion={null} /></RouterProvider>);
    const row = screen.getByRole("button", { name: /^Backend\./ });
    fireEvent.click(row);

    const nav = useNavStore.getState() as any;
    const panes = usePanesStore.getState() as any;
    expect(nav.onHome).toBe(false);
    expect(panes.activePaneId).toBe("a2");
    const workspace = nav.tabs[nav.activeTabIndex]?.workspacePath ?? null;
    expect(chatPaneFor(panes.panes, panes.activePaneId, workspace)?.id).toBe("a2");
    // A seção ativa sobe para o topo e remonta a linha: consulte de novo.
    expect(screen.getByRole("button", { name: /^Backend\./ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^Revisor\./ }).getAttribute("aria-pressed")).toBe("false");
  });
});
