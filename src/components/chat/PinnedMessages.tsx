/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createPortal } from "react-dom";
import { Pin, PinOff } from "lucide-react";
import { useT } from "@/i18n";
import { shortTime } from "./chat-data";
import { ReplyQuote } from "./ReplyQuote";
import { usePins, usePinsStore } from "./pinned-messages";

/** Botão do cabeçalho com as mensagens fixadas da conversa. */
export function PinnedMessages({ chatId, agentName, onJump }: { chatId: string; agentName: string; onJump: (id: string) => void }) {
  const t = useT();
  const pins = usePins(chatId);
  const unpin = usePinsStore((state) => state.unpin);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const surface = React.useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);

  React.useEffect(() => {
    if (!anchor) return;
    surface.current?.focus({ preventScroll: true });
    const onPointerDown = (event: MouseEvent) => {
      if (event.target instanceof Node && !surface.current?.contains(event.target) && !trigger.current?.contains(event.target)) setAnchor(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setAnchor(null);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchor]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="ui-button ui-button-variant-ghost ui-button-size-icon header-panel-toggle no-drag"
        aria-label={t("chat.pins.title")}
        title={t("chat.pins.title")}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        onClick={() => setAnchor((open) => (open ? null : trigger.current?.getBoundingClientRect() ?? null))}
      >
        <Pin aria-hidden />
      </button>
      {anchor && createPortal(
        <div className="ob-floating-anchor" data-interactive="" style={{ left: `${anchor.right}px`, top: `${anchor.bottom + 6}px`, transform: "translateX(-100%)" }}>
          <div ref={surface} className="ui-popover-menu-surface pinned-messages" role="dialog" aria-label={t("chat.pins.title")} tabIndex={-1}>
            <h2 className="pinned-messages-title">{t("chat.pins.title")}</h2>
            {pins.length === 0 ? (
              <div className="pinned-messages-empty" role="status">
                <span className="pinned-messages-empty-mark" aria-hidden><Pin /></span>
                <p className="pinned-messages-empty-title">{t("chat.pins.emptyTitle")}</p>
                <p className="pinned-messages-empty-body">{t("chat.pins.emptyBody")}</p>
              </div>
            ) : (
              <ul className="pinned-messages-list">
                {pins.map((pin) => {
                  const author = pin.role === "user" ? t("chat.message.you") : agentName;
                  return (
                    <li key={pin.id} className="pinned-messages-item">
                      <button type="button" className="ui-button ui-button-variant-ghost pinned-messages-jump" aria-label={t("chat.pins.jump", { name: author })} onClick={() => { setAnchor(null); onJump(pin.id); }} />
                      <div className="pinned-messages-content">
                        <div className="message-reply-context">
                          <div className="pinned-messages-head">
                            <span className="pinned-messages-author">{author}</span>
                            <span className="pinned-messages-time">{shortTime(pin.createdAt)}</span>
                          </div>
                          <ReplyQuote text={pin.text} />
                        </div>
                      </div>
                      <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-xs pinned-messages-unpin" aria-label={t("chat.menu.unpin")} title={t("chat.menu.unpin")} onClick={() => unpin(chatId, pin.id)}>
                        <PinOff aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
