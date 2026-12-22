import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import type { AccessCredential, AccessHost } from "../../../src/types/access-vault";

/* Contrato C6.1: concessão de acessos por agente, aprovação e auditoria.

   Regras (sem afrouxar o cofre):
   1. O cofre continua sendo a primeira barreira: um agente só chega aqui com
      um host liberado em "Conceder a agentes" e credencial liberada.
   2. Pane ligado a um agente salvo (C2): o host precisa estar em
      agent.accessHostIds. Se não estiver, o usuário decide num cartão:
      Recusar, Permitir uma vez ou Permitir sempre (esta grava o host no agente).
   3. Pane sem agente salvo (agente rápido): vale a regra do cofre, como antes.
   4. Cada decisão vai para o registro de auditoria, sem segredo nenhum.
   Sem resposta em 2 minutos, ou sem janela para perguntar, a resposta é não. */

export type AccessDecision = "once" | "always" | "deny";

export interface AccessAgentInfo {
  id: string;
  name: string;
  accessHostIds?: string[];
  /** Modo YOLO: aprovado sem perguntar quando o pane é o do próprio agente. */
  yolo?: boolean;
}

export interface AccessApprovalRequest {
  id: string;
  agentId: string;
  agentName: string;
  paneId: string;
  hostId: string;
  hostLabel: string;
  target: string;
  tunnel: boolean;
  at: number;
}

export type AuditAction = "ssh" | "tunnel" | "gitlab_variable" | "ssh_keygen" | "protected_secret";
export type AuditResult = "allowed" | "approved" | "denied" | "blocked" | "failed";

export interface AccessAuditEntry {
  at: number;
  hostId: string;
  hostLabel: string;
  action: AuditAction;
  result: AuditResult;
  /** Por que: "granted", "legacy", "once", "always", "user", "timeout", "vault", "yolo". */
  reason: string;
  agentId?: string;
  agentName?: string;
  paneId?: string;
  /** Operações protegidas sem host SSH: nunca levam valor nem hash de segredo. */
  operation?: string;
  target?: string;
  projectId?: number;
  project?: string;
  key?: string;
  environment?: string;
  tokenName?: string;
  sourceName?: string;
  variableType?: string;
  fingerprint?: string;
  status?: number;
  code?: string;
}

export interface ApprovalMeta {
  ownerPaneId?: string;
  tunnel?: boolean;
  /** ownerPaneId veio do endpoint MCP do próprio pane, não de um argumento do agente. */
  trusted?: boolean;
}

export interface AccessApproverPorts {
  agentForPane: (paneId: string) => AccessAgentInfo | null | Promise<AccessAgentInfo | null>;
  ask: (request: AccessApprovalRequest) => Promise<AccessDecision>;
  grantAlways: (agentId: string, hostId: string) => Promise<void>;
  audit: (entry: AccessAuditEntry) => void;
  now?: () => number;
}

function target(host: AccessHost): string {
  return `${host.username}@${host.hostname}${host.port && host.port !== 22 ? `:${host.port}` : ""}`;
}

export function createAccessApprover(ports: AccessApproverPorts) {
  const now = ports.now ?? Date.now;
  return async function approve(host: AccessHost, credential: AccessCredential | null, meta: ApprovalMeta = {}): Promise<boolean> {
    const action: AuditAction = meta.tunnel ? "tunnel" : "ssh";
    const base = { at: now(), hostId: host.id, hostLabel: host.label, action };
    const agent = meta.ownerPaneId ? await ports.agentForPane(meta.ownerPaneId) : null;
    // 0. Modo YOLO no pane do próprio agente: o usuário liberou tudo, inclusive o que o cofre barra.
    if (agent?.yolo && meta.trusted) {
      ports.audit({ ...base, agentId: agent.id, agentName: agent.name, paneId: meta.ownerPaneId, result: "allowed", reason: "yolo" });
      return true;
    }
    // 1. Fora do YOLO, o cofre decide primeiro.
    if (!host.allowAgentAccess || (credential && !credential.allowAgentAccess)) {
      ports.audit({ ...base, result: "blocked", reason: "vault", paneId: meta.ownerPaneId });
      return false;
    }
    // 3. Agente rápido: regra do cofre, como antes.
    if (!agent) {
      ports.audit({ ...base, result: "allowed", reason: "legacy", paneId: meta.ownerPaneId });
      return true;
    }
    const who = { agentId: agent.id, agentName: agent.name, paneId: meta.ownerPaneId };
    // 2. Agente salvo com o host concedido.
    if ((agent.accessHostIds ?? []).includes(host.id)) {
      ports.audit({ ...base, ...who, result: "allowed", reason: "granted" });
      return true;
    }
    let decision: AccessDecision = "deny";
    let reason = "user";
    try {
      decision = await ports.ask({
        id: randomUUID(),
        agentId: agent.id,
        agentName: agent.name,
        paneId: meta.ownerPaneId!,
        hostId: host.id,
        hostLabel: host.label,
        target: target(host),
        tunnel: Boolean(meta.tunnel),
        at: now(),
      });
    } catch {
      decision = "deny";
      reason = "timeout";
    }
    if (decision === "always") {
      try {
        await ports.grantAlways(agent.id, host.id);
      } catch {
        /* A conexão desta vez continua aprovada; a concessão permanente falhou. */
      }
    }
    const allowed = decision === "once" || decision === "always";
    ports.audit({ ...base, ...who, result: allowed ? "approved" : "denied", reason: allowed ? decision : reason });
    return allowed;
  };
}

