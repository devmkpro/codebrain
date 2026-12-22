import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatAgentState } from "../../../../src/types/chat";
import { ChatService, type ChatDeps, type MailboxRow } from "./chat-service";

function setup(overrides: Partial<ChatDeps> = {}) {
  let now = 1_000_000;
  const rows: MailboxRow[] = [];
  const alive = new Set(["a", "b"]);
  const submit = vi.fn();
  const emitUpdated = vi.fn();
  const states: ChatAgentState[] = [];
  const deps: ChatDeps = {
    submit,
    isAlive: (paneId) => alive.has(paneId),
    pane: (paneId) => (paneId === "a" ? { agent: "kiro", cwd: "/w", name: "Frontend" } : paneId === "b" ? { agent: "codex", cwd: "/w", name: "QA" } : undefined),
    livePaneIds: () => [...alive],
    transcriptFile: () => undefined,
    saveMessage: (row) => {
      const id = `m${rows.length + 1}`;
      rows.push({ id, from_pane: row.fromPane, to_pane: row.toPane, content: row.content, type: row.type, parent_id: row.parentId ?? null, created_at: Math.floor(now / 1000) });
      return { ok: true, id };
    },
    conversation: ({ paneId }) => ({ ok: true, messages: rows.filter((row) => row.from_pane === paneId || row.to_pane === paneId) }),
    beginTurn: vi.fn(),
    emitUpdated,
    emitState: (state) => states.push(state),
    now: () => now,
    ...overrides,
  };
  return { chat: new ChatService(deps), deps, rows, alive, submit, emitUpdated, states, tick: (ms: number) => { now += ms; } };
}

