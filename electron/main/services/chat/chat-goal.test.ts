// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { goalPrompt } from "../goals/goal-prompt";
import { ChatService, type ChatDeps, type MailboxRow } from "./chat-service";

const TEXT = goalPrompt({ paneId: "a", text: "Meta", reminder: 2, stalls: 0, team: [] });

function setup(entries: unknown[] = []) {
  const rows: MailboxRow[] = [];
  const submit = vi.fn();
  const deps: ChatDeps = {
    submit, isAlive: () => true, livePaneIds: () => ["a", "b"],
    pane: (id) => ({ agent: "claude", cwd: "/w", name: id === "a" ? "Orquestra" : "Lia" }),
    transcriptFile: (id) => entries.length && id === "a" ? "/s.jsonl" : undefined, readEntries: () => entries,
    saveMessage: (row) => { const id = `m${rows.length}`; rows.push({ id, from_pane: row.fromPane, to_pane: row.toPane, content: row.content, type: row.type, parent_id: row.parentId, created_at: Math.floor(Date.now() / 1000) }); return { ok: true, id }; },
    conversation: ({ paneId }) => ({ ok: true, messages: rows.filter((row) => row.from_pane === paneId || row.to_pane === paneId) }),
    emitUpdated: vi.fn(), emitState: vi.fn(), writeKeys: vi.fn(),
    structured: () => ({ kind: "acp", respondApproval: vi.fn(), restart: vi.fn() }),
  };
  return { chat: new ChatService(deps), rows, submit };
}
const goals = (chat: ChatService) => chat.history("a").messages.filter((message) => message.event?.kind === "goal");

describe("lembrete da meta no chat", () => {
  it("só escreve quando o agente está parado e sem fila", () => {
    const { chat, submit } = setup();
    chat.onIdle("a");
    chat.send("a", "oi");
    expect(chat.remind("a", TEXT).ok).toBe(false);
    chat.onStructured("a", { type: "turn-completed", turnId: "t", status: "completed" });
    chat.onIdle("a");
    expect(chat.remind("a", TEXT).ok).toBe(true);
    expect(submit).toHaveBeenLastCalledWith("a", TEXT);
    expect(chat.state("a").status).toBe("working");
  });

  it("aparece como aviso do Codebrain, não como mensagem da pessoa, uma vez só", () => {
    const entry = { type: "user", uuid: "u1", timestamp: new Date().toISOString(), message: { role: "user", content: TEXT } };
    const { chat } = setup([entry]);
    expect(goals(chat)).toHaveLength(1);
    chat.onIdle("a");
    chat.remind("a", TEXT);
    expect(goals(chat)).toMatchObject([{ role: "system", event: { reminder: 2 } }]);
    expect(chat.history("a").messages.some((message) => message.role === "user")).toBe(false);
  });

  it("o retrato mostra pedidos em aberto, aprovação e o último turno", () => {
    const { chat, rows } = setup();
    chat.onIdle("a");
    rows.push({ id: "t1", from_pane: "a", to_pane: "b", content: "faça", type: "task", created_at: Math.floor(Date.now() / 1000) });
    chat.onStructured("b", { type: "turn-started", turnId: "x" });
    expect(chat.goalSnapshot("a")).toMatchObject({ status: "idle", held: false, team: [{ name: "Lia", status: "working" }] });
    chat.onStructured("a", { type: "step", step: { id: "s", name: "Bash", status: "done" } as never });
    chat.onStructured("a", { type: "turn-completed", turnId: "t", status: "completed" });
    expect(chat.goalSnapshot("a")?.lastTurn).toMatchObject({ status: "completed", steps: 1 });
    chat.onStructured("a", { type: "approval-request", approval: { id: "ap", options: [] } as never });
    expect(chat.goalSnapshot("a")?.held).toBe(true);
    expect(chat.remind("a", TEXT).ok).toBe(false);
  });

  it("avisa quando a pessoa para o agente", () => {
    const { chat } = setup();
    chat.onUserInterrupt = vi.fn();
    chat.interrupt("a");
    expect(chat.onUserInterrupt).toHaveBeenCalledWith("a");
  });
});
