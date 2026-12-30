import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatAgentState, ChatMessage } from "../../types/chat";
import { RouterProvider, __resetRouter } from "../../lib/router";
import { useAgentsStore } from "../../stores/agents-store";
import { usePanesStore } from "../../stores/panes-store";
import { useProvidersStore } from "../../stores/providers-store";
import { resetCliLoginCache } from "../cli-login/use-cli-login";
import type { Agent } from "../../types/agents";
import { useChatViewStore } from "./chat-view-store";
import { __resetChatBridge, agentStatus, chatDrafts, fromLegacyMessage, shortTime, useChatHistory, useChatStatesStore } from "./chat-data";
import { AwaitingReplies, ChatView, cliProductName, withAttachments } from "./ChatView";
import { normalizeAddress } from "./AgentBrowserPanel";
import { parseBlocks, MarkdownText } from "./MarkdownText";

vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));
vi.mock("../../lib/voice-wav", () => ({ voiceWav: async () => new ArrayBuffer(48) }));
vi.mock("../../squads/ui/SquadGallery", () => ({ SquadGallery: () => <div data-testid="squads" /> }));
const saveQuickAgent = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const openAgent = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("../agents/agent-launch", () => ({ saveQuickAgent, openAgent }));

const pane = { id: "p1", agent: "claude", label: "Orquestrador", model: "claude-opus-4-5", cwd: "D:/repo", workspacePath: "D:/repo" };
const CAPS = { parallelTurns: false, queue: true, images: true, interrupt: true, resume: true, mcp: true, folderRestriction: true, nativeTranscript: true, modelSwitch: false };

function state(patch: Partial<ChatAgentState> = {}): ChatAgentState {
  return { paneId: "p1", agent: "claude", status: "idle", queued: [], awaiting: [], transcript: "native", capabilities: CAPS, ...patch } as ChatAgentState;
}

function installBridge(messages: ChatMessage[]) {
  const send = vi.fn(async ({ text }: { text: string }) => ({
    ok: true,
    queued: false,
    message: { id: "u2", paneId: "p1", role: "user", text, createdAt: Date.now(), source: "native", status: "sent" } as ChatMessage,
  }));
  const interrupt = vi.fn(async () => ({ ok: true }));
  (window as any).codeBrainApp = {
    chat: {
      history: vi.fn(async () => ({ ok: true, messages, transcript: "native" })),
      send,
      interrupt,
      cancelQueued: vi.fn(async () => ({ ok: true })),
      state: vi.fn(),
      states: vi.fn(async () => []),
      onUpdated: vi.fn(() => () => {}),
      onState: vi.fn(() => () => {}),
      loginStatus: vi.fn(async () => []),
      onLoginStatus: vi.fn(() => () => {}),
      loginAction: vi.fn(async () => ({ ok: true })),
      promptAction: vi.fn(async () => ({ ok: true })),
    },
  };
  return { send, interrupt };
}

