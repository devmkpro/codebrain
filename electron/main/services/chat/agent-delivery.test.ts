import { describe, expect, it, vi } from "vitest";
import { ChatService, type ChatDeps, type MailboxRow } from "./chat-service";
import { StructuredPane, type StructuredPaneIo } from "./structured-pane";
import { parseClaudeTranscript } from "./transcript";
import type { ChatTransport, TransportEvent } from "./transports/types";

class FakeTransport implements ChatTransport {
  readonly kind = "acp" as const;
  readonly agent = "gemini";
  readonly capabilities = { interrupt: true };
  busy = false;
  sessionId: string | null = "s1";
  sent: string[] = [];
  steered: string[] = [];
  interrupted = 0;
  steer?: ChatTransport["steer"];
  private listeners: Array<(event: TransportEvent) => void> = [];
  async start() { return { sessionId: "s1" }; }
  async send(input: { text: string }) { this.busy = true; this.sent.push(input.text); this.emit({ type: "turn-started", turnId: input.text }); }
  async interrupt() { this.interrupted += 1; this.emit({ type: "turn-completed", turnId: "t", status: "interrupted" }); }
  async respondApproval() { return { ok: true }; }
  onEvent(listener: (event: TransportEvent) => void) { this.listeners.push(listener); return () => {}; }
  emit(event: TransportEvent) {
    if (event.type === "turn-completed") this.busy = false;
    for (const listener of [...this.listeners]) listener(event);
  }
  step(id: string, status: "running" | "done") { this.emit({ type: "step", step: { id, name: "Bash", summary: "npm test", status } }); }
  async dispose() {}
}