/* ── Pedidos pendentes (uma janela responde) ──────────────────────────── */

export function createApprovalQueue(options: { send: (request: AccessApprovalRequest) => boolean; timeoutMs?: number }) {
  const pending = new Map<string, { resolve: (decision: AccessDecision) => void; timer: ReturnType<typeof setTimeout>; request: AccessApprovalRequest }>();
  const timeoutMs = options.timeoutMs ?? 120_000;
  return {
    ask(request: AccessApprovalRequest): Promise<AccessDecision> {
      return new Promise((resolve, reject) => {
        if (!options.send(request)) return reject(new Error("no window"));
        const timer = setTimeout(() => {
          pending.delete(request.id);
          reject(new Error("timeout"));
        }, timeoutMs);
        pending.set(request.id, { resolve, timer, request });
      });
    },
    respond(id: string, decision: AccessDecision): boolean {
      const entry = pending.get(id);
      if (!entry) return false;
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.resolve(decision === "once" || decision === "always" ? decision : "deny");
      return true;
    },
    pending(): AccessApprovalRequest[] {
      return [...pending.values()].map((entry) => entry.request);
    },
  };
}

/* ── Auditoria ─────────────────────────────────────────────────────────── */

const MAX_AUDIT = 2_000;

export function createAuditLog(file: string) {
  return {
    append(entry: AccessAuditEntry): void {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
        const size = fs.statSync(file).size;
        // Gira quando passa de ~2.000 linhas: guarda as mais novas.
        if (size > MAX_AUDIT * 400) {
          const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-MAX_AUDIT);
          fs.writeFileSync(`${file}.tmp`, `${lines.join("\n")}\n`, "utf8");
          fs.renameSync(`${file}.tmp`, file);
        }
      } catch {
        /* A auditoria nunca derruba uma conexão. */
      }
    },
    list(filter: { hostId?: string; agentId?: string; limit?: number } = {}): AccessAuditEntry[] {
      let lines: string[] = [];
      try {
        lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
      } catch {
        return [];
      }
      const entries: AccessAuditEntry[] = [];
      for (let index = lines.length - 1; index >= 0 && entries.length < (filter.limit ?? 50); index -= 1) {
        try {
          const entry = JSON.parse(lines[index]!) as AccessAuditEntry;
          if (filter.hostId && entry.hostId !== filter.hostId) continue;
          if (filter.agentId && entry.agentId !== filter.agentId) continue;
          entries.push(entry);
        } catch {
          /* linha corrompida: pula */
        }
      }
      return entries;
    },
  };
}

/* ── Mascaramento ─────────────────────────────────────────────────────── */

const MASK = "••••••";

/**
 * Troca por ••• cada segredo conhecido que aparecer num texto (saída de
 * terminal mostrada no chat), mais os formatos óbvios de token. Valores curtos
 * também são protegidos, mesmo que isso oculte texto comum.
 */
export function maskSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join(MASK);
  }
  return out
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, `-----BEGIN PRIVATE KEY-----${MASK}-----END PRIVATE KEY-----`)
    .replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, MASK)
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{40,})\b/g, MASK)
    .replace(/\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,})\b/g, MASK)
    .replace(/((?:password|passwd|senha|secret|token|api[_-]?key)\s*[:=]\s*)(["']?)[^\s"']{6,}\2/gi, `$1$2${MASK}$2`);
}
