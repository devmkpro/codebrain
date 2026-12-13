/**
 * O que a mensagem do usuário leva além do texto, quando vai para o CLI:
 * a citação da mensagem respondida e os anexos ("@caminho" no fim). O CLI
 * grava o texto inteiro na sessão; a volta separa tudo para a conversa mostrar
 * a citação e os cartões de arquivo no lugar do texto cru.
 */
import type { ChatAttachment, ChatMessage, ChatQuote } from "../../../../src/types/chat";

const QUOTE_LIMIT = 1_200;
const QUOTE_HEADER: Record<ChatQuote["author"], string> = {
  agent: "[In reply to your message]",
  user: "[In reply to my message]",
  peer: "[In reply to a message from another agent]",
};
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const ATTACHMENT_LINE = /^@((?:[A-Za-z]:[\\/]|\\\\|\/)[^\r\n]+)$/;
const HISTORY_HEADER = "[Previous conversation, quoted for context]";

/** Bounded handoff for a provider that cannot reopen its previous session. */
export function conversationHandoff(messages: readonly ChatMessage[]): string {
  return messages.filter((message) => !message.streaming && !message.thinking && message.status !== "queued" &&
    (message.role === "user" || message.role === "agent") && message.text.trim())
    .slice(-12)
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.text.slice(0, 450)}`)
    .join("\n");
}

export function withConversationHandoff(text: string, history: string | undefined): string {
  return history ? `${HISTORY_HEADER}\n${history.split("\n").map((line) => `> ${line}`).join("\n")}\n\n${text}` : text;
}

function withoutConversationHandoff(text: string): string {
  if (!text.startsWith(`${HISTORY_HEADER}\n> `)) return text;
  const end = text.indexOf("\n\n", HISTORY_HEADER.length);
  return end === -1 ? text : text.slice(end + 2);
}

export function quoteOf(message: ChatMessage | undefined): ChatQuote | undefined {
  const text = message?.text.trim();
  if (!message || !text || message.role === "system") return undefined;
  return { author: message.role, text: text.length > QUOTE_LIMIT ? `${text.slice(0, QUOTE_LIMIT - 1)}…` : text };
}

export function withQuote(text: string, quote?: ChatQuote): string {
  if (!quote) return text;
  return `${QUOTE_HEADER[quote.author]}\n${quote.text.split("\n").map((line) => `> ${line}`).join("\n")}\n\n${text}`;
}

function splitQuote(text: string): { text: string; quote?: ChatQuote } {
  const author = (Object.keys(QUOTE_HEADER) as ChatQuote["author"][]).find((key) => text.startsWith(`${QUOTE_HEADER[key]}\n`));
  if (!author) return { text };
  const lines = text.slice(QUOTE_HEADER[author].length + 1).split("\n");
  const end = lines.findIndex((line) => !line.startsWith(">"));
  if (end < 1) return { text };
  return {
    text: lines.slice(end).join("\n").trim(),
    quote: { author, text: lines.slice(0, end).map((line) => line.replace(/^> ?/, "")).join("\n") },
  };
}

function splitAttachments(text: string): { text: string; attachments: ChatAttachment[] } {
  const lines = text.split("\n");
  const attachments: ChatAttachment[] = [];
  while (lines.length) {
    const path = ATTACHMENT_LINE.exec(lines[lines.length - 1].trim())?.[1];
    if (!path) break;
    const name = path.split(/[\\/]/).pop() || path;
    attachments.unshift({ kind: IMAGE.test(path) ? "image" : "file", name, path });
    lines.pop();
  }
  return { text: attachments.length ? lines.join("\n").trimEnd() : text, attachments };
}

/** Texto gravado pelo CLI (ou no mailbox) → mensagem com citação e anexos separados. */
export function readUserMessage(message: ChatMessage): ChatMessage {
  if (message.role !== "user") return message;
  const text = withoutConversationHandoff(message.text);
  const reply = splitQuote(text);
  const body = splitAttachments(reply.text);
  if (!reply.quote && !body.attachments.length && text === message.text) return message;
  const known = (message.attachments ?? []).filter((item) => item.path || item.kind !== "image" || !body.attachments.some((attachment) => attachment.kind === "image"));
  const attachments = [...known, ...body.attachments];
  return { ...message, text: body.text, ...(reply.quote ? { quote: reply.quote } : {}), ...(attachments.length ? { attachments } : {}) };
}
