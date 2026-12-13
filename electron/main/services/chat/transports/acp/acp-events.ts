/**
 * Tradução das mensagens ACP (Agent Client Protocol v1) para os eventos do
 * transporte. Funções puras, testadas com o tráfego real do Gemini CLI.
 */
import type { ChatStep } from "../../../../../../src/types/chat";
import type { ChatApprovalKind, ChatApprovalOption, ChatApprovalRequest, TransportEvent, TransportTurnStatus } from "../types";
import { isRecord, makeStep, oneLine, str } from "../shared/common";

/** Texto de um bloco de conteúdo ACP (text, resource, resource_link). */
export function acpContentText(content: unknown): string {
  if (!isRecord(content)) return "";
  if (content.type === "text") return str(content.text) ?? "";
  if (content.type === "resource_link") return str(content.uri) ?? str(content.name) ?? "";
  if (content.type === "resource" && isRecord(content.resource)) return str(content.resource.text) ?? str(content.resource.uri) ?? "";
  return "";
}

/** Conteúdo de uma chamada de ferramenta (texto e diffs) como saída do passo. */
export function acpToolOutput(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const entry of content) {
    if (!isRecord(entry)) continue;
    if (entry.type === "content") parts.push(acpContentText(entry.content));
    else if (entry.type === "diff") parts.push(`--- ${str(entry.path) ?? ""}\n${str(entry.newText) ?? ""}`);
    else if (entry.type === "terminal") parts.push(`[terminal ${str(entry.terminalId) ?? ""}]`);
  }
  const text = parts.filter(Boolean).join("\n").trim();
  return text || undefined;
}

function toolStatus(status: unknown): ChatStep["status"] {
  if (status === "completed") return "done";
  if (status === "failed") return "error";
  return "running";
}

/** Gemini põe "[current working directory …] (descrição)" no conteúdo inicial: não é saída. */
function isPreamble(text: string | undefined): boolean {
  return Boolean(text && /^\[current working directory [^\]]*\]/.test(text));
}

/** Atualiza (ou cria) o passo a partir de `tool_call` / `tool_call_update`. */
export function acpToolStep(update: Record<string, unknown>, previous?: ChatStep): ChatStep | null {
  const id = str(update.toolCallId);
  if (!id) return null;
  const output = acpToolOutput(update.content);
  const status = update.status === undefined && previous ? previous.status : toolStatus(update.status);
  const keepOutput = output && !(status === "running" && isPreamble(output)) ? output : previous?.output;
  return makeStep({
    id,
    name: str(update.kind) ?? previous?.name ?? "tool",
    summary: str(update.title) ?? previous?.summary ?? "",
    status,
    ...(keepOutput ? { output: keepOutput } : {}),
  });
}

export function acpStopStatus(stopReason: unknown): TransportTurnStatus {
  if (stopReason === "cancelled") return "interrupted";
  if (stopReason === "refusal") return "failed";
  return "completed";
}

const KIND_MAP: Record<string, ChatApprovalOption["kind"]> = {
  allow_once: "allow-once",
  allow_always: "allow-always",
  reject_once: "reject-once",
  reject_always: "reject-always",
};

const LABELS: Record<ChatApprovalOption["kind"], string> = {
  "allow-once": "Permitir",
  "allow-always": "Permitir nesta sessão",
  "reject-once": "Não permitir",
  "reject-always": "Não permitir nesta sessão",
};

function approvalKind(toolKind: unknown): ChatApprovalKind {
  if (toolKind === "execute") return "command";
  if (toolKind === "edit" || toolKind === "delete" || toolKind === "move") return "file-change";
  return "tool";
}

export interface AcpPermission {
  approval: ChatApprovalRequest;
  /** optionId da opção "permitir uma vez" (acesso total responde sozinho com ela). */
  allowOnce?: string;
}

