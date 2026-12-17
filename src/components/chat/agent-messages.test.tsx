import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatAgentState, ChatMessage } from "../../types/chat";
import { RouterProvider, __resetRouter } from "../../lib/router";
import { AgentMessageMarker, type AgentLookup } from "./AgentMessageMarker";
import { __resetChatBridge, chatDrafts } from "./chat-data";
import { ChatView } from "./ChatView";
import { counterparts, timelineRows } from "./timeline-rows";

vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));
vi.mock("../../squads/ui/SquadGallery", () => ({ SquadGallery: () => null }));

const message = (id: string, patch: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id, paneId: "p1", role: "user", text: `texto ${id}`, createdAt: 1_000, source: "mailbox", ...patch }) as ChatMessage;
const from = (id: string, paneId: string) => message(id, { role: "peer", authorPaneId: paneId, authorName: paneId.toUpperCase() });
const to = (id: string, paneId: string) => message(id, { role: "peer", direction: "outgoing", toPaneId: paneId, toName: paneId.toUpperCase() });

const opened = vi.fn();
const lookup: AgentLookup = {
  nameFor: (_id, fallback) => fallback ?? "Agente",
  avatarOf: (paneId) => ({ seed: paneId ?? "x", color: null }),
  openAgent: (paneId) => (paneId === "fechado" ? undefined : () => opened(paneId)),
};

beforeEach(() => {
  __resetRouter();
  __resetChatBridge();
  opened.mockClear();
});
afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

describe("timelineRows", () => {
  const ids = (messages: ChatMessage[]) => timelineRows(messages).map((row) => (row.kind === "peers" ? row.messages.map((item) => item.id) : row.id));

  it("junta três ou mais mensagens seguidas entre agentes", () => {
    expect(ids([message("u"), from("a", "qa"), to("b", "dev"), from("d", "dev"), message("r", { role: "agent" }), from("c", "qa")])).toEqual(["u", ["a", "b", "d"], "r", ["c"]]);
  });

  it("agrupa duas mensagens consecutivas e mantém uma isolada", () => {
    expect(ids([from("a", "qa"), to("b", "dev"), message("r", { role: "agent" }), from("c", "qa")])).toEqual([["a", "b"], "r", ["c"]]);
  });

  it("conta cada agente uma vez, quem mandou e quem recebeu", () => {
    expect(counterparts([from("a", "qa"), to("b", "qa"), to("c", "dev")]).map((item) => item.paneId)).toEqual(["qa", "dev"]);
  });
});

describe("AgentMessageMarker", () => {
  it("mostra duas mensagens com o mesmo agente e permite consultar a troca", () => {
    render(<AgentMessageMarker messages={[to("a", "qa"), from("b", "qa")]} lookup={lookup} />);
    expect(screen.getByText("2 mensagens com")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar 2 mensagens com QA" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar a mensagem de QA" }));
    expect(screen.getByText("texto b")).toBeTruthy();
  });
  it("resume o grupo em uma linha e abre a lista no clique", () => {
    render(<AgentMessageMarker messages={[from("a", "qa"), to("b", "dev"), from("c", "qa")]} lookup={lookup} />);
    expect(screen.getByText("3 mensagens com")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar 3 mensagens com 2 agentes" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Mensagem enviada a")).toBeTruthy();
  });

  it("o aviso diz o que foi: atualização, pergunta, tarefa ou resultado", () => {
    const label = (item: ChatMessage) => {
      const { container, unmount } = render(<AgentMessageMarker messages={[item]} lookup={lookup} />);
      const text = container.querySelector(".chat-action-marker-label")?.textContent;
      unmount();
      return text;
    };
    expect(label({ ...from("a", "qa"), peerType: "update" })).toBe("Atualização de");
    expect(label({ ...from("a", "qa"), peerType: "result" })).toBe("Resultado de");
    expect(label({ ...to("b", "dev"), peerType: "update" })).toBe("Mensagem enviada a");
    expect(label({ ...to("b", "dev"), peerType: "task" })).toBe("Tarefa enviada a");
  });

  it("mensagem única: abre a conversa do agente e expande o texto", () => {
    render(<AgentMessageMarker messages={[from("a", "qa")]} lookup={lookup} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir conversa com QA" }));
    expect(opened).toHaveBeenCalledWith("qa");
    expect(screen.queryByText("texto a")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar a mensagem de QA" }));
    expect(screen.getByText("texto a")).toBeTruthy();
  });

  it("agente fechado não vira link", () => {
    render(<AgentMessageMarker messages={[from("a", "fechado")]} lookup={lookup} />);
    expect(screen.queryByRole("button", { name: /Abrir conversa/ })).toBeNull();
  });
});

