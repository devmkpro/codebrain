import { describe, expect, it, vi } from "vitest";
import type { ChatTransport, TransportEvent } from "./transports/types";
import { StructuredPane, type StructuredPaneIo } from "./structured-pane";

class FakeTransport implements ChatTransport {
  readonly kind = "claude-sdk" as const;
  readonly agent = "claude";
  readonly capabilities = { modelSwitch: true };
  busy = false;
  sessionId: string | null = "s1";
  sent: string[] = [];
  models: Array<{ text: string; model: string }> = [];
  model = "original";
  interrupted = 0;
  disposed = false;
  private listeners: Array<(event: TransportEvent) => void> = [];
  async start() { return { sessionId: "s1" }; }
  async send(input: { text: string }) {
    if (this.busy) throw new Error("busy");
    this.busy = true;
    this.sent.push(input.text);
    this.models.push({ text: input.text, model: this.model });
    this.emit({ type: "turn-started", turnId: input.text });
  }
  async interrupt() { this.interrupted += 1; }
  async setModel(model: string) { this.model = model; }
  async respondApproval() { return { ok: true }; }
  onEvent(listener: (event: TransportEvent) => void) { this.listeners.push(listener); return () => { this.listeners = this.listeners.filter((entry) => entry !== listener); }; }
  emit(event: TransportEvent) {
    if (event.type === "turn-completed") this.busy = false;
    for (const listener of [...this.listeners]) listener(event);
  }
  async dispose() { this.disposed = true; }
}

