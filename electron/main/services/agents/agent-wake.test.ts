import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ ipcMain: { on: vi.fn() } }));
import type { Agent } from "../../../../src/types/agents";
import { AgentWaker, stoppedAgents } from "./agent-wake";

const agent = (id: string, extra: Partial<Agent> = {}) => ({ id, name: id, cli: "claude", workspacePath: "C:\\p", paneIds: [], conversations: [], ...extra }) as unknown as Agent;
const talk = (paneId: string) => ({ paneId, workspacePath: "C:\\p", createdAt: 1 });

describe("agente parado", () => {
  it("lista só os parados que podem abrir, com o id que recebe mensagens", () => {
    const agents = [agent("a", { conversations: [talk("pa")] }), agent("b"), agent("c", { paneIds: ["pc"] }), agent("d", { cli: "shell" }), agent("e", { workspacePath: null })];
    expect(stoppedAgents(agents, (id) => id === "pc").map((item) => item.paneId)).toEqual(["pa", "b"]);
  });

  it("abre uma vez só para pedidos simultâneos e devolve o pane aberto", async () => {
    const open = new Set<string>();
    const send = vi.fn();
    const waker = new AgentWaker({ list: () => [agent("a", { conversations: [talk("pa")] })] }, (id) => open.has(id), send);
    const both = [waker.wake("pa"), waker.wake("a")];
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toMatchObject({ agentId: "a", paneId: "pa" });
    open.add("pa");
    waker.answer(send.mock.calls[0][1].requestId, { ok: true, paneId: "pa" });
    expect(await Promise.all(both)).toEqual([{ ok: true, paneId: "pa" }, { ok: true, paneId: "pa" }]);
  });

  it("recusa id desconhecido, falha ao abrir e falta de resposta", async () => {
    const send = vi.fn();
    const waker = new AgentWaker({ list: () => [agent("a")] }, () => false, send, 20);
    expect(await waker.wake("x")).toMatchObject({ ok: false, error: "pane not found" });
    expect(send).not.toHaveBeenCalled();
    const failed = waker.wake("a");
    waker.answer(send.mock.calls[0][1].requestId, { ok: false, error: "sem login" });
    expect(await failed).toEqual({ ok: false, error: "sem login" });
    expect((await waker.wake("a")).ok).toBe(false);
  });
});