async function open(steers: boolean) {
  const transport = new FakeTransport();
  if (steers) transport.steer = async ({ text }) => { transport.steered.push(text); };
  const io = { output: vi.fn(), idle: vi.fn(), exit: vi.fn(), event: vi.fn() } satisfies StructuredPaneIo;
  const pane = new StructuredPane(() => transport, io);
  await pane.start();
  return { pane, transport };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("mensagem de outro agente no pane estruturado", () => {
  it("abre o turno na hora quando o agente está livre", async () => {
    const { pane, transport } = await open(true);
    expect(await pane.deliver("oi")).toBe("now");
    expect(transport.sent).toEqual(["oi"]);
  });

  it("entra no turno em andamento sem interromper", async () => {
    const { pane, transport } = await open(true);
    pane.submit("tarefa");
    expect(await pane.deliver("mudou a API")).toBe("mid-turn");
    expect(transport.steered).toEqual(["mudou a API"]);
    expect(transport.interrupted).toBe(0);
    expect(transport.sent).toEqual(["tarefa"]);
  });

  it("sem direção no protocolo, entra quando a ferramenta termina e o agente retoma", async () => {
    const { pane, transport } = await open(false);
    pane.submit("tarefa");
    transport.step("a", "running");
    transport.step("b", "running");
    expect(await pane.deliver("um")).toBe("next-step");
    expect(await pane.deliver("dois")).toBe("next-step");
    pane.submit("do usuário");
    transport.step("a", "done");
    expect(transport.interrupted).toBe(0);
    transport.step("b", "done");
    await tick();
    expect(transport.interrupted).toBe(1);
    expect(transport.sent[1]).toMatch(/^um\n\ndois\n\n.*continue what you were doing/s);
    expect(transport.sent).toHaveLength(2);
  });

  it("não corta um pedido de aprovação", async () => {
    const { pane, transport } = await open(false);
    pane.submit("tarefa");
    transport.step("a", "running");
    transport.emit({ type: "approval-request", approval: { id: "ap", paneId: "p", kind: "command", title: "rm", options: [], createdAt: 1 } });
    await pane.deliver("aviso");
    transport.step("a", "done");
    expect(transport.interrupted).toBe(0);
    transport.emit({ type: "turn-completed", turnId: "t", status: "completed" });
    await tick();
    expect(transport.sent[1]).toBe("aviso");
  });

  it("se o turno acabou durante a entrega, abre outro em vez de perder a mensagem", async () => {
    const { pane, transport } = await open(true);
    pane.submit("tarefa");
    transport.steer = async () => { transport.emit({ type: "turn-completed", turnId: "t", status: "completed" }); throw new Error("turn changed"); };
    expect(await pane.deliver("aviso")).toBe("now");
    expect(transport.sent).toEqual(["tarefa", "aviso"]);
  });
});

function service(overrides: Partial<ChatDeps> = {}) {
  const rows: MailboxRow[] = [];
  const deps: ChatDeps = {
    submit: vi.fn(),
    deliver: vi.fn(async () => "mid-turn" as const),
    isAlive: () => true,
    pane: (paneId) => ({ agent: "claude", cwd: "/w", name: paneId === "a" ? "Frontend" : "QA" }),
    livePaneIds: () => ["a", "b"],
    transcriptFile: () => undefined,
    conversation: ({ paneId }) => ({ ok: true, messages: rows.filter((row) => row.from_pane === paneId || row.to_pane === paneId) }),
    emitUpdated: vi.fn(),
    emitState: vi.fn(),
    now: () => 1_000_000,
    ...overrides,
  };
  const row = (id: string, from: string, to: string, content: string, type = "update") => rows.push({ id, from_pane: from, to_pane: to, content, type, created_at: 900 + rows.length });
  return { chat: new ChatService(deps), deps, row, rows };
}

describe("ChatService com outros agentes", () => {
  it("retoma entregas do mesmo tópico após falha do protocolo, antes da fila do usuário", async () => {
    const { chat, deps } = service();
    chat.send("a", "primeira");
    chat.send("a", "depois");
    chat.onExit("a");
    chat.onPaneOpened("a");
    chat.markProtocolFailure("a", { agent: "kiro", kind: "acp", reason: "offline" });
    expect(await chat.deliverFromAgent("a", "resultado")).toBe("held");
    chat.onIdle("a");
    chat.onIdle("b");
    expect(deps.deliver).not.toHaveBeenCalled();
    expect(deps.submit).toHaveBeenCalledTimes(1);
    chat.onExit("a");
    chat.onPaneOpened("a");
    chat.onIdle("a");
    expect(deps.deliver).toHaveBeenCalledWith("a", "resultado");
    expect(chat.state("a").queued.map(item => item.text)).toEqual(["depois"]);
    chat.onIdle("a");
    expect(deps.submit).toHaveBeenLastCalledWith("a", "depois");
    expect(deps.deliver).toHaveBeenCalledTimes(1);
  });

  it("não usa a fila do chat enquanto o agente trabalha", async () => {
    const { chat, deps } = service({ structured: () => ({ kind: "claude-sdk", restart: vi.fn(), respondApproval: vi.fn() }) as never });
    chat.onStructured("a", { type: "turn-started", turnId: "t" });
    expect(await chat.deliverFromAgent("a", "aviso")).toBe("mid-turn");
    expect(deps.deliver).toHaveBeenCalledWith("a", "aviso");
    expect(chat.state("a").queued).toEqual([]);
  });

  it("segura o Enter quando o terminal mostra o login e entrega depois", async () => {
    const { chat, deps } = service();
    chat.onOutput("a", "Select login method:\r\n ❯ 1. Claude account with subscription\r\n   2. Anthropic Console account\r\n");
    expect(chat.state("a").login).toBeTruthy();
    expect(await chat.deliverFromAgent("a", "aviso")).toBe("held");
    expect(deps.deliver).not.toHaveBeenCalled();
    chat.onOutput("a", "\x1b[2JWelcome back\r\n");
    chat.onIdle("a");
    expect(deps.deliver).toHaveBeenCalledWith("a", "aviso");
  });

  it("conta aos outros o passo, a tarefa e a última fala", () => {
    const { chat, row } = service({ structured: () => ({ kind: "claude-sdk", restart: vi.fn(), respondApproval: vi.fn() }) as never });
    row("1", "operator", "a", "Corrija o login", "question");
    chat.onStructured("a", { type: "turn-started", turnId: "t" });
    chat.onStructured("a", { type: "message", itemId: "m", text: "Vou olhar o formulário." });
    chat.onStructured("a", { type: "step", step: { id: "s", name: "Edit", summary: "src/login.ts", status: "running" } });
    expect(chat.activity("a")).toMatchObject({ name: "Frontend", status: "working", doing: "Edit src/login.ts", task: "Corrija o login", lastSaid: "Vou olhar o formulário." });
  });

  it("mostra a mensagem do agente uma vez, com remetente e tipo, e não como se fosse do usuário", () => {
    const injected = "[MESSAGE from QA (b) | UPDATE] O teste\npassou.\n\nSender now: idle";
    const entries = [
      { type: "user", uuid: "u1", timestamp: 901_000, message: { content: injected } },
      { type: "user", uuid: "u2", timestamp: 902_000, message: { content: "e o build?" } },
    ];
    const { chat, row } = service({ transcriptFile: () => "x.jsonl", readEntries: () => entries });
    row("1", "b", "a", "O teste\npassou.");
    row("2", "a", "b", "Obrigado", "result");
    const messages = chat.history("a").messages.filter((message) => message.role !== "system");
    expect(messages.map((message) => [message.role, message.text, message.peerType, message.direction])).toEqual([
      ["peer", "O teste\npassou.", "update", undefined],
      ["peer", "Obrigado", "result", "outgoing"],
      ["user", "e o build?", undefined, undefined],
    ]);
  });
});

describe("entregas no hist?rico", () => {
  it("reconcilia entrega completa do revisor com status e equipe", () => {
    const body = "Resultado sint?tico: revis?o conclu?da.";
    const envelope = `[MESSAGE from revisor (fixture_review_123) | UPDATE] ${body}\n\nSender now: working ? task: Revisar\nTeam now:\n- Backend (fixture_backend): idle\nReply with pane_send_message({ to: "fixture_review_123" }) only when an answer or a result is needed. Keep working on your own task otherwise.`;
    const entries = [{ type: "user", uuid: "synthetic", timestamp: 901_000, message: { content: envelope } }];
    const { chat, row } = service({ transcriptFile: () => "x.jsonl", readEntries: () => entries });
    row("1", "fixture_review_123", "a", body);
    const messages = chat.history("a").messages.filter((m) => m.role !== "system");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: "peer", authorPaneId: "fixture_review_123", peerType: "update", text: body });
  });

  it("reconcilia envelope sem atividade e mant?m cita??o humana parecida", () => {
    const envelope = "[MESSAGE from QA (b) | UPDATE] O teste passou.";
    const quote = envelope + "\nCitado por mim.";
    const entries = [
      { type: "user", uuid: "u1", timestamp: 901_000, message: { content: envelope } },
      { type: "user", uuid: "u2", timestamp: 902_000, message: { content: quote } },
    ];
    const { chat, row } = service({ transcriptFile: () => "x.jsonl", readEntries: () => entries });
    row("1", "b", "a", "O teste passou.");
    const messages = chat.history("a").messages.filter((m) => m.role !== "system");
    expect(messages.filter((m) => m.role === "peer" && m.text === "O teste passou.")).toHaveLength(1);
    expect(messages.some((m) => m.role === "user" && m.text === envelope)).toBe(false);
    expect(messages.some((m) => m.role === "user" && m.text === quote)).toBe(true);
  });

  it("recupera envelope sem mailbox e preserva texto humano igual ao de um agente", () => {
    const injected = '[MESSAGE from QA (b) | UPDATE] O teste passou.\n\nSender now: idle\nTeam now:\n- Dev (c): working\nReply with pane_send_message({ to: "b" }) only when an answer or a result is needed. Keep working on your own task otherwise.';
    const entries = [
      { type: "user", uuid: "u1", timestamp: 901_000, message: { content: injected } },
      { type: "user", uuid: "u2", timestamp: 902_000, message: { content: "mesmo texto" } },
    ];
    const { chat, row } = service({ transcriptFile: () => "x.jsonl", readEntries: () => entries });
    row("1", "b", "a", "mesmo texto");
    row("2", "operator", "a", "mesmo texto", "question");
    const messages = chat.history("a").messages.filter((m) => m.role !== "system");
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "peer", authorName: "QA", authorPaneId: "b", peerType: "update", text: "O teste passou." }),
      expect.objectContaining({ role: "user", text: "mesmo texto" }),
    ]));
    expect(messages.some((m) => m.text.includes("Sender now:"))).toBe(false);
  });
});

