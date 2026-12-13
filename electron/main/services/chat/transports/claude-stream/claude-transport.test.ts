import { describe, expect, it } from "vitest";
import type { JsonRpcStreams } from "../shared/json-rpc";
import type { SpawnedProcess } from "../shared/process";
import type { TransportEvent } from "../types";
import { claudeProtocolArgs, ClaudeStreamTransport } from "./claude-transport";
import { toolSummary, toolLabel } from "./claude-events";

class FakeClaude implements SpawnedProcess {
  sent: Array<Record<string, any>> = [];
  killed = false;
  command = "";
  args: string[] = [];
  private lines: Array<(line: string) => void> = [];
  private closes: Array<(code: number | null) => void> = [];
  /** Responde ao initialize e ao interrupt como o CLI. */
  autoControl = true;
  streams: JsonRpcStreams = {
    write: (line) => {
      expect(line.endsWith("\n")).toBe(true);
      const msg = JSON.parse(line);
      this.sent.push(msg);
      if (this.autoControl && msg.type === "control_request") {
        queueMicrotask(() => this.push({ type: "control_response", response: { subtype: "success", request_id: msg.request_id, response: {} } }));
      }
    },
    onLine: (listener) => this.lines.push(listener),
    onClose: (listener) => this.closes.push(listener),
  };
  stderrTail(): string {
    return "";
  }
  kill(): void {
    this.killed = true;
  }
  push(msg: Record<string, unknown>): void {
    for (const listener of this.lines) listener(JSON.stringify(msg));
  }
  exit(code: number | null): void {
    for (const listener of this.closes) listener(code);
  }
}

function setup(extraArgs: string[] = ["--session-id", "s-1", "--permission-mode", "default"], deps: Record<string, unknown> = {}) {
  const fake = new FakeClaude();
  const transport = new ClaudeStreamTransport(
    { paneId: "p1", agent: "claude", cwd: "C:/ws", extraArgs, executable: "claude" },
    {
      spawn: (command, args) => {
        fake.command = command;
        fake.args = args;
        return fake;
      },
      now: () => 1000,
      ...deps,
    },
  );
  const events: TransportEvent[] = [];
  transport.onEvent((event) => events.push(event));
  return { fake, transport, events };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("claudeProtocolArgs", () => {
  it("adds the stream-json protocol and keeps the pane flags", () => {
    const args = claudeProtocolArgs(["--session-id", "abc", "--append-system-prompt-file", "x.md", "--output-format", "text", "--verbose"], { askPermissions: true, model: "claude-sonnet-4-6" });
    expect(args.slice(0, 7)).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]);
    expect(args).toContain("--append-system-prompt-file");
    expect(args.filter((arg) => arg === "--output-format")).toHaveLength(1);
    expect(args.join(" ")).toContain("--permission-prompt-tool stdio");
    expect(args.join(" ")).toContain("--model claude-sonnet-4-6");
  });

  it("resumes only when the pane did not pick a session", () => {
    expect(claudeProtocolArgs([], { askPermissions: false, resumeSessionId: "r1" }).join(" ")).toContain("--resume r1");
    expect(claudeProtocolArgs(["--session-id", "n1"], { askPermissions: false, resumeSessionId: "r1" }).join(" ")).not.toContain("--resume");
    expect(claudeProtocolArgs([], { askPermissions: false })).not.toContain("--permission-prompt-tool");
  });
});

