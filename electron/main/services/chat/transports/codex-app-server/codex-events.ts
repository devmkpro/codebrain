/**
 * Tradução das notificações e pedidos do `codex app-server` (API v2) para os
 * eventos do transporte. Funções puras: os testes usam o tráfego real gravado
 * em __fixtures__.
 */
import type { ChatStep } from "../../../../../../src/types/chat";
import { codexWritableRoots, type FolderAccessPolicy } from "../../../spawn/folder-access";
import type { ChatApprovalOption, ChatApprovalRequest, TransportEvent, TransportTurnStatus } from "../types";
import { errorText, isAuthError, isRecord, makeStep, oneLine, str } from "../shared/common";

type Item = Record<string, unknown> & { type?: string; id?: string };

/** Comando legível: sem o invólucro `powershell.exe -Command '...'` do Windows. */
export function codexCommandText(item: Record<string, unknown>): string {
  const actions = Array.isArray(item.commandActions) ? item.commandActions : [];
  const parsed = actions.map((action) => (isRecord(action) ? str(action.command) : undefined)).filter(Boolean) as string[];
  if (parsed.length) return parsed.join(" && ");
  const command = str(item.command) ?? (Array.isArray(item.command) ? item.command.join(" ") : "");
  const wrapped = /-Command\s+'([\s\S]*)'\s*$/.exec(command) ?? /-c\s+'([\s\S]*)'\s*$/.exec(command);
  return wrapped ? wrapped[1].replace(/''/g, "'") : command;
}

function stepStatus(status: unknown, exitCode?: unknown): ChatStep["status"] {
  if (status === "inProgress" || status === "pending" || status === undefined) return "running";
  if (status === "failed" || status === "declined") return "error";
  if (typeof exitCode === "number" && exitCode !== 0) return "error";
  return "done";
}

function mcpOutput(result: unknown, error: unknown): string | undefined {
  if (isRecord(error)) return str(error.message) ?? JSON.stringify(error);
  if (!isRecord(result) || !Array.isArray(result.content)) return undefined;
  return result.content.map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : JSON.stringify(part))).join("\n");
}

/** Item de ferramenta → passo do agente. null = item que não é ferramenta. */
export function codexItemStep(item: Item): ChatStep | null {
  const id = str(item.id);
  if (!id) return null;
  switch (item.type) {
    case "commandExecution":
      return makeStep({ id, name: "shell", summary: codexCommandText(item), status: stepStatus(item.status, item.exitCode), output: str(item.aggregatedOutput) });
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes.filter(isRecord) : [];
      const summary = changes.map((change) => str(change.path)).filter(Boolean).join(", ") || "arquivos";
      const diff = changes.map((change) => str(change.diff)).filter(Boolean).join("\n");
      return makeStep({ id, name: "apply_patch", summary, status: stepStatus(item.status), output: diff || undefined });
    }
    case "mcpToolCall":
      return makeStep({ id, name: `${str(item.server) ?? "mcp"}.${str(item.tool) ?? "tool"}`, summary: oneLine(item.arguments), status: stepStatus(item.status), output: mcpOutput(item.result, item.error) });
    case "dynamicToolCall":
      return makeStep({ id, name: str(item.tool) ?? "tool", summary: oneLine(item.arguments), status: item.status === "inProgress" ? "running" : item.success === false ? "error" : "done" });
    case "webSearch": {
      const action = isRecord(item.action) ? item.action : {};
      return makeStep({ id, name: "web_search", summary: str(item.query) ?? str(action.query) ?? "", status: item.status === "inProgress" ? "running" : "done" });
    }
    case "imageView":
      return makeStep({ id, name: "view_image", summary: str(item.path) ?? "", status: "done" });
    case "collabAgentToolCall":
      return makeStep({ id, name: `agent.${str(item.tool) ?? "call"}`, summary: str(item.prompt) ?? "", status: item.status === "inProgress" ? "running" : item.status === "failed" ? "error" : "done" });
    default:
      return null;
  }
}

function userText(item: Item): string {
  const content = Array.isArray(item.content) ? item.content : [];
  return content.map((part) => (isRecord(part) && part.type === "text" ? str(part.text) ?? "" : "")).join("");
}