describe("ChatService.send", () => {
  it("preserves queued messages when an idle event arrives after the process exits", () => {
    const { chat, alive, submit } = setup();
    chat.send("a", "primeira");
    chat.send("a", "na fila");
    alive.delete("a");
    chat.onIdle("a");
    expect(chat.state("a").status).toBe("exited");
    expect(chat.state("a").queued.map((message) => message.text)).toEqual(["na fila"]);
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("delivers right away while idle and queues while working", () => {
    const { chat, submit, rows } = setup();
    chat.onIdle("a");
    const first = chat.send("a", "  primeira  ");
    expect(first).toMatchObject({ ok: true, queued: false, message: { role: "user", text: "primeira", status: "sent" } });
    expect(submit).toHaveBeenCalledWith("a", "primeira");
    expect(rows[0]).toMatchObject({ from_pane: "operator", to_pane: "a", type: "question" });
    expect(chat.state("a").status).toBe("working");

    const second = chat.send("a", "segunda");
    expect(second).toMatchObject({ ok: true, queued: true, message: { status: "queued" } });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(chat.state("a").queued.map((item) => item.text)).toEqual(["segunda"]);

    chat.onIdle("a");
    expect(submit).toHaveBeenLastCalledWith("a", "segunda");
    expect(chat.state("a").queued).toEqual([]);
    expect(chat.state("a").status).toBe("working");
  });

  it("delivers during startup and rejects empty, oversized or dead targets", () => {
    const { chat, submit, alive } = setup();
    expect(chat.send("a", "olá")).toMatchObject({ ok: true, queued: false });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(chat.send("a", "   ")).toMatchObject({ ok: false });
    expect(chat.send("a", "x".repeat(20_001))).toMatchObject({ ok: false });
    alive.delete("b");
    expect(chat.send("b", "oi")).toMatchObject({ ok: false, error: expect.stringContaining("encerrado") });
  });

  it("cancels a queued message before delivery", () => {
    const { chat, submit } = setup();
    chat.send("a", "um");
    const queued = chat.send("a", "dois");
    expect(chat.cancelQueued("a", queued.message!.id)).toEqual({ ok: true });
    expect(chat.cancelQueued("a", queued.message!.id).ok).toBe(false);
    chat.onIdle("a");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("steers once and keeps the queued message when the provider refuses", async () => {
    const steer = vi.fn().mockRejectedValueOnce(new Error("turn changed")).mockResolvedValueOnce(undefined);
    const { chat, submit } = setup({ structured: () => ({ kind: "codex-app-server", steer, restart: vi.fn(), respondApproval: vi.fn() }) });
    chat.send("b", "primeira");
    const id = chat.send("b", "direcione isto").message!.id;
    expect(await chat.sendQueuedNow("b", id, "steer")).toEqual({ ok: false, error: "turn changed" });
    expect(chat.state("b").queued.map((message) => message.id)).toEqual([id]);
    expect(await chat.sendQueuedNow("b", id, "steer")).toEqual({ ok: true });
    expect(steer).toHaveBeenLastCalledWith("direcione isto", id);
    expect(chat.state("b").queued).toEqual([]);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(chat.history("b").messages.filter((message) => message.text === "direcione isto")).toHaveLength(1);
  });

  it("preserves the queue order when the provider refuses the interruption", async () => {
    const interruptTurn = vi.fn(async () => { throw new Error("busy"); });
    const { chat } = setup({ structured: () => ({ kind: "acp", interruptTurn, restart: vi.fn(), respondApproval: vi.fn() }) });
    chat.send("b", "primeira");
    chat.send("b", "segunda");
    const id = chat.send("b", "terceira").message!.id;
    expect(await chat.sendQueuedNow("b", id, "interrupt")).toEqual({ ok: false, error: "busy" });
    expect(chat.state("b").queued.map(message => message.text)).toEqual(["segunda", "terceira"]);
  });

  it("prioritizes the chosen message after interrupting a provider without steering", async () => {
    const interruptTurn = vi.fn(async () => { chat.onIdle("b"); });
    const { chat, submit } = setup({ structured: () => ({ kind: "acp", interruptTurn, restart: vi.fn(), respondApproval: vi.fn() }) });
    chat.send("b", "primeira");
    chat.send("b", "segunda");
    const id = chat.send("b", "prioritária").message!.id;
    expect(await chat.sendQueuedNow("b", id, "interrupt")).toEqual({ ok: true });
    expect(submit).toHaveBeenLastCalledWith("b", "prioritária");
    expect(chat.state("b").queued.map((message) => message.text)).toEqual(["segunda"]);
  });

  it("reports a PTY write failure without queueing it", () => {
    const { chat } = setup({ submit: () => { throw new Error("pane not found: a"); } });
    expect(chat.send("a", "oi")).toEqual({ ok: false, error: "pane not found: a" });
    expect(chat.state("a").queued).toEqual([]);
  });
});

describe("ChatService.history", () => {
  it("reads completed turns after restarting and gives a new topic an empty history", () => {
    const { chat, deps } = setup({ transcriptFile: () => "/missing.jsonl", readEntries: () => [] });
    chat.send("a", "Lembre da palavra mirtilo");
    chat.onStructured("a", { type: "turn-started", turnId: "t1" });
    chat.onStructured("a", { type: "message", itemId: "answer", text: "Vou lembrar de mirtilo." });
    chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "completed" });

    const reopened = new ChatService(deps);
    expect(reopened.history("a").messages.map((message) => message.text)).toEqual([
      "Lembre da palavra mirtilo", "Vou lembrar de mirtilo.",
    ]);
    expect(reopened.history("b").messages).toEqual([]);
  });

  it("sends a history handoff once and keeps it out of the visible message", () => {
    const { chat, submit } = setup();
    chat.setContinuation("a", "User: Lembre de mirtilo");
    chat.send("a", "Qual era a palavra?");
    expect(submit).toHaveBeenCalledWith("a", expect.stringContaining("> User: Lembre de mirtilo"));
    expect(chat.history("a").messages[0].text).toBe("Qual era a palavra?");
    chat.onIdle("a");
    chat.send("a", "Obrigado");
    expect(submit).toHaveBeenLastCalledWith("a", "Obrigado");

    chat.setContinuation("b", "User: já está na sessão");
    chat.onStructured("b", { type: "session", sessionId: "saved", resumed: true });
    chat.send("b", "Continue");
    expect(submit).toHaveBeenLastCalledWith("b", "Continue");
  });
  it("keeps the previous native history when the same pane gets a different transcript", () => {
    let file = "/anterior.jsonl";
    const native = (id: string, timestamp: number) => ({
      type: "response_item", timestamp: new Date(timestamp).toISOString(),
      payload: { type: "message", role: "assistant", id, content: [{ type: "output_text", text: id }] },
    });
    const { chat } = setup({ transcriptFile: () => file, readEntries: (path) => path === "/anterior.jsonl" ? [native("anterior", 900_000)] : [native("nova", 901_000)] });
    chat.preserveRuntimeHistory("b");
    file = "/nova.jsonl";
    expect(chat.history("b").messages.map((message) => message.text)).toEqual(["anterior", "nova"]);
  });
  it("merges the operator turn, the terminal reply, peers and system notices", () => {
    const { chat, rows, tick } = setup();
    chat.send("a", "Corrija o bug");
    tick(2_000);
    rows.push({ id: "r1", from_pane: "a", to_pane: "operator", content: "Corrigido.", type: "answer", parent_id: "m1", created_at: 1_002 });
    rows.push({ id: "p1", from_pane: "b", to_pane: "a", content: "Pode revisar?", type: "question", created_at: 1_003 });
    rows.push({ id: "s1", from_pane: "codebrain:hooks", to_pane: "a", content: "Sessão iniciada · kiro", type: "session_started", created_at: 1_004 });
    rows.push({ id: "x", from_pane: "b", to_pane: "operator", content: "não é desta conversa", type: "answer", created_at: 1_005 });
    const { messages, transcript } = chat.history("a");
    expect(transcript).toBe("terminal");
    expect(messages.map((message) => [message.role, message.text, message.source])).toEqual([
      ["user", "Corrija o bug", "mailbox"],
      ["agent", "Corrigido.", "terminal"],
      ["peer", "Pode revisar?", "mailbox"],
      ["system", "Kiro iniciado", "mailbox"],
    ]);
    expect(messages[2]).toMatchObject({ authorPaneId: "b", authorName: "QA" });
    expect(chat.state("a").preview).toBe("Pode revisar?");
  });

  it("prefers the native transcript and keeps a sent message until the CLI records it", () => {
    const native = [{ type: "response_item", timestamp: new Date(900_000).toISOString(), payload: { type: "message", role: "assistant", id: "n1", content: [{ type: "output_text", text: "resposta nativa" }] } }];
    const { chat, rows } = setup({ transcriptFile: (paneId) => (paneId === "b" ? "/sessao.jsonl" : undefined), readEntries: () => native });
    chat.send("b", "pergunta");
    rows.push({ id: "dup", from_pane: "b", to_pane: "operator", content: "resposta do pty", type: "answer", created_at: 1_001 });
    const { messages, transcript } = chat.history("b");
    expect(transcript).toBe("native");
    expect(messages.map((message) => [message.role, message.text, message.source])).toEqual([
      ["agent", "resposta nativa", "native"],
      ["user", "pergunta", "mailbox"],
    ]);
    native.push({ type: "response_item", timestamp: new Date(1_000_500).toISOString(), payload: { type: "message", role: "user", id: "n2", content: [{ type: "input_text", text: "pergunta" }] } } as any);
    expect(chat.history("b").messages.filter((message) => message.text === "pergunta")).toHaveLength(1);
  });

  it("shows what the agent sent to other agents, with the recipient", () => {
    const { chat, rows } = setup();
    rows.push({ id: "o1", from_pane: "a", to_pane: "b", content: "Revise isto", type: "question", created_at: 1_001 });
    const outgoing = chat.history("a").messages.filter((message) => message.direction === "outgoing");
    expect(outgoing).toEqual([expect.objectContaining({ role: "peer", text: "Revise isto", toPaneId: "b", toName: "QA" })]);
    expect(chat.history("b").messages.find((message) => message.role === "peer")).toMatchObject({ authorPaneId: "a" });
    expect(chat.history("b").messages.some((message) => message.direction === "outgoing")).toBe(false);
  });

  it("lists queued messages last", () => {
    const { chat } = setup();
    chat.send("a", "um");
    chat.send("a", "dois");
    expect(chat.history("a").messages.map((message) => [message.text, message.status])).toEqual([["um", "sent"], ["dois", "queued"]]);
  });
});

describe("ChatService state", () => {
  it("tracks working from output, idle, waiting for the operator and exit", () => {
    const { chat, rows, alive, emitUpdated, tick } = setup();
    expect(chat.state("a").status).toBe("starting");
    chat.onIdle("a");
    expect(chat.state("a").status).toBe("idle");
    chat.onOutput("a", "x".repeat(100));
    expect(chat.state("a").status).toBe("idle");
    chat.onOutput("a", "x".repeat(400));
    expect(chat.state("a").status).toBe("working");
    emitUpdated.mockClear();
    tick(1_600);
    chat.onOutput("a", "y");
    chat.onOutput("a", "y");
    expect(emitUpdated).toHaveBeenCalledTimes(1);
    rows.push({ id: "q", from_pane: "a", to_pane: "operator", content: "Posso apagar?", type: "question", created_at: 2_000 });
    chat.onIdle("a");
    expect(chat.state("a").status).toBe("waiting");
    alive.delete("a");
    chat.onExit("a");
    expect(chat.state("a").status).toBe("exited");
  });

  it("builds awaiting replies from questions to other agents", () => {
    const { chat, rows } = setup();
    rows.push({ id: "ask1", from_pane: "a", to_pane: "b", content: "Rode o QA", type: "question", created_at: 10 });
    rows.push({ id: "ask2", from_pane: "a", to_pane: "c", content: "Revise o PR", type: "request", created_at: 11 });
    rows.push({ id: "ans1", from_pane: "b", to_pane: "a", content: "QA aprovado", type: "answer", parent_id: "ask1", created_at: 12 });
    chat.onIdle("c");
    expect(chat.state("a").awaiting).toEqual([
      { id: "ask1", toPaneId: "b", toName: "QA", question: "Rode o QA", askedAt: 10_000, status: "answered", answerPreview: "QA aprovado" },
      { id: "ask2", toPaneId: "c", toName: undefined, question: "Revise o PR", askedAt: 11_000, status: "requested" },
    ]);
  });

  it("reports every live pane", () => {
    const { chat } = setup();
    expect(chat.states().map((state) => state.paneId)).toEqual(["a", "b"]);
  });

  it("exposes per-CLI capabilities and interrupts with the CLI key", () => {
    const writeKeys = vi.fn();
    const { chat, alive } = setup({ writeKeys });
    expect(chat.state("b")).toMatchObject({ agent: "codex", capabilities: { parallelTurns: false, queue: true, images: false, interrupt: true, nativeTranscript: true, folderRestriction: true, resume: true, mcp: true } });
    expect(chat.state("a").capabilities).toMatchObject({ nativeTranscript: false, folderRestriction: false, interrupt: true });
    expect(chat.interrupt("b")).toEqual({ ok: true });
    expect(writeKeys).toHaveBeenCalledWith("b", "\x1b");
    alive.delete("b");
    expect(chat.interrupt("b").ok).toBe(false);
    expect(chat.interrupt("nada").ok).toBe(false);
  });

  it("says who started a topic opened by another agent", () => {
    const { chat, rows } = setup();
    rows.push({ id: "p1", from_pane: "b", to_pane: "a", content: "Pode rodar o QA?", type: "question", created_at: 10 });
    const { messages } = chat.history("a");
    expect(messages[0]).toMatchObject({ role: "system", text: "QA iniciou este tópico.", event: { kind: "topic-started", byPaneId: "b", byName: "QA" } });
    expect(messages[1]).toMatchObject({ role: "peer", text: "Pode rodar o QA?" });
  });

  it("turns a login screen into state, holds the queue and clears it after login", () => {
    const emitLogin = vi.fn();
    const pressEnter = vi.fn();
    const { chat, submit } = setup({ emitLogin, pressEnter });
    chat.onOutput("a", "Select login method:\n ❯ 1. Claude account with subscription");
    expect(emitLogin).toHaveBeenCalledWith(expect.objectContaining({ paneId: "a", agent: "kiro", reason: "select-method" }));
    expect(chat.state("a")).toMatchObject({ status: "waiting", login: { reason: "select-method" } });
    expect(chat.send("a", "oi")).toMatchObject({ ok: true, queued: true });
    chat.onIdle("a");
    expect(submit).not.toHaveBeenCalled();
    expect(pressEnter).not.toHaveBeenCalled();
    chat.onOutput("a", `${"\n".repeat(5)}${"Login successful. ".repeat(100)}`);
    expect(chat.state("a").login).toBeUndefined();
    chat.onIdle("a");
    expect(submit).toHaveBeenCalledWith("a", "oi");
  });

  it("ignores login words in a normal answer and presses Enter once on Press Enter to continue", () => {
    const emitLogin = vi.fn();
    const pressEnter = vi.fn();
    const { chat, tick } = setup({ emitLogin, pressEnter });
    chat.onIdle("a");
    chat.send("a", "primeiro pedido");
    chat.onIdle("a");
    tick(60_000);
    chat.onOutput("a", "O erro era 'not logged in' no backend; corrigido.");
    expect(emitLogin).not.toHaveBeenCalled();
    chat.onOutput("a", "Press Enter to continue");
    chat.onOutput("a", "Press Enter to continue");
    expect(pressEnter).toHaveBeenCalledTimes(1);
    tick(3_100);
    chat.onOutput("a", "Press Enter to continue");
    expect(pressEnter).toHaveBeenCalledTimes(2);
  });

  it("holds the queue on a CLI choice screen and resets the screen when the CLI clears it", () => {
    const pressEnter = vi.fn();
    const { chat, submit } = setup({ pressEnter });
    chat.onOutput("a", "Do you trust the files in this folder?\n❯ 1. Yes, proceed\n  2. No, exit");
    expect(chat.state("a")).toMatchObject({ status: "waiting", cliPrompt: { kind: "trust-folder", options: ["Yes, proceed", "No, exit"] } });
    expect(chat.send("a", "oi")).toMatchObject({ queued: true });
    chat.onIdle("a");
    expect(submit).not.toHaveBeenCalled();
    expect(pressEnter).not.toHaveBeenCalled();
    chat.onOutput("a", "\x1b[2J\x1b[H> pronto");
    expect(chat.state("a").cliPrompt).toBeUndefined();
    chat.onIdle("a");
    expect(submit).toHaveBeenCalledWith("a", "oi");
  });
  it("accepts the default theme on Claude Code's first run, once, from the real TUI output", () => {
    const pressEnter = vi.fn();
    const { chat, tick } = setup({ pressEnter });
    const raw = "\x1b[2J\x1b[HLet's\x1b[1Cget\x1b[1Cstarted.\r\n\x1b[3;1HChoose\x1b[1Cthe\x1b[1Ctext\x1b[1Cstyle\x1b[1Cthat\x1b[1Clooks\x1b[1Cbest\x1b[1Cwith\x1b[1Cyour\x1b[1Cterminal\x1b[4;1HTo\x1b[1Cchange\x1b[1Cthis\x1b[1Clater,\x1b[1Crun\x1b[1C/theme\x1b[6;3HAuto\x1b[1C(match\x1b[1Cterminal)\x1b[7;1H\u276f\x1b[1C\u2714\x1b[1CDark\x1b[1Cmode\x1b[8;3HLight\x1b[1Cmode";
    chat.onOutput("a", raw);
    expect(pressEnter).toHaveBeenCalledTimes(1);
    chat.onOutput("a", "\x1b[1;1H");
    expect(pressEnter).toHaveBeenCalledTimes(1);
    tick(3_100);
    chat.onOutput("a", "\x1b[2J\x1b[HSecurity notes:\n 1. Claude can make mistakes\nPress Enter to continue");
    expect(pressEnter).toHaveBeenCalledTimes(2);
    tick(3_100);
    chat.onOutput("a", "\x1b[2J\x1b[HDo you trust the files in this folder?\n\u276f 1. Yes, proceed\n  2. No, exit");
    expect(pressEnter).toHaveBeenCalledTimes(2);
    expect(chat.state("a").cliPrompt?.kind).toBe("trust-folder");
  });

  it("theme screen repeated: re-sends Enter once after 5 s, then hands the choice back, never spinning forever", () => {
    const pressEnter = vi.fn();
    const writeKeys = vi.fn();
    const timers: Array<{ run: () => void; ms: number }> = [];
    const { chat, tick } = setup({ pressEnter, writeKeys, keyDelayMs: 0, pane: () => ({ agent: "claude", cwd: "/w", name: "Claude" }), schedule: (run, ms) => { timers.push({ run, ms }); return () => {}; } });
    const raw = "\x1b[2J\x1b[HLet's\x1b[1Cget\x1b[1Cstarted.\r\n\x1b[3;1HChoose\x1b[1Cthe\x1b[1Ctext\x1b[1Cstyle\x1b[1Cthat\x1b[1Clooks\x1b[1Cbest\x1b[1Cwith\x1b[1Cyour\x1b[1Cterminal\x1b[4;1HTo\x1b[1Cchange\x1b[1Cthis\x1b[1Clater,\x1b[1Crun\x1b[1C/theme\x1b[6;3HAuto\x1b[1C(match\x1b[1Cterminal)\x1b[7;1H\u276f\x1b[1C\u2714\x1b[1CDark\x1b[1Cmode\x1b[8;3HLight\x1b[1Cmode";
    chat.onOutput("a", raw);
    expect(pressEnter).toHaveBeenCalledTimes(1);
    expect(chat.state("a").cliPrompt).toMatchObject({ kind: "theme" });
    expect(chat.state("a").cliPrompt?.stuck).toBeUndefined();
    // A mesma tela de novo (o Enter não passou): nada antes dos 5 s.
    chat.onOutput("a", raw);
    expect(pressEnter).toHaveBeenCalledTimes(1);
    expect(timers.map((timer) => timer.ms)).toEqual([5_000]);
    tick(5_000);
    timers.shift()!.run();
    expect(pressEnter).toHaveBeenCalledTimes(2);
    chat.onOutput("a", raw);
    tick(5_000);
    timers.shift()!.run();
    // Segunda tentativa também não passou: cartão com as opções, sem spinner.
    expect(pressEnter).toHaveBeenCalledTimes(2);
    const stuck = chat.state("a").cliPrompt!;
    expect(stuck).toMatchObject({ kind: "theme", stuck: true, options: ["Auto (match terminal)", "Dark mode", "Light mode"] });
    expect(chat.state("a").status).toBe("waiting");
    chat.onOutput("a", raw);
    tick(10_000);
    expect(timers).toEqual([]);
    expect(pressEnter).toHaveBeenCalledTimes(2);
    expect(chat.state("a").cliPrompt?.stuck).toBe(true);
    // Escolha do usuário: o cursor está em "Dark mode"; "Light mode" é uma seta para baixo e Enter.
    expect(chat.promptAction("a", { kind: "chooseOption", index: 2 })).toEqual({ ok: true });
    expect(writeKeys.mock.calls.map((call) => call[1])).toEqual(["\x1b[B", "\r"]);
    // A tela seguinte limpa o cartão e zera as tentativas.
    chat.onOutput("a", "\x1b[2J\x1b[HDo you trust the files in this folder?\n\u276f 1. Yes, proceed\n  2. No, exit");
    expect(chat.state("a").cliPrompt?.kind).toBe("trust-folder");
  });

  it("protocol failed: never sends the message to the TUI, shows the reason and clears on retry", () => {
    const { chat, submit } = setup();
    chat.onIdle("a");
    chat.markProtocolFailure("a", { agent: "kiro", kind: "acp", reason: "esta versão do CLI não tem modo ACP" });
    expect(chat.state("a").protocolFailure).toMatchObject({ agent: "kiro", kind: "acp", reason: "esta versão do CLI não tem modo ACP" });
    const result = chat.send("a", "oi");
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Não consegui abrir o Kiro pelo protocolo. Motivo: esta versão do CLI não tem modo ACP. Use "Tentar de novo".');
    chat.onIdle("a");
    expect(submit).not.toHaveBeenCalled();
    chat.clearProtocolFailure("a");
    expect(chat.state("a").protocolFailure).toBeUndefined();
  });

  it("does not re-send the theme Enter when the screen moved on before the 5 s check", () => {
    const pressEnter = vi.fn();
    const timers: Array<() => void> = [];
    const { chat } = setup({ pressEnter, pane: () => ({ agent: "claude", cwd: "/w" }), schedule: (run) => { timers.push(run); return () => {}; } });
    chat.onOutput("a", "\x1b[2J\x1b[HChoose the text style\n\u276f 1. Dark mode\n  2. Light mode");
    chat.onOutput("a", "\x1b[2J\x1b[H> ");
    timers.forEach((run) => run());
    expect(pressEnter).toHaveBeenCalledTimes(1);
    expect(chat.state("a").cliPrompt).toBeUndefined();
  });

  it("shows only translated CLI start/stop lines and filters terminal noise", () => {
    const { chat, rows } = setup();
    rows.push({ id: "s1", from_pane: "codebrain:hooks", to_pane: "a", content: "Sessão iniciada · kiro", type: "session_started", created_at: 1 });
    rows.push({ id: "s2", from_pane: "codebrain:hooks", to_pane: "a", content: "evento interno", type: "pane_idle", created_at: 2 });
    rows.push({ id: "r1", from_pane: "a", to_pane: "operator", content: "Select login method:\n1. Claude account with subscription", type: "answer", created_at: 3 });
    rows.push({ id: "r2", from_pane: "a", to_pane: "operator", content: "Press Enter to continue\nTudo certo.", type: "answer", created_at: 4 });
    rows.push({ id: "s3", from_pane: "codebrain:hooks", to_pane: "a", content: "Sessão finalizada · código 1", type: "session_ended", created_at: 5 });
    const { messages } = chat.history("a");
    expect(messages.map((message) => [message.role, message.text])).toEqual([
      ["system", "Kiro iniciado"],
      ["agent", "Tudo certo."],
      ["system", "Kiro encerrado"],
    ]);
    expect(messages[0].event).toEqual({ kind: "cli-started", agent: "kiro" });
    expect(messages[2].event).toEqual({ kind: "cli-exited", agent: "kiro", exitCode: 1 });
    expect(chat.state("a").preview).toBe("Tudo certo.");
  });
});

describe("ChatService structured transport (C1.6)", () => {
  it("serves live updates for concurrent agents without rereading their stored conversations", () => {
    const conversation = vi.fn(() => ({ ok: true, messages: [] }));
    const { chat, emitUpdated, tick } = setup({ conversation });
    const ids = Array.from({ length: 24 }, (_, i) => `${["codex", "claude", "acp"][i % 3]}-${i}`);
    for (const paneId of ids) chat.onStructured(paneId, { type: "turn-started", turnId: paneId });
    conversation.mockClear();
    for (let n = 0; n < 8; n++) {
      tick(250);
      for (const paneId of ids) {
        chat.onStructured(paneId, { type: "message-delta", itemId: "response", text: "." });
        expect(chat.liveHistory(paneId)).toMatchObject([{ text: ".".repeat(n + 1), streaming: true }]);
      }
    }
    expect(conversation).not.toHaveBeenCalled();
    expect(emitUpdated).toHaveBeenCalledWith(ids[0], true);
    chat.onStructured(ids[0], { type: "turn-completed", turnId: ids[0], status: "completed" });
    expect(chat.liveHistory(ids[0])).toEqual([]);
    expect(emitUpdated).toHaveBeenLastCalledWith(ids[0]);
  });

  it("reports structured Antigravity replies without the terminal warning, but retains it for PTY", () => {
    const pane = () => ({ agent: "antigravity", cwd: "/w", name: "Gemini" });
    const acp = setup({ pane, structured: () => ({ kind: "acp", restart: vi.fn(), respondApproval: vi.fn() }) });
    const pty = setup({ pane });
    expect(acp.chat.state("a")).toMatchObject({ transport: "acp", capabilities: { nativeTranscript: true } });
    expect(pty.chat.state("a").capabilities.nativeTranscript).toBe(false);
  });

  it.each([
    ["antigravity", "acp"],
    ["gemini", "acp"],
    ["codex", "codex-app-server"],
    ["claude", "claude-sdk"],
  ] as const)("publishes and persists a %s response with a reused message ID", (agent, kind) => {
    const pane = () => ({ agent, cwd: "/w", name: agent });
    const { chat, emitUpdated, rows } = setup({ pane, structured: () => ({ kind, restart: vi.fn(), respondApproval: vi.fn() }) });
    chat.onIdle("a");
    chat.send("a", "Olá");
    chat.onStructured("a", { type: "turn-started", turnId: "t1" });
    chat.onStructured("a", { type: "message-delta", itemId: "i1", text: "Raciocínio interno", thinking: true });
    chat.onStructured("a", { type: "message-delta", itemId: "i1", text: "Oi!" });
    expect(chat.history("a").messages).toContainEqual(expect.objectContaining({ role: "agent", text: "Oi!", streaming: true }));
    chat.onStructured("a", { type: "message", itemId: "i1", text: "Oi!" });
    chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "completed" });
    const replies = chat.history("a").messages.filter((message) => message.role === "agent");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ text: "Oi!" });
    expect(rows.filter(row => row.type === "answer").map(row => row.content)).toEqual(["Oi!"]);
    expect(emitUpdated).toHaveBeenCalledWith("a");
  });
  function structuredSetup(extra: Partial<ChatDeps> = {}) {
    const respondApproval = vi.fn(async () => ({ ok: true }));
    const restart = vi.fn(async () => {});
    const recordUsage = vi.fn();
    const ctx = setup({ structured: (paneId) => (paneId === "a" ? { kind: "claude-sdk", respondApproval, restart } : undefined), recordUsage, ...extra });
    return { ...ctx, respondApproval, restart, recordUsage };
  }

  it("persiste falhas de turno sem expor detalhes sensíveis, inclusive com histórico nativo", () => {
    const { chat, rows } = structuredSetup({ transcriptFile: () => "/native.jsonl" });
    chat.onStructured("a", { type: "turn-started", turnId: "t1" });
    chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "failed", error: "token-secreto" });
    expect(rows.at(-1)).toMatchObject({ type: "error", content: "Não foi possível concluir a resposta do agente." });
    expect(chat.history("a").messages).toContainEqual(expect.objectContaining({ text: "Não foi possível concluir a resposta do agente." }));
    expect(JSON.stringify(rows)).not.toContain("token-secreto");
  });

  it("não duplica falha de turno quando há cartão de login", () => {
    const { chat, rows } = structuredSetup();
    chat.onStructured("a", { type: "login-required", reason: "not-logged-in" });
    chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "failed", error: "auth" });
    expect(rows.filter((row) => row.type === "error")).toHaveLength(0);
  });

  it("faz o login do Codex pelo transporte da conversa e libera a fila ao concluir", async () => {
    const login = vi.fn(async () => ({ ok: true }));
    const openExternal = vi.fn();
    const start = vi.fn();
    const { chat, submit } = structuredSetup({
      pane: () => ({ agent: "codex", cwd: "/w", name: "Codex" }),
      structured: () => ({ kind: "codex-app-server", login, restart: vi.fn(), respondApproval: vi.fn() }),
      loginSessions: { start, action: vi.fn(), stop: vi.fn() },
      openExternal,
    });
    chat.onIdle("a");
    chat.onStructured("a", { type: "login-required", reason: "not-logged-in" });
    expect(chat.send("a", "olá")).toMatchObject({ queued: true });
    const choice = { kind: "chooseOption", index: 0 } as const;
    await expect(chat.structuredLoginAction("a", choice)).resolves.toEqual({ ok: true });
    expect(login).toHaveBeenCalledWith(choice);
    expect(start).not.toHaveBeenCalled();
    const url = "https://auth.openai.com/oauth/authorize";
    chat.onStructured("a", { type: "login-required", reason: "in-progress", url });
    await expect(chat.structuredLoginAction("a", { kind: "openUrl" })).resolves.toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledWith(url);
    chat.onStructured("a", { type: "login-completed" });
    expect(submit).toHaveBeenCalledWith("a", "olá");
  });

  it("streams the reply live, then saves it to the mailbox without a native transcript", () => {
    const { chat, rows, deps } = structuredSetup();
    chat.onIdle("a");
    chat.send("a", "oi");
    expect(deps.beginTurn).not.toHaveBeenCalled();
    chat.onStructured("a", { type: "turn-started", turnId: "t1" });
    chat.onStructured("a", { type: "message-delta", itemId: "i1", text: "Ol" });
    chat.onStructured("a", { type: "message-delta", itemId: "i1", text: "á" });
    chat.onStructured("a", { type: "step", step: { id: "s1", name: "Bash", summary: "ls", status: "running" } });
    const live = chat.history("a").messages.find((message) => message.id === "live:reply:i1");
    expect(live).toMatchObject({ role: "agent", text: "Olá", streaming: true, steps: [{ id: "s1", status: "running" }] });
    expect(chat.state("a")).toMatchObject({ status: "working", transport: "claude-sdk", capabilities: { interrupt: true } });

    chat.onStructured("a", { type: "message", itemId: "i1", text: "Olá!" });
    chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "completed" });
    expect(rows.at(-1)).toMatchObject({ from_pane: "a", to_pane: "operator", type: "answer", content: "Olá!", parent_id: rows[0].id });
    chat.onIdle("a");
    const messages = chat.history("a").messages;
    expect(messages.some((message) => message.streaming)).toBe(false);
    expect(messages.filter((message) => message.role === "agent").map((message) => message.text)).toEqual(["Olá!"]);
    expect(chat.state("a").status).toBe("idle");
  });

  it("shows approvals as waiting, holds the queue and answers through the transport", async () => {
    const { chat, submit, respondApproval } = structuredSetup();
    chat.onIdle("a");
    chat.send("a", "apague");
    chat.onStructured("a", { type: "turn-started", turnId: "t1" });
    const approval = { id: "perm_1", paneId: "a", kind: "command" as const, title: "rm a.txt", options: [{ id: "allow-once", kind: "allow-once" as const, label: "Permitir" }, { id: "reject-once", kind: "reject-once" as const, label: "Recusar" }], createdAt: 1 };
    chat.onStructured("a", { type: "approval-request", approval });
    expect(chat.state("a")).toMatchObject({ status: "waiting", approvals: [{ id: "perm_1", title: "rm a.txt" }] });
    expect(chat.send("a", "depois")).toMatchObject({ queued: true });

    await expect(chat.respondApproval("a", "perm_1", "nope")).resolves.toMatchObject({ ok: false });
    await expect(chat.respondApproval("a", "perm_1", "allow-once")).resolves.toEqual({ ok: true });
    expect(respondApproval).toHaveBeenCalledWith("perm_1", "allow-once");
    expect(chat.state("a").approvals).toBeUndefined();
    await expect(chat.respondApproval("a", "perm_1", "allow-once")).resolves.toMatchObject({ ok: false });
    chat.onStructured("a", { type: "turn-completed", turnId: "t1", status: "completed" });
    chat.onIdle("a");
    expect(submit).toHaveBeenLastCalledWith("a", "depois");
  });

  it("modo YOLO aprova sozinho pedidos de permissão, mas não responde perguntas", async () => {
    const { chat, respondApproval } = structuredSetup({ autoApprove: (paneId) => paneId === "a" });
    const options = [{ id: "reject", kind: "reject-once" as const, label: "Recusar" }, { id: "once", kind: "allow-once" as const, label: "Permitir" }, { id: "always", kind: "allow-always" as const, label: "Sempre" }];
    chat.onStructured("a", { type: "approval-request", approval: { id: "perm_1", paneId: "a", kind: "command" as const, title: "rm a.txt", options, createdAt: 1 } });
    await vi.waitFor(() => expect(respondApproval).toHaveBeenCalledWith("perm_1", "once"));
    await vi.waitFor(() => expect(chat.state("a").approvals).toBeUndefined());
    chat.onStructured("a", { type: "approval-request", approval: { id: "q_1", paneId: "a", kind: "question" as const, title: "Qual?", options, createdAt: 2 } });
    await Promise.resolve();
    expect(respondApproval).not.toHaveBeenCalledWith("q_1", expect.anything());
    expect(chat.state("a").approvals).toEqual([expect.objectContaining({ id: "q_1" })]);
  });

  it("sem modo YOLO o pedido espera o cartão", async () => {
    const { chat, respondApproval } = structuredSetup({ autoApprove: () => false });
    chat.onStructured("a", { type: "approval-request", approval: { id: "perm_2", paneId: "a", kind: "command" as const, title: "ls", options: [{ id: "once", kind: "allow-once" as const, label: "Permitir" }], createdAt: 1 } });
    await Promise.resolve();
    expect(respondApproval).not.toHaveBeenCalled();
    expect(chat.state("a").approvals).toEqual([expect.objectContaining({ id: "perm_2" })]);
  });

  it("turns login-required into the login card and ignores TUI-like text in the log", () => {
    const login = vi.fn();
    const { chat } = structuredSetup({ emitLogin: login });
    chat.onOutput("a", "Select login method:\r\n❯ 1. Claude account with subscription\r\n");
    expect(chat.state("a").login).toBeUndefined();
    chat.onStructured("a", { type: "login-required", reason: "not-logged-in", acceptsApiKey: true });
    expect(chat.state("a")).toMatchObject({ status: "waiting", login: { reason: "not-logged-in", acceptsApiKey: true, agent: "kiro" } });
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("saving an API key clears the card and reopens the session", async () => {
    const saveApiKey = vi.fn(() => ({ ok: true }));
    const { chat, restart } = structuredSetup({ saveApiKey });
    chat.onStructured("a", { type: "login-required", reason: "not-logged-in", acceptsApiKey: true });
    await expect(chat.structuredLoginAction("a", { kind: "saveApiKey", apiKey: "sk-ant-123" })).resolves.toEqual({ ok: true });
    expect(saveApiKey).toHaveBeenCalledWith("kiro", "sk-ant-123");
    expect(restart).toHaveBeenCalled();
    expect(chat.state("a").login).toBeUndefined();
  });

  it("runs the private login session and mirrors its screen into the card", async () => {
    const stop = vi.fn();
    const action = vi.fn(() => ({ ok: true }));
    const start = vi.fn(async () => ({ id: "L1", agent: "kiro", status: "running" as const }));
    const { chat, restart } = structuredSetup({ loginSessions: { start, action, stop } });
    chat.onStructured("a", { type: "login-required", reason: "not-logged-in" });
    await expect(chat.structuredLoginAction("a", { kind: "chooseOption", index: 0 })).resolves.toEqual({ ok: true });
    expect(start).toHaveBeenCalledWith("kiro");
    chat.onLoginSession({ id: "L1", agent: "kiro", status: "running", login: { paneId: "L1", agent: "kiro", reason: "select-method", detectedAt: 1, options: ["Claude account", "API key"] } });
    expect(chat.state("a").login).toMatchObject({ reason: "select-method", options: ["Claude account", "API key"] });
    await chat.structuredLoginAction("a", { kind: "chooseOption", index: 1 });
    expect(action).toHaveBeenCalledWith("L1", { kind: "chooseOption", index: 1 });
    chat.onLoginSession({ id: "L1", agent: "kiro", status: "done" });
    await Promise.resolve();
    expect(chat.state("a").login).toBeUndefined();
    expect(restart).toHaveBeenCalled();
  });

  it("records turn usage", () => {
    const { chat, recordUsage } = structuredSetup();
    chat.onStructured("a", { type: "usage", input: 1, output: 2, cacheRead: 3, cacheWrite: 4, costUsd: 0.5 });
    expect(recordUsage).toHaveBeenCalledWith("a", { type: "usage", input: 1, output: 2, cacheRead: 3, cacheWrite: 4, costUsd: 0.5 });
  });
});

