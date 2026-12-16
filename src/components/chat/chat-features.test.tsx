import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatAgentState, ChatMessage } from "../../types/chat";
import { RouterProvider, __resetRouter } from "../../lib/router";
import { useAgentsStore } from "../../stores/agents-store";
import { __resetChatBridge } from "./chat-data";
import { ChatView } from "./ChatView";
import { dayMarkerLabel } from "./chat-day-markers";
import { pickerQuery, skillInvocation } from "./ComposerPicker";
import { MarkdownText, parseBlocks } from "./MarkdownText";
import { usePinsStore } from "./pinned-messages";

vi.mock("../panes/pane-runtime", () => ({ usePaneRuntime: () => {} }));
vi.mock("../agents/agent-launch", () => ({ saveQuickAgent: vi.fn() }));

const CAPS = { parallelTurns: false, queue: true, images: true, interrupt: true, resume: true, mcp: true, folderRestriction: true, nativeTranscript: true, modelSwitch: false };
const pane = { id: "p1", agent: "claude", label: "Ana", cwd: "D:/repo", workspacePath: "D:/repo" };
const other = { id: "p2", agent: "codex", label: "Beto", cwd: "D:/repo", workspacePath: "D:/repo" };
const at = Date.now() - 60_000;
const messages: ChatMessage[] = [
  { id: "u1", paneId: "p1", role: "user", text: "Qual opção?", createdAt: at, source: "native", attachments: [{ kind: "image", name: "tela.png", path: "C:/t/tela.png" }] },
  { id: "a1", paneId: "p1", role: "agent", text: "Prefiro a opção B.", createdAt: at + 1000, source: "native" },
  { id: "u2", paneId: "p1", role: "user", text: "Por quê?", createdAt: at + 2000, source: "native", quote: { author: "agent", text: "Prefiro a opção B." } },
];

function state(patch: Partial<ChatAgentState> = {}): ChatAgentState {
  return { paneId: "p1", agent: "claude", status: "idle", queued: [], awaiting: [], transcript: "native", capabilities: CAPS, ...patch } as ChatAgentState;
}

let chat: Record<string, ReturnType<typeof vi.fn>>;
let files: { pathForFile: ReturnType<typeof vi.fn>; saveDropped: ReturnType<typeof vi.fn> };
let copy: ReturnType<typeof vi.fn>;

function open(list = messages, patch: Partial<ChatAgentState> = {}) {
  chat.history.mockResolvedValue({ ok: true, messages: list, transcript: "native" });
  return render(<RouterProvider><ChatView pane={pane} state={state(patch)} panes={[pane, other]} /></RouterProvider>);
}

beforeEach(() => {
  __resetRouter();
  __resetChatBridge();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
  usePinsStore.setState({ pins: {} });
  copy = vi.fn(async () => true);
  files = { pathForFile: vi.fn(() => ""), saveDropped: vi.fn(async () => "C:\\tmp\\codebrain-1\\image.png") };
  chat = {
    history: vi.fn(), send: vi.fn(async ({ text }) => ({ ok: true, queued: false, message: { id: "n", paneId: "p1", role: "user", text, createdAt: Date.now(), source: "native" } })),
    states: vi.fn(async () => []), state: vi.fn(), interrupt: vi.fn(), cancelQueued: vi.fn(),
    onUpdated: vi.fn(() => () => {}), onState: vi.fn(() => () => {}), loginStatus: vi.fn(async () => []), onLoginStatus: vi.fn(() => () => {}),
    attachmentPreview: vi.fn(async () => ({ ok: true, dataUrl: "data:image/png;base64,AQID" })), attachmentAction: vi.fn(async () => ({ ok: true })),
  };
  (window as any).codeBrainApp = { chat, files, app: { copyToClipboard: copy } };
  useAgentsStore.setState({ skills: [{ id: "cb-review", name: "Revisão", description: "revisa", source: "agents" }, { id: "deploy", name: "Deploy", description: "publica a revisão", source: "agents" }] as never });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as any).codeBrainApp;
});

const row = async (text: string) => (await screen.findAllByText(text))[0].closest<HTMLElement>("[data-message-id]")!;

