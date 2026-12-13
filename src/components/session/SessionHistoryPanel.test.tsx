import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNavStore } from "../../stores/nav-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import { useSessionHistoryStore } from "../../stores/session-history-store";
import { SessionHistoryPanel } from "./SessionHistoryPanel";
vi.mock("./NativeConversations", () => ({ NativeConversations: ({ workspacePath }: { workspacePath: string }) => <div>Projeto: {workspacePath}</div> }));
vi.mock("./ImportedHistory", () => ({ ImportedHistory: () => <div>Conversas importadas</div> }));
afterEach(cleanup);
beforeEach(() => {
  useNavStore.setState({ tabs: [], activeTabIndex: 0 } as any);
  useWorkspaceStore.setState({ path: null } as any);
  useSessionHistoryStore.setState({ visible: true, sessions: [], loading: false });
});
describe("conversas anteriores", () => {
  it("solicita um projeto quando não há projeto ativo", () => {
    render(<SessionHistoryPanel />);
    expect(screen.getByText("Abra um projeto para ver suas conversas anteriores.")).toBeTruthy();
    expect(screen.getByText("Conversas importadas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar conversas anteriores" }));
    expect(useSessionHistoryStore.getState().visible).toBe(false);
  });
  it("mostra as conversas do projeto ativo e não expõe a saída crua", () => {
    useNavStore.setState({ tabs: [{ workspacePath: "D:/teste" }], activeTabIndex: 0 } as any);
    useSessionHistoryStore.setState({ sessions: [{ id: "old", savedAt: 1, workspacePath: "", panes: [], output_preview: "session_started" }] });
    render(<SessionHistoryPanel />);
    expect(screen.getByText("Projeto: D:/teste")).toBeTruthy();
    expect(screen.queryByText("session_started")).toBeNull();
    expect(screen.getByRole("button", { name: "Excluir sessão" })).toBeTruthy();
  });
});
