/**
 * Teste ao vivo dos transportes com os CLIs reais instalados e um modelo
 * falso local (nenhuma conta, nenhum login). Só roda com:
 *   CODEBRAIN_LIVE_TRANSPORTS=<pasta da sandbox> MOCK_LLM_URL=http://127.0.0.1:<porta> npx vitest run live-transports
 * A pasta da sandbox recebe CODEX_HOME e HOME isolados; nada do usuário é tocado.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createStructuredTransport } from "./index";
import type { TransportEvent } from "./types";

const sandbox = process.env.CODEBRAIN_LIVE_TRANSPORTS;
const mock = process.env.MOCK_LLM_URL;
const live = Boolean(sandbox && mock);

async function until(check: () => boolean, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("tempo esgotado");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function project(name: string): string {
  const dir = path.join(sandbox!, "live", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(path.join(dir, "mock-dir"), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, "README.md"), "# projeto de teste\n");
  return dir;
}

describe.skipIf(!live)("transportes ao vivo (CLIs reais + modelo falso)", () => {
  it("Codex: mensagem enviada e resposta recebida por codex app-server", async () => {
    const home = path.join(sandbox!, "live", "codex-home");
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, "config.toml"), `model = "mock-model"\nmodel_provider = "mock"\n[model_providers.mock]\nname = "Mock"\nbase_url = "${mock}/v1"\nwire_api = "responses"\nenv_key = "MOCK_KEY"\n`);
    const cwd = project("codex");
    const transport = createStructuredTransport({ paneId: "live-codex", agent: "codex", cwd, folderAccess: { mode: "workspace", folders: [] }, env: { CODEX_HOME: home, MOCK_KEY: "x" } })!;
    const events: TransportEvent[] = [];
    transport.onEvent((event) => events.push(event));
    try {
      await transport.start();
      await transport.send({ text: "Olá do teste ao vivo RUN_ESCALATED", messageId: "live-1" });
      await until(() => events.some((event) => event.type === "approval-request"), 60_000);
      const approval = events.find((event) => event.type === "approval-request") as Extract<TransportEvent, { type: "approval-request" }>;
      await transport.respondApproval(approval.approval.id, approval.approval.options.find((option) => option.kind === "allow-once")!.id);
      await until(() => events.some((event) => event.type === "turn-completed"), 60_000);
      const message = events.find((event) => event.type === "message" && !event.thinking) as Extract<TransportEvent, { type: "message" }>;
      expect(message.text).toBe("Comando executado: mock-shell-ok");
      expect(events.find((event) => event.type === "turn-completed")).toMatchObject({ status: "completed" });
      fs.writeFileSync(path.join(sandbox!, "live", "codex-events.json"), JSON.stringify(events, null, 1));
    } finally {
      await transport.dispose();
    }
  }, 120_000);

  it("Gemini: mensagem enviada e resposta recebida por ACP", async () => {
    const home = path.join(sandbox!, "live", "gemini-home");
    fs.mkdirSync(path.join(home, ".gemini"), { recursive: true });
    fs.writeFileSync(path.join(home, ".gemini", "settings.json"), JSON.stringify({ security: { auth: { selectedType: "gemini-api-key" } }, general: { disableAutoUpdate: true, disableUpdateNag: true }, telemetry: { enabled: false }, privacy: { usageStatisticsEnabled: false } }));
    const cwd = project("gemini");
    const transport = createStructuredTransport({ paneId: "live-gemini", agent: "gemini", cwd, folderAccess: { mode: "workspace", folders: [] }, instructions: "Responda em português.", env: { USERPROFILE: home, HOME: home, GEMINI_API_KEY: "mock", GOOGLE_GEMINI_BASE_URL: mock } })!;
    const events: TransportEvent[] = [];
    transport.onEvent((event) => events.push(event));
    try {
      await transport.start();
      await transport.send({ text: "Olá do teste ao vivo RUN_SHELL_WRITE", messageId: "live-2" });
      await until(() => events.some((event) => event.type === "approval-request"), 90_000);
      const approval = events.find((event) => event.type === "approval-request") as Extract<TransportEvent, { type: "approval-request" }>;
      expect(approval.approval).toMatchObject({ kind: "command", title: "mkdir mock-dir" });
      await transport.respondApproval(approval.approval.id, approval.approval.options.find((option) => option.kind === "allow-once")!.id);
      await until(() => events.some((event) => event.type === "turn-completed"), 90_000);
      expect(events.find((event) => event.type === "turn-completed")).toMatchObject({ status: "completed" });
      const message = events.filter((event) => event.type === "message").at(-1) as Extract<TransportEvent, { type: "message" }>;
      expect(message.text).toBe("Comando executado: mock-shell-ok");
      expect(fs.existsSync(path.join(cwd, "mock-dir"))).toBe(true);
      fs.writeFileSync(path.join(sandbox!, "live", "gemini-events.json"), JSON.stringify(events, null, 1));
    } finally {
      await transport.dispose();
    }
  }, 180_000);
});
