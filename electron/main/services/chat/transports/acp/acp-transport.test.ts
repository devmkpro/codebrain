import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AcpTransport } from "./acp-transport";
import { acpFlavor, acpFolderArgs, clearAcpSupportCache, detectAcpSupport } from "./acp-support";
import { acpAuthMethods, acpPermission, acpToolStep, withInstructions, withoutInstructions } from "./acp-events";
import { ReplayProcess, loadFixture } from "../__fixtures__/replay";
import type { TransportEvent, TransportStartOptions } from "../types";

const CWD = "C:\\sandbox\\projeto-teste";
const GEMINI_HELP = "Options:\n  -m, --model  Model\n      --acp   Starts the agent in ACP mode\n      --experimental-acp  (deprecated)";
const support = { help: async () => GEMINI_HELP, find: () => "C:\\bin\\gemini.cmd", stamp: () => "1" };

function setup(fixture: string | ReturnType<typeof loadFixture>, options: Partial<TransportStartOptions> = {}, fallback: Record<string, unknown> = {}) {
  const rows = typeof fixture === "string" ? loadFixture(fixture) : fixture;
  const proc = new ReplayProcess(rows, { fallback });
  const spawns: Array<{ command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }> = [];
  const transport = new AcpTransport(
    { paneId: "pane-g", agent: "gemini", cwd: CWD, ...options },
    { spawn: (command, args, opts) => { spawns.push({ command, args, cwd: opts.cwd, env: opts.env }); return proc; }, support, now: () => 7 },
  );
  const events: TransportEvent[] = [];
  transport.onEvent((event) => events.push(event));
  return { transport, proc, events, spawns };
}

