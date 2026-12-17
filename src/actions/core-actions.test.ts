import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openAgent = vi.hoisted(() => vi.fn(async () => ({ ok: true, paneId: "next" })));
vi.mock("../components/agents/agent-launch", () => ({ openAgent }));

import { __resetActions, runAction } from "../lib/actions";
import { useAgentsUi } from "../components/agents/use-agents";
import { useAgentsStore } from "../stores/agents-store";
import { usePanesStore } from "../stores/panes-store";
import { registerCoreActions } from "./core-actions";

describe("Ctrl+T (pane.new)", () => {
  beforeEach(() => {
    __resetActions();
    registerCoreActions();
    openAgent.mockClear();
    useAgentsUi.setState({ newAgentOpen: false });
  });
  afterEach(() => usePanesStore.setState({ activePaneId: null } as never));

  it("abre uma conversa nova com o agente da tela", async () => {
    const agent = { id: "davi", name: "Davi", paneIds: ["p1"] };
    useAgentsStore.setState({ agents: [agent] } as never);
    usePanesStore.setState({ activePaneId: "p1" } as never);
    await runAction("pane.new");
    expect(openAgent).toHaveBeenCalledWith(agent, { newTopic: true });
    expect(useAgentsUi.getState().newAgentOpen).toBe(false);
  });

  it("sem agente na tela, abre a criação de agente", async () => {
    useAgentsStore.setState({ agents: [] } as never);
    await runAction("pane.new");
    expect(openAgent).not.toHaveBeenCalled();
    expect(useAgentsUi.getState().newAgentOpen).toBe(true);
  });
});