/** Um item completo (notificação `item/completed` ou histórico de `thread/resume`). */
export function codexItemEvents(item: Item, replay = false): TransportEvent[] {
  const id = str(item.id);
  if (!id) return [];
  if (item.type === "agentMessage") {
    const text = str(item.text) ?? "";
    return text ? [{ type: "message", itemId: id, role: "agent", text, ...(replay ? { replay } : {}) }] : [];
  }
  if (item.type === "reasoning") {
    const summary = Array.isArray(item.summary) ? item.summary.filter((part) => typeof part === "string").join("\n\n") : "";
    const content = Array.isArray(item.content) ? item.content.filter((part) => typeof part === "string").join("\n\n") : "";
    const text = (summary || content).trim();
    return text ? [{ type: "message", itemId: id, role: "agent", text, thinking: true, ...(replay ? { replay } : {}) }] : [];
  }
  if (item.type === "plan") {
    const text = str(item.text) ?? "";
    return text ? [{ type: "message", itemId: id, role: "agent", text, ...(replay ? { replay } : {}) }] : [];
  }
  if (item.type === "userMessage") {
    // O chat já mostra o que o usuário enviou; só o histórico retomado precisa dele.
    const text = userText(item);
    return replay && text ? [{ type: "message", itemId: id, role: "user", text, replay }] : [];
  }
  const step = codexItemStep(item);
  return step ? [{ type: "step", step, ...(replay ? { replay } : {}) }] : [];
}

export function codexTurnStatus(status: unknown): TransportTurnStatus {
  return status === "interrupted" ? "interrupted" : status === "failed" ? "failed" : "completed";
}

/**
 * Notificação do servidor → eventos. `threadId` filtra o que é de outra
 * thread (o mesmo app-server pode ter subagentes).
 */
export function codexNotificationEvents(method: string, params: unknown, threadId: string | null): TransportEvent[] {
  if (!isRecord(params)) return [];
  const thread = str(params.threadId) ?? (isRecord(params.thread) ? str(params.thread.id) : undefined);
  if (threadId && thread && thread !== threadId) return [];
  switch (method) {
    case "turn/started": {
      const turn = isRecord(params.turn) ? params.turn : {};
      const id = str(turn.id);
      return id ? [{ type: "turn-started", turnId: id }] : [];
    }
    case "item/agentMessage/delta": {
      const itemId = str(params.itemId);
      const delta = str(params.delta);
      return itemId && delta ? [{ type: "message-delta", itemId, text: delta }] : [];
    }
    case "item/reasoning/summaryTextDelta":
    case "item/reasoning/textDelta": {
      const itemId = str(params.itemId);
      const delta = str(params.delta);
      return itemId && delta ? [{ type: "message-delta", itemId, text: delta, thinking: true }] : [];
    }
    case "item/started": {
      const item = isRecord(params.item) ? (params.item as Item) : null;
      const step = item ? codexItemStep(item) : null;
      return step ? [{ type: "step", step: { ...step, status: "running" } }] : [];
    }
    case "item/completed": {
      const item = isRecord(params.item) ? (params.item as Item) : null;
      return item ? codexItemEvents(item) : [];
    }
    case "turn/completed": {
      const turn = isRecord(params.turn) ? params.turn : {};
      const id = str(turn.id) ?? "";
      const status = codexTurnStatus(turn.status);
      const error = isRecord(turn.error) ? str(turn.error.message) : undefined;
      const events: TransportEvent[] = [];
      if (status === "failed" && error && isAuthError(error)) events.push({ type: "login-required", reason: "expired", acceptsApiKey: true });
      events.push({ type: "turn-completed", turnId: id, status, ...(error ? { error: errorText(error) } : {}) });
      return events;
    }
    case "error": {
      const error = isRecord(params.error) ? params.error : {};
      const message = str(error.message) ?? "";
      if (params.willRetry === true) return [{ type: "warning", message: errorText(message) }];
      return message ? [{ type: "error", message: errorText(message) }] : [];
    }
    case "warning":
    case "configWarning":
    case "deprecationNotice": {
      const message = str(params.message) ?? str(params.summary);
      // Metadados de modelo desconhecido não interessam ao usuário.
      if (!message || /Model metadata for .* not found/i.test(message)) return [];
      return [{ type: "warning", message: oneLine(message, 400) }];
    }
    case "serverRequest/resolved": {
      const requestId = params.requestId;
      return requestId === undefined || requestId === null ? [] : [{ type: "approval-resolved", id: String(requestId) }];
    }
    case "account/login/completed":
      return params.success === true ? [{ type: "login-completed" }] : [{ type: "login-required", reason: "not-logged-in", acceptsApiKey: true }];
    default:
      return [];
  }
}

const OPTION_LABEL: Record<ChatApprovalOption["kind"], string> = {
  "allow-once": "Permitir",
  "allow-always": "Permitir nesta sessão",
  "reject-once": "Não permitir",
  "reject-always": "Não permitir nesta sessão",
};

