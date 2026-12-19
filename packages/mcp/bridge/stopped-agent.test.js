import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createPaneHandlers } from "./pane-handlers.js";

function setup(wakeAgent) {
  const open = new Set(["de"]);
  const deliverToAgent = vi.fn(async () => "now");
  const pty = Object.assign(new EventEmitter(), {
    hasPane: (id) => open.has(id), list: () => [...open].map((paneId) => ({ paneId, agent: "claude", cwd: "/p" })),
    read: () => [], write: vi.fn(), writeSilent: vi.fn(),
  });
  const api = createPaneHandlers(pty, {
    deliverToAgent, paneConfigs: new Map(), paneMemoryState: new Map(),
    stoppedAgents: () => [{ paneId: "parado", label: "Lia", agent: "claude", cwd: "/p", status: "stopped" }, { paneId: "outro", label: "X", agent: "claude", cwd: "/q", status: "stopped" }],
    wakeAgent: wakeAgent && vi.fn(async (id) => wakeAgent(id, open)),
  });
  return { api, deliverToAgent };
}

describe("mensagem para agente parado", () => {
  it("pane_write e pane_send_message abrem o agente e entregam no pane aberto", async () => {
    const { api, deliverToAgent } = setup((id, open) => { open.add("novo"); return { ok: true, paneId: "novo" }; });
    await expect(api.writePane("agente-id", "oi", true)).resolves.toMatchObject({ ok: true });
    await expect(api.messagePane("agente-id", "oi", true)).resolves.toMatchObject({ ok: true });
    expect(deliverToAgent.mock.calls.map(([paneId]) => paneId)).toEqual(["novo", "novo"]);
  });

  it("devolve o motivo quando o agente não abre, e o erro de sempre sem o app", async () => {
    const { api, deliverToAgent } = setup(() => ({ ok: false, error: "sem login" }));
    await expect(api.writePane("parado", "oi", true)).resolves.toEqual({ ok: false, error: "sem login" });
    await expect(setup().api.writePane("parado", "oi", true)).resolves.toEqual({ ok: false, error: "pane not found" });
    expect(deliverToAgent).not.toHaveBeenCalled();
  });

  it("team_activity mostra os parados do mesmo projeto", () => {
    expect(setup().api.teamActivity({ workspace: "/p" })).toContainEqual({ paneId: "parado", name: "Lia", agent: "claude", status: "stopped" });
    expect(setup().api.teamActivity({ workspace: "/p" }).map((item) => item.paneId)).not.toContain("outro");
  });
});