async function until(check: () => boolean, label = "condição", timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Tempo esgotado esperando ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const sessionOf = (name: string) => loadFixture(name).find((row) => row.dir === "in" && row.msg.result?.sessionId)!.msg.result.sessionId as string;

beforeEach(() => clearAcpSupportCache());

it.each(["gemini", "antigravity"])("releases an idle %s process and resumes the same native session", async agent => {
  vi.useFakeTimers();
  const initialized = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
  const first = new ReplayProcess([], { fallback: { initialize: initialized, "session/new": { sessionId: "kept-session" } } });
  const second = new ReplayProcess([], { fallback: { initialize: initialized, "session/load": {}, "session/prompt": { stopReason: "end_turn" } } });
  const spawn = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const transport = new AcpTransport({ paneId: "p", agent, cwd: CWD, instructions: "Regras atuais" }, { support, spawn, idleReleaseMs: 100 });
  const events: TransportEvent[] = [];
  transport.onEvent(event => events.push(event));
  try {
    await transport.start();
    await transport.send({ messageId: "first", text: "Primeiro turno" });
    await vi.advanceTimersByTimeAsync(500);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(transport.busy).toBe(true);
    const prompt = first.sent.find(message => message.method === "session/prompt")!;
    first.push({ id: prompt.id, result: { stopReason: "end_turn" } });
    await vi.advanceTimersByTimeAsync(101);
    expect(transport.sessionId).toBe("kept-session");
    expect(events.some(event => event.type === "exit")).toBe(false);
    await transport.send({ messageId: "next", text: "Retome a conversa" });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(second.sent.find(message => message.method === "session/load")?.params.sessionId).toBe("kept-session");
    expect(second.sent.some(message => message.method === "session/new")).toBe(false);
    expect(second.sent.find(message => message.method === "session/prompt")?.params.prompt[0].text)
      .toBe(withInstructions("Retome a conversa", "Regras atuais"));
  } finally {
    await transport.dispose();
    vi.useRealTimers();
  }
});

it("adiado: não abre o processo no start e retoma a sessão salva na primeira mensagem", async () => {
  const initialized = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
  const proc = new ReplayProcess([], { fallback: { initialize: initialized, "session/load": {}, "session/prompt": { stopReason: "end_turn" } } });
  const spawn = vi.fn().mockReturnValue(proc);
  const transport = new AcpTransport({ paneId: "p", agent: "antigravity", cwd: CWD, deferCodexStart: true, resumeSessionId: "saved-session" }, { support, spawn });
  try {
    expect(await transport.start()).toEqual({ sessionId: "saved-session" });
    expect(spawn).not.toHaveBeenCalled();
    await transport.send({ messageId: "m1", text: "Oi" });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(proc.sent.find(message => message.method === "session/load")?.params.sessionId).toBe("saved-session");
    expect(proc.sent.some(message => message.method === "session/new")).toBe(false);
  } finally {
    await transport.dispose();
  }
});

describe("ACP: detecção por CLI", () => {
  it("aplica o modelo escolhido ao retomar uma sessão ACP", async () => {
    const { transport, proc } = setup([], { agent: "copilot", resumeSessionId: "anterior", model: "modelo-novo", requireModel: true }, {
      initialize: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
      "session/load": { configOptions: [{ id: "model", type: "select", category: "model", currentValue: "antigo", options: [{ value: "antigo" }, { value: "modelo-novo" }] }] },
      "session/set_config_option": {},
    });
    expect((await transport.start()).sessionId).toBe("anterior");
    expect(proc.sent.find((message) => message.method === "session/set_config_option")?.params)
      .toMatchObject({ sessionId: "anterior", configId: "model", value: "modelo-novo" });
    expect(proc.sent.some((message) => message.method === "session/new")).toBe(false);
    await transport.dispose();
  });

  it("não cria outra sessão se o modelo obrigatório não existir na sessão retomada", async () => {
    const { transport, proc } = setup([], { agent: "copilot", resumeSessionId: "anterior", model: "ausente", requireModel: true }, {
      initialize: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
      "session/load": { models: { currentModelId: "antigo", availableModels: [{ modelId: "antigo" }] } },
    });
    await expect(transport.start()).rejects.toThrow();
    expect(proc.sent.some((message) => message.method === "session/new")).toBe(false);
    await transport.dispose();
  });
  it("negocia eventos do Copilot e marca falha da sessão no turno correto", async () => {
    const { transport, proc, events, spawns } = setup([], { agent: "copilot" }, {
      initialize: { protocolVersion: 1 },
      "session/new": { sessionId: "copilot-fixture" },
    });
    await transport.start();
    expect(spawns[0].env.COPILOT_AUTO_UPDATE).toBe("false");
    expect(proc.sent.find((message) => message.method === "initialize")?.params.clientCapabilities._meta)
      .toEqual({ "github.com/copilot": { events: ["session.error", "session.info"] } });
    await transport.send({ messageId: "1", text: "oi" });
    proc.push({ method: "github.com/copilot/sessionEvent", params: { sessionId: "other", type: "session.error", data: { message: "ignorar" } } });
    proc.push({ method: "github.com/copilot/sessionEvent", params: { sessionId: "copilot-fixture", type: "session.error", data: { message: "limite atingido" } } });
    const prompt = proc.sent.find((message) => message.method === "session/prompt")!;
    proc.push({ id: prompt.id, result: { stopReason: "end_turn" } });
    await until(() => events.some((event) => event.type === "turn-completed"));
    expect(events).toContainEqual(expect.objectContaining({ type: "turn-completed", status: "failed", error: "limite atingido" }));
    await transport.dispose();
  });
  it("separa a resposta do Antigravity do raciocínio com o mesmo ID do provedor", async () => {
    const { transport, proc, events } = setup([], { agent: "antigravity" }, {
      initialize: { protocolVersion: 1 },
      "session/new": { sessionId: "agy-test" },
    });
    await transport.send({ messageId: "m1", text: "Consulte os dados" });
    for (const [sessionUpdate, text] of [
      ["agent_thought_chunk", "Verificar autenticação"],
      ["agent_message_chunk", "Consulta bloqueada"],
      ["agent_message_chunk", " pela API."],
    ]) {
      proc.push({ method: "session/update", params: { sessionId: "agy-test", update: {
        sessionUpdate, messageId: "shared-provider-id", content: { type: "text", text },
      } } });
    }
    const prompt = proc.sent.find((message) => message.method === "session/prompt")!;
    proc.push({ id: prompt.id, result: { stopReason: "end_turn" } });
    await until(() => events.some((event) => event.type === "turn-completed"));
    const messages = events.filter((event) => event.type === "message");
    expect(messages).toMatchObject([
      { text: "Verificar autenticação", thinking: true },
      { text: "Consulta bloqueada pela API." },
    ]);
    expect(messages[0].itemId).not.toBe(messages[1].itemId);
    await transport.dispose();
  });

  it("abre Antigravity em ACP com estado e opções equivalentes ao OpenBot", async () => {
    const { transport, proc, spawns } = setup("gemini-acp-text.jsonl", { agent: "antigravity", env: { GEMINI_HOME: "C:\\sandbox\\gemini" } });
    await transport.start();
    expect(spawns[0].args).toEqual(["acp", "--gemini-dir=C:\\sandbox\\gemini", "--app-data-dir=antigravity-acp"]);
    expect(spawns[0].env).toMatchObject({ WSL_DISTRO_NAME: "OpenBot", AGY_CLI_DISABLE_AUTO_UPDATE: "true" });
    expect(proc.sent.find((message) => message.method === "session/new")?.params).toMatchObject({ _meta: { antigravity: { disabledTools: ["schedule", "run_workflow"] } } });
    await transport.dispose();
  });

  it("inicia Cline com backend local e atualização automática desativada", async () => {
    const { transport, spawns } = setup("gemini-acp-text.jsonl", { agent: "cline" });
    await transport.start();
    expect(spawns[0].env).toMatchObject({ CLINE_SESSION_BACKEND_MODE: "local", CLINE_NO_AUTO_UPDATE: "1" });
    await transport.dispose();
  });

  it("aplica o Gemini solicitado no Antigravity e permite outra seleção na mesma sessão", async () => {
    const model = "gemini-4-hydrogen-high";
    const next = "gemini-4-neon-high";
    const { transport, proc } = setup([], { agent: "antigravity", model, requireModel: true }, {
      initialize: { protocolVersion: 1 },
      "session/new": { sessionId: "antigravity-fixture", models: { currentModelId: next, availableModels: [{ modelId: next }, { modelId: model }] } },
      "session/set_model": {},
    });
    await transport.start();
    await transport.setModel(next);
    expect(proc.sent.filter(message => message.method === "session/set_model").map(message => message.params?.modelId)).toEqual([model, next]);
    await transport.dispose();
  });

  it("rejeita o candidato Antigravity quando o modelo pedido está ausente", async () => {
    const { transport } = setup([], { agent: "antigravity", model: "missing", requireModel: true }, {
      initialize: { protocolVersion: 1 },
      "session/new": { sessionId: "antigravity-fixture" },
    });
    await expect(transport.start()).rejects.toThrow(/não está disponível/);
    await transport.dispose();
  });

  it("does not send a retired Antigravity model to the ACP session", async () => {
    const { transport, proc } = setup([], { agent: "antigravity", model: "gemini-4-argon-high", requireModel: true }, {
      initialize: { protocolVersion: 1 },
      "session/new": {
        sessionId: "agy-test",
        configOptions: [{ id: "model", type: "select", category: "model", currentValue: "gemini-4-neon", options: [{ value: "gemini-4-neon" }] }],
      },
    });
    await expect(transport.start()).rejects.toThrow("não está disponível nesta conta");
    expect(proc.sent.some(message => message.method === "session/set_config_option")).toBe(false);
    await transport.dispose();
  });

  it("respeita a remoção de GEMINI_HOME antes de montar o comando do Antigravity", async () => {
    vi.stubEnv("GEMINI_HOME", "C:\\blocked-fixture");
    const { transport, spawns } = setup("gemini-acp-text.jsonl", { agent: "antigravity", env: { GEMINI_HOME: "" } });
    try {
      await transport.start();
      expect(spawns[0].args.join(" ")).not.toContain("blocked-fixture");
    } finally {
      vi.unstubAllEnvs();
      await transport.dispose();
    }
  });

  it("reads the Copilot model choices from grouped ACP configuration and applies them", async () => {
    const { transport, proc } = setup([], { agent: "copilot" }, {
      initialize: { protocolVersion: 1 },
      "session/new": {
        sessionId: "copilot-fixture",
        configOptions: [{
          id: "model-choice", type: "select", category: "model", currentValue: "auto",
          options: [{ value: "auto" }, { group: "Models", options: [{ value: "gpt-example" }] }],
        }],
      },
      "session/set_config_option": {},
    });
    await transport.start();
    expect(transport.modelIds).toEqual(["auto", "gpt-example"]);
    await transport.setModel("gpt-example");
    expect(proc.sent.find((message) => message.method === "session/set_config_option")?.params)
      .toMatchObject({ configId: "model-choice", value: "gpt-example" });
    await transport.dispose();
  });

  it("reconhece Kiro ACP personalizado pelo executável e escolhe o modelo via protocolo", async () => {
    const command = "C:\\Program Files\\Kiro\\KIRO-CLI.EXE";
    const { transport, proc, spawns } = setup("gemini-acp-text.jsonl", {
      agent: "custom-acp:fixture", customAcp: { command, args: ["acp"] }, model: "modelo-escolhido",
    }, { "session/set_config_option": {} });
    await transport.start();
    expect(spawns[0]).toMatchObject({ command, args: ["acp"] });
    expect(transport.capabilities.modelSwitch).toBe(true);
    expect(proc.sent.find(message => message.method === "session/set_config_option")?.params)
      .toMatchObject({ configId: "model", value: "modelo-escolhido" });
    await transport.setModel("outro-modelo");
    expect(proc.sent.filter(message => message.method === "session/set_config_option").at(-1)?.params)
      .toMatchObject({ configId: "model", value: "outro-modelo" });
    expect(acpFlavor("custom-acp:fixture", "/opt/agent/kiro-cli")).toEqual(acpFlavor("kiro"));
    expect(acpFlavor("custom-acp:fixture", "custom-agent")).toEqual({});
    await transport.dispose();
  });

  it("inicia agente personalizado com comando e argumentos distintos", async () => {
    const { transport, spawns } = setup("gemini-acp-text.jsonl", { agent: "custom-acp:abc", customAcp: { command: "my-agent", args: ["--acp", "argument with spaces"] } });
    await transport.start();
    expect(spawns[0]).toMatchObject({ command: "my-agent", args: ["--acp", "argument with spaces"] });
    await transport.dispose();
  });

  it("recusa argumentos personalizados inválidos antes de criar processo", async () => {
    const { transport, spawns } = setup("gemini-acp-text.jsonl", { agent: "custom-acp:abc", customAcp: { command: "bad\0name", args: [] } });
    await expect(transport.start()).rejects.toThrow("Configuração ACP personalizada inválida");
    expect(spawns).toHaveLength(0);
  });

  it("identifica os executáveis e argumentos de Vibe e Oh My Pi", async () => {
    expect(await detectAcpSupport("vibe", undefined, support)).toEqual({ supported: true, command: "vibe-acp", args: [] });
    expect(await detectAcpSupport("oh-my-pi", undefined, { ...support, help: async () => "Start Agent Client Protocol (ACP)" })).toEqual({ supported: true, command: "omp", args: ["acp"] });
    expect(await detectAcpSupport("mistral", undefined, { ...support, find: () => null })).toEqual({ supported: false, reason: "not-installed" });
  });

  it("usa --acp quando o --help do Gemini mostra a flag", async () => {
    expect(await detectAcpSupport("gemini", undefined, support)).toEqual({ supported: true, command: "gemini", args: ["--acp"] });
  });

  it("cai para --experimental-acp nas versões antigas", async () => {
    const old = { ...support, help: async () => "  --experimental-acp  Starts the agent in ACP mode" };
    expect(await detectAcpSupport("gemini-cli", undefined, old)).toMatchObject({ supported: true, args: ["--experimental-acp"] });
  });

  it("recusa versão sem ACP, CLI ausente e CLI desconhecido", async () => {
    expect(await detectAcpSupport("gemini", undefined, { ...support, help: async () => "  -m, --model" })).toMatchObject({ supported: false, reason: "no-acp-flag" });
    expect(await detectAcpSupport("kiro", undefined, { ...support, find: () => null })).toEqual({ supported: false, reason: "not-installed" });
    expect(await detectAcpSupport("shell", undefined, support)).toEqual({ supported: false, reason: "unknown-agent" });
  });

  it("acha o subcomando acp do Kiro e guarda em cache", async () => {
    let calls = 0;
    const kiro = { help: async () => { calls += 1; return "Start Agent Client Protocol (ACP) agent\n\nUsage: kiro-cli acp [OPTIONS]\n"; }, find: () => "C:\\kiro-cli.exe", stamp: () => "2" };
    expect(await detectAcpSupport("kiro", undefined, kiro)).toMatchObject({ supported: true, command: "kiro-cli", args: ["acp"] });
    await detectAcpSupport("kiro", undefined, kiro);
    expect(calls).toBe(1);
  });

  it("Kiro 3.10 real: o acp não aparece no --help principal, só em `kiro-cli acp --help`", async () => {
    const mainHelp = fs.readFileSync(path.join(__dirname, "../__fixtures__/kiro-help.txt"), "utf8");
    const acpHelp = fs.readFileSync(path.join(__dirname, "../__fixtures__/kiro-acp-help.txt"), "utf8");
    // Este era o bug: a checagem lia só o --help principal e o Kiro caía no terminal.
    expect(/^\s+acp\b/m.test(mainHelp)).toBe(false);
    const asked: string[] = [];
    const real = { help: async (_command: string, args: string[]) => { asked.push(args.join(" ")); return args[0] === "acp" ? acpHelp : mainHelp; }, find: () => "C:\\kiro-cli.exe", stamp: () => "3" };
    expect(await detectAcpSupport("kiro-cli", undefined, real)).toEqual({ supported: true, command: "kiro-cli", args: ["acp", "--agent-engine", "v2"] });
    expect(asked).toEqual(["acp --help"]);
    expect(acpFlavor("kiro")).toEqual({ modelConfigId: "model", mcpToolCallLimitMs: 120_000 });
  });

  it("explica o motivo quando o CLI não tem ACP", async () => {
    const none = { help: async () => "GitHub Copilot CLI was not found.", find: () => "C:\\copilot.exe", stamp: () => "4" };
    expect(await detectAcpSupport("copilot", undefined, none)).toMatchObject({ supported: false, reason: "no-acp-flag", detail: "copilot --help não menciona ACP" });
  });

  it("aplica pastas extras do C5 no Gemini e nada nos CLIs sem flag", () => {
    expect(acpFolderArgs("gemini", { mode: "workspace", folders: [] }, "C:\\Users\\u")).toEqual([]);
    expect(acpFolderArgs("gemini", undefined, "C:\\Users\\u")).toEqual(["--include-directories", "C:\\Users\\u"]);
    expect(acpFolderArgs("gemini", { mode: "workspace-plus", folders: [{ path: "D:\\a", access: "read" }, { path: "D:\\b", access: "write" }] }, "h")).toEqual(["--include-directories", "D:\\a", "--include-directories", "D:\\b"]);
    expect(acpFolderArgs("kiro", { mode: "workspace-plus", folders: [{ path: "D:\\a", access: "read" }] }, "h")).toEqual([]);
  });
});

describe("ACP: tradução de eventos", () => {
  it("lê os métodos de login anunciados pelo Gemini", () => {
    const init = loadFixture("gemini-acp-text.jsonl").find((row) => row.dir === "in" && row.msg.id === 1)!.msg.result;
    expect(acpAuthMethods(init).map((method) => [method.id, method.apiKey])).toEqual([["oauth-personal", false], ["gemini-api-key", true], ["vertex-ai", false], ["gateway", false]]);
  });

  it("transforma o pedido de permissão gravado em cartão", () => {
    const request = loadFixture("gemini-acp-permission.jsonl").find((row) => row.msg.method === "session/request_permission")!.msg;
    const entry = acpPermission(String(request.id), request.params, "pane-g", 3)!;
    expect(entry.approval).toMatchObject({ id: "0", kind: "command", title: "mkdir mock-dir", cwd: "C:\\sandbox\\projeto-teste", detail: "Teste", stepId: request.params.toolCall.toolCallId, createdAt: 3 });
    expect(entry.approval.options).toEqual([
      { id: "proceed_always", kind: "allow-always", label: "Permitir nesta sessão" },
      { id: "proceed_once", kind: "allow-once", label: "Permitir" },
      { id: "cancel", kind: "reject-once", label: "Não permitir" },
    ]);
    expect(entry.allowOnce).toBe("proceed_once");
  });

  it("não mostra o preâmbulo de cwd do Gemini como saída do passo", () => {
    const running = acpToolStep({ toolCallId: "t", status: "in_progress", title: "echo x", kind: "execute", content: [{ type: "content", content: { type: "text", text: "[current working directory C:\\x] (d)" } }] })!;
    expect(running.output).toBeUndefined();
    const done = acpToolStep({ toolCallId: "t", status: "completed", content: [{ type: "content", content: { type: "text", text: "x" } }] }, running)!;
    expect(done).toEqual({ id: "t", name: "execute", summary: "echo x", status: "done", output: "x" });
  });

  it("põe e tira as instruções do Codebrain do primeiro turno", () => {
    const text = withInstructions("oi", "Seja breve.");
    expect(text).toBe("<codebrain_instructions>\nSeja breve.\n</codebrain_instructions>\n\noi");
    expect(withoutInstructions(text)).toBe("oi");
    expect(withInstructions("oi", "  ")).toBe("oi");
  });
});

describe("ACP: transporte com tráfego real do Gemini CLI", () => {
  it("abre a sessão, envia a mensagem e recebe a resposta sem TUI", async () => {
    const { transport, proc, events, spawns } = setup("gemini-acp-text.jsonl", { instructions: "Você é o Backend." });
    const { sessionId } = await transport.start();
    expect(sessionId).toBe(sessionOf("gemini-acp-text.jsonl"));
    expect(spawns[0]).toMatchObject({ command: "gemini", cwd: CWD });
    expect(spawns[0].args.slice(0, 1)).toEqual(["--acp"]);
    expect(proc.sent[0].params).toMatchObject({ protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    expect(transport.capabilities).toMatchObject({ images: true, resume: true, modelSwitch: true, interrupt: true, parallelTurns: false });
    await transport.send({ text: "Diga oi", messageId: "m1" });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    const prompt = proc.sent.find((msg) => msg.method === "session/prompt")!.params;
    expect(prompt.prompt[0].text).toBe("<codebrain_instructions>\nVocê é o Backend.\n</codebrain_instructions>\n\nDiga oi");
    const message = events.find((event) => event.type === "message") as Extract<TransportEvent, { type: "message" }>;
    expect(message.text.startsWith("Resposta do modelo falso (Gemini) para:")).toBe(true);
    expect(events.some((event) => event.type === "message-delta")).toBe(true);
    expect(events.at(-1)).toEqual({ type: "turn-completed", turnId: "turn_m1", status: "completed" });
    expect(events.at(-2)).toEqual({ type: "usage", input: 10, output: 5 });
    expect(JSON.stringify(events)).not.toMatch(/Press Enter|Trust this folder|available_commands/i);
    expect(transport.busy).toBe(false);
  });

  it("mostra a ferramenta como passo, com a saída do comando", async () => {
    const { transport, events } = setup("gemini-acp-tool.jsonl");
    await transport.start();
    await transport.send({ text: "teste RUN_SHELL", messageId: "m2" });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    const steps = events.filter((event) => event.type === "step").map((event) => (event as any).step);
    expect(steps[0]).toMatchObject({ name: "execute", summary: "echo mock-shell-ok", status: "running" });
    expect(steps.at(-1)).toMatchObject({ name: "execute", summary: "echo mock-shell-ok", status: "done", output: "mock-shell-ok" });
    expect(events.find((event) => event.type === "message")).toMatchObject({ text: "Comando executado: mock-shell-ok" });
  });

  it("leva a permissão ao cartão quando o acesso é restrito", async () => {
    const { transport, proc, events } = setup("gemini-acp-permission.jsonl", { folderAccess: { mode: "workspace", folders: [] } });
    await transport.start();
    await transport.send({ text: "teste RUN_SHELL_WRITE", messageId: "m3" });
    await until(() => events.some((event) => event.type === "approval-request"), "aprovação");
    expect(transport.busy).toBe(true);
    expect(await transport.respondApproval("0", "proceed_once")).toEqual({ ok: true });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    expect(proc.sent).toContainEqual({ jsonrpc: "2.0", id: 0, result: { outcome: { outcome: "selected", optionId: "proceed_once" } } });
    expect(events.filter((event) => event.type === "approval-resolved")).toEqual([{ type: "approval-resolved", id: "0" }]);
  });

  it("responde sozinho \"permitir\" em acesso total, como o yolo de hoje", async () => {
    const { transport, proc, events } = setup("gemini-acp-permission.jsonl");
    await transport.start();
    await transport.send({ text: "teste RUN_SHELL_WRITE", messageId: "m4" });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    expect(events.some((event) => event.type === "approval-request")).toBe(false);
    expect(proc.sent).toContainEqual({ jsonrpc: "2.0", id: 0, result: { outcome: { outcome: "selected", optionId: "proceed_once" } } });
  });

  it("segue o agentCommandApproval: auto aprova no modo restrito, ask pede em acesso total", async () => {
    const auto = setup("gemini-acp-permission.jsonl", { folderAccess: { mode: "workspace", folders: [] }, permissionMode: "auto" });
    await auto.transport.start();
    await auto.transport.send({ text: "teste RUN_SHELL_WRITE", messageId: "a1" });
    await until(() => auto.events.some((event) => event.type === "turn-completed"), "fim do turno");
    expect(auto.events.some((event) => event.type === "approval-request")).toBe(false);
    const ask = setup("gemini-acp-permission.jsonl", { permissionMode: "ask" });
    await ask.transport.start();
    await ask.transport.send({ text: "teste RUN_SHELL_WRITE", messageId: "a2" });
    await until(() => ask.events.some((event) => event.type === "approval-request"), "aprovação");
    await ask.transport.dispose();
  });

  it("Kiro sem login (tráfego real): cartão de login pelo ACP, sem exceção e sem TUI", async () => {
    const kiroSupport = { help: async () => "Start Agent Client Protocol (ACP) agent", find: () => "C:\\kiro-cli.exe", stamp: () => "5" };
    const proc = new ReplayProcess(loadFixture("kiro-acp-unauthenticated.jsonl"));
    const spawns: string[][] = [];
    const transport = new AcpTransport({ paneId: "pane-k", agent: "kiro", cwd: CWD }, { spawn: (command, args) => { spawns.push([command, ...args]); return proc; }, support: kiroSupport, now: () => 1 });
    const events: TransportEvent[] = [];
    transport.onEvent((event) => events.push(event));
    expect(await transport.start()).toEqual({ sessionId: null });
    expect(spawns[0]).toEqual(["kiro-cli", "acp"]);
    expect(events).toEqual([{ type: "login-required", reason: "not-logged-in", options: ["Kiro Login"], acceptsApiKey: false }]);
    const sending = transport.send({ text: "oi", messageId: "k1" });
    // Sem login ainda: o send tenta abrir a sessão de novo e o Kiro recusa como antes.
    await until(() => proc.sent.filter((msg) => msg.method === "session/new").length === 2, "segundo session/new");
    const retry = proc.sent.filter((msg) => msg.method === "session/new")[1];
    proc.push({ jsonrpc: "2.0", id: retry.id, error: { code: -32000, message: "Authentication required. Not logged in." } });
    await expect(sending).rejects.toThrow(/Entre na conta/);
  });

  it("Kiro: escolhe o modelo por session/set_config_option configId \"model\" (flavor do OpenBot)", async () => {
    const kiroSupport = { help: async () => "Agent Client Protocol (ACP)", find: () => "C:\\kiro-cli.exe", stamp: () => "6" };
    const rows = [
      { dir: "out" as const, msg: { method: "initialize" } },
      { dir: "in" as const, msg: { jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, authMethods: [] } } },
      { dir: "out" as const, msg: { method: "session/new" } },
      { dir: "in" as const, msg: { jsonrpc: "2.0", id: 2, result: { sessionId: "k-s" } } },
    ];
    const proc = new ReplayProcess(rows, { fallback: { "session/set_config_option": {} } });
    const transport = new AcpTransport({ paneId: "pane-k", agent: "kiro", cwd: CWD, model: "claude-opus-5.5" }, { spawn: () => proc, support: kiroSupport });
    const events: TransportEvent[] = [];
    transport.onEvent((event) => events.push(event));
    expect(await transport.start()).toEqual({ sessionId: "k-s" });
    expect(proc.sent.find((msg) => msg.method === "session/set_config_option")!.params).toEqual({ sessionId: "k-s", configId: "model", value: "claude-opus-5.5" });
    expect(events.some((event) => event.type === "warning")).toBe(false);
  });

  it("vira cartão de login quando o Gemini não tem conta", async () => {
    const { transport, events } = setup("gemini-acp-unauthenticated.jsonl");
    await transport.start();
    await transport.send({ text: "oi", messageId: "m5" });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    expect(events).toContainEqual({ type: "login-required", reason: "invalid-key", options: ["Log in with Google", "Gemini API key", "Vertex AI", "AI API Gateway"], acceptsApiKey: true });
    expect(events.at(-1)).toMatchObject({ type: "turn-completed", status: "failed", error: "API key not valid. Please pass a valid API key." });
  });

  it("faz o login pelo authenticate do protocolo", async () => {
    const rows = loadFixture("gemini-acp-text.jsonl").slice(0, 4);
    const { transport, proc, events } = setup(rows, {}, { authenticate: {} });
    await transport.start();
    expect(await transport.loginAction({ kind: "chooseOption", index: 0 })).toEqual({ ok: true });
    expect(proc.sent.find((msg) => msg.method === "authenticate")!.params).toEqual({ methodId: "oauth-personal" });
    expect(events.at(-1)).toEqual({ type: "login-completed" });
    expect(await transport.loginAction({ kind: "chooseOption", index: 1 })).toMatchObject({ ok: false, restartRequired: true });
  });

  it("interrompe com session/cancel e cancela a permissão pendente", async () => {
    const rows = loadFixture("gemini-acp-permission.jsonl");
    const cut = rows.findIndex((row) => row.msg.method === "session/request_permission");
    const { transport, proc, events } = setup(rows.slice(0, cut + 1), { folderAccess: { mode: "workspace", folders: [] } });
    const sessionId = (await transport.start()).sessionId;
    await transport.send({ text: "x", messageId: "m6" });
    await until(() => events.some((event) => event.type === "approval-request"), "aprovação");
    await transport.interrupt();
    expect(proc.sent).toContainEqual({ jsonrpc: "2.0", id: 0, result: { outcome: { outcome: "cancelled" } } });
    expect(proc.sent).toContainEqual({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } });
    const prompt = proc.sent.find((msg) => msg.method === "session/prompt")!;
    proc.push({ jsonrpc: "2.0", id: prompt.id, result: { stopReason: "cancelled" } });
    await until(() => events.some((event) => event.type === "turn-completed"), "fim do turno");
    expect(events.at(-1)).toEqual({ type: "turn-completed", turnId: "turn_m6", status: "interrupted" });
  });

  it("retoma a sessão com session/load e marca o histórico como replay", async () => {
    const rows = loadFixture("gemini-acp-text.jsonl").slice(0, 2);
    const { transport, proc, events } = setup(rows, { resumeSessionId: "old-1", instructions: "x" }, { "session/load": {} });
    const pending = transport.start();
    await until(() => proc.sent.some((msg) => msg.method === "session/load"), "session/load");
    expect(proc.sent.find((msg) => msg.method === "session/load")!.params).toEqual({ sessionId: "old-1", cwd: CWD, mcpServers: [] });
    expect((await pending).sessionId).toBe("old-1");
    await transport.send({ text: "Continue a consulta", messageId: "resumed" });
    expect(proc.sent.find((msg) => msg.method === "session/prompt")?.params.prompt[0].text)
      .toBe(withInstructions("Continue a consulta", "x"));
    // Chunks chegam antes da resposta do session/load numa retomada real.
    const replay = setup(rows, { resumeSessionId: "old-2" });
    const started = replay.transport.start();
    await until(() => replay.proc.sent.some((msg) => msg.method === "session/load"), "session/load");
    const load = replay.proc.sent.find((msg) => msg.method === "session/load")!;
    replay.proc.push({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "old-2", update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: withInstructions("pergunta", "regras") } } } });
    replay.proc.push({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "old-2", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "resposta" } } } });
    replay.proc.push({ jsonrpc: "2.0", id: load.id, result: {} });
    await started;
    const messages = replay.events.filter((event) => event.type === "message");
    expect(messages).toEqual([
      { type: "message", itemId: "replay:user:1", role: "user", text: "pergunta", replay: true },
      { type: "message", itemId: "replay:msg:2", role: "agent", text: "resposta", replay: true },
    ]);
    expect(replay.events.some((event) => event.type === "message-delta")).toBe(false);
    expect(events).toContainEqual({ type: "session", sessionId: "old-1", resumed: true });
    await transport.dispose();
    await replay.transport.dispose();
  });

  it("entrega o MCP do Codebrain por HTTP quando o agente aceita", async () => {
    const { transport, proc } = setup("gemini-acp-text.jsonl", { mcpServers: [{ name: "codebrain", url: "http://127.0.0.1:61203/mcp" }, { name: "tool", command: "tool.exe", args: ["-x"], env: { A: "1" } }] });
    await transport.start();
    expect(proc.sent.find((msg) => msg.method === "session/new")!.params.mcpServers).toEqual([
      { type: "http", name: "codebrain", url: "http://127.0.0.1:61203/mcp", headers: [] },
      { name: "tool", command: "tool.exe", args: ["-x"], env: [{ name: "A", value: "1" }] },
    ]);
  });

  it("fecha o turno com erro quando o processo termina", async () => {
    const rows = loadFixture("gemini-acp-text.jsonl");
    const cut = rows.findIndex((row) => row.msg.method === "session/prompt");
    const { transport, proc, events } = setup(rows.slice(0, cut + 1));
    await transport.start();
    await transport.send({ text: "x", messageId: "m7" });
    proc.exit(null);
    await until(() => events.some((event) => event.type === "exit"), "saída");
    expect(events.find((event) => event.type === "turn-completed")).toMatchObject({ status: "failed", turnId: "turn_m7" });
    await transport.dispose();
    expect(proc.killed).toBe(true);
  });
});
