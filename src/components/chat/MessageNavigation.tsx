/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { X } from "lucide-react";
import { useT } from "@/i18n";

export function scrollBehavior(): ScrollBehavior {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

export function ScrollToLatestButton({ onClick, newMessageCount, onDismiss }: { onClick: () => void; newMessageCount: number; onDismiss: () => void }) {
  const t = useT();
  const counts = newMessageCount > 0;
  return (
    <div className="scroll-to-latest" data-new-messages={counts ? "true" : undefined}>
      <button
        type="button"
        className="ui-button ui-button-variant-ghost scroll-to-latest-button"
        aria-label={counts ? t("chat.newMessages.jump", { count: newMessageCount }) : t("chat.newMessages.scrollToLatest")}
        onClick={onClick}
      >
        <svg aria-hidden viewBox="0 0 24 24"><path d="M12 4v14m-6-6 6 6 6-6" /></svg>
        {counts && <span className="scroll-to-latest-count">{t("chat.newMessages.count", { count: newMessageCount })}</span>}
      </button>
      {counts && (
        <button type="button" className="ui-button ui-button-variant-ghost scroll-to-latest-dismiss" aria-label={t("chat.newMessages.dismiss")} onClick={onDismiss}>
          <X aria-hidden />
        </button>
      )}
    </div>
  );
}