describe("mensagem lida no meio do turno na sessão do Claude", () => {
  it("vem do anexo queued_command; avisos de tarefa do próprio CLI ficam de fora", () => {
    const entry = (uuid: string, prompt: unknown, commandMode = "prompt") => ({ type: "attachment", uuid, timestamp: 5, attachment: { type: "queued_command", prompt, commandMode } });
    const messages = parseClaudeTranscript([entry("1", "direcione isto"), entry("2", [{ type: "text", text: "em blocos" }]), entry("3", "<task-notification>x"), entry("4", "y", "task-notification")], "p");
    expect(messages.map((message) => message.text)).toEqual(["direcione isto", "em blocos"]);
  });
});

it("reconciles the legacy worker prefix and delayed structured answers", () => {
  const prefix = "Contexto: para task não trivial, use memory_search + pattern_list uma vez antes de agir.\nEntrega: use handoff_submit ao concluir; registre decisões duráveis com memory_write.\nCoordenação: pane_write entrega tasks; pane_send_message envia updates curtos.";
  const text = prefix + '\n\n[MESSAGE from Theo (b) | TASK] Revisar OAuth\n\nSender now: working\nTeam now:\n- QA (c): idle\nReply with pane_send_message({ to: "b" }) only when an answer or a result is needed. Keep working on your own task otherwise.';
  const entries = [
    { type: "user", uuid: "u1", timestamp: 901_000, message: { content: text } },
    { type: "assistant", uuid: "a1", timestamp: 902_000, message: { content: [{ type: "text", text: "Concluído" }] } },
  ];
  const { chat, row, rows } = service({ transcriptFile: () => "x.jsonl", readEntries: () => entries });
  row("1", "b", "a", "Revisar OAuth", "task");
  row("2", "a", "operator", "Concluído", "structured_answer");
  rows[1].created_at = 1090;
  const visible = chat.history("a").messages.filter(message => message.role !== "system");
  expect(visible.map(message => message.text)).toEqual(["Revisar OAuth", "Concluído"]);
  expect(visible[0].role).toBe("peer");
});

