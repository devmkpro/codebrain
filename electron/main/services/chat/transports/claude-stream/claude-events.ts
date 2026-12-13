/**
 * Tradução das mensagens stream-json do Claude Code (o mesmo protocolo que o
 * @anthropic-ai/claude-agent-sdk usa, e que o OpenBot consome em
 * src/backend/claude-client.ts) para os eventos do contrato C1.6.
 */
import type { ChatLoginReason, ChatStep } from "../../../../../../src/types/chat";
import type { ChatApprovalKind, ChatApprovalOption, ChatApprovalRequest } from "../types";
import { isRecord, makeStep, oneLine, str } from "../shared/common";

/** Resumo de uma linha da chamada de ferramenta, para o passo e o cartão. */
export function toolSummary(name: string, input: unknown): string {
  const value = isRecord(input) ? input : {};
  const pick = (...keys: string[]) => keys.map((key) => value[key]).find((entry) => typeof entry === "string" && entry.trim()) as string | undefined;
  switch (name) {
    case "Bash":
    case "PowerShell":
      return oneLine(pick("command") ?? "");
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return oneLine(pick("file_path", "notebook_path", "path") ?? "");
    case "Glob":
    case "Grep":
      return oneLine([pick("pattern"), pick("path")].filter(Boolean).join(" em "));
    case "WebFetch":
      return oneLine(pick("url") ?? "");
    case "WebSearch":
      return oneLine(pick("query") ?? "");
    case "Task":
    case "Agent":
      return oneLine(pick("description", "prompt") ?? "");
    case "TodoWrite":
      return Array.isArray(value.todos) ? `${value.todos.length} tarefas` : "";
    default:
      return oneLine(pick("description", "command", "file_path", "path", "query", "url", "prompt") ?? (Object.keys(value).length ? value : ""));
  }
}

export function approvalKind(toolName: string): ChatApprovalKind {
  if (toolName === "Bash" || toolName === "PowerShell") return "command";
  if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(toolName)) return "file-change";
  if (toolName === "AskUserQuestion") return "question";
  if (toolName === "ExitPlanMode") return "permission";
  return "tool";
}

/** Nome legível de uma ferramenta MCP: "mcp__codebrain__pane_send" vira "codebrain: pane_send". */
export function toolLabel(name: string): string {
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(name);
  return mcp ? `${mcp[1]}: ${mcp[2]}` : name;
}

const OPTION_LABELS: Record<ChatApprovalOption["kind"], string> = {
  "allow-once": "Permitir",
  "allow-always": "Sempre permitir",
  "reject-once": "Recusar",
  "reject-always": "Sempre recusar",
};

export interface ClaudePermissionRequest {
  requestId: string;
  toolName: string;
  input: Record<string, unknown>;
  suggestions?: unknown[];
  toolUseId?: string;
  reason?: string;
  blockedPath?: string;
}

/** `control_request` com subtype `can_use_tool`. */
export function readPermissionRequest(message: Record<string, unknown>): ClaudePermissionRequest | null {
  const request = isRecord(message.request) ? message.request : null;
  const requestId = str(message.request_id);
  if (!request || !requestId || request.subtype !== "can_use_tool") return null;
  const toolName = str(request.tool_name) ?? "tool";
  return {
    requestId,
    toolName,
    input: isRecord(request.input) ? request.input : {},
    ...(Array.isArray(request.permission_suggestions) && request.permission_suggestions.length ? { suggestions: request.permission_suggestions } : {}),
    ...(str(request.tool_use_id) ? { toolUseId: str(request.tool_use_id) } : {}),
    ...(str(request.decision_reason) ? { reason: str(request.decision_reason) } : {}),
    ...(str(request.blocked_path) ? { blockedPath: str(request.blocked_path) } : {}),
  };
}

export function permissionApproval(request: ClaudePermissionRequest, paneId: string, cwd: string | undefined, now: number): ChatApprovalRequest {
  const kind = approvalKind(request.toolName);
  const summary = toolSummary(request.toolName, request.input);
  const title = kind === "command" || kind === "file-change" ? summary || toolLabel(request.toolName) : summary ? `${toolLabel(request.toolName)}: ${summary}` : toolLabel(request.toolName);
  const description = str(request.input.description);
  const detail = [description && description !== summary ? description : undefined, request.reason, request.blockedPath].filter(Boolean).join("\n");
  const kinds: ChatApprovalOption["kind"][] = request.suggestions ? ["allow-once", "allow-always", "reject-once"] : ["allow-once", "reject-once"];
  return {
    id: request.requestId,
    paneId,
    kind,
    title: oneLine(title, 400),
    ...(detail ? { detail: oneLine(detail, 600) } : {}),
    ...(cwd ? { cwd } : {}),
    ...(request.toolUseId ? { stepId: request.toolUseId } : {}),
    options: kinds.map((option) => ({ id: option, kind: option, label: OPTION_LABELS[option] })),
    createdAt: now,
  };
}

/** Texto do resultado de uma ferramenta (string ou blocos de texto). */
export function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (isRecord(block) && block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

export function runningStep(id: string, name: string, input: unknown): ChatStep {
  return makeStep({ id, name: toolLabel(name), summary: toolSummary(name, input), status: "running" });
}

/** Motivo do cartão de login a partir do texto de erro do Claude. */
export function loginReason(text: string): ChatLoginReason {
  if (/invalid api key|api key.*invalid/i.test(text)) return "invalid-key";
  if (/expired|revoked|oauth token/i.test(text)) return "expired";
  return "not-logged-in";
}

/** Tokens e custo do `result` do turno, para a página Uso. */
export interface ClaudeUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
  model?: string;
}

export function resultUsage(message: Record<string, unknown>, model?: string): ClaudeUsage | null {
  const usage = isRecord(message.usage) ? message.usage : null;
  if (!usage) return null;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const amounts: ClaudeUsage = {
    input: num(usage.input_tokens),
    output: num(usage.output_tokens),
    cacheRead: num(usage.cache_read_input_tokens),
    cacheWrite: num(usage.cache_creation_input_tokens),
    costUsd: num(message.total_cost_usd),
    ...(model ? { model } : {}),
  };
  return amounts.input || amounts.output || amounts.cacheRead || amounts.cacheWrite || amounts.costUsd ? amounts : null;
}
