/**
 * Escolha do transporte estruturado por CLI (C1.6). O Claude (Agent SDK) é do
 * Backend Worker 2; aqui ficam o Codex (`codex app-server`) e o ACP.
 */
import type { ChatTransport, ChatTransportKind, TransportStartOptions } from "./types";
import { createCodexAppServerTransport, type CodexTransportDeps } from "./codex-app-server/codex-transport";
import { createAcpTransport, type AcpTransportDeps } from "./acp/acp-transport";
import { ACP_PRESETS, acpAgentId, detectAcpSupport, type AcpSupportDeps } from "./acp/acp-support";

export type { ChatTransport, ChatTransportFactory, ChatTransportKind, TransportEvent, TransportStartOptions, ChatApprovalRequest, ChatApprovalOption, TransportMcpServer } from "./types";
export { CodexAppServerTransport, createCodexAppServerTransport } from "./codex-app-server/codex-transport";
export { AcpTransport, createAcpTransport } from "./acp/acp-transport";
export { detectAcpSupport, detectAcpSupport as acpSupport, ACP_PRESETS } from "./acp/acp-support";
export { autoApprove } from "./types";

/** Transporte preferido para o CLI, sem checar a versão instalada. */
export function transportKindFor(agent: string | undefined): ChatTransportKind {
  if (agent?.startsWith("custom-acp:")) return "acp";
  const id = acpAgentId(agent);
  if (id === "claude" || id === "openclaude") return "claude-sdk";
  if (id === "codex") return "codex-app-server";
  if (ACP_PRESETS[id]) return "acp";
  return "pty";
}

export interface StructuredSupport {
  kind: ChatTransportKind;
  supported: boolean;
  reason?: string;
}

/** O CLI instalado aceita o transporte estruturado? `pty` quando não. */
export async function structuredSupport(agent: string, executable?: string, deps: { acp?: AcpSupportDeps } = {}): Promise<StructuredSupport> {
  const kind = transportKindFor(agent);
  if (kind === "acp") {
    const support = await detectAcpSupport(agent, executable, deps.acp);
    return support.supported ? { kind, supported: true } : { kind: "pty", supported: false, reason: support.reason };
  }
  if (kind === "codex-app-server") return { kind, supported: true };
  return { kind, supported: kind !== "pty" };
}

export interface TransportDeps {
  codex?: CodexTransportDeps;
  acp?: AcpTransportDeps;
}

/** Codex e ACP. Claude e CLIs sem protocolo: null (outro transporte ou PTY). */
export function createStructuredTransport(options: TransportStartOptions, deps: TransportDeps = {}): ChatTransport | null {
  if (options.agent.startsWith("custom-acp:")) return options.customAcp ? createAcpTransport(options, deps.acp) : null;
  const kind = transportKindFor(options.agent);
  if (kind === "codex-app-server") return createCodexAppServerTransport(options, deps.codex);
  if (kind === "acp") return createAcpTransport(options, deps.acp);
  return null;
}