function option(id: string, kind: ChatApprovalOption["kind"], label = OPTION_LABEL[kind]): ChatApprovalOption {
  return { id, kind, label };
}

export interface CodexApproval {
  approval: ChatApprovalRequest;
  /** optionId → result enviado ao app-server. */
  answers: Record<string, unknown>;
  /** Resposta quando o turno é interrompido ou o transporte fecha. */
  cancel: unknown;
}

/** Pedido do servidor → aprovação do ApprovalCard. null = pedido que não é aprovação. */
export function codexApproval(method: string, id: string, params: unknown, paneId: string, now: number): CodexApproval | null {
  if (!isRecord(params)) return null;
  const stepId = str(params.itemId);
  const base = { id, paneId, createdAt: now, ...(stepId ? { stepId } : {}), ...(str(params.cwd) ? { cwd: str(params.cwd) } : {}) };
  if (method === "item/commandExecution/requestApproval") {
    const available = Array.isArray(params.availableDecisions) ? params.availableDecisions : ["accept", "acceptForSession", "decline", "cancel"];
    const options: ChatApprovalOption[] = [];
    const answers: Record<string, unknown> = {};
    available.forEach((decision, index) => {
      if (decision === "accept") { options.push(option("accept", "allow-once")); answers.accept = { decision }; }
      else if (decision === "acceptForSession") { options.push(option("acceptForSession", "allow-always")); answers.acceptForSession = { decision }; }
      else if (isRecord(decision) && "acceptWithExecpolicyAmendment" in decision) {
        const key = `amend-${index}`;
        options.push(option(key, "allow-always", "Permitir sempre comandos assim"));
        answers[key] = { decision };
      } else if (decision === "decline") { options.push(option("decline", "reject-once")); answers.decline = { decision }; }
      else if (decision === "cancel") { options.push(option("cancel", "reject-always", "Não permitir e parar")); answers.cancel = { decision }; }
    });
    if (!answers.decline && !answers.cancel) { options.push(option("decline", "reject-once")); answers.decline = { decision: "decline" }; }
    const network = isRecord(params.networkApprovalContext);
    return {
      approval: { ...base, kind: "command", title: codexCommandText(params) || (network ? "Acesso à rede" : "Comando"), ...(str(params.reason) ? { detail: str(params.reason) } : {}), options },
      answers,
      cancel: { decision: answers.cancel ? "cancel" : "decline" },
    };
  }
  if (method === "item/fileChange/requestApproval") {
    const grantRoot = str(params.grantRoot);
    return {
      approval: { ...base, kind: "file-change", title: grantRoot ? `Escrever em ${grantRoot}` : "Alterar arquivos", ...(str(params.reason) ? { detail: str(params.reason) } : {}), options: [option("accept", "allow-once"), option("acceptForSession", "allow-always"), option("decline", "reject-once"), option("cancel", "reject-always", "Não permitir e parar")] },
      answers: { accept: { decision: "accept" }, acceptForSession: { decision: "acceptForSession" }, decline: { decision: "decline" }, cancel: { decision: "cancel" } },
      cancel: { decision: "cancel" },
    };
  }
  if (method === "item/permissions/requestApproval") {
    const requested = isRecord(params.permissions) ? params.permissions : {};
    const granted: Record<string, unknown> = {};
    if (requested.network) granted.network = requested.network;
    if (requested.fileSystem) granted.fileSystem = requested.fileSystem;
    const parts = [requested.network ? "rede" : "", requested.fileSystem ? "arquivos" : ""].filter(Boolean).join(" e ");
    return {
      approval: { ...base, kind: "permission", title: parts ? `Mais acesso: ${parts}` : "Mais acesso", ...(str(params.reason) ? { detail: str(params.reason) } : {}), options: [option("turn", "allow-once", "Permitir neste turno"), option("session", "allow-always"), option("decline", "reject-once")] },
      answers: { turn: { permissions: granted, scope: "turn" }, session: { permissions: granted, scope: "session" }, decline: { permissions: {}, scope: "turn" } },
      cancel: { permissions: {}, scope: "turn" },
    };
  }
  if (method === "mcpServer/elicitation/request") {
    const server = str(params.serverName) ?? "MCP";
    const url = params.mode === "url" ? str(params.url) : undefined;
    return {
      approval: { ...base, kind: "tool", title: `${server}: ${oneLine(params.message, 160)}`, ...(url ? { detail: url } : {}), options: [option("accept", "allow-once"), option("decline", "reject-once")] },
      answers: { accept: { action: "accept", content: {}, _meta: null }, decline: { action: "decline", content: null, _meta: null } },
      cancel: { action: "cancel", content: null, _meta: null },
    };
  }
  if (method === "item/tool/requestUserInput") {
    const questions = Array.isArray(params.questions) ? params.questions.filter(isRecord) : [];
    const first = questions[0];
    if (!first) return null;
    const qid = str(first.id) ?? "q";
    const choices = Array.isArray(first.options) ? first.options.filter(isRecord) : [];
    const answers: Record<string, unknown> = {};
    const options: ChatApprovalOption[] = choices.slice(0, 6).map((choice, index) => {
      const label = str(choice.label) ?? `Opção ${index + 1}`;
      answers[`opt-${index}`] = { answers: { [qid]: { answers: [label] } } };
      return { id: `opt-${index}`, kind: "allow-once", label };
    });
    options.push(option("skip", "reject-once", "Pular"));
    answers.skip = { answers: {} };
    return {
      approval: { ...base, kind: "question", title: oneLine(first.question ?? first.header, 200), ...(str(first.header) ? { detail: str(first.header) } : {}), options },
      answers,
      cancel: { answers: {} },
    };
  }
  if (method === "execCommandApproval" || method === "applyPatchApproval") {
    const command = Array.isArray(params.command) ? params.command.join(" ") : "";
    return {
      approval: { ...base, kind: method === "execCommandApproval" ? "command" : "file-change", title: command || "Alterar arquivos", ...(str(params.reason) ? { detail: str(params.reason) } : {}), options: [option("approved", "allow-once"), option("approved_for_session", "allow-always"), option("denied", "reject-once"), option("abort", "reject-always", "Não permitir e parar")] },
      answers: { approved: { decision: "approved" }, approved_for_session: { decision: "approved_for_session" }, denied: { decision: { denied: { rejection: "O usuário não permitiu." } } }, abort: { decision: "abort" } },
      cancel: { decision: "abort" },
    };
  }
  return null;
}

