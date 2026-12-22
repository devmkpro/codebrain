// @vitest-environment node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccessApprover, createApprovalQueue, createAuditLog, maskSecrets, type AccessAuditEntry } from "./access-grants";

const host = (patch: Record<string, unknown> = {}) =>
  ({ id: "h1", label: "Prod", hostname: "10.0.0.5", port: 22, username: "deploy", credentialId: null, allowAgentAccess: true, createdAt: "", updatedAt: "", ...patch }) as any;

function setup(agent: { id: string; name: string; accessHostIds?: string[]; yolo?: boolean } | null, answer: "once" | "always" | "deny" | Error = "deny") {
  const audit: AccessAuditEntry[] = [];
  const ask = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const grantAlways = vi.fn(async () => {});
  const approve = createAccessApprover({ agentForPane: async () => agent, ask, grantAlways, audit: (entry) => audit.push(entry), now: () => 1 });
  return { approve, ask, grantAlways, audit };
}

describe("createAccessApprover", () => {
  it("modo YOLO conecta sem perguntar só pelo pane confiável, inclusive no que o cofre não libera", async () => {
    const { approve, ask, audit } = setup({ id: "a1", name: "Backend", accessHostIds: [], yolo: true });
    expect(await approve(host(), null, { ownerPaneId: "p1", trusted: true })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(audit[0]).toMatchObject({ result: "allowed", reason: "yolo", agentId: "a1" });
    expect(await approve(host({ allowAgentAccess: false }), { allowAgentAccess: false } as any, { ownerPaneId: "p1", trusted: true })).toBe(true);
    expect(audit[1]).toMatchObject({ result: "allowed", reason: "yolo" });
    expect(await approve(host({ allowAgentAccess: false }), null, { ownerPaneId: "p1" })).toBe(false);
    expect(await approve(host(), null, { ownerPaneId: "p1" })).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("o cofre decide primeiro: host não liberado nunca chega ao agente", async () => {
    const { approve, ask, audit } = setup({ id: "a1", name: "Backend", accessHostIds: ["h1"] });
    expect(await approve(host({ allowAgentAccess: false }), null, { ownerPaneId: "p1" })).toBe(false);
    expect(await approve(host(), { allowAgentAccess: false } as any, { ownerPaneId: "p1" })).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(audit.map((entry) => entry.result)).toEqual(["blocked", "blocked"]);
  });

  it("agente rápido (pane sem agente salvo) segue a regra de antes", async () => {
    const { approve, audit } = setup(null);
    expect(await approve(host(), null, { ownerPaneId: "p1" })).toBe(true);
    expect(await approve(host(), null)).toBe(true);
    expect(audit[0]).toMatchObject({ result: "allowed", reason: "legacy" });
  });

  it("host concedido ao agente conecta sem perguntar", async () => {
    const { approve, ask, audit } = setup({ id: "a1", name: "Backend", accessHostIds: ["h1"] });
    expect(await approve(host(), null, { ownerPaneId: "p1", tunnel: true })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(audit[0]).toMatchObject({ result: "allowed", reason: "granted", agentName: "Backend", action: "tunnel" });
  });

  it("host não concedido pergunta ao usuário; 'sempre' grava a concessão", async () => {
    const { approve, ask, grantAlways, audit } = setup({ id: "a1", name: "Backend", accessHostIds: [] }, "always");
    expect(await approve(host(), null, { ownerPaneId: "p1" })).toBe(true);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ agentName: "Backend", hostLabel: "Prod", target: "deploy@10.0.0.5", paneId: "p1" }));
    expect(grantAlways).toHaveBeenCalledWith("a1", "h1");
    expect(audit[0]).toMatchObject({ result: "approved", reason: "always" });
  });

  it("recusa ou sem resposta é não", async () => {
    expect(await setup({ id: "a1", name: "B" }, "deny").approve(host(), null, { ownerPaneId: "p1" })).toBe(false);
    const late = setup({ id: "a1", name: "B" }, new Error("timeout"));
    expect(await late.approve(host(), null, { ownerPaneId: "p1" })).toBe(false);
    expect(late.audit[0]).toMatchObject({ result: "denied", reason: "timeout" });
  });
});

describe("createApprovalQueue", () => {
  it("entrega a resposta da janela e expira sozinho", async () => {
    vi.useFakeTimers();
    const sent: unknown[] = [];
    const queue = createApprovalQueue({ send: (request) => (sent.push(request), true), timeoutMs: 1000 });
    const request = { id: "r1" } as any;
    const answer = queue.ask(request);
    expect(queue.pending()).toHaveLength(1);
    expect(queue.respond("r1", "once")).toBe(true);
    await expect(answer).resolves.toBe("once");
    const late = queue.ask({ id: "r2" } as any);
    vi.advanceTimersByTime(1001);
    await expect(late).rejects.toThrow("timeout");
    expect(queue.respond("r2", "always")).toBe(false);
    vi.useRealTimers();
  });

  it("sem janela, recusa na hora", async () => {
    const queue = createApprovalQueue({ send: () => false });
    await expect(queue.ask({ id: "x" } as any)).rejects.toThrow();
  });
});

describe("auditoria", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-audit-"));
  afterEach(() => fs.rmSync(path.join(dir, "a.jsonl"), { force: true }));

  it("grava em JSONL e lista do mais novo para o mais velho, com filtro", () => {
    const log = createAuditLog(path.join(dir, "a.jsonl"));
    log.append({ at: 1, hostId: "h1", hostLabel: "Prod", action: "ssh", result: "allowed", reason: "granted", agentId: "a1" });
    log.append({ at: 2, hostId: "h2", hostLabel: "Hml", action: "ssh", result: "denied", reason: "user", agentId: "a2" });
    expect(log.list().map((entry) => entry.at)).toEqual([2, 1]);
    expect(log.list({ hostId: "h1" })).toHaveLength(1);
    expect(log.list({ agentId: "a2" })[0]!.result).toBe("denied");
  });
});

describe("maskSecrets", () => {
  it("esconde segredos do cofre e formatos conhecidos de token", () => {
    const text = [
      "conectando com senha S3nh@Forte!",
      "AKIAABCDEFGHIJKLMNOP",
      "token glpat-abcdefghij1234567890",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "password=hunter22",
      "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----",
      "ok normal",
    ].join("\n");
    const out = maskSecrets(text, ["S3nh@Forte!", "abc"]);
    expect(out).not.toMatch(/S3nh@Forte!|AKIAABCDEFGHIJKLMNOP|glpat-abc|ghp_abc|hunter22|\nabc\n/);
    expect(out).toContain("ok normal");
  });
});

describe("C2: accessHostIds no agente", () => {
  it("valida e normaliza a lista de hosts concedidos", async () => {
    const { validateAgentFields, normalizeStoredAgent } = await import("./agents/agents-store");
    expect(validateAgentFields({ accessHostIds: ["h1", "h1", "8b0c-uuid"] } as any, false)).toEqual({ patch: { accessHostIds: ["h1", "8b0c-uuid"] } });
    expect(validateAgentFields({ accessHostIds: ["bad id;rm"] } as any, false).error).toBeTruthy();
    expect(normalizeStoredAgent({ id: "a1", name: "X" }, 1).accessHostIds).toEqual([]);
  });
});