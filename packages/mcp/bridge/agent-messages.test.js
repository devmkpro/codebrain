// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createPaneHandlers } from "./pane-handlers.js";
import { deliverHandoff } from "./handoff-handlers.js";

const ACTIVITY = {
  pane_frontend_1: { name: "Frontend", status: "working", doing: "Edit src/login.ts", task: "Corrigir o login" },
  pane_qa_2: { name: "QA", status: "idle" },
  pane_back_3: { name: "Backend", status: "waiting", waitingFor: "approval" },
  pane_other_4: { name: "Outro projeto", status: "idle" },
};

function setup(overrides = {}) {
  const panes = Object.keys(ACTIVITY).map((paneId) => ({ paneId, agent: "claude", cwd: paneId === "pane_other_4" ? "C:\\x" : "C:\\w" }));
  const pty = Object.assign(new EventEmitter(), { hasPane: () => true, list: () => [...panes, { paneId: "sh", agent: "shell", cwd: "C:\\w" }], submit: vi.fn(), write: vi.fn(), writeSilent: vi.fn() });
  const opts = {
    paneConfigs: new Map(panes.map((pane) => [pane.paneId, pane])),
    roleMap: new Map(), paneLabels: new Map(),
    deliverToAgent: vi.fn(async () => "mid-turn"),
    agentActivity: (paneId) => ACTIVITY[paneId],
    memoryStore: { saveAgentMessage: vi.fn(() => ({ ok: true, id: "m1" })) },
    ...overrides,
  };
  return { pty, opts, api: createPaneHandlers(pty, opts) };
}