/** Política de pastas (C5) → parâmetros do app-server. */
export interface CodexPolicy {
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  sandboxPolicy: Record<string, unknown>;
  approvalPolicy: "on-request" | "never";
}

export function codexPolicy(policy: FolderAccessPolicy | undefined, auto = !policy || policy.mode === "full", cwd = ""): CodexPolicy {
  const approvalPolicy = auto ? "never" : "on-request";
  if (!policy || policy.mode === "full") {
    // Comportamento atual do Codebrain: sem sandbox e sem pedido de aprovação.
    return { sandbox: "danger-full-access", sandboxPolicy: { type: "dangerFullAccess" }, approvalPolicy };
  }
  const extraRoots = policy.mode === "workspace-plus" ? policy.folders.filter((folder) => folder.access === "write").map((folder) => folder.path) : [];
  const writableRoots = codexWritableRoots(cwd, extraRoots);
  // Leitura fora do workspace já é permitida pela sandbox do Codex; escrita só nas raízes.
  // Pedido de mais acesso vira cartão de aprovação no chat, em vez de travar o agente.
  return {
    sandbox: "workspace-write",
    sandboxPolicy: { type: "workspaceWrite", writableRoots, networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
    approvalPolicy,
  };
}

/** Totais acumulados da thread (`thread/tokenUsage/updated`). */
export interface CodexTokenTotals { input: number; output: number; cacheRead: number; cacheWrite: number }

export function codexTokenTotals(params: unknown): CodexTokenTotals | null {
  if (!isRecord(params) || !isRecord(params.tokenUsage) || !isRecord(params.tokenUsage.total)) return null;
  const total = params.tokenUsage.total;
  const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return { input: n(total.inputTokens), output: n(total.outputTokens), cacheRead: n(total.cachedInputTokens), cacheWrite: n(total.cacheWriteInputTokens) };
}

/** Uso de um turno = totais no fim menos totais no início. */
export function codexTurnUsage(start: CodexTokenTotals | null, end: CodexTokenTotals | null): Extract<TransportEvent, { type: "usage" }> | null {
  if (!end) return null;
  const base = start ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const input = Math.max(0, end.input - base.input);
  const output = Math.max(0, end.output - base.output);
  const cacheRead = Math.max(0, end.cacheRead - base.cacheRead);
  const cacheWrite = Math.max(0, end.cacheWrite - base.cacheWrite);
  if (!input && !output) return null;
  return { type: "usage", input, output, ...(cacheRead ? { cacheRead } : {}), ...(cacheWrite ? { cacheWrite } : {}) };
}