/** `session/request_permission` → cartão de aprovação. */
export function acpPermission(id: string, params: unknown, paneId: string, now: number): AcpPermission | null {
  if (!isRecord(params)) return null;
  const toolCall = isRecord(params.toolCall) ? params.toolCall : {};
  const raw = Array.isArray(params.options) ? params.options.filter(isRecord) : [];
  const options: ChatApprovalOption[] = raw
    .map((entry) => {
      const optionId = str(entry.optionId);
      const kind = KIND_MAP[str(entry.kind) ?? ""];
      return optionId && kind ? { id: optionId, kind, label: LABELS[kind] } : null;
    })
    .filter((entry): entry is ChatApprovalOption => entry !== null);
  if (!options.length) return null;
  const stepId = str(toolCall.toolCallId);
  const detail = acpToolOutput(toolCall.content);
  const approval: ChatApprovalRequest = {
    id,
    paneId,
    kind: approvalKind(toolCall.kind),
    title: oneLine(str(toolCall.title) ?? "Ferramenta", 200),
    ...(detail ? { detail: detail.replace(/^\[current working directory ([^\]]*)\]\s*/, "").replace(/^\((.*)\)$/s, "$1") || undefined } : {}),
    ...(stepId ? { stepId } : {}),
    options,
    createdAt: now,
  };
  const cwd = /^\[current working directory ([^\]]*)\]/.exec(detail ?? "")?.[1];
  if (cwd) approval.cwd = cwd;
  if (!approval.detail) delete approval.detail;
  return { approval, allowOnce: options.find((entry) => entry.kind === "allow-once")?.id ?? options.find((entry) => entry.kind === "allow-always")?.id };
}

/** Métodos de login anunciados no `initialize`. */
export interface AcpAuthMethod {
  id: string;
  name: string;
  description?: string;
  apiKey: boolean;
}

export function acpAuthMethods(initialize: unknown): AcpAuthMethod[] {
  if (!isRecord(initialize) || !Array.isArray(initialize.authMethods)) return [];
  return initialize.authMethods.filter(isRecord).map((method) => {
    const id = str(method.id) ?? "";
    const meta = isRecord(method._meta) ? method._meta : {};
    return { id, name: str(method.name) ?? id, ...(str(method.description) ? { description: str(method.description) } : {}), apiKey: "api-key" in meta || /api[-_ ]?key/i.test(id) };
  }).filter((method) => method.id);
}

/** Instruções do Codebrain no primeiro turno (o ACP não tem prompt de sistema). */
export const INSTRUCTIONS_OPEN = "<codebrain_instructions>";
export const INSTRUCTIONS_CLOSE = "</codebrain_instructions>";

export function withInstructions(text: string, instructions: string | undefined): string {
  const clean = instructions?.trim();
  return clean ? `${INSTRUCTIONS_OPEN}\n${clean}\n${INSTRUCTIONS_CLOSE}\n\n${text}` : text;
}

export function withoutInstructions(text: string): string {
  const end = text.indexOf(INSTRUCTIONS_CLOSE);
  return text.startsWith(INSTRUCTIONS_OPEN) && end >= 0 ? text.slice(end + INSTRUCTIONS_CLOSE.length).replace(/^\s+/, "") : text;
}

/** `usage` da resposta do `session/prompt` (ACP) → evento de uso do turno. */
export function acpUsage(result: unknown): Extract<TransportEvent, { type: "usage" }> | null {
  if (!isRecord(result) || !isRecord(result.usage)) return null;
  const usage = result.usage;
  const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);
  const input = n(usage.inputTokens);
  const output = n(usage.outputTokens);
  if (!input && !output) return null;
  const cacheRead = n(usage.cachedReadTokens) || n(usage.cacheReadTokens);
  const cacheWrite = n(usage.cachedWriteTokens) || n(usage.cacheWriteTokens);
  const meta = isRecord(result._meta) ? result._meta : {};
  const cost = typeof meta.costUsd === "number" ? meta.costUsd : undefined;
  return { type: "usage", input, output, ...(cacheRead ? { cacheRead } : {}), ...(cacheWrite ? { cacheWrite } : {}), ...(cost !== undefined ? { costUsd: cost } : {}) };
}
