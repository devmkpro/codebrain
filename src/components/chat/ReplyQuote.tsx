/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { X } from "lucide-react";
import { useT } from "@/i18n";
import type { ChatMessage, ChatQuote } from "../../types/chat";
import { MarkdownText } from "./MarkdownText";

export function ReplyQuote({ text, id }: { text: string; id?: string }) {
  const quote = React.useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = React.useState(false);
  React.useLayoutEffect(() => {
    const element = quote.current;
    if (element) setClipped(element.scrollHeight > element.clientHeight);
  }, [text]);
  return (
    <div ref={quote} id={id} className="message-reply-quote" data-clipped={clipped ? "" : undefined} inert>
      <MarkdownText text={text} excerpt />
    </div>
  );
}

/** A mensagem citada, dentro do balão da resposta; clicar leva até ela. */
export function ReplyContext({ quote, authorName, onOpen }: { quote: ChatQuote; authorName: string; onOpen?: () => void }) {
  const t = useT();
  const id = React.useId();
  return (
    <div className="message-reply-context" data-opens={onOpen ? "" : undefined}>
      {onOpen && <button type="button" className="ui-button ui-button-variant-ghost message-reply-open" aria-label={t("chat.reply.showOriginal")} aria-describedby={id} onClick={onOpen} />}
      <span>{quote.author === "user" ? t("chat.message.you") : quote.author === "peer" ? t("chat.message.agentFallback") : authorName}</span>
      <ReplyQuote id={id} text={quote.text} />
    </div>
  );
}

export function ComposerReplyPreview({ message, onCancel }: { message: ChatMessage; onCancel: () => void }) {
  const t = useT();
  return (
    <div className="composer-reply-preview">
      <div>
        <span>{t(message.role === "user" ? "composer.reply.toYou" : "composer.reply.toAgent")}</span>
        <ReplyQuote text={message.text || t("composer.reply.attachment")} />
      </div>
      <button type="button" className="ui-button ui-button-variant-ghost" aria-label={t("composer.reply.cancel")} title={t("composer.reply.cancel")} onClick={onCancel}>
        <X aria-hidden />
      </button>
    </div>
  );
}
