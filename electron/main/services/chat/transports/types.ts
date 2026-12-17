/**
 * Transporte estruturado de chat (contrato C1.6).
 *
 * Cada CLI com protocolo (Claude Agent SDK, `codex app-server`, ACP) conversa
 * com o chat-service por esta interface, sem TUI nem leitura de tela. O PTY
 * continua só para o painel Terminal e para os CLIs sem protocolo.
 *
 * Proposta do Backend 3 (13/12), combinada com o Backend Worker 2 (dono do C1).
 */
import type { ChatAttachment, ChatCapabilities, ChatLoginAction, ChatLoginReason, ChatStep } from "../../../../../src/types/chat";
import type { FolderAccessPolicy } from "../../spawn/folder-access";

export type ChatTransportKind = "claude-sdk" | "codex-app-server" | "acp" | "pty";

/** Servidor MCP entregue ao CLI: stdio (`command`) ou HTTP (`url`). */
export interface TransportMcpServer {
  transport?: "http" | "sse" | "stdio";
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  /** Entrada do config nativo do CLI que este servidor substitui na sessão (ex.: MCP compartilhado). */
  replaces?: string;
}

export interface TransportStartOptions {
  paneId: string;
  /** Id do CLI no registro ("codex", "gemini", "kiro"...). */
  agent: string;
  cwd: string;
  model?: string | null;
  effort?: "low" | "medium" | "high";
  /** Só abre o processo na primeira mensagem (Codex e Claude Code). */
  deferCodexStart?: boolean;
  /** A troca de runtime ACP só conclui após aplicar o modelo solicitado. */
  requireModel?: boolean;
  /** Instruções do Codebrain e do agente (prompt de sistema). */
  instructions?: string;
  /** C5. Sem política: acesso total, como hoje. */
  folderAccess?: FolderAccessPolicy;
  /** MCP do Codebrain e externos. */
  mcpServers?: TransportMcpServer[];
  /** Sessão nativa a retomar (thread do Codex, sessão ACP). */
  resumeSessionId?: string;
  /** Ambiente do processo do CLI (já com conta/provider aplicados). */
  env?: Record<string, string | undefined>;
  /** Caminho do executável já resolvido pelo detector de CLIs. */
  executable?: string;
  /** Argumentos extras do usuário para o CLI. */
  extraArgs?: string[];
  /** Configuração resolvida no main a partir do registro ACP personalizado. */
  customAcp?: { command: string; args: string[] };
  /**
   * appConfig.agentCommandApproval: "always" → "auto" (o transporte aprova
   * sozinho), "ask" → cada aprovação vira ChatApprovalRequest. Sem valor:
   * "auto" em acesso total (C5 "full") e "ask" nos modos restritos.
   */
  permissionMode?: "ask" | "auto";
}

/** Aprovação automática? Regra única para todos os transportes. */
export function autoApprove(options: Pick<TransportStartOptions, "permissionMode" | "folderAccess">): boolean {
  if (options.permissionMode) return options.permissionMode === "auto";
  return !options.folderAccess || options.folderAccess.mode === "full";
}

export type ChatApprovalKind = "command" | "file-change" | "permission" | "tool" | "question";

export interface ChatApprovalOption {
  id: string;
  kind: "allow-once" | "allow-always" | "reject-once" | "reject-always";
  /** pt-BR de reserva; a UI traduz por `kind`. */
  label: string;
}

/** Pedido de aprovação para o ApprovalCard. */
export interface ChatApprovalRequest {
  id: string;
  paneId: string;
  kind: ChatApprovalKind;
  /** Uma linha: o comando, o arquivo ou a ferramenta. */
  title: string;
  /** Motivo dado pelo agente, saída prevista ou diff resumido. */
  detail?: string;
  cwd?: string;
  /** Passo do agente a que o pedido pertence. */
  stepId?: string;
  options: ChatApprovalOption[];
  createdAt: number;
}

export type TransportTurnStatus = "completed" | "interrupted" | "failed";

export type TransportEvent =
  | { type: "session"; sessionId: string; resumed?: boolean }
  | { type: "turn-started"; turnId: string }
  /** Acrescenta texto ao item (stream). */
  | { type: "message-delta"; itemId: string; text: string; thinking?: boolean }
  /** Texto final do item; substitui os deltas. `replay` = histórico de uma sessão retomada. */
  | { type: "message"; itemId: string; role?: "agent" | "user"; text: string; thinking?: boolean; replay?: boolean }
  /** Upsert por `step.id`. */
  | { type: "step"; step: ChatStep; replay?: boolean }
  | { type: "approval-request"; approval: ChatApprovalRequest }
  | { type: "approval-resolved"; id: string }
  /** Tokens do turno (página Uso), emitido logo antes de `turn-completed`. Campos ausentes = o CLI não informou. */
  | { type: "usage"; input: number; output: number; cacheRead?: number; cacheWrite?: number; costUsd?: number; model?: string }
  | { type: "turn-completed"; turnId: string; status: TransportTurnStatus; error?: string }
  | { type: "login-required"; reason: ChatLoginReason; options?: string[]; url?: string; userCode?: string; acceptsApiKey?: boolean }
  | { type: "login-completed" }
  /** Aviso que não para o turno (modelo sem metadados, sandbox indisponível). */
  | { type: "warning"; message: string }
  | { type: "error"; message: string }
  | { type: "exit"; code: number | null };

export interface TransportSendInput {
  text: string;
  /** Id da mensagem no chat, para correlacionar o eco do CLI. */
  messageId: string;
  attachments?: ChatAttachment[];
}

export interface TransportActionResult {
  ok: boolean;
  error?: string;
  restartRequired?: boolean;
}

export interface ChatTransport {
  readonly pid?: number;
  readonly kind: ChatTransportKind;
  readonly agent: string;
  /** O que este transporte oferece; o chat-service junta com o resto do C1.2. */
  readonly capabilities: Partial<ChatCapabilities>;
  /** Abre o processo e a sessão (ou retoma). Falta de login vira evento, não exceção. */
  start(): Promise<{ sessionId: string | null }>;
  /** Abre um turno. Recusa se outro turno estiver em andamento. */
  send(input: TransportSendInput): Promise<void>;
  steer?(input: TransportSendInput): Promise<void>;
  /** Altera o modelo da sessão nativa entre turnos. */
  setModel?(model: string): Promise<void>;
  interrupt(): Promise<void>;
  respondApproval(id: string, optionId: string): Promise<TransportActionResult>;
  /** Cartão de login (C4) quando o CLI faz o login pelo protocolo. */
  loginAction?(action: ChatLoginAction): Promise<TransportActionResult>;
  onEvent(listener: (event: TransportEvent) => void): () => void;
  readonly busy: boolean;
  readonly sessionId: string | null;
  dispose(): Promise<void>;
}

/** null = CLI sem protocolo estruturado: o chat usa o PTY. */
export type ChatTransportFactory = (options: TransportStartOptions) => ChatTransport | null;
