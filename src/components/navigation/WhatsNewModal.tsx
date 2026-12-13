import React from "react";
import { useT } from "../../i18n";
import { RELEASES } from "./releases-data";
import { CodebrainMark } from "../ui/AppLogo";
import { Button } from "../ui/primitives";

export function WhatsNewModal({ open, onClose, currentVersion }: { open: boolean; onClose: () => void; currentVersion?: string | null }) {
  const t = useT();
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const version = currentVersion || LATEST_RELEASE_VERSION;
  const notes = RELEASES.find(item => item.version === version);
  const highlights = ["whatsNew.chat", "whatsNew.agents", "whatsNew.teams", "whatsNew.projects", "whatsNew.outputSaver"];
  return (
    <div className="fixed inset-0 flex items-center justify-center p-4 bg-cb-scrim" style={{ zIndex: "var(--cb-z-modal)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className="w-[620px] max-w-full max-h-full flex flex-col overflow-hidden bg-cb-overlay border border-cb-line-2 rounded-cb-2 shadow-cb-modal" onClick={(event) => event.stopPropagation()}>
        <header className="flex items-center gap-3 h-11 shrink-0 px-4 border-b border-cb-line-0">
          <CodebrainMark size={20} />
          <span className="cb-label text-cb-accent">{t("whatsNew.label")}</span>
          <button type="button" onClick={onClose} aria-label={t("whatsNew.close")} className="cb-btn cb-btn--ghost cb-btn--sm cb-btn--icon ml-auto"><span aria-hidden>✕</span></button>
        </header>
        <div className="cb-scroll flex-1 min-h-0 px-6 py-5 space-y-5">
          <div>
            <h2 id="whats-new-title" className="text-xl font-bold text-cb-fg-0">{t("whatsNew.title", { major: version.split(".")[0] })}</h2>
            <p className="mt-1 text-base text-cb-fg-1 leading-relaxed">{t("whatsNew.description")}</p>
          </div>
          <ul className="space-y-2">
            {highlights.map((key) => <li key={key} className="flex items-baseline gap-2 text-sm text-cb-fg-1"><span className="text-cb-success shrink-0" aria-hidden>✓</span>{t(key)}</li>)}
          </ul>
        </div>
        <footer className="flex items-center justify-between gap-3 shrink-0 px-6 py-3 border-t border-cb-line-0">
          <div className="text-xs text-cb-fg-2 tabular-nums">
            <span>Codebrain v{version}</span>
            {notes?.date && <div>{t("whatsNew.complete", { date: notes.date })}</div>}
          </div>
          <Button variant="primary" onClick={onClose}>{t("whatsNew.done")}</Button>
        </footer>
      </div>
    </div>
  );
}

export const LATEST_RELEASE_VERSION = RELEASES[0]?.version ?? "";

export function formatDuration(ms: number): string {
  if (ms < 0) return "—";
  const s = Math.floor(ms / 1e3);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}
