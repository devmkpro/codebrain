/** Contrato C6 (contracts.md): acessos detectados no computador, só leitura. */

export type AccessKind = "ssh-host" | "ssh-key" | "gcloud" | "aws" | "glab" | "gh" | "kubectl" | "docker" | "azure";
export type AccessState = "ready" | "signed-out" | "expired" | "unknown" | "missing";

export interface DetectedAccess {
  /** Estável entre leituras: "<kind>:<nome>". */
  id: string;
  kind: AccessKind;
  name: string;
  detail?: string;
  state: AccessState;
  source: string;
  /** Comando pronto para copiar. Nunca leva segredo. */
  command?: string;
  /** Quando o CLI falta: o comando de instalação. */
  install?: string;
  knownHost?: boolean;
  /** Campos crus para a interface montar o texto no idioma ativo (sem frase pronta aqui). */
  meta?: Record<string, string | boolean>;
}

export interface AccessTool {
  found: boolean;
  version?: string;
}

export interface AccessDetection {
  at: number;
  items: DetectedAccess[];
  tools: Record<string, AccessTool>;
}

export interface AccessTestResult {
  ok: boolean;
  state?: AccessState;
  summary?: string;
  hostKey?: "known" | "unknown" | "changed";
  error?: string;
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

export interface AccessAuditEntry {
  at: number;
  hostId: string;
  hostLabel: string;
  action: "ssh" | "tunnel" | "gitlab_variable" | "ssh_keygen" | "protected_secret";
  result: "allowed" | "approved" | "denied" | "blocked" | "failed";
  reason: string;
  agentId?: string;
  agentName?: string;
  paneId?: string;
}

export interface AccessBridge {
  detect(args?: { fresh?: boolean }): Promise<{ ok: boolean; detection?: AccessDetection; error?: string }>;
  test(args: { id: string; connect?: boolean }): Promise<AccessTestResult>;
  approvals(): Promise<AccessApprovalRequest[]>;
  respondApproval(args: { id: string; decision: "once" | "always" | "deny" }): Promise<{ ok: boolean }>;
  audit(args?: { hostId?: string; agentId?: string; limit?: number }): Promise<AccessAuditEntry[]>;
  onApproval(cb: (request: AccessApprovalRequest) => void): () => void;
}
