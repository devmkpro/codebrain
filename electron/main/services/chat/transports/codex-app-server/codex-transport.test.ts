import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexAppServerTransport } from "./codex-transport";
import { codexApproval, codexCommandText, codexNotificationEvents, codexPolicy } from "./codex-events";
import { ReplayProcess, loadFixture } from "../__fixtures__/replay";
import type { TransportEvent, TransportStartOptions } from "../types";

const CWD = "C:\\sandbox\\projeto-teste";
const SIGNED_IN = { "account/read": { account: { type: "apiKey" }, requiresOpenaiAuth: false } };

it("grants Git metadata writes only for repositories in writable folders", () => {
  const workspace = mkdtempSync(join(tmpdir(), "cb-git-roots-"));
  try {
    const repository = join(workspace, "repo");
    const linked = join(workspace, "linked");
    const readOnly = join(workspace, "read-only");
    mkdirSync(join(repository, ".git"), { recursive: true });
    mkdirSync(linked);
    writeFileSync(join(linked, ".git"), `gitdir: ${join(repository, ".git")}`);
    mkdirSync(join(readOnly, ".git"), { recursive: true });
    expect(codexPolicy({
      mode: "workspace-plus",
      folders: [{ path: readOnly, access: "read" }, { path: linked, access: "write" }],
    }, false, repository).sandboxPolicy).toMatchObject({
      type: "workspaceWrite",
      writableRoots: [linked, join(repository, ".git")],
      networkAccess: false,
    });
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

function setup(fixture: string | ReturnType<typeof loadFixture>, options: Partial<TransportStartOptions> = {}, fallback: Record<string, unknown> = SIGNED_IN) {
  const rows = typeof fixture === "string" ? loadFixture(fixture) : fixture;
  const proc = new ReplayProcess(rows, { fallback });
  const spawns: Array<{ command: string; args: string[]; cwd: string }> = [];
  const transport = new CodexAppServerTransport(
    { paneId: "pane-1", agent: "codex", cwd: CWD, ...options },
    { spawn: (command, args, opts) => { spawns.push({ command, args, cwd: opts.cwd }); return proc; }, now: () => 1_000 },
  );
  const events: TransportEvent[] = [];
  transport.onEvent((event) => events.push(event));
  return { transport, proc, events, spawns };
}

/** Ids e texto gravados na fixture de texto (sonda com "oi"). */
function textFixture() {
  const rows = loadFixture("codex-turn-text.jsonl");
  const thread = rows.find((row) => row.dir === "in" && row.msg.result?.thread)!.msg.result.thread.id as string;
  const turn = rows.find((row) => row.msg.method === "turn/started")!.msg.params.turn.id as string;
  const reply = rows.find((row) => row.msg.method === "item/completed" && row.msg.params.item.type === "agentMessage")!.msg.params.item;
  return { thread, turn, replyId: reply.id as string, replyText: reply.text as string };
}

async function until(check: () => boolean, label = "condição", timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Tempo esgotado esperando ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("codex app-server: tradução de eventos", () => {
  it("tira o invólucro do PowerShell do comando", () => {
    expect(codexCommandText({ command: "\"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe\" -Command 'echo ''oi'''" })).toBe("echo 'oi'");
    expect(codexCommandText({ command: "x", commandActions: [{ type: "unknown", command: "echo mock-shell-ok" }] })).toBe("echo mock-shell-ok");
  });

  it("aplica a política de pastas do C5 na sandbox do Codex", () => {
    expect(codexPolicy(undefined)).toEqual({ sandbox: "danger-full-access", sandboxPolicy: { type: "dangerFullAccess" }, approvalPolicy: "never" });
    expect(codexPolicy({ mode: "full", folders: [] }).approvalPolicy).toBe("never");
    const workspace = codexPolicy({ mode: "workspace", folders: [] });
    expect(workspace.sandbox).toBe("workspace-write");
    expect(workspace.approvalPolicy).toBe("on-request");
    expect(workspace.sandboxPolicy).toMatchObject({ type: "workspaceWrite", writableRoots: [], networkAccess: false });
    const plus = codexPolicy({ mode: "workspace-plus", folders: [{ path: "D:\\docs", access: "read" }, { path: "D:\\out", access: "write" }] });
    expect(plus.sandboxPolicy).toMatchObject({ writableRoots: ["D:\\out"] });
  });

  it("segue o agentCommandApproval: ask pede aprovação mesmo em acesso total, auto nunca pede", () => {
    expect(codexPolicy(undefined, false).approvalPolicy).toBe("on-request");
    expect(codexPolicy({ mode: "workspace", folders: [] }, true)).toMatchObject({ sandbox: "workspace-write", approvalPolicy: "never" });
  });

  it("transforma o pedido de aprovação gravado em cartão", () => {
    const request = loadFixture("codex-turn-command-approval.jsonl").find((row) => row.msg.method === "item/commandExecution/requestApproval")!.msg;
    const entry = codexApproval(request.method, String(request.id), request.params, "pane-1", 5)!;
    expect(entry.approval).toMatchObject({ id: "0", paneId: "pane-1", kind: "command", title: "echo mock-shell-ok", stepId: "call_1797164838681", createdAt: 5 });
    expect(entry.approval.options.map((option) => [option.id, option.kind])).toEqual([["accept", "allow-once"], ["amend-1", "allow-always"], ["cancel", "reject-always"]]);
    expect(entry.answers["amend-1"]).toEqual({ decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["echo", "mock-shell-ok"] } } });
    expect(entry.cancel).toEqual({ decision: "cancel" });
  });

  it("ignora eventos de outra thread e avisos de metadados de modelo", () => {
    expect(codexNotificationEvents("item/agentMessage/delta", { threadId: "outra", itemId: "m", delta: "x" }, "minha")).toEqual([]);
    expect(codexNotificationEvents("warning", { threadId: "t", message: "Model metadata for `mock-model` not found." }, "t")).toEqual([]);
    expect(codexNotificationEvents("error", { error: { message: "x" }, willRetry: true, threadId: "t" }, "t")).toEqual([{ type: "warning", message: "x" }]);
  });

  it("vira login quando o turno falha com 401", () => {
    const events = codexNotificationEvents("turn/completed", { threadId: "t", turn: { id: "u", status: "failed", error: { message: "unexpected status 401 Unauthorized" } } }, "t");
    expect(events[0]).toMatchObject({ type: "login-required", reason: "expired" });
    expect(events[1]).toMatchObject({ type: "turn-completed", status: "failed" });
  });
});

describe("codex app-server: transporte com tráfego real", () => {
  it("envia a instrução ao turno ativo sem iniciar outro turno", async () => {
    const activeTurn = { id: "turn-active" };
    const { transport, proc } = setup("codex-turn-text.jsonl", {}, { ...SIGNED_IN, "turn/steer": { turnId: activeTurn.id } });
    const { sessionId } = await transport.start();
    proc.push({ method: "turn/started", params: { threadId: sessionId, turn: activeTurn } });
    await until(() => transport.busy);
    await transport.steer({ text: "comece pelos testes", messageId: "queued-1" });
    expect(proc.sent.find((message) => message.method === "turn/steer")?.params).toEqual({
      threadId: sessionId,
      expectedTurnId: activeTurn.id,
      input: [{ type: "text", text: "comece pelos testes", text_elements: [] }],
    });
    expect(proc.sent.some((message) => message.method === "turn/start")).toBe(false);
  });

  it("abre a thread, envia a mensagem e recebe a resposta sem TUI", async () => {
    const recorded = textFixture();
    const { transport, proc, events, spawns } = setup("codex-turn-text.jsonl");
    const { sessionId } = await transport.start();
    expect(sessionId).toBe(recorded.thread);
    expect(spawns[0]).toMatchObject({ command: "codex", args: ["app-server"], cwd: CWD });
    await transport.send({ text: "oi", messageId: "msg-1" });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    const turnStart = proc.sent.find((msg) => msg.method === "turn/start")!;
    expect(turnStart.params).toMatchObject({ threadId: sessionId, clientUserMessageId: "msg-1", input: [{ type: "text", text: "oi", text_elements: [] }], cwd: CWD, approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } });
    const deltas = events.filter((event) => event.type === "message-delta").map((event) => (event as { text: string }).text).join("");
    expect(deltas).toBe(recorded.replyText);
    expect(recorded.replyText).toBe("Resposta do modelo falso para: oi");
    expect(events).toContainEqual({ type: "message", itemId: recorded.replyId, role: "agent", text: recorded.replyText });
    expect(events.at(-1)).toEqual({ type: "turn-completed", turnId: recorded.turn, status: "completed" });
    // Uso do turno para a página Uso: totais da thread no fim menos no início.
    expect(events.at(-2)).toEqual({ type: "usage", input: 10, output: 5 });
    // Nada de tela do TUI: nenhum evento traz texto de banner, login ou "Press Enter".
    expect(JSON.stringify(events)).not.toMatch(/Press Enter|Trust this folder|Choose the text style/i);
    expect(transport.busy).toBe(false);
    expect(proc.unexpected).toEqual([]);
  });

  it("permissionMode ask manda on-request ao app-server", async () => {
    const { transport, proc } = setup("codex-turn-text.jsonl", { permissionMode: "ask" });
    await transport.start();
    expect(proc.sent.find((msg) => msg.method === "thread/start")!.params).toMatchObject({ approvalPolicy: "on-request", sandbox: "danger-full-access" });
  });

  it("leva a aprovação do comando ao cartão e devolve a escolha", async () => {
    const { transport, proc, events } = setup("codex-turn-command-approval.jsonl", { folderAccess: { mode: "workspace", folders: [] } });
    await transport.start();
    expect(proc.sent.find((msg) => msg.method === "thread/start")!.params).toMatchObject({ cwd: CWD, sandbox: "workspace-write", approvalPolicy: "on-request", approvalsReviewer: "user" });
    await transport.send({ text: "teste RUN_ESCALATED", messageId: "msg-2" });
    await until(() => events.some((event) => event.type === "approval-request"), "aprovação");
    expect(events.find((event) => event.type === "step")).toMatchObject({ step: { id: "call_1797164838681", name: "shell", summary: "echo mock-shell-ok", status: "running" } });
    expect(transport.busy).toBe(true);
    expect(await transport.respondApproval("0", "nao-existe")).toEqual({ ok: false, error: "Opção inválida." });
    expect(await transport.respondApproval("0", "accept")).toEqual({ ok: true });
    expect(await transport.respondApproval("0", "accept")).toMatchObject({ ok: false });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    expect(proc.sent).toContainEqual({ jsonrpc: "2.0", id: 0, result: { decision: "accept" } });
    const steps = events.filter((event) => event.type === "step").map((event) => (event as any).step);
    expect(steps.at(-1)).toEqual({ id: "call_1797164838681", name: "shell", summary: "echo mock-shell-ok", status: "done", output: "mock-shell-ok" });
    expect(events.filter((event) => event.type === "approval-resolved")).toEqual([{ type: "approval-resolved", id: "0" }]);
    expect(proc.sent.find((msg) => msg.method === "turn/start")!.params.sandboxPolicy).toMatchObject({ type: "workspaceWrite", writableRoots: [] });
  });

  it("pede login pelo cartão quando o Codex não tem conta, sem abrir TUI", async () => {
    const recorded = loadFixture("codex-signed-out.jsonl");
    const byId = (dir: string, id: number) => recorded.find((row) => row.dir === dir && row.msg.id === id && !row.msg.method === (dir === "in"))!;
    const outMethod = (method: string) => recorded.find((row) => row.dir === "out" && row.msg.method === method)!;
    const inMethod = (method: string) => recorded.find((row) => row.dir === "in" && row.msg.method === method)!;
    // A sonda mandou tudo de uma vez; aqui a ordem é a de um cliente que espera cada resposta.
    const rows = [outMethod("initialize"), byId("in", 1), outMethod("initialized"), outMethod("account/read"), byId("in", 2), outMethod("thread/start"), inMethod("remoteControl/status/changed"), byId("in", 3)];
    const { transport, events } = setup(rows, {}, {});
    await transport.start();
    expect(events).toContainEqual({ type: "login-required", reason: "not-logged-in", options: ["Sign in with ChatGPT", "Use an API key"], acceptsApiKey: true });
    expect(events.find((event) => event.type === "session")).toEqual({ type: "session", sessionId: "01a26f62-1b19-7811-9cfe-4dfda8d3536e" });
  });

  it("inicia o login do ChatGPT pelo protocolo e devolve o link", async () => {
    const { transport, proc, events } = setup("codex-turn-text.jsonl", {}, { ...SIGNED_IN, "account/login/start": { type: "chatgpt", loginId: "L1", authUrl: "https://auth.openai.com/oauth/authorize?x=1" }, "account/login/cancel": {} });
    await transport.start();
    expect(await transport.loginAction({ kind: "chooseOption", index: 0 })).toEqual({ ok: true });
    expect(proc.sent.find((msg) => msg.method === "account/login/start")!.params).toEqual({ type: "chatgpt" });
    expect(events).toContainEqual({ type: "login-required", reason: "in-progress", url: "https://auth.openai.com/oauth/authorize?x=1", acceptsApiKey: true });
    proc.push({ method: "account/login/completed", params: { loginId: "L1", success: true, error: null } });
    expect(events.at(-1)).toEqual({ type: "login-completed" });
    // A chave nunca vai para o auth.json do usuário: o Codebrain guarda e reabre.
    expect(await transport.loginAction({ kind: "saveApiKey", apiKey: "sk-test" })).toMatchObject({ ok: false, restartRequired: true });
    expect(proc.sent.some((msg) => JSON.stringify(msg).includes("sk-test"))).toBe(false);
  });

  it("entrega pastas de escrita extras, modelo, instruções e o MCP do Codebrain", async () => {
    const { transport, proc } = setup("codex-turn-text.jsonl", {
      model: "gpt-5.5",
      instructions: "Você é o agente Backend.",
      folderAccess: { mode: "workspace-plus", folders: [{ path: "D:\\lib", access: "read" }, { path: "D:\\out", access: "write" }] },
      mcpServers: [{ name: "codebrain", url: "http://127.0.0.1:61203/mcp" }, { name: "tool", command: "tool.exe", args: ["--stdio"] }],
    });
    await transport.start();
    const start = proc.sent.find((msg) => msg.method === "thread/start")!.params;
    expect(start).toMatchObject({ model: "gpt-5.5", developerInstructions: "Você é o agente Backend.", sandbox: "workspace-write" });
    expect(start.config).toEqual({
      "sandbox_workspace_write.writable_roots": ["D:\\out"],
      "mcp_servers.codebrain": { url: "http://127.0.0.1:61203/mcp", default_tools_approval_mode: "approve" },
      "mcp_servers.tool": { command: "tool.exe", args: ["--stdio"] },
    });
    await transport.send({ text: "oi", messageId: "m", attachments: [{ kind: "image", name: "a.png", path: "C:\\img\\a.png" }, { kind: "file", name: "b.txt", path: "C:\\f\\b.txt" }] });
    const turn = proc.sent.find((msg) => msg.method === "turn/start")!.params;
    expect(turn.sandboxPolicy.writableRoots).toEqual(["D:\\out"]);
    expect(turn.input).toEqual([{ type: "text", text: "oi\n\nArquivos anexados:\n- C:\\f\\b.txt", text_elements: [] }, { type: "localImage", path: "C:\\img\\a.png" }]);
  });

  it("retoma a thread anterior e marca o histórico como replay", async () => {
    const rows = loadFixture("codex-turn-text.jsonl").slice(0, 3);
    const { transport, events, proc } = setup(rows, { resumeSessionId: "thr-old" }, {
      ...SIGNED_IN,
      "thread/resume": { thread: { id: "thr-old", turns: [{ id: "t0", items: [{ type: "userMessage", id: "u0", content: [{ type: "text", text: "pergunta" }] }, { type: "agentMessage", id: "a0", text: "resposta" }] }] } },
    });
    const { sessionId } = await transport.start();
    expect(sessionId).toBe("thr-old");
    expect(proc.sent.find((msg) => msg.method === "thread/resume")!.params).toMatchObject({ threadId: "thr-old", cwd: CWD });
    expect(events).toContainEqual({ type: "session", sessionId: "thr-old", resumed: true });
    expect(events).toContainEqual({ type: "message", itemId: "u0", role: "user", text: "pergunta", replay: true });
    expect(events).toContainEqual({ type: "message", itemId: "a0", role: "agent", text: "resposta", replay: true });
  });

  it("interrompe o turno em andamento e cancela a aprovação pendente", async () => {
    const rows = loadFixture("codex-turn-command-approval.jsonl");
    const cut = rows.findIndex((row) => row.msg.method === "item/commandExecution/requestApproval");
    const { transport, proc, events } = setup(rows.slice(0, cut + 1), { folderAccess: { mode: "workspace", folders: [] } }, { ...SIGNED_IN, "turn/interrupt": {} });
    await transport.start();
    await transport.send({ text: "x", messageId: "m" });
    await until(() => events.some((event) => event.type === "approval-request"), "aprovação");
    await transport.interrupt();
    expect(proc.sent).toContainEqual({ jsonrpc: "2.0", id: 0, result: { decision: "cancel" } });
    expect(proc.sent.find((msg) => msg.method === "turn/interrupt")!.params).toEqual({ threadId: "01a26f5f-2db3-7d92-82f3-7c3b654d8c3d", turnId: "01a26f5f-2e4d-72f2-b6ca-fbc6f96da821" });
    proc.push({ method: "turn/completed", params: { threadId: "01a26f5f-2db3-7d92-82f3-7c3b654d8c3d", turn: { id: "01a26f5f-2e4d-72f2-b6ca-fbc6f96da821", status: "interrupted", error: null } } });
    expect(events.at(-1)).toEqual({ type: "turn-completed", turnId: "01a26f5f-2e4d-72f2-b6ca-fbc6f96da821", status: "interrupted" });
    expect(transport.busy).toBe(false);
  });

  it("recusa um segundo turno enquanto o primeiro roda", async () => {
    const rows = loadFixture("codex-turn-text.jsonl");
    const cut = rows.findIndex((row) => row.msg.method === "turn/started");
    const { transport, events } = setup(rows.slice(0, cut + 1));
    await transport.start();
    await transport.send({ text: "1", messageId: "a" });
    await until(() => events.some((event) => event.type === "turn-started"), "início");
    await expect(transport.send({ text: "2", messageId: "b" })).rejects.toThrow(/fila/);
  });

  it("fecha o turno com erro quando o processo termina", async () => {
    const rows = loadFixture("codex-turn-text.jsonl");
    const cut = rows.findIndex((row) => row.msg.method === "turn/started");
    const { transport, proc, events } = setup(rows.slice(0, cut + 1));
    await transport.start();
    await transport.send({ text: "1", messageId: "a" });
    await until(() => transport.busy && events.some((event) => event.type === "turn-started"), "início");
    proc.exit(1);
    expect(events.slice(-2)).toEqual([{ type: "turn-completed", turnId: textFixture().turn, status: "failed", error: "O Codex encerrou durante o turno." }, { type: "exit", code: 1 }]);
    await transport.dispose();
    expect(proc.killed).toBe(true);
  });
});
