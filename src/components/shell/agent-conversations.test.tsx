import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRouter, RouterProvider } from "../../lib/router";
import { toLocation } from "../../lib/router-core";
import { useAgentsStore } from "../../stores/agents-store";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useTeamsStore } from "../../stores/teams-store";
import type { Agent } from "../../types/agents";
import { useAgentsUi } from "../agents/use-agents";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

vi.mock("./McpRouteStatus", () => ({ McpRouteStatus: () => null }));
vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));
const openAgent = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("../agents/agent-launch", async (original) => ({ ...(await original<object>()), openAgent }));

const agent = {
  id: "agt", name: "Davi", title: "", description: "", cli: "claude", workspacePath: "D:/repo", paneIds: ["c1", "c2"], avatar: { style: "plush", seed: "davi", color: null },
  conversations: [
    { paneId: "c2", createdAt: 2000, workspacePath: "D:/repo", title: "Corrigir o login" },
    { paneId: "c1", createdAt: 1000, workspacePath: "D:/repo", title: "Refazer o painel" },
  ],
} as unknown as Agent;
const kill = vi.fn();
const removeConversation = vi.fn(async ({ paneId }: { paneId: string }) => ({ ok: true, agent: { ...agent, paneIds: ["c1"], conversations: agent.conversations!.filter((item) => item.paneId !== paneId), removedConversations: [] } }));

beforeEach(() => {
  __resetRouter(toLocation("/workspace"));
  (window as any).codeBrainApp = { pty: { kill }, agents: { list: vi.fn(async () => [agent]), onChanged: () => () => {}, removeConversation, renameConversation: vi.fn(async () => ({ ok: true, agent })) } };
  useAgentsStore.setState({ agents: [agent], loaded: true });
  useTeamsStore.setState({ loaded: true, layout: null } as any);
  useNavStore.setState({ tabs: [{ id: "t", workspacePath: "D:/repo" }], activeTabIndex: 0, onHome: false, history: [] } as any);
  usePanesStore.setState({ panes: [
    { id: "c1", agentId: "agt", agent: "claude", label: "Davi", cwd: "D:/repo", workspacePath: "D:/repo" },
    { id: "c2", agentId: "agt", agent: "claude", label: "Davi", cwd: "D:/repo", workspacePath: "D:/repo" },
  ], activePaneId: "c2", layouts: {} } as any);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); delete (window as any).codeBrainApp; useAgentsUi.setState({ pendingConversation: null }); });

describe("conversas do agente na barra lateral", () => {
  it("mostra o agente uma vez, com as conversas dele embaixo, e troca no clique", async () => {
    render(<RouterProvider><WorkspaceSidebar appVersion={null} /></RouterProvider>);
    expect(screen.getAllByRole("button", { name: /^Davi\./ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Corrigir o login\./ }).getAttribute("aria-current")).toBe("true");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Refazer o painel\./ })); });
    expect(openAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "agt" }), { paneId: "c1", showWhileOpening: true });
    fireEvent.click(screen.getByRole("button", { name: "Esconder as conversas de Davi" }));
    expect(screen.queryByRole("button", { name: /^Refazer o painel\./ })).toBeNull();
  });

  it("apaga a conversa aberta, fecha a sessão, vai para a outra e oferece desfazer", async () => {
    render(<RouterProvider><WorkspaceSidebar appVersion={null} /></RouterProvider>);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Apagar Corrigir o login" })); });
    expect(removeConversation).toHaveBeenCalledWith({ agentId: "agt", paneId: "c2" });
    expect(kill).toHaveBeenCalledWith("c2");
    expect((usePanesStore.getState() as any).panes.map((pane: { id: string }) => pane.id)).toEqual(["c1"]);
    await waitFor(() => expect(openAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "agt" }), { paneId: "c1", showWhileOpening: true }));
    expect(useAgentsUi.getState().pendingConversation).toMatchObject({ paneId: "c2", title: "Corrigir o login" });
  });
});
