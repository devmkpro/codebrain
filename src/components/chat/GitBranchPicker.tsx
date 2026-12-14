import React from "react";
import { useStore } from "zustand";
import { ArrowDownToLine, Check, ChevronDown, GitBranch, RefreshCw, Search, X } from "lucide-react";
import { useT } from "@/i18n";
import { createBranchStore } from "../../stores/git-branches";
import "./styles/git-branches.css";

export function GitBranchPicker({ paneId }: { paneId: string }) {
  const t = useT();
  const store = React.useMemo(() => createBranchStore(paneId), [paneId]);
  const { info, busy, notice, failed, run } = useStore(store);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const id = React.useId();

  React.useEffect(() => {
    if (!window.codeBrainApp?.gitBranches) return;
    const refresh = () => {
      if (!document.hidden && !panel.current?.matches(":popover-open")) void run("current");
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [run]);

  const position = React.useCallback(() => {
    if (!trigger.current || !panel.current) return;
    const rect = trigger.current.getBoundingClientRect();
    panel.current.style.top = rect.bottom + 5 + "px";
    panel.current.style.right = Math.max(8, Math.min(window.innerWidth - 348, window.innerWidth - rect.right)) + "px";
  }, []);
  React.useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [open, position]);

  if (!info) return null;
  const label = (info.detached ? t("chat.git.detached") + " · " : "") + info.name;
  const branches = (info.branches ?? []).filter(branch => branch.name.toLowerCase().includes(query.trim().toLowerCase()));
  const close = () => {
    panel.current?.hidePopover();
    trigger.current?.focus();
  };

  return <>
    <button ref={trigger} type="button" className="cb-branch-trigger no-drag" popoverTarget={id}
      aria-expanded={open} aria-haspopup="dialog" aria-label={t("chat.git.title") + " · " + label}
      title={info.repository + " · " + label} onClick={position}>
      <GitBranch size={14} aria-hidden /><bdi>{label}</bdi><ChevronDown size={12} aria-hidden />
    </button>
    <div id={id} ref={panel} className="cb-branch-panel no-drag" popover="auto" role="dialog"
      aria-label={t("chat.git.title")} onToggle={event => {
        const visible = event.currentTarget.matches(":popover-open");
        setOpen(visible);
        if (visible) {
          position();
          setQuery("");
          void run("list");
          input.current?.focus();
        }
      }}>
      <div className="cb-branch-head"><GitBranch size={16} aria-hidden /><strong><bdi>{info.repository}</bdi></strong>
        <button type="button" onClick={close} aria-label={t("chat.git.close")}><X size={16} /></button>
      </div>
      <div className="cb-branch-actions">
        <button type="button" disabled={!!busy || !info.hasRemote} onClick={() => void run("fetch")}>
          <RefreshCw size={14} />{t("chat.git.fetch")}
        </button>
        <button type="button" disabled={!!busy || !info.upstream} title={info.upstream ?? t("chat.git.noUpstream")} onClick={() => void run("update")}>
          <ArrowDownToLine size={14} />{t("chat.git.update")}
        </button>
      </div>
      <label className="cb-branch-search"><Search size={14} />
        <input ref={input} type="search" placeholder={t("chat.git.search")} aria-label={t("chat.git.search")}
          value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <div className="cb-branch-refs">
        {[false, true].map(remote => {
          const rows = branches.filter(branch => branch.remote === remote);
          if (!rows.length) return null;
          return <section key={String(remote)}>
            <h4>{t(remote ? "chat.git.remote" : "chat.git.local")}</h4>
            {rows.map(branch => {
              const current = !remote && !info.detached && info.name === branch.name;
              const ref = (remote ? "refs/remotes/" : "refs/heads/") + branch.name;
              return <button key={ref} type="button" aria-current={current || undefined}
                disabled={!!busy || current} title={branch.name} onClick={() => {
                  setQuery("");
                  void run("switch", ref);
                }}>
                <bdi>{branch.name}</bdi>{current && <Check size={15} aria-label={t("chat.git.current")} />}
              </button>;
            })}
          </section>;
        })}
        {!busy && !branches.length && <p>{t("chat.git.empty")}</p>}
      </div>
      <p role={failed ? "alert" : "status"}>{t("chat.git." + (busy ? "loading" : notice ?? "shared"))}</p>
    </div>
  </>;
}
