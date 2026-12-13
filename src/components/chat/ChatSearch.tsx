/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useT } from "@/i18n";
import { clearChatSearchHighlights, findChatSearchMatches, renderChatSearchHighlights, type ChatSearchMatch } from "./chat-search";

const BUTTON = "ui-button ui-button-variant-ghost ui-button-size-xs chat-search-button";

/** Busca na conversa (Ctrl+F). `revision` muda quando as mensagens mudam. */
export function ChatSearch({ root, revision, focusRequest, onClose }: {
  root: React.RefObject<HTMLElement>;
  revision: unknown;
  focusRequest: number;
  onClose: () => void;
}) {
  const t = useT();
  const input = React.useRef<HTMLInputElement>(null);
  const [query, setQuery] = React.useState("");
  const [matches, setMatches] = React.useState<ChatSearchMatch[]>([]);
  const [current, setCurrent] = React.useState(0);
  const searched = React.useRef("");

  React.useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  React.useEffect(() => {
    const found = root.current ? findChatSearchMatches(root.current, query) : [];
    setMatches(found);
    if (searched.current !== query) {
      searched.current = query;
      // Começa pela ocorrência mais recente, perto de onde a conversa está aberta.
      setCurrent(Math.max(0, found.length - 1));
    } else setCurrent((index) => Math.min(index, Math.max(0, found.length - 1)));
  }, [query, revision, root]);

  React.useEffect(() => {
    renderChatSearchHighlights(matches, current);
    matches[current]?.range.startContainer.parentElement?.scrollIntoView?.({ block: "center" });
  }, [current, matches]);
  React.useEffect(() => clearChatSearchHighlights, []);

  const step = (delta: number) => {
    if (matches.length) setCurrent((index) => (index + delta + matches.length) % matches.length);
  };

  return (
    <div className="chat-search no-drag" role="search" aria-label={t("chat.search.label")}>
      <Search className="chat-search-icon" aria-hidden />
      <input
        ref={input}
        className="ui-input chat-search-input"
        type="search"
        value={query}
        aria-label={t("chat.search.input")}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className="chat-search-position" aria-live="polite" aria-atomic="true">
        {matches.length ? `${current + 1}/${matches.length}` : "0/0"}
      </span>
      <span className="chat-search-separator" aria-hidden />
      <button type="button" className={BUTTON} aria-label={t("chat.search.previous")} disabled={!matches.length} onClick={() => step(-1)}><ChevronUp aria-hidden /></button>
      <button type="button" className={BUTTON} aria-label={t("chat.search.next")} disabled={!matches.length} onClick={() => step(1)}><ChevronDown aria-hidden /></button>
      <button type="button" className={`${BUTTON} chat-search-close`} aria-label={t("chat.search.close")} onClick={onClose}><X aria-hidden /></button>
    </div>
  );
}