beforeEach(() => {
  __resetRouter();
  __resetChatBridge();
  resetCliLoginCache();
  useChatViewStore.setState({ sidePanel: null, maximized: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as any).codeBrainApp;
});

describe("MarkdownText", () => {
  it("separa título, lista, código e parágrafo", () => {
    const blocks = parseBlocks("# Plano\n\n- um\n- dois\n\n```ts\nconst a = 1;\n```\nfim");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "list", "code", "paragraph"]);
  });

  it("renderiza negrito, código e links http sem HTML cru", () => {
    render(<MarkdownText text={'**feito** em `src/a.ts`, veja https://exemplo.com <img src=x onerror="alert(1)">'} />);
    expect(screen.getByText("feito").tagName).toBe("STRONG");
    expect(screen.getByText("src/a.ts").tagName).toBe("CODE");
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://exemplo.com");
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("chat-data", () => {
  it("refreshes only the live reply during streaming and loads durable history on completion", async () => {
    installBridge([]);
    const bridge = (window as any).codeBrainApp.chat;
    const sent: ChatMessage = { id: "u", paneId: "p1", role: "user", text: "Pergunta", createdAt: 1, source: "mailbox" };
    const live: ChatMessage = { id: "live:r", paneId: "p1", role: "agent", text: "Resposta", createdAt: 2, source: "native", streaming: true };
    let durable: ChatMessage[] = [sent];
    let notify: ((paneId: string, liveOnly?: boolean) => void) | undefined;
    bridge.onUpdated.mockImplementation((callback: typeof notify) => { notify = callback; return () => {}; });
    bridge.history.mockImplementation(async ({ liveOnly }: { liveOnly?: boolean }) =>
      liveOnly ? { ok: true, liveOnly, messages: [live] } : { ok: true, messages: durable, transcript: "native" });
    const { result } = renderHook(() => useChatHistory("p1"));
    await waitFor(() => expect(result.current.messages).toEqual([sent]));
    await act(async () => { notify?.("p2", true); });
    expect(bridge.history).toHaveBeenCalledTimes(1);
    await act(async () => { notify?.("p1", true); });
    expect(result.current.messages).toEqual([sent, live]);
    expect(bridge.history).toHaveBeenLastCalledWith({ paneId: "p1", liveOnly: true });
    durable = [sent, { ...live, id: "persisted:r", streaming: false }];
    await act(async () => { notify?.("p1"); });
    expect(result.current.messages).toEqual(durable);
    expect(bridge.history).toHaveBeenCalledTimes(3);
  });

  it("evento de sessão vira linha curta e nunca mostra o nome cru nem o id", () => {
    const event = fromLegacyMessage("hihX16Qu", { id: 1, type: "session_started", from_pane: "hihX16Qu", content: "Sessão iniciada · claude", created_at: 10 }, "Claude Code");
    expect(event).toMatchObject({ role: "system", text: "Claude Code iniciado" });
    expect(fromLegacyMessage("p", { id: 2, type: "heartbeat", from_pane: "p", content: "x", created_at: 10 })).toBeNull();
    expect(fromLegacyMessage("p", { id: 3, type: "message", from_pane: "operator", content: "oi", created_at: 10 })).toMatchObject({ role: "user", text: "oi" });
    expect(fromLegacyMessage("p", { id: 4, type: "message", from_pane: "q", content: "pronto", created_at: 10 })).toMatchObject({ role: "peer", authorPaneId: "q" });
  });

  it("hora curta e nome do produto", () => {
    const now = new Date(2026, 11, 12, 23, 55).getTime();
    expect(shortTime(now - 10_000, now)).toBe("agora");
    expect(shortTime(new Date(2026, 11, 12, 9, 5).getTime(), now)).toBe("09:05");
    expect(shortTime(undefined, now)).toBe("");
    expect(cliProductName("claude")).toBe("Claude Code");
  });

  it("um estado só: login e escolha do CLI são 'esperando', mesmo com o terminal ocupado", () => {
    const busyPane = { status: "running", live: "thinking" } as any;
    expect(agentStatus(busyPane, state({ status: "working" }))).toBe("working");
    expect(agentStatus(busyPane, state({ status: "working", cliPrompt: { paneId: "p1", agent: "claude", kind: "theme", detectedAt: 1, prompt: "" } as any }))).toBe("waiting");
    expect(agentStatus(busyPane, state({ status: "waiting", login: { paneId: "p1", agent: "claude", reason: "select-method", detectedAt: 1 } as any }))).toBe("login");
    expect(agentStatus({ status: "exited", exitCode: 1 } as any, state({ status: "exited" }))).toBe("failed");
    expect(agentStatus({ status: "idle" } as any)).toBe("idle");
  });

  it("anexos viram caminhos que o CLI lê e endereços são normalizados", () => {
    expect(withAttachments("veja", [{ name: "a.png", path: "D:/x/a.png" }])).toBe("veja\n\n@D:/x/a.png");
    expect(withAttachments("", [{ name: "a", path: "/a" }])).toBe("@/a");
    expect(normalizeAddress("localhost:5173")).toBe("http://localhost:5173");
    expect(normalizeAddress("exemplo.com/a")).toBe("https://exemplo.com/a");
    expect(normalizeAddress("como fazer x")).toContain("google.com/search?q=como%20fazer%20x");
    expect(normalizeAddress("  ")).toBeNull();
  });
});

describe("ChatView", () => {
  it("opens a new conversation or selects an older one for the same agent", async () => {
    const previous = useAgentsStore.getState().agents;
    const agent = {
      id: "agent-saved", name: "QA", paneIds: [pane.id], avatar: { seed: "qa" },
      conversations: [{ paneId: pane.id, createdAt: 2000, workspacePath: pane.cwd }, { paneId: "older", createdAt: 1000, workspacePath: "D:/older-project" }],
    } as Agent;
    useAgentsStore.setState({ agents: [agent] });
    installBridge([{ id: "recent", paneId: pane.id, role: "user", text: "Revisar cadastro\n@D:/arquivo.txt", createdAt: 2100, source: "native" }]);
    chatDrafts.set("older", "Texto privado");
    useChatStatesStore.getState().put(state({ paneId: "older", status: "waiting" }));
    try {
      renderView(state());
      // O topo mostra qual conversa está aberta; a lista troca, renomeia e apaga.
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Conversas do agente: Conversa 2" })));
      const list = screen.getByRole("dialog", { name: "Conversas do agente" });
      expect(within(list).getByRole("button", { name: "Apagar Conversa 1" })).toBeTruthy();
      await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Conversa 1. Esperando você" })));
      expect(openAgent).toHaveBeenLastCalledWith(agent, { paneId: "older", showWhileOpening: true });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Nova conversa com este agente" })));
      expect(openAgent).toHaveBeenLastCalledWith(agent, { newTopic: true });
    } finally {
      cleanup();
      useAgentsStore.setState({ agents: previous });
    }
  });

  it("sends a voice turn and reads its reply without replacing the text draft", async () => {
    const messages: ChatMessage[] = [];
    const { send } = installBridge(messages);
    send.mockImplementationOnce(async ({ text }) => {
      const message: ChatMessage = { id: "voice-user", paneId: pane.id, role: "user", text, createdAt: 10, source: "native", status: "sent" };
      messages.push(message, { id: "voice-reply", paneId: pane.id, role: "agent", text: "Resposta ao áudio.", createdAt: 11, source: "native" });
      return { ok: true, queued: false, message };
    });
    const transcribe = vi.fn(async () => ({ ok: true, text: "Mensagem falada." }));
    Object.assign(window.codeBrainApp, { audio: { transcribe } });
    const stopTrack = vi.fn();
    vi.stubGlobal("navigator", Object.create(navigator, {
      mediaDevices: { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) } },
    }));
    const speak = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak, cancel });
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    vi.stubGlobal("MediaRecorder", class {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["audio"]) });
        this.onstop?.();
      }
    });
    renderView(state());
    const draft = screen.getByRole("textbox", { name: /mensagem/i }) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: "Meu rascunho" } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar conversa por voz" }));
    fireEvent.click(await screen.findByRole("button", { name: "Enviar gravação ao agente" }));
    await waitFor(() => expect(speak).toHaveBeenCalledWith(expect.objectContaining({ text: "Resposta ao áudio." })));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ paneId: pane.id, text: "Mensagem falada." }));
    expect(transcribe).toHaveBeenCalledWith({ bytes: expect.any(ArrayBuffer), mimeType: "audio/wav", preserveLanguage: true });
    expect(draft.value).toBe("Meu rascunho");
    expect(stopTrack).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Encerrar conversa por voz" }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("permite configurar a transcrição no próprio chat", async () => {
    installBridge([]);
    (window as any).codeBrainApp.audio = { getConfig: vi.fn(async () => ({ provider: "local" })), saveConfig: vi.fn() };
    renderView(state());
    fireEvent.click(screen.getByRole("button", { name: "Configurações de voz" }));
    expect(await screen.findByText("Transcrição")).toBeTruthy();
    expect(screen.getByText(/baixa o Whisper no primeiro uso/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar configurações de voz" }));
    expect(screen.queryByText("Transcrição")).toBeNull();
  });
  it("requests the model on the same active conversation without spawning a pane", async () => {
    installBridge([]);
    const originalProviders = useProvidersStore.getState();
    const originalAgentList = useAgentsStore.getState().agents;
    const originalPanes = usePanesStore.getState();
    const agent: Agent = {
      id: "saved-agent", name: "Orquestrador", title: "", description: "", instructions: "",
      avatar: { style: "plush", seed: "test", color: null }, cli: "claude", providerId: "claude-oauth",
      model: "previous-default", backupModels: [], workspacePath: pane.workspacePath, section: null,
      folderAccess: { mode: "workspace", folders: [] }, skills: [], talksTo: [], templateId: null,
      createdAt: 1, updatedAt: 1, status: "ready", paneIds: [pane.id],
    };
    const currentPane = { ...pane, agentId: agent.id, providerId: "claude-oauth" };
    const spawn = vi.fn();
    const customId = "custom-acp:abea07f1-a89e-49a3-a24a-7286296c8e98";
    const listModels = vi.fn(async () => ["kiro-test-model"]).mockResolvedValueOnce([]);
    const requestRuntimeChange = vi.fn(async () => ({ ok: true, pending: false }));
    const update = vi.fn(async ({ patch }) => ({ ok: true, agent: { ...agent, ...patch } }));
    Object.assign(window.codeBrainApp.chat, { requestRuntimeChange, loginStatus: vi.fn(async () => [
      { agent: "claude", state: "signed-in" }, { agent: "codex", state: "signed-in" },
      { agent: "kiro", state: "signed-in" },
      { agent: customId, state: "signed-in" },
    ]) });
    Object.assign(window.codeBrainApp, { pty: { spawn }, agents: { update }, customAcp: {
      list: vi.fn(async () => [{ id: customId, name: "Kiro CLI ACP", kind: "kiro" }]), models: listModels,
    } });
    useProvidersStore.setState({ loaded: true, providers: [
      { id: "claude-oauth", host: "claude", label: "Claude", models: [pane.model, "claude-test"] },
      { id: "codex-oauth", host: "codex", type: "codex", label: "Codex", models: ["gpt-test"] },
      { id: "kiro-cli", host: "kiro", type: "cli", label: "Kiro CLI", models: ["kiro-test"] },
      { id: "antigravity-cli", host: "antigravity", label: "Antigravity CLI", models: ["gemini-test"] },
    ] });
    useAgentsStore.setState({ agents: [agent] });
    usePanesStore.setState({ panes: [currentPane], activePaneId: currentPane.id, layouts: {} });
    try {
      render(<RouterProvider><ChatView pane={currentPane} state={state()} panes={[currentPane]} /></RouterProvider>);
      await waitFor(() => expect(listModels).toHaveBeenCalledExactlyOnceWith(customId, pane.id));
      fireEvent.click(screen.getByRole("button", { name: /Modelo de Orquestrador.*claude-opus-4-5/ }));
      expect(screen.getByText(/Só aparecem provedores conectados/)).toBeTruthy();
      const model = await screen.findByRole("option", { name: "claude-test" });
      expect(screen.getByRole("tab", { name: "Claude" })).toBeTruthy();
      expect(screen.getByRole("tab", { name: "Codex" })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "Kiro CLI" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "Antigravity CLI" })).toBeNull();
      fireEvent.click(model);

      await waitFor(() => expect(update).toHaveBeenCalledWith({ id: agent.id, patch: { cli: "claude", providerId: "claude-oauth", model: "claude-test" } }));
      expect(requestRuntimeChange).toHaveBeenCalledExactlyOnceWith({ paneId: pane.id, agent: "claude", providerId: "claude-oauth", model: "claude-test" });
      const trigger = screen.getByRole("button", { name: /Modelo de Orquestrador.*claude-opus-4-5/ });
      await waitFor(() => expect((trigger as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole("tab", { name: "Kiro CLI ACP" }));
      expect(screen.queryByRole("option", { name: "Modelo padrão" })).toBeNull();
      fireEvent.click(await screen.findByRole("option", { name: "kiro-test-model" }));
      expect(listModels).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(requestRuntimeChange).toHaveBeenLastCalledWith({ paneId: pane.id, agent: customId, providerId: customId, model: "kiro-test-model" }));
      expect(spawn).not.toHaveBeenCalled();
      expect(usePanesStore.getState().activePaneId).toBe(pane.id);
      expect(usePanesStore.getState().panes).toEqual([currentPane]);
    } finally {
      cleanup();
      useProvidersStore.setState(originalProviders);
      useAgentsStore.setState({ agents: originalAgentList });
      usePanesStore.setState(originalPanes);
    }
  });
  const messages: ChatMessage[] = [
    { id: "s1", paneId: "p1", role: "system", text: "Claude Code iniciado", createdAt: Date.now() - 90_000, source: "mailbox", event: { kind: "topic-started", byPaneId: "p9", byName: "Orquestrador" } } as any,
    { id: "u1", paneId: "p1", role: "user", text: "Revise o shell", createdAt: Date.now() - 60_000, source: "native" },
    {
      id: "a1",
      paneId: "p1",
      role: "agent",
      text: "**Pronto.** Ajustei o rodapé.",
      createdAt: Date.now() - 30_000,
      source: "native",
      steps: [{ id: "s1", name: "Edit", summary: "src/shell.tsx", status: "done" }],
    },
  ];

  function renderView(agentState?: ChatAgentState) {
    return render(
      <RouterProvider>
        <ChatView pane={pane} state={agentState} panes={[pane]} />
      </RouterProvider>,
    );
  }

  it("mostra a conversa: balão do usuário à direita, resposta em Markdown, passos recolhidos e o evento traduzido", async () => {
    installBridge(messages);
    const { container } = renderView(state());
    await screen.findByText("Revise o shell");
    const user = container.querySelector('[data-message-id="u1"]') as HTMLElement;
    expect(user.className).toContain("message-entry-user");
    expect(user.querySelector(".ui-bubble")?.getAttribute("data-align")).toBe("end");
    expect(screen.getByText("Pronto.").tagName).toBe("STRONG");
    expect(screen.getByText("Orquestrador iniciou este tópico.")).toBeTruthy();
    const steps = container.querySelector(".agent-steps-header") as HTMLButtonElement;
    expect(steps.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(steps);
    expect(container.querySelector(".agent-steps-panel")?.textContent).toContain("src/shell.tsx");
  });

  it("o cabeçalho usa o ProviderModelPicker em pílula; num agente rápido ele só mostra, com o motivo", async () => {
    installBridge([]);
    const { container } = renderView(state());
    const picker = container.querySelector(".conversation-header-actions .provider-model-trigger") as HTMLButtonElement;
    expect(picker).toBeTruthy();
    expect(picker.getAttribute("aria-label")).toContain("Modelo de Orquestrador");
    expect(picker.disabled).toBe(true);
    expect(picker.getAttribute("title")).toContain("Salve como agente");
  });

  it("o painel de configurações abre pelo botão do painel lateral", async () => {
    installBridge([]);
    renderView(state());
    act(() => useChatViewStore.getState().setSidePanel("agent"));
    expect(screen.getByRole("complementary", { name: "Configurações de Orquestrador" })).toBeTruthy();
  });

  it("envia pelo composer com Enter e limpa o campo", async () => {
    const { send } = installBridge([]);
    renderView(state());
    const box = await screen.findByRole("textbox", { name: "Mensagem para Orquestrador" });
    fireEvent.change(box, { target: { value: "rode os testes" } });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(send).toHaveBeenCalledWith({ paneId: "p1", text: "rode os testes", replyTo: undefined });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
  });

  it("fila com o agente ocupado mostra o aviso do OpenBot e Aguardando respostas", async () => {
    installBridge([]);
    renderView(
      state({
        status: "working",
        queued: [{ id: "q1", paneId: "p1", text: "depois faça o build", createdAt: Date.now() }],
        awaiting: [
          { id: "w1", toPaneId: "p2", toName: "UI Tester", question: "Compare as telas", askedAt: Date.now(), status: "answered", answerPreview: "Reprovei o rodapé" },
          { id: "w2", toPaneId: "p3", toName: "Backend Worker 1", question: "Avatares", askedAt: Date.now(), status: "working" },
        ],
      }),
    );
    expect(await screen.findByText("depois faça o build")).toBeTruthy();
    expect(screen.getByText("Na fila · Orquestrador executa um turno por vez")).toBeTruthy();
    expect(screen.getByText(/Em espera\. O provedor deste agente executa um turno por vez\./)).toBeTruthy();
    expect(screen.getByText("1 mensagem na fila")).toBeTruthy();
    expect(screen.getByText("Aguardando respostas")).toBeTruthy();
    expect(screen.getByText("1/2")).toBeTruthy();
    expect(screen.getByText("Reprovei o rodapé")).toBeTruthy();
    expect(screen.getByText("Trabalhando")).toBeTruthy();
  });

  it("fecha uma solicitação parada e preserva novas solicitações da mesma agente", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) });
    const request = { id: "old", toPaneId: "lia", question: "Examinar o repositório", askedAt: 1, status: "requested" as const };
    const next = { ...request, id: "new", question: "Nova revisão", askedAt: 2 };
    const view = (items: ChatAgentState["awaiting"]) => <AwaitingReplies paneId="atlas" items={items} nameFor={() => "Lia"} />;
    const first = render(view([request]));
    fireEvent.click(screen.getByRole("button", { name: /Ocultar solicitação para Lia/ }));
    expect(screen.queryByText("Aguardando respostas")).toBeNull();
    first.unmount();
    render(view([request, next]));
    expect(screen.queryByText(request.question)).toBeNull();
    expect(screen.getByText(next.question)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Fechar lista/ }));
    expect(screen.queryByText(next.question)).toBeNull();
    render(<AwaitingReplies paneId="other" items={[request]} nameFor={() => "Lia"} />);
    expect(screen.getByText(request.question)).toBeTruthy();
    expect([...storage.values()].join("")).not.toContain(request.question);
  });

  it("CLI paralelo não mostra o aviso de turno único", async () => {
    installBridge([]);
    renderView(state({ status: "working", capabilities: { ...CAPS, parallelTurns: true }, queued: [{ id: "q1", paneId: "p1", text: "x", createdAt: Date.now() }] }));
    await screen.findByText("x");
    expect(screen.queryByText(/um turno por vez/)).toBeNull();
  });

  it("encaminha uma mensagem na fila para o turno ativo quando o provedor oferece a ação", async () => {
    installBridge([]);
    const sendQueuedNow = vi.fn(async () => ({ ok: true }));
    Object.assign(window.codeBrainApp.chat, { sendQueuedNow });
    renderView(state({ status: "working", capabilities: { ...CAPS, steer: true }, queued: [{ id: "q1", paneId: "p1", text: "corrija isto primeiro", createdAt: Date.now() }] }));
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Direcionar agora" })));
    expect(sendQueuedNow).toHaveBeenCalledExactlyOnceWith({ paneId: "p1", id: "q1", action: "steer" });
  });

  it("com o agente trabalhando e sem rascunho, o botão parar interrompe o turno", async () => {
    const { interrupt } = installBridge([]);
    renderView(state({ status: "working" }));
    fireEvent.click(await screen.findByRole("button", { name: "Parar" }));
    expect(interrupt).toHaveBeenCalledWith({ paneId: "p1" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "mais" } });
    expect(screen.getByRole("button", { name: "Enviar" })).toBeTruthy();
  });

  it("CLI sem interrupção não oferece parar; sem imagens, anexar é só arquivo", async () => {
    installBridge([]);
    renderView(state({ status: "working", capabilities: { ...CAPS, interrupt: false, images: false } }));
    await screen.findByRole("textbox");
    expect(screen.queryByRole("button", { name: "Parar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Anexar arquivos" })).toBeTruthy();
  });

  it("tela de escolha do CLI vira cartão na conversa, sem mostrar o estado vazio", async () => {
    installBridge([]);
    renderView(state({ status: "waiting", cliPrompt: { paneId: "p1", agent: "claude", kind: "trust-folder", detectedAt: Date.now(), prompt: "Do you trust the files in this folder?", options: ["Yes, proceed", "No, exit"] } as any }));
    await waitFor(() => expect(document.querySelector(".cb-chat-card")).toBeTruthy());
    expect(screen.queryByText("Orquestrador está pronto.")).toBeNull();
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toContain("esperando no terminal");
  });

  it("envia a opção clicada ao turno atual quando a pergunta veio como lista no texto", async () => {
    const text = "Usar main no Finder Parts (Recomendado)";
    const { send } = installBridge([{ id: "question", paneId: "p1", role: "agent", text: `Posso criar a branch a partir da main?\n\n- ${text}\n- Informar outra branch de base`, streaming: true, createdAt: 1, source: "native" }]);
    send.mockResolvedValueOnce({ ok: true, queued: true, message: { id: "u2", paneId: "p1", role: "user", text, createdAt: 2, source: "mailbox", status: "queued" } });
    const steer = vi.fn(async () => ({ ok: true }));
    (window as any).codeBrainApp.chat.sendQueuedNow = steer;
    renderView(state({ status: "working", capabilities: { ...CAPS, steer: true } }));
    fireEvent.click(await screen.findByRole("button", { name: text }));
    await waitFor(() => expect(steer).toHaveBeenCalledWith({ paneId: "p1", id: "u2", action: "steer" }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ paneId: "p1", text }));
  });

  it("a mensagem na fila diz por que espera: login do CLI", async () => {
    installBridge([]);
    renderView(state({ status: "waiting", queued: [{ id: "q1", paneId: "p1", text: "oi", createdAt: Date.now() }], login: { paneId: "p1", agent: "claude", reason: "select-method", detectedAt: Date.now() } as any }));
    expect(await screen.findByText("Na fila · espera você entrar em Claude Code")).toBeTruthy();
  });

  it("tela de login vira o LoginCard na conversa", async () => {
    installBridge([]);
    renderView(state({ status: "waiting", login: { paneId: "p1", agent: "claude", reason: "select-method", detectedAt: Date.now() } as any }));
    await waitFor(() => expect(document.querySelector(".cb-chat-card")).toBeTruthy());
    expect(screen.getByText("Entrar em Claude Code")).toBeTruthy();
  });

  it("o painel lateral lista as funções disponíveis e a coluna de agentes", async () => {
    installBridge([]);
    renderView(state());
    fireEvent.click(screen.getByRole("button", { name: "Abrir painel lateral" }));
    for (const name of ["Abrir Navegador", "Abrir Arquivos", "Abrir Tópicos", "Abrir Configurações do agente"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: "Abrir Terminal" })).toBeNull();
    expect(screen.getByRole("list", { name: "Agentes abertos" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Abrir Navegador" }));
    expect(screen.getByRole("complementary", { name: "Navegador" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Endereço" })).toBeTruthy();
  });

  it("lista somente anexos estruturados da conversa no painel de arquivos", async () => {
    installBridge([{ id: "m1", paneId: "p1", role: "user", text: "veja", createdAt: Date.now(), source: "native", attachments: [{ kind: "file", name: "relatorio.pdf" }] }]);
    renderView(state());
    fireEvent.click(screen.getByRole("button", { name: "Abrir painel lateral" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir Arquivos" }));
    expect(await within(screen.getByRole("complementary", { name: "Arquivos" })).findByText("relatorio.pdf")).toBeTruthy();
    expect(screen.getByText(/biblioteca completa desta conversa ainda não está disponível/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar Arquivos" }));
    expect(screen.queryByRole("complementary", { name: "Arquivos" })).toBeNull();
  });

  it("o painel de configurações não repete o nome e copia o caminho da pasta", async () => {
    installBridge([]);
    const copy = vi.fn(async () => true);
    (window as any).codeBrainApp.app = { copyToClipboard: copy };
    renderView(state());
    act(() => useChatViewStore.getState().setSidePanel("agent"));
    const panel = screen.getByRole("complementary", { name: "Configurações de Orquestrador" });
    expect(panel.querySelector(".cb-agent-info-identity > div > span")?.textContent).toBe("Claude Code");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copiar caminho da pasta" }));
    });
    expect(copy).toHaveBeenCalledWith("D:/repo");
    // Agente rápido (sem registro C2): oferece salvar como agente.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salvar como agente" }));
    });
    expect(saveQuickAgent).toHaveBeenCalledWith("p1");
  });

  it("sem handler do chat no processo principal, cai para o mailbox sem mostrar erro", async () => {
    (window as any).codeBrainApp = {
      chat: {
        history: vi.fn(async () => {
          throw new Error("Error invoking remote method 'chat:history': Error: No handler registered for 'chat:history'");
        }),
        states: vi.fn(async () => []),
        onUpdated: vi.fn(() => () => {}),
        onState: vi.fn(() => () => {}),
      },
      conversation: {
        list: vi.fn(async () => ({ ok: true, messages: [{ id: 9, type: "message", from_pane: "operator", content: "olá", created_at: 1 }] })),
        onUpdated: vi.fn(() => () => {}),
      },
    };
    renderView();
    expect(await screen.findByText("olá")).toBeTruthy();
    expect(screen.queryByText(/No handler registered/)).toBeNull();
  });

  it("sem histórico mostra o estado vazio do agente, e uma sugestão vira rascunho", async () => {
    installBridge([]);
    renderView(state());
    expect(await screen.findByText("Orquestrador está pronto.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rode os testes e corrija o que falhar" }));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Rode os testes e corrija o que falhar");
  });
});
