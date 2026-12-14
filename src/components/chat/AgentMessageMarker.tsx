/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/features/conversation/ChatActionMarker.tsx, em React. */
import React from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "@/i18n";
import type { ChatMessage } from "../../types/chat";
import { AgentAvatar } from "../ui/ob/AgentAvatar";
import type { AvatarColorId } from "../ui/ob/agent-avatar";
import { shortTime } from "./chat-data";
import { MarkdownText } from "./MarkdownText";
import { counterpart, counterparts } from "./timeline-rows";

export interface AgentLookup {
  nameFor: (paneId?: string, fallback?: string) => string;
  avatarOf: (paneId?: string) => { seed: string; color: AvatarColorId | null };
  /** undefined quando o agente não está aberto. */
  openAgent: (paneId?: string) => (() => void) | undefined;
}

function Time({ at }: { at: number }) {
  return <time className="chat-action-marker-time" dateTime={new Date(at).toISOString()}>{shortTime(at)}</time>;
}

const SENT_LABELS = { update: "chat.marker.messaged", question: "chat.marker.sent.question", task: "chat.marker.sent.task", result: "chat.marker.sent.result" } as const;
const RECEIVED_LABELS = { update: "chat.marker.from.update", question: "chat.marker.from.question", task: "chat.marker.from.task", result: "chat.marker.from.result" } as const;

function markerLabel(message: ChatMessage) {
  if (message.direction === "outgoing") return SENT_LABELS[message.peerType ?? "update"];
  return message.peerType ? RECEIVED_LABELS[message.peerType] : "chat.marker.messageFrom";
}

function peerPreview(message: ChatMessage): string {
  const text = message.text.trim();
  if (message.direction === "outgoing" && message.peerType !== "task" && message.peerType !== "question") return "";
  const firstLine = text.split("\n", 1)[0].trim();
  const handoff = /^(OK|PART|FAIL|BLOCK)\|([^|]+)/.exec(firstLine);
  const line = handoff ? `${handoff[1]} · ${handoff[2].trim()}` : firstLine;
  if (!message.peerType && line.length <= 100 && text === line) return "";
  const preview = Array.from(line.slice(0, 220));
  return preview.length > 100 ? preview.slice(0, 100).join("").trimEnd() + "…" : line;
}

function SingleMessage({ message, lookup }: { message: ChatMessage; lookup: AgentLookup }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const outgoing = message.direction === "outgoing";
  const other = counterpart(message);
  const name = lookup.nameFor(other.paneId, other.name);
  const avatar = lookup.avatarOf(other.paneId);
  const go = lookup.openAgent(other.paneId);
  const label = t(markerLabel(message));
  const preview = peerPreview(message);
  const toggle = outgoing
    ? t(open ? "chat.marker.hideMessageTo" : "chat.marker.showMessageTo", { name })
    : t(open ? "chat.marker.hideMessageFrom" : "chat.marker.showMessageFrom", { name });
  const target = (
    <>
      <AgentAvatar seed={avatar.seed} color={avatar.color} size={16} motion="idle" className="chat-action-agent-avatar" />
      <span title={name} dir="auto">{name}</span>
    </>
  );
  return (
    <div className="ui-marker chat-action-marker chat-action-marker-agent-message" role="group" aria-label={`${label} ${name}`} data-message-id={message.id}>
      <div className="chat-action-marker-summary">
        <span className="ui-marker-content chat-action-marker-content">
          <span className="chat-action-marker-label">{label}</span>
          {go ? (
            <button type="button" className="ui-button ui-button-variant-ghost chat-action-target" aria-label={t("chat.marker.openChat", { name })} onClick={go}>
              {target}
            </button>
          ) : (
            <span className="chat-action-target chat-action-target-unavailable">{target}</span>
          )}
          <Time at={message.createdAt} />
          <button
            ref={toggleRef}
            type="button"
            className="ui-button ui-button-variant-ghost ui-button-size-icon-xs chat-action-history-toggle"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            aria-label={toggle}
            title={toggle}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronDown aria-hidden />
          </button>
        </span>
        {preview && !open && (
          <button type="button" className="cb-peer-preview" dir="auto" aria-expanded={false} onClick={() => {
            toggleRef.current?.focus({ preventScroll: true });
            setOpen(true);
          }}>
            {preview}
          </button>
        )}
        {open && (
          <div id={panelId} className="cb-peer-text" dir="auto">
            <MarkdownText text={message.text} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Uma mensagem entre agentes, ou "N mensagens com N agentes" quando vêm seguidas. */
export function AgentMessageMarker({ messages, lookup }: { messages: ChatMessage[]; lookup: AgentLookup }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const listId = React.useId();
  if (messages.length === 1) return <SingleMessage message={messages[0]} lookup={lookup} />;

  const others = counterparts(messages);
  const label = t("chat.marker.messageGroup", { count: messages.length });
  const agents = others.length === 1 ? lookup.nameFor(others[0].paneId, others[0].name) : t("chat.marker.agentCount", { count: others.length });
  return (
    <div className="ui-marker chat-action-marker chat-action-marker-agent-message chat-action-marker-agent-message-group" role="group" aria-label={`${label} ${agents}`}>
      <div className="chat-action-marker-summary">
        <span className="ui-marker-content chat-action-marker-content">
          <span className="chat-action-marker-label">{label}</span>
          <button
            type="button"
            className="ui-button ui-button-variant-ghost chat-action-target"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-label={t(open ? "chat.marker.hideMessages" : "chat.marker.showMessages", { count: messages.length, agents })}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="chat-action-avatar-stack" aria-hidden>
              {others.slice(0, 3).map((other, index) => {
                const avatar = lookup.avatarOf(other.paneId);
                return <AgentAvatar key={other.paneId ?? index} seed={avatar.seed} color={avatar.color} size={16} motion="idle" className="chat-action-agent-avatar" />;
              })}
            </span>
            <span>{agents}</span>
          </button>
          <Time at={messages[messages.length - 1].createdAt} />
        </span>
        {open && (
          <div className="chat-action-history-panel" data-state="open">
            <div className="chat-action-history-clip">
              <ol id={listId} className="chat-action-history chat-action-group-list" aria-label={t("chat.marker.groupMessages")}>
                {messages.map((message) => (
                  <li key={message.id} className="chat-action-history-entry cb-peer-entry">
                    <SingleMessage message={message} lookup={lookup} />
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
