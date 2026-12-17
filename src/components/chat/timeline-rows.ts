import type { ChatMessage } from "../../types/chat";

export type TimelineRow =
  | { kind: "message"; id: string; message: ChatMessage }
  | { kind: "peers"; id: string; messages: ChatMessage[] }
  /** Pensamentos seguidos do agente viram um item só, que abre todos. */
  | { kind: "thoughts"; id: string; messages: ChatMessage[] };

export function timelineRows(messages: readonly ChatMessage[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const message of messages) {
    if (message.thinking) {
      const last = rows[rows.length - 1];
      if (last?.kind === "thoughts") last.messages.push(message);
      else rows.push({ kind: "thoughts", id: `thoughts:${message.id}`, messages: [message] });
      continue;
    }
    if (message.role !== "peer") {
      rows.push({ kind: "message", id: message.id, message });
      continue;
    }
    const last = rows[rows.length - 1];
    if (last?.kind === "peers") last.messages.push(message);
    else rows.push({ kind: "peers", id: `peers:${message.id}`, messages: [message] });
  }
  return rows;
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
