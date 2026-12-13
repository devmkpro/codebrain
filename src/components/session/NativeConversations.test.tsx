import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePanesStore } from "../../stores/panes-store";
import { NativeConversations } from "./NativeConversations";
const id = "private-session-123";
const pane = { id: "old", agent: "codex", cwd: "D:/demo", session: { id, provider: "codex", confidence: "high" } };
const spawn = vi.fn(async () => ({ ok: true, paneId: "new-pane" }));
beforeEach(() => {
  spawn.mockClear();
  (window as any).codeBrainApp = { session: { loadAll: async () => [{ savedAt: 1700000000000, panes: [pane] }], resumeHarnesses: async () => [] }, pty: { spawn } };
  usePanesStore.setState({ panes: [], activePaneId: null } as any);
});
afterEach(() => { cleanup(); delete (window as any).codeBrainApp; });
describe("conversas anteriores", () => {
  it("não mostra conversas de outro projeto após falha e limpa o erro na próxima consulta", async () => {
    const loadAll = vi.fn().mockResolvedValueOnce([{ savedAt: 1700000000000, panes: [pane] }]).mockRejectedValueOnce(new Error("falha")).mockResolvedValueOnce([]);
    (window as any).codeBrainApp.session.loadAll = loadAll;
    const view = render(<NativeConversations workspacePath="D:/demo" addPane={vi.fn()} onResumed={vi.fn()} />);
    await screen.findByRole("button", { name: /codex/i });
    view.rerender(<NativeConversations workspacePath="D:/outro" addPane={vi.fn()} onResumed={vi.fn()} />);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: /codex/i })).toBeNull();
    expect(screen.queryByText(/nenhuma conversa/i)).toBeNull();
    view.rerender(<NativeConversations workspacePath="D:/terceiro" addPane={vi.fn()} onResumed={vi.fn()} />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() => expect(loadAll).toHaveBeenCalledTimes(3));
  });
  it("retoma uma conversa e entrega o pane para navegacao, sem mostrar o identificador", async () => {
    const onResumed = vi.fn(); const addPane = vi.fn();
    render(<NativeConversations workspacePath="D:/demo" addPane={addPane} onResumed={onResumed} />);
    fireEvent.click(await screen.findByRole("button", { name: /codex/i }));
    await waitFor(() => expect(onResumed).toHaveBeenCalledWith("new-pane"));
    expect(addPane).toHaveBeenCalledOnce();
    expect(screen.queryByText(id)).toBeNull();
  });
  it("focaliza uma sessao ja aberta sem criar outra", async () => {
    usePanesStore.setState({ panes: [{ ...pane, id: "live", status: "running" }], activePaneId: null } as any);
    const onResumed = vi.fn();
    render(<NativeConversations workspacePath="D:/demo" addPane={vi.fn()} onResumed={onResumed} />);
    fireEvent.click(await screen.findByRole("button", { name: /codex/i }));
    expect(onResumed).toHaveBeenCalledWith("live");
    expect((usePanesStore.getState() as any).activePaneId).toBe("live");
    expect(spawn).not.toHaveBeenCalled();
  });
});