describe("ações da mensagem", () => {
  it("copia o texto original", async () => {
    open();
    fireEvent.click(within(await row("Prefiro a opção B.")).getByRole("button", { name: "Copiar mensagem" }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith("Prefiro a opção B."));
  });

  it("responder mostra a citação no composer e envia com o id; Esc cancela", async () => {
    open();
    const reply = within(await row("Prefiro a opção B.")).getByRole("button", { name: "Responder à mensagem de Ana" });
    fireEvent.click(reply);
    expect(screen.getByText("Em resposta ao agente")).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "Mensagem para Ana" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByText("Em resposta ao agente")).toBeNull();
    fireEvent.click(reply);
    fireEvent.change(input, { target: { value: "Explique" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(chat.send).toHaveBeenCalledWith({ paneId: "p1", text: "Explique", replyTo: "a1" }));
    await waitFor(() => expect(screen.queryByText("Em resposta ao agente")).toBeNull());
  });

  it("fixa, lista no cabeçalho, guarda e desafixa", async () => {
    open();
    fireEvent.click(within(await row("Prefiro a opção B.")).getByRole("button", { name: "Fixar" }));
    expect(screen.getByText("Fixada")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("codebrain.chat.pins")!).p1[0].id).toBe("a1");
    fireEvent.click(screen.getByRole("button", { name: "Mensagens fixadas" }));
    const list = screen.getByRole("dialog", { name: "Mensagens fixadas" });
    expect(list.textContent).toContain("Prefiro a opção B.");
    fireEvent.click(within(list).getByRole("button", { name: "Desafixar" }));
    expect(list.textContent).toContain("Nenhuma mensagem fixada");
  });

  it("a citação leva à mensagem original", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { container } = open();
    fireEvent.click(await screen.findByRole("button", { name: "Mostrar a mensagem original" }));
    expect(scroll).toHaveBeenCalled();
    expect(container.querySelector("[data-reply-flash] [data-message-id='a1']")).toBeTruthy();
  });
});

