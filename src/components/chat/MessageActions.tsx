/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { AudioLines, Check, Copy, Pin, PinOff, Reply, Square } from "lucide-react";
import { useT } from "@/i18n";
import { notify } from "../../lib/notify";
import type { ChatMessage } from "../../types/chat";
import { withoutLinkTargets } from "@/lib/file-link";
import { useCopied } from "./copy-text";

/** O que a conversa aberta oferece para cada mensagem. Sem isto, a linha só mostra o texto. */
export interface MessageTools {
  reply?: (message: ChatMessage) => void;
  togglePin?: (message: ChatMessage) => void;
  pinned?: ReadonlySet<string>;
  /** Abre a mensagem citada, se ela estiver na conversa. */
  openQuoted?: (message: ChatMessage) => (() => void) | undefined;
}

export const MessageToolsContext = React.createContext<MessageTools | null>(null);

/** Leitura em voz alta de uma mensagem por vez. */
function useReadAloud(text: string): { available: boolean; reading: boolean; toggle: () => void } {
  const available = typeof window !== "undefined" && Boolean(window.speechSynthesis) && typeof SpeechSynthesisUtterance !== "undefined";
  const [reading, setReading] = React.useState(false);
  const current = React.useRef<SpeechSynthesisUtterance | null>(null);
  const stop = React.useCallback(() => {
    if (!current.current) return;
    current.current = null;
    window.speechSynthesis.cancel();
    setReading(false);
  }, []);
  React.useEffect(() => stop, [stop]);
  const toggle = () => {
    if (current.current) return stop();
    const speech = new SpeechSynthesisUtterance(withoutLinkTargets(text).replace(/```[\s\S]*?(```|$)/g, "").replace(/[#*_`>]+/g, "").trim());
    speech.lang = document.documentElement.lang || navigator.language;
    speech.onend = speech.onerror = () => {
      if (current.current !== speech) return;
      current.current = null;
      setReading(false);
    };
    window.speechSynthesis.cancel();
    current.current = speech;
    setReading(true);
    window.speechSynthesis.speak(speech);
  };
  return { available, reading, toggle };
}

function ActionButton({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="ui-button ui-button-variant-ghost message-action-button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}

export function MessageActions({ message, authorName }: { message: ChatMessage; authorName: string }) {
  const t = useT();
  const tools = React.useContext(MessageToolsContext);
  const [copied, copy] = useCopied();
  const aloud = useReadAloud(message.text);
  if (!tools || message.streaming || message.status === "queued" || (!message.text.trim() && !message.attachments?.length)) return null;
  const user = message.role === "user";
  const pinned = tools.pinned?.has(message.id) ?? false;
  return (
    <div className={`message-actions${aloud.reading ? " message-actions-open" : ""}`} role="toolbar" aria-label={user ? t("chat.actions.userLabel") : t("chat.actions.label", { name: authorName })}>
      {message.text.trim() && (
        <ActionButton label={copied ? t("chat.code.done") : t("chat.menu.copy")} onClick={() => void copy(message.text).then((ok) => { if (!ok) notify(t("chat.actions.copyFailed"), undefined, "error"); })}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        </ActionButton>
      )}
      {!user && aloud.available && message.text.trim() && (
        <ActionButton label={aloud.reading ? t("chat.actions.stopReading") : t("chat.actions.readAloud")} pressed={aloud.reading} onClick={aloud.toggle}>
          {aloud.reading ? <Square aria-hidden /> : <AudioLines aria-hidden />}
        </ActionButton>
      )}
      {tools.reply && (
        <ActionButton label={user ? t("chat.actions.replyUser") : t("chat.actions.reply", { name: authorName })} onClick={() => tools.reply!(message)}>
          <Reply aria-hidden />
        </ActionButton>
      )}
      {tools.togglePin && (
        <ActionButton label={pinned ? t("chat.menu.unpin") : t("chat.menu.pin")} pressed={pinned} onClick={() => tools.togglePin!(message)}>
          {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
        </ActionButton>
      )}
    </div>
  );
}

/** Selo de fixada, sempre visível, ao lado da hora. */
export function PinnedMark({ message }: { message: ChatMessage }) {
  const t = useT();
  const tools = React.useContext(MessageToolsContext);
  if (!tools?.pinned?.has(message.id)) return null;
  return <span className="message-pinned"><Pin aria-hidden />{t("chat.pins.mark")}</span>;
}