describe("troca de agente", () => {
  const panes = ["p1", "p2"].map((id) => ({ id, agent: "claude", label: id, cwd: "D:/repo", workspacePath: "D:/repo" }));
  const view = (index: number) => {
    const state = { paneId: panes[index].id, agent: "claude", status: "idle", queued: [], awaiting: [], transcript: "native", capabilities: { queue: true } } as unknown as ChatAgentState;
    return (
      <RouterProvider>
        <ChatView key={panes[index].id} pane={panes[index]} state={state} panes={panes} />
      </RouterProvider>
    );
  };

  function bridge() {
    const history = vi.fn(async ({ paneId }: { paneId: string; limit?: number }) => ({ ok: true, messages: [message(`h-${paneId}`, { paneId })], transcript: "native" }));
    (window as any).codeBrainApp = { chat: { history, states: async () => [], onUpdated: () => () => {}, onState: () => () => {}, loginStatus: async () => [], onLoginStatus: () => () => {} } };
    return history;
  }

  it("resume a tarefa, identifica o remetente e preserva o relatório completo sem repetir o resultado enviado", async () => {
    const history = bridge();
    const reply = "A análise terminou sem alterações.";
    history.mockResolvedValue({
      transcript: "native",
      ok: true,
      messages: [
        message("task", { role: "peer", peerType: "task", authorPaneId: "closed", authorName: "Theo · Conectores", text: "Confira o contrato.\n\nCompare também os escopos." }),
        message("final", { role: "agent", source: "native", text: reply }),
        message("out", { role: "peer", direction: "outgoing", toPaneId: "closed", toName: "Theo · Conectores", peerType: "result", text: reply }),
      ],
    });
    render(view(0));
    expect(await screen.findByRole("group", { name: "Tarefa de Theo · Conectores" })).toBeTruthy();
    expect(screen.getAllByText(reply)).toHaveLength(1);
    expect(screen.queryByText("Compare também os escopos.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confira o contrato." }));
    expect(screen.getByText("Compare também os escopos.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ocultar a mensagem de Theo · Conectores" }));
    expect(screen.queryByText("Compare também os escopos.")).toBeNull();
  });

  it("preserva respostas iguais em turnos diferentes e não usa o ID como nome", async () => {
    const history = bridge();
    history.mockResolvedValue({
      transcript: "native",
      ok: true,
      messages: [
        message("first", { role: "agent", source: "terminal", text: "Pronto." }),
        message("second", { role: "peer", peerType: "task", authorPaneId: "closed", authorName: "closed", text: "Confira outra vez." }),
        message("last", { role: "agent", source: "native", text: "Pronto." }),
      ],
    });
    render(view(0));
    expect(await screen.findByRole("group", { name: "Tarefa de Agente" })).toBeTruthy();
    expect(screen.getAllByText("Pronto.")).toHaveLength(2);
  });

  it("voltar ao agente mostra a conversa na hora, sem esperar a leitura", async () => {
    const history = bridge();
    const { rerender } = render(view(0));
    await waitFor(() => expect(screen.getByText("texto h-p1")).toBeTruthy());
    rerender(view(1));
    await waitFor(() => expect(screen.getByText("texto h-p2")).toBeTruthy());
    history.mockImplementation(() => new Promise(() => {}));
    rerender(view(0));
    expect(screen.getByText("texto h-p1")).toBeTruthy();
    expect(screen.queryByText("texto h-p2")).toBeNull();
  });

  it("guarda o rascunho de cada agente", async () => {
    bridge();
    chatDrafts.set("p1", "meio escrito");
    const { container, rerender } = render(view(0));
    await act(async () => {});
    expect(container.textContent! + (container.querySelector("textarea")?.value ?? "")).toContain("meio escrito");
    rerender(view(1));
    await act(async () => {});
    expect(container.textContent! + (container.querySelector("textarea")?.value ?? "")).not.toContain("meio escrito");
    expect(chatDrafts.get("p1")).toBe("meio escrito");
  });
});

describe("pensamentos seguidos", () => {
  const msg = (id: string, extra: Partial<ChatMessage> = {}) => ({ id, role: "agent", text: id, createdAt: 1, ...extra }) as ChatMessage;
  it("viram um item só, e o texto entre eles separa os grupos", () => {
    const rows = timelineRows([msg("a", { thinking: true }), msg("b", { thinking: true }), msg("c"), msg("d", { thinking: true })]);
    expect(rows.map((row) => row.kind === "message" ? row.id : `${row.kind}:${row.messages.length}`)).toEqual(["thoughts:2", "c", "thoughts:1"]);
  });
});