describe("ClaudeStreamTransport", () => {
  it("changes the model through Claude control without replacing the native session", async () => {
    const { fake, transport } = setup();
    await transport.start();
    await transport.setModel("claude-next");
    await transport.send({ text: "continue", messageId: "m-next" });

    expect(fake.sent.slice(-2)).toEqual([
      expect.objectContaining({ type: "control_request", request: { subtype: "set_model", model: "claude-next" } }),
      expect.objectContaining({ type: "user", session_id: "s-1" }),
    ]);
    expect(fake.killed).toBe(false);
  });
  it("opens with initialize and reports the pane session", async () => {
    const { fake, transport, events } = setup();
    await expect(transport.start()).resolves.toEqual({ sessionId: "s-1" });
    expect(fake.sent[0]).toMatchObject({ type: "control_request", request: { subtype: "initialize" } });
    expect(fake.args).toContain("--permission-prompt-tool");
    expect(events).toContainEqual({ type: "session", sessionId: "s-1" });
  });

  it("does not ask for permissions in bypass mode", async () => {
    const { fake, transport } = setup(["--permission-mode", "bypassPermissions"]);
    await transport.start();
    expect(fake.args).not.toContain("--permission-prompt-tool");
  });

  it("streams a turn: deltas, final text, tool step, usage and completion", async () => {
    const { fake, transport, events } = setup();
    await transport.start();
    await transport.send({ text: "oi", messageId: "m1" });
    expect(transport.busy).toBe(true);
    const user = fake.sent.find((msg) => msg.type === "user");
    expect(user).toMatchObject({ message: { role: "user", content: [{ type: "text", text: "oi" }] }, session_id: "s-1" });

    fake.push({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-4-8" });
    fake.push({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "msg_1" } } });
    fake.push({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_start", index: 0, content_block: { type: "text" } } });
    fake.push({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Ol" } } });
    fake.push({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "á" } } });
    fake.push({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", content: [{ type: "text", text: "Olá" }, { type: "tool_use", id: "tu_1", name: "Bash", input: { command: "ls -la" } }] } });
    fake.push({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_1", content: "a.txt", is_error: false }] } });
    fake.push({ type: "result", subtype: "success", is_error: false, result: "Olá", session_id: "s-1", total_cost_usd: 0.012, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 2 } });

    expect(events.filter((event) => event.type === "message-delta").map((event) => (event as { text: string }).text).join("")).toBe("Olá");
    expect(events).toContainEqual({ type: "message", itemId: "msg_1:0", role: "agent", text: "Olá" });
    expect(events).toContainEqual({ type: "step", step: { id: "tu_1", name: "Bash", summary: "ls -la", status: "running" } });
    expect(events).toContainEqual({ type: "step", step: { id: "tu_1", name: "Bash", summary: "ls -la", status: "done", output: "a.txt" } });
    expect(events).toContainEqual({ type: "usage", input: 10, output: 5, cacheRead: 100, cacheWrite: 2, costUsd: 0.012, model: "claude-opus-4-8" });
    expect(events.at(-1)).toEqual({ type: "turn-completed", turnId: "m1:1", status: "completed" });
    expect(transport.busy).toBe(false);
  });

  it("steers the running turn and follows the one the CLI opens when it read the message too late", async () => {
    const { fake, transport, events } = setup();
    await transport.start();
    await expect(transport.steer({ text: "cedo", messageId: "s0" })).rejects.toThrow();
    await transport.send({ text: "tarefa", messageId: "m1" });
    await transport.steer({ text: "aviso", messageId: "s1" });
    expect(fake.sent.at(-1)).toMatchObject({ type: "user", session_id: "s-1", message: { content: [{ type: "text", text: "aviso" }] } });
    fake.push({ type: "result", subtype: "success", is_error: false, session_id: "s-1" });
    expect(transport.busy).toBe(false);
    fake.push({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "msg_2" } } });
    expect(transport.busy).toBe(true);
    fake.push({ type: "result", subtype: "success", is_error: false, session_id: "s-1" });
    expect(events.filter((event) => event.type === "turn-started" || event.type === "turn-completed").map((event) => event.type)).toEqual(["turn-started", "turn-completed", "turn-started", "turn-completed"]);
  });

  it("turns can_use_tool into an approval card and answers it", async () => {
    const { fake, transport, events } = setup();
    await transport.start();
    await transport.send({ text: "apague", messageId: "m2" });
    fake.push({ type: "control_request", request_id: "perm_1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "rm a.txt", description: "Remove o arquivo" }, permission_suggestions: [{ type: "addRules" }], tool_use_id: "tu_9" } });
    const request = events.find((event) => event.type === "approval-request");
    expect(request).toMatchObject({ approval: { id: "perm_1", paneId: "p1", kind: "command", title: "rm a.txt", detail: "Remove o arquivo", stepId: "tu_9", cwd: "C:/ws" } });
    expect((request as any).approval.options.map((option: { kind: string }) => option.kind)).toEqual(["allow-once", "allow-always", "reject-once"]);

    await expect(transport.respondApproval("perm_1", "allow-always")).resolves.toEqual({ ok: true });
    expect(fake.sent.at(-1)).toEqual({ type: "control_response", response: { subtype: "success", request_id: "perm_1", response: { behavior: "allow", updatedInput: { command: "rm a.txt", description: "Remove o arquivo" }, updatedPermissions: [{ type: "addRules" }] } } });
    expect(events).toContainEqual({ type: "approval-resolved", id: "perm_1" });
    await expect(transport.respondApproval("perm_1", "allow-once")).resolves.toMatchObject({ ok: false });
  });

  it("denies when the user refuses", async () => {
    const { fake, transport } = setup();
    await transport.start();
    await transport.send({ text: "x", messageId: "m3" });
    fake.push({ type: "control_request", request_id: "perm_2", request: { subtype: "can_use_tool", tool_name: "Write", input: { file_path: "C:/ws/a.ts" } } });
    await transport.respondApproval("perm_2", "reject-once");
    expect(fake.sent.at(-1)).toMatchObject({ response: { request_id: "perm_2", response: { behavior: "deny" } } });
  });

  it("reports a signed-out CLI as login-required, never as text (real 2.1.292 output)", async () => {
    const { fake, transport, events } = setup();
    await transport.start();
    await transport.send({ text: "diga oi", messageId: "m4" });
    fake.push({ type: "assistant", parent_tool_use_id: null, error: "authentication_failed", message: { id: "f1", model: "<synthetic>", content: [{ type: "text", text: "Not logged in · Please run /login" }] } });
    fake.push({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", session_id: "s-1", total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } });
    expect(events).toContainEqual({ type: "login-required", reason: "not-logged-in", acceptsApiKey: true });
    expect(events.some((event) => event.type === "message")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "turn-completed", status: "failed" });
  });

  it("shows the login card on open when no credential exists", async () => {
    const { transport, events } = setup(undefined, { checkLogin: () => "signed-out" });
    await transport.start();
    expect(events).toContainEqual({ type: "login-required", reason: "not-logged-in", acceptsApiKey: true });
  });

  it("interrupts with a control request and closes the turn as interrupted", async () => {
    const { fake, transport, events } = setup();
    await transport.start();
    await transport.send({ text: "longo", messageId: "m5" });
    await transport.interrupt();
    expect(fake.sent.some((msg) => msg.type === "control_request" && msg.request.subtype === "interrupt")).toBe(true);
    fake.push({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "s-1" });
    expect(events.at(-1)).toMatchObject({ type: "turn-completed", status: "interrupted" });
  });

  it("fails the turn and reports exit when the process dies", async () => {
    const { fake, transport, events } = setup();
    await transport.start();
    await transport.send({ text: "x", messageId: "m6" });
    fake.exit(1);
    await flush();
    expect(events).toContainEqual(expect.objectContaining({ type: "turn-completed", status: "failed" }));
    expect(events.at(-1)).toEqual({ type: "exit", code: 1 });
  });

  it("refuses a second turn while one is running", async () => {
    const { transport } = setup();
    await transport.start();
    await transport.send({ text: "a", messageId: "m7" });
    await expect(transport.send({ text: "b", messageId: "m8" })).rejects.toThrow();
  });
});

describe("tool labels", () => {
  it("summarises common tools", () => {
    expect(toolSummary("Read", { file_path: "C:/a.ts" })).toBe("C:/a.ts");
    expect(toolSummary("Grep", { pattern: "foo", path: "src" })).toBe("foo em src");
    expect(toolLabel("mcp__codebrain__pane_send")).toBe("codebrain: pane_send");
  });
});