describe("busca, tempo e atividade", () => {
  it("Ctrl+F acha as ocorrências e Esc fecha", async () => {
    open();
    await row("Prefiro a opção B.");
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const search = screen.getByRole("search", { name: "Pesquisar na conversa" });
    fireEvent.change(within(search).getByRole("searchbox"), { target: { value: "opção" } });
    expect(search.textContent).toContain("2/2");
    fireEvent.click(within(search).getByRole("button", { name: "Próxima ocorrência" }));
    expect(search.textContent).toContain("1/2");
    fireEvent.keyDown(within(search).getByRole("searchbox"), { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("marca o dia e os intervalos longos", () => {
    const now = new Date(2026, 11, 13, 15, 0).getTime();
    expect(dayMarkerLabel(undefined, now, now, "pt-BR")).toBe("Hoje, 15:00");
    expect(dayMarkerLabel(now - 60_000, now, now, "pt-BR")).toBeNull();
    expect(dayMarkerLabel(now - 2 * 3_600_000, now, now, "pt-BR")).toBe("Hoje, 15:00");
    expect(dayMarkerLabel(undefined, now - 86_400_000, now, "pt-BR")).toBe("Ontem, 15:00");
  });

  it("trabalhando: o passo ao vivo vai para o indicador, não repete na mensagem", async () => {
    const live: ChatMessage = { id: "live:1", paneId: "p1", role: "agent", text: "", createdAt: Date.now(), source: "native", streaming: true, steps: [{ id: "s", name: "Bash", summary: "npm test", status: "running" }] };
    const { container } = open([...messages, live], { status: "working" });
    await waitFor(() => expect(container.querySelector(".agent-activity-label")?.textContent).toContain("npm test"));
    expect(container.querySelector("[data-message-id='live:1']")).toBeNull();
    expect(container.querySelector(".agent-activity-elapsed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar passos" }));
    expect(container.querySelectorAll(".agent-activity-steps .agent-step")).toHaveLength(1);
  });

  it("segue o texto que chega e para quando o usuário sobe, contando as novas", async () => {
    const { container } = open();
    await row("Prefiro a opção B.");
    const scroller = container.querySelector<HTMLElement>(".conversation-scroll")!;
    let height = 1000;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 400 });
    const refresh = async (list: ChatMessage[]) => {
      chat.history.mockResolvedValue({ ok: true, messages: list, transcript: "native" });
      await act(async () => { chat.onUpdated.mock.calls.forEach(([notify]) => (notify as (id: string) => void)("p1")); });
    };
    const streaming: ChatMessage = { id: "live:a", paneId: "p1", role: "agent", text: "Porque", createdAt: Date.now(), source: "native", streaming: true };
    height = 1200;
    await refresh([...messages, streaming]);
    await waitFor(() => expect(scroller.scrollTop).toBe(1200));
    height = 1500;
    await refresh([...messages, { ...streaming, text: "Porque custa menos." }]);
    await waitFor(() => expect(scroller.scrollTop).toBe(1500));
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    expect(screen.getByRole("button", { name: "Rolar até a última mensagem" })).toBeTruthy();
    height = 1800;
    await refresh([...messages, { ...streaming, text: "Porque custa menos." }, { ...streaming, id: "a9", text: "Mais uma" }]);
    expect(await screen.findByRole("button", { name: "Ir para 1 nova mensagem" })).toBeTruthy();
    expect(scroller.scrollTop).toBe(100);
  });
});

describe("anexos e menu do composer", () => {
  it("anexa arquivos soltos no histórico e permite escolher qualquer extensão", async () => {
    const { container } = open(messages, { capabilities: { ...CAPS, images: false } });
    const history = container.querySelector<HTMLElement>(".conversation-scroll")!;
    const archive = new File(["conteúdo"], "dados.parquet", { type: "application/octet-stream" });
    const image = new File(["imagem"], "captura.png", { type: "image/png" });
    files.pathForFile.mockImplementation((file: File) => `D:/repo/${file.name}`);
    fireEvent.drop(history, { dataTransfer: { files: [archive, archive], types: ["Files"] } });
    expect(await screen.findAllByRole("button", { name: "Remover dados.parquet" })).toHaveLength(1);
    const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(picker.accept).toBe("");
    fireEvent.change(picker, { target: { files: [image] } });
    expect(await screen.findByRole("button", { name: "Remover captura.png" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({ text: "@D:/repo/dados.parquet\n@D:/repo/captura.png" })));
  });

  it("mostra a imagem, abre em tela cheia e na pasta", async () => {
    open();
    const card = await screen.findByRole("button", { name: "Ver tela.png" });
    await waitFor(() => expect(card.querySelector("img")).toBeTruthy());
    fireEvent.click(card);
    expect(screen.getByRole("dialog", { name: "tela.png" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Mostrar tela.png na pasta" }));
    expect(chat.attachmentAction).toHaveBeenCalledWith({ paneId: "p1", path: "C:/t/tela.png", action: "reveal" });
  });

  it("imagem colada vira anexo da mensagem", async () => {
    open();
    const input = await screen.findByRole("textbox", { name: "Mensagem para Ana" });
    const file = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    file.arrayBuffer = async () => new ArrayBuffer(1);
    await act(async () => { fireEvent.paste(input, { clipboardData: { files: [file] } }); });
    fireEvent.change(input, { target: { value: "veja" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({ text: "veja\n\n@C:\\tmp\\codebrain-1\\image.png" })));
  });

  it("/ insere uma habilidade e @ um agente, sem enviar", async () => {
    open();
    const input = (await screen.findByRole("textbox", { name: "Mensagem para Ana" })) as HTMLTextAreaElement;
    const type = (value: string) => fireEvent.change(input, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
    type("/rev");
    expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual(["Revisãorevisa"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("/cb-review ");
    type("fale com @be");
    fireEvent.click(screen.getByRole("option", { name: /Beto/ }));
    expect(input.value).toBe("fale com @Beto ");
    type("/compact");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(chat.send).not.toHaveBeenCalled();
  });

  it("gatilhos e o jeito de cada CLI chamar a habilidade", () => {
    expect(pickerQuery("a@b", 3)).toBeNull();
    expect(pickerQuery("oi /x", 5)).toBeNull();
    expect(pickerQuery("oi @x", 5)).toEqual({ trigger: "@", query: "x", start: 3, end: 5 });
    expect(skillInvocation("codex", "deploy", "Use deploy:")).toBe("$deploy ");
    expect(skillInvocation("gemini", "deploy", "Use deploy:")).toBe("Use deploy: ");
  });
});

describe("markdown", () => {
  it("bloco de código tem linguagem, linhas e copiar", async () => {
    render(<MarkdownText text={"```ts\nconst a = 1;\nconst b = 2;\n```"} />);
    const block = screen.getByRole("region", { name: "Trecho de código em TypeScript" }).closest("section")!;
    expect(block.querySelectorAll(".message-code-line")).toHaveLength(2);
    fireEvent.click(within(block as HTMLElement).getByRole("button", { name: "Copiar o código" }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith("const a = 1;\nconst b = 2;"));
    await waitFor(() => expect(block.querySelector("[data-code-token='kwd']")?.textContent).toBe("const"));
  });

  it("listas aninhadas, tarefas, início da numeração e riscado", () => {
    const { container } = render(<MarkdownText text={"3. três\n   - dentro\n     ```\n     x\n     ```\n4. quatro\n\n- [x] feito\n- [ ] ~~falta~~"} />);
    expect(container.querySelector("ol")?.getAttribute("start")).toBe("3");
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
    expect(container.querySelector("ol > li > ul > li .message-code-block")).toBeTruthy();
    expect([...container.querySelectorAll<HTMLInputElement>("input")].map((box) => box.checked)).toEqual([true, false]);
    expect(container.querySelector("del")?.textContent).toBe("falta");
    expect(parseBlocks("- a\n\n- b")).toHaveLength(1);
  });
});