function setup() {
  const transports: FakeTransport[] = [];
  const io = { output: vi.fn(), idle: vi.fn(), exit: vi.fn(), event: vi.fn() } satisfies StructuredPaneIo;
  const pane = new StructuredPane(() => { const t = new FakeTransport(); transports.push(t); return t; }, io);
  return { pane, io, transports, transport: () => transports.at(-1)! };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("StructuredPane", () => {
  it("restaura o provedor anterior se a nova sessão ficar presa na abertura", async () => {
    vi.useFakeTimers();
    try {
      const { pane, transport } = setup();
      await pane.start();
      const old = transport();
      const candidate = new FakeTransport();
      candidate.start = () => new Promise(() => {});
      const finished = vi.fn();
      const commit = vi.fn();
      pane.queueRuntimeHandover({ create: () => candidate, commit, finished });
      pane.submit("mensagem preservada");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(finished).toHaveBeenCalledWith({ ok: false, error: "O novo provedor não abriu a tempo." });
      expect(commit).not.toHaveBeenCalled();
      expect(candidate.disposed).toBe(true);
      expect(old.disposed).toBe(false);
      expect(old.sent).toEqual(["mensagem preservada"]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("applies the model on the same native session before sending the next queued turn", async () => {
    const { pane, transports, transport } = setup();
    await pane.start();
    pane.submit("primeira");
    const change = pane.setModel("novo-modelo");
    pane.submit("segunda");
    expect(transport().models).toEqual([{ text: "primeira", model: "original" }]);

    transport().emit({ type: "turn-completed", turnId: "primeira", status: "completed" });
    await change;

    expect(transports).toHaveLength(1);
    expect(transport().sessionId).toBe("s1");
    expect(transport().models).toEqual([{ text: "primeira", model: "original" }, { text: "segunda", model: "novo-modelo" }]);
  });
  it("espera o turno ativo e entrega a fila ao novo transporte", async () => {
    const { pane, io, transport } = setup();
    await pane.start();
    const old = transport();
    const next = new FakeTransport();
    const finished = vi.fn();
    const commit = vi.fn();
    pane.submit("primeira");
    const prepare = vi.fn(async () => () => next);
    expect(pane.queueRuntimeHandover({ prepare, commit, finished })).toEqual({ ok: true, pending: true });
    pane.submit("segunda");
    expect(next.sent).toEqual([]);
    expect(prepare).not.toHaveBeenCalled();
    old.emit({ type: "turn-completed", turnId: "primeira", status: "completed" });
    expect(io.idle).toHaveBeenCalledTimes(1);
    await tick();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(finished).toHaveBeenCalledWith({ ok: true });
    expect(old.disposed).toBe(true);
    expect(next.sent).toEqual(["segunda"]);
  });

  it("preserva sessão e fila se a preparação do novo transporte falhar", async () => {
    const { pane, transport } = setup();
    await pane.start();
    const old = transport();
    const next = new FakeTransport();
    next.start = async () => { throw new Error("indisponível"); };
    const finished = vi.fn();
    const commit = vi.fn();
    pane.submit("primeira");
    pane.queueRuntimeHandover({ create: () => next, commit, finished });
    pane.submit("segunda");
    old.emit({ type: "turn-completed", turnId: "primeira", status: "completed" });
    await tick();
    expect(commit).not.toHaveBeenCalled();
    expect(finished).toHaveBeenCalledWith({ ok: false, error: "indisponível" });
    expect(next.disposed).toBe(true);
    expect(old.disposed).toBe(false);
    expect(old.sent).toEqual(["primeira", "segunda"]);
  });

  it.each([true, false])("routes a signed-out candidate to the login card only for a manual switch (%s)", async (manual) => {
    const { pane, io, transport } = setup();
    await pane.start();
    const old = transport();
    const candidate = Object.assign(new FakeTransport(), { loginAction: vi.fn(async () => ({ ok: true })) });
    const login = { type: "login-required", reason: "not-logged-in" } as const;
    candidate.start = async () => {
      candidate.emit(login);
      return { sessionId: "candidate" };
    };
    const commit = vi.fn();
    const finished = vi.fn();
    pane.queueRuntimeHandover({ create: () => candidate, commit, finished, allowLogin: manual });
    pane.submit("mensagem preservada");
    await tick();
    if (manual) {
      expect(commit).toHaveBeenCalledOnce();
      expect(io.event).toHaveBeenCalledWith(login);
      expect(candidate.sent).toEqual([]);
      candidate.emit({ type: "login-completed" });
      expect(candidate.sent).toEqual(["mensagem preservada"]);
    } else {
      expect(commit).not.toHaveBeenCalled();
      expect(io.event).not.toHaveBeenCalledWith(login);
      expect(candidate.disposed).toBe(true);
      expect(old.sent).toEqual(["mensagem preservada"]);
    }
  });
  it("is idle after opening and sends one turn at a time, in order", async () => {
    const { pane, io, transport } = setup();
    await pane.start();
    expect(io.idle).toHaveBeenCalledTimes(1);
    pane.submit("primeira");
    pane.submit("segunda");
    expect(transport().sent).toEqual(["primeira"]);
    transport().emit({ type: "turn-completed", turnId: "primeira", status: "completed" });
    expect(io.idle).toHaveBeenCalledTimes(2);
    await tick();
    expect(transport().sent).toEqual(["primeira", "segunda"]);
  });

  it("holds turns until the session is open", async () => {
    const { pane, transport } = setup();
    pane.submit("cedo");
    expect(transport().sent).toEqual([]);
    await pane.start();
    expect(transport().sent).toEqual(["cedo"]);
  });

  it("turns typed keys into a turn and Esc/Ctrl+C into interrupt", async () => {
    const { pane, transport } = setup();
    await pane.start();
    pane.write("\x1b[200~olá\nmundo\x1b[201~");
    pane.write("\r");
    expect(transport().sent).toEqual(["olá\nmundo"]);
    pane.write("\x1b");
    pane.write("\x03");
    expect(transport().interrupted).toBe(2);
  });

  it("waits for login before sending, and renders a readable log", async () => {
    const { pane, io, transport } = setup();
    await pane.start();
    transport().emit({ type: "login-required", reason: "not-logged-in" });
    pane.submit("depois do login");
    expect(transport().sent).toEqual([]);
    transport().emit({ type: "login-completed" });
    expect(transport().sent).toEqual(["depois do login"]);
    transport().emit({ type: "message-delta", itemId: "a", text: "Oi" });
    transport().emit({ type: "message", itemId: "a", text: "Oi, tudo bem?" });
    transport().emit({ type: "step", step: { id: "t", name: "Bash", summary: "ls", status: "running" } });
    const log = io.output.mock.calls.map((call) => call[0]).join("");
    expect(log).toContain("› depois do login");
    expect(log).toContain("Oi, tudo bem?");
    expect(log).not.toContain("Oi, tudo bem?Oi");
    expect(log).toContain("• Bash ls");
    expect(io.event).toHaveBeenCalledWith({ type: "login-required", reason: "not-logged-in" });
  });

  it("restarts with a new transport and reports exit once", async () => {
    const { pane, io, transports } = setup();
    await pane.start();
    await pane.restart();
    expect(transports).toHaveLength(2);
    expect(transports[0].disposed).toBe(true);
    transports[1].emit({ type: "exit", code: 0 });
    transports[1].emit({ type: "exit", code: 0 });
    expect(io.exit).toHaveBeenCalledTimes(1);
  });
});

describe("reopening resumes the same conversation", () => {
  it("passes the previous session id to the new transport", async () => {
    const seen: Array<string | null | undefined> = [];
    const io = { output: vi.fn(), idle: vi.fn(), exit: vi.fn(), event: vi.fn() } satisfies StructuredPaneIo;
    const pane = new StructuredPane((resume) => { seen.push(resume); return new FakeTransport(); }, io);
    await pane.start();
    await pane.restart();
    expect(seen).toEqual([undefined, "s1"]);
  });
});