describe("delegated tasks", () => {
  const instruction = '[MESSAGE from QA (b) | TASK] Revisar OAuth\n\nSender now: working\nCodebrain reply: tool_invoke({"arguments":{"replyTo":"amsg_1"}})';
  async function delegated() {
    const deliver = vi.fn(async () => "now" as const);
    const data = setup({ deliver, maskResult: async text => text.replace("SECRET", "***") });
    data.rows.push({ id: "amsg_1", from_pane: "b", to_pane: "a", content: "Revisar OAuth", type: "task", created_at: 1000 });
    await data.chat.deliverFromAgent("a", instruction);
    data.chat.onStructured("a", { type: "turn-started", turnId: "1" });
    data.chat.onStructured("a", { type: "message", itemId: "progress", text: "Começando" });
    data.chat.onStructured("a", { type: "message", itemId: "end", text: "Revisei SECRET" });
    return { ...data, deliver };
  }

  it("returns the masked final answer once when no handoff was submitted", async () => {
    const { chat, rows, deliver } = await delegated();
    rows.push({ id: "progress", from_pane: "a", to_pane: "b", type: "update", content: "Em progresso", created_at: 1001 });
    expect(chat.state("b").awaiting[0].status).not.toBe("answered");
    chat.onStructured("a", { type: "turn-completed", turnId: "1", status: "completed" });
    await Promise.resolve();
    expect(rows.filter(row => row.type === "result")).toEqual([expect.objectContaining({ from_pane: "a", to_pane: "b", parent_id: "amsg_1", content: "Revisei ***" })]);
    expect(deliver).toHaveBeenLastCalledWith("b", expect.stringContaining("Revisei ***"));
    expect(chat.state("b").awaiting[0].status).toBe("answered");
  });

  it.each(["explicit", "human", "interrupted"])("skips automatic return for %s", async mode => {
    const { chat, rows, deliver } = await delegated();
    if (mode === "explicit") rows.push({ id: "answer", from_pane: "a", to_pane: "b", parent_id: "amsg_1", type: "result", content: "Entregue", created_at: 1000 });
    if (mode === "human") rows.push({ id: "user", from_pane: "operator", to_pane: "a", type: "question", content: "Outro assunto", created_at: 1000 });
    chat.onStructured("a", { type: "turn-completed", turnId: "1", status: mode === "interrupted" ? "interrupted" : "completed" });
    await Promise.resolve();
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});
