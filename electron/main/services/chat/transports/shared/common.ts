/** Peças comuns aos transportes estruturados. */
import type { ChatStep } from "../../../../../../src/types/chat";
import type { TransportEvent } from "../types";

export const STEP_OUTPUT_LIMIT = 4_000;
const SUMMARY_LIMIT = 200;

export function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Uma linha legível para o resumo do passo. */
export function oneLine(text: unknown, limit = SUMMARY_LIMIT): string {
  const value = typeof text === "string" ? text : text === undefined || text === null ? "" : JSON.stringify(text);
  return truncate(value.replace(/\s+/g, " ").trim(), limit);
}

export function stepOutput(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const clean = text.replace(/\r\n/g, "\n").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim();
  return clean ? truncate(clean, STEP_OUTPUT_LIMIT) : undefined;
}

export function makeStep(step: ChatStep): ChatStep {
  const output = step.output === undefined ? undefined : stepOutput(step.output);
  return { id: step.id, name: step.name, summary: oneLine(step.summary), status: step.status, ...(output ? { output } : {}) };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Erro de autenticação vindo do provedor do modelo ou do CLI. */
export function isAuthError(message: string, code?: number): boolean {
  if (code === 401) return true;
  return /\b401\b|unauthori[sz]ed|unauthenticated|not logged in|log ?in required|authentication required|invalid api key|api key not valid|please (log|sign) ?in|auth(entication)? (is )?required|token (has )?expired|refresh token/i.test(message);
}

/** Lista de ouvintes com proteção: um ouvinte com erro não derruba o transporte. */
export class EventHub {
  private listeners = new Set<(event: TransportEvent) => void>();

  on(listener: (event: TransportEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: TransportEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        /* ouvinte com erro */
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

/** Mensagem de erro curta e sem pilha. */
export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);
  // Provedores devolvem JSON (às vezes JSON dentro de JSON) na mensagem: fica a frase mais interna.
  let text = raw;
  for (let depth = 0; depth < 4; depth += 1) {
    const next = text.replace(/\\\\/g, "\\").replace(/\\"/g, '"').replace(/\\n/g, " ");
    if (next === text) break;
    text = next;
  }
  const messages = [...text.matchAll(/"message"\s*:\s*"([^"{}]+)"/g)].map((match) => match[1].trim()).filter(Boolean);
  return oneLine(messages[0] ?? raw, 400);
}
