/**
 * Teste ao vivo do transporte Claude (stream-json) com o Claude Code real
 * instalado e um modelo falso local (nenhuma conta). Só roda com:
 *   CODEBRAIN_LIVE_CLAUDE=<pasta da sandbox> MOCK_ANTHROPIC_URL=http://127.0.0.1:<porta> npx vitest run claude-live
 * HOME e USERPROFILE apontam para a sandbox; nada do usuário é tocado.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TransportEvent } from "../types";
import { ClaudeStreamTransport } from "./claude-transport";

const sandbox = process.env.CODEBRAIN_LIVE_CLAUDE;
const mock = process.env.MOCK_ANTHROPIC_URL;

async function until(check: () => boolean, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("tempo esgotado");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe.skipIf(!sandbox || !mock)("Claude Code ao vivo (stream-json + modelo falso)", () => {
  it("responde, pede aprovação do Bash como cartão e conclui o turno, sem TUI", async () => {
    const home = path.join(sandbox!, "home");
    const cwd = path.join(sandbox!, "live", "claude");
    fs.mkdirSync(cwd, { recursive: true });
    const transport = new ClaudeStreamTransport({
      paneId: "live-claude",
      agent: "claude",
      cwd,
      executable: "claude",
      extraArgs: ["--permission-mode", "default", "--model", "claude-sonnet-4-6"],
      env: { HOME: home, USERPROFILE: home, ANTHROPIC_BASE_URL: mock, ANTHROPIC_API_KEY: "mock-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" },
    });
    const events: TransportEvent[] = [];
    transport.onEvent((event) => events.push(event));
    try {
      await transport.start();
      await transport.send({ text: "Diga oi", messageId: "live-1" });
      await until(() => events.some((event) => event.type === "turn-completed"), 90_000);
      expect(events.find((event) => event.type === "turn-completed")).toMatchObject({ status: "completed" });
      expect(events.filter((event) => event.type === "message-delta").map((event) => (event as { text: string }).text).join("")).toContain("Olá do modelo falso.");
      expect(events.some((event) => event.type === "session")).toBe(true);

      const mark = events.length;
      await transport.send({ text: "RUN_BASH agora", messageId: "live-2" });
      await until(() => events.slice(mark).some((event) => event.type === "approval-request"), 90_000);
      const approval = events.slice(mark).find((event) => event.type === "approval-request") as Extract<TransportEvent, { type: "approval-request" }>;
      expect(approval.approval).toMatchObject({ kind: "command", title: "mkdir mock-dir && echo mock-ok" });
      await transport.respondApproval(approval.approval.id, "allow-once");
      await until(() => events.slice(mark).some((event) => event.type === "turn-completed"), 90_000);
      const tail = events.slice(mark);
      expect(tail.find((event) => event.type === "turn-completed")).toMatchObject({ status: "completed" });
      expect(tail).toContainEqual(expect.objectContaining({ type: "step", step: expect.objectContaining({ name: "Bash", status: "done" }) }));
      const last = tail.filter((event) => event.type === "message").at(-1) as Extract<TransportEvent, { type: "message" }>;
      expect(last.text).toContain("Comando executado: mock-ok");
    } finally {
      fs.writeFileSync(path.join(sandbox!, "live", "claude-events.json"), JSON.stringify(events, null, 1));
      await transport.dispose();
    }
  }, 240_000);
});