it("delivers delegated task result back to a sender in another workspace", async () => {
  const { chat, deps, rows } = service({
    structured: () => ({ kind: "claude-sdk", restart: vi.fn(), respondApproval: vi.fn() }) as never,
    pane: (paneId) => ({ agent: "claude", cwd: paneId === "a" ? "/peca-no-chat" : "/rotinas", name: paneId === "a" ? "Lia" : "Orquestrador" }),
    deliver: vi.fn(async () => "now" as const),
    maskResult: async (text) => text,
    saveMessage: (msg) => {
      const id = `amsg_${rows.length + 1}`;
      rows.push({ id, from_pane: msg.fromPane, to_pane: msg.toPane, content: msg.content, type: msg.type, parent_id: msg.parentId, created_at: 1000 });
      return { ok: true, id };
    },
  });
  rows.push({ id: "amsg_task_1", from_pane: "b", to_pane: "a", content: "Explique multi-provider", type: "task", created_at: 900 });
  await chat.deliverFromAgent("a", '[MESSAGE from Orquestrador (b) | TASK] Explique multi-provider\n\nSender now: idle\nCodebrain reply: Entregue uma única vez a b via tool_invoke({"name":"handoff_submit","arguments":{"paneId":"a","replyTo":"amsg_task_1","status":"done","summary":"<resultado completo e evidências>"}}).');
  chat.onStructured("a", { type: "turn-started", turnId: "t1" });
  chat.onStructured("a", { type: "message", itemId: "m1", text: "Integramos Kiro, OpenAI e Anthropic via..." });
  chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "completed" });
  await tick();
  expect(deps.deliver).toHaveBeenCalledWith("b", expect.stringContaining("[MESSAGE from Lia (a) | RESULT] Integramos Kiro, OpenAI e Anthropic via..."));
});
