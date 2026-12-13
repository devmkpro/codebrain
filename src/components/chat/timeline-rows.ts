import type { ChatMessage } from "../../types/chat";

/* Linhas da timeline: três ou mais mensagens seguidas entre agentes viram um
   grupo só ("6 mensagens com 6 agentes"); até duas, cada aviso aparece inteiro
   ("Mensagem enviada a X", "Atualização de Y"). */
const GROUP_FROM = 3;

export type TimelineRow =
  | { kind: "message"; id: string; message: ChatMessage }
  | { kind: "peers"; id: string; messages: ChatMessage[] };

export function timelineRows(messages: readonly ChatMessage[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const message of messages) {
    if (message.role !== "peer") {
      rows.push({ kind: "message", id: message.id, message });
      continue;
    }
    const last = rows[rows.length - 1];
    if (last?.kind === "peers") last.messages.push(message);
    else rows.push({ kind: "peers", id: `peers:${message.id}`, messages: [message] });
  }
  return rows.flatMap((row) => row.kind === "peers" && row.messages.length < GROUP_FROM
    ? row.messages.map((message) => ({ kind: "peers" as const, id: `peers:${message.id}`, messages: [message] }))
    : [row]);
}

/** O outro agente da mensagem: quem recebeu, nas enviadas; quem mandou, nas recebidas. */
export function counterpart(message: ChatMessage): { paneId?: string; name?: string } {
  return message.direction === "outgoing"
    ? { paneId: message.toPaneId, name: message.toName }
    : { paneId: message.authorPaneId, name: message.authorName };
}

/** Agentes distintos do grupo, na ordem em que aparecem. */
export function counterparts(messages: readonly ChatMessage[]): { paneId?: string; name?: string }[] {
  const seen = new Map<string, { paneId?: string; name?: string }>();
  for (const message of messages) {
    const other = counterpart(message);
    const key = other.paneId ?? other.name ?? "";
    if (!seen.has(key)) seen.set(key, other);
  }
  return [...seen.values()];
}