describe("mensagens entre agentes", () => {
  function delegation() {
    const rows = [];
    let handoff;
    const memoryStore = {
      saveAgentMessage: vi.fn(({ fromPane, toPane, content, type, parentId, workspace }) => {
        const id = "m" + (rows.length + 1);
        rows.push({ id, from_pane: fromPane, to_pane: toPane, content, type, parent_id: parentId, workspace });
        return { ok: true, id };
      }),
      getAgentConversation: () => ({ ok: true, messages: rows }),
      getHandoff: () => ({ ok: !!handoff, handoff }),
      submitHandoff: vi.fn(value => {
        handoff = { ...value, id: "h1" };
        return { ok: true, id: handoff.id };
      }),
    };
    return { rows, ...setup({ memoryStore, paneMemoryState: new Map() }) };
  }

  it("devolve a tarefa ao remetente correto, uma vez, mesmo com outro piloto e sem missão", async () => {
    const { api, opts, rows } = delegation();
    const paneId = "pane_qa_2";
    const fromPaneId = "pane_frontend_1";
    opts.paneConfigs.get(paneId).parentPaneId = "pane_back_3";
    await api.writePane(paneId, "Confirme a rota", true, { fromPaneId });
    const task = opts.deliverToAgent.mock.calls[0][1];
    expect(task).toMatch(/^\[MESSAGE from Frontend/);
    expect(task).toContain('"name":"handoff_submit"');
    expect(task).toContain('"paneId":"pane_qa_2","replyTo":"m1"');
    const result = { paneId, status: "done", summary: "Rota revisada", replyTo: "m1" };
    expect(await api.handoffSubmit(result)).toMatchObject({ delivery: { paneId: fromPaneId, delivered: true, stored: true } });
    expect(rows[1]).toMatchObject({ type: "result", parent_id: "m1", from_pane: paneId, to_pane: fromPaneId });
    expect(opts.deliverToAgent.mock.calls[1][1]).toContain("[MESSAGE from QA (pane_qa_2) | RESULT]");
    expect(await api.handoffSubmit(result)).toMatchObject({ duplicate: true });
    expect(opts.memoryStore.submitHandoff).toHaveBeenCalledTimes(1);
    expect(opts.deliverToAgent).toHaveBeenCalledTimes(2);
    expect(rows).toHaveLength(2);
  });

  it("aceita delegação de projeto central sem redirecionar a resposta para um piloto local", async () => {
    const { api, opts, rows } = delegation();
    const paneId = "pane_qa_2";
    const fromPaneId = "pane_other_4";
    opts.paneConfigs.get(paneId).parentPaneId = "pane_frontend_1";
    expect(await api.writePane(paneId, "Revisar", true, { fromPaneId })).toMatchObject({ ok: true });
    expect(await api.handoffSubmit({ paneId, summary: "OK", status: "done" })).toMatchObject({ delivery: { paneId: fromPaneId, delivered: true } });
    expect(rows[1]).toMatchObject({ type: "result", to_pane: fromPaneId, parent_id: "m1" });
  });

  it("devolve entrega gravada via replyTo mesmo para remetente de outro workspace", async () => {
    const { api, opts, rows } = delegation();
    const paneId = "pane_qa_2";
    const fromPaneId = "pane_other_4";
    opts.memoryStore.saveAgentMessage({ fromPane: fromPaneId, toPane: paneId, content: "Explicar multi-provider", type: "task", workspace: "C:\\w" });
    expect(await api.handoffSubmit({ paneId, summary: "Arquitetura explicada", status: "done", replyTo: "m1" })).toMatchObject({
      ok: true,
      delivery: { paneId: fromPaneId, delivered: true, stored: true },
    });
    expect(rows[1]).toMatchObject({ type: "result", from_pane: paneId, to_pane: fromPaneId, parent_id: "m1" });
  });

  it("o resultado explícito já gravado impede uma segunda notificação no handoff", async () => {
    const { api, opts, rows } = delegation();
    const paneId = "pane_qa_2";
    const fromPaneId = "pane_frontend_1";
    await api.writePane(paneId, "Revisar", true, { fromPaneId });
    api.recordAgentMessage({ fromPane: paneId, toPane: fromPaneId, content: "Detalhes", type: "result", parentId: "m1" });
    expect(await api.handoffSubmit({ paneId, summary: "Concluído", status: "done" })).toMatchObject({ delivery: { reason: "already_recorded" } });
    expect(rows).toHaveLength(2);
    expect(opts.deliverToAgent).toHaveBeenCalledTimes(1);
  });

  it("não aceita um id de tarefa de outro agente", async () => {
    const { api, opts } = delegation();
    await api.writePane("pane_qa_2", "Revisar", true, { fromPaneId: "pane_frontend_1" });
    expect(await api.handoffSubmit({ paneId: "pane_back_3", summary: "OK", status: "done", replyTo: "m1" })).toMatchObject({ ok: false });
    expect(opts.memoryStore.submitHandoff).not.toHaveBeenCalled();
  });

  it("mantém as esperas independentes e distingue saída, inatividade e prazo", async () => {
    const { api, pty } = setup();
    vi.useFakeTimers();
    try {
      const short = api.waitPaneIdle("pane_qa_2", 10);
      const long = api.waitPaneIdle("pane_qa_2", 100);
      const concurrent = api.waitPaneIdle("pane_qa_2", 100);
      vi.advanceTimersByTime(10);
      expect(await short).toEqual({ idle: false, timedOut: true });
      pty.emit("idle", { paneId: "pane_qa_2", idle: { lastOutput: ["ok"] } });
      for (const result of await Promise.all([long, concurrent])) {
        expect(result).toEqual({ idle: true, lastOutput: ["ok"] });
      }
      const exit = api.waitPaneIdle("pane_qa_2");
      pty.emit("exit", "pane_qa_2", 1);
      expect(await exit).toEqual({ idle: false, exited: true, exitCode: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignora a entrega anterior ao reutilizar um agente e conserva resultados parciais", async () => {
    let id = "previous";
    const { api } = setup({ memoryStore: {
      getHandoff: ({ paneId }) => paneId === "pane_qa_2" ? { ok: true, handoff: { id } } : { ok: false },
    } });
    const paneIds = ["pane_qa_2", "pane_back_3"];
    const wait = { paneIds, returnOn: "all", timeoutMs: 0 };
    expect(await api.writePane("pane_qa_2", "review")).toMatchObject({ ok: true });
    expect(await api.handoffWait(wait)).toMatchObject({ handoffs: [] });
    expect(await api.waitManyPanes(wait)).toMatchObject({ done: [], remaining: paneIds });
    id = "current";
    expect(await api.handoffWait(wait)).toMatchObject({ handoffs: [{ id }] });
    expect(await api.waitManyPanes(wait)).toMatchObject({ done: ["pane_qa_2"], remaining: ["pane_back_3"], timedOut: true });
  });

  it("não entrega tarefas a um terminal nem atualizações ao navegador", async () => {
    const { api, opts, pty } = setup();
    pty.list = () => [{ paneId: "shell", agent: "shell" }, { paneId: "web", agent: "browser" }];
    expect(await api.writePane("shell", "test", true, { fromPaneId: "pilot", recorded: true })).toMatchObject({ ok: false });
    expect(await api.messagePane("web", "test", true)).toMatchObject({ ok: false });
    expect(opts.deliverToAgent).not.toHaveBeenCalled();
  });

  it("leva o id inteiro de quem mandou e o que cada um do projeto faz agora", () => {
    const { api } = setup();
    const text = api.composeAgentMessage({ from: "pane_frontend_1", to: "pane_qa_2", type: "question", content: "Qual rota?", workspace: "c:/w/" });
    expect(text).toContain("[MESSAGE from Frontend (pane_frontend_1) | QUESTION] Qual rota?");
    expect(text).toContain("Sender now: working · Edit src/login.ts · task: Corrigir o login");
    expect(text).toContain("- Backend (pane_back_3): waiting · waiting for approval");
    expect(text).not.toContain("Outro projeto");
    expect(text).not.toContain("- QA");
  });

  it("entrega pelo canal sem fila e diz como chegou", async () => {
    const { api, opts, pty } = setup();
    expect(await api.messagePane("pane_qa_2", "oi", true)).toEqual({ ok: true, delivery: "mid-turn" });
    expect(opts.deliverToAgent).toHaveBeenCalledWith("pane_qa_2", "oi");
    expect(pty.submit).not.toHaveBeenCalled();
  });

  it("pane_write de um agente para outro fica registrado como tarefa do remetente, uma vez só", async () => {
    const { api, opts } = setup();
    await api.writePane("pane_qa_2", "teste o login", true, { fromPaneId: "pane_frontend_1" });
    expect(opts.memoryStore.saveAgentMessage).toHaveBeenCalledWith(expect.objectContaining({ fromPane: "pane_frontend_1", toPane: "pane_qa_2", content: "teste o login", type: "task" }));
    expect(opts.deliverToAgent.mock.calls[0][1]).toContain("[MESSAGE from Frontend (pane_frontend_1) | TASK] teste o login");
    await api.writePane("pane_qa_2", "já composta", true, { fromPaneId: "pane_frontend_1", recorded: true });
    expect(opts.memoryStore.saveAgentMessage).toHaveBeenCalledTimes(1);
  });

  it("mostra a equipe do projeto de quem pergunta", () => {
    const { api } = setup();
    const team = api.teamActivity({ callerPaneId: "pane_qa_2" });
    expect(team.map((member) => [member.name, member.you])).toEqual([["Frontend", undefined], ["QA", true], ["Backend", undefined]]);
  });

  it("lista agentes ativos mesmo sem dados de atividade", () => {
    const { api } = setup({ agentActivity: undefined });
    expect(api.teamActivity({ workspace: "C:/w" }).map(member => member.name)).toEqual(["pane_frontend_1", "pane_qa_2", "pane_back_3"]);
  });

  it("a entrega final do trabalho também não espera o turno do piloto", async () => {
    const { pty, opts } = setup();
    opts.paneConfigs.set("pane_qa_2", { ...opts.paneConfigs.get("pane_qa_2"), parentPaneId: "pane_frontend_1" });
    const result = await deliverHandoff(pty, opts, new Map(), "pane_qa_2", "pronto");
    expect(result).toMatchObject({ paneId: "pane_frontend_1", delivered: true, via: "mid-turn" });
    expect(pty.write).not.toHaveBeenCalled();
  });
});
