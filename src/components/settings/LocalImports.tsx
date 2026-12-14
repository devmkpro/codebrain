import React from "react";
import { Import, RefreshCw, X } from "lucide-react";
import { useT } from "../../i18n";
import { navigate } from "../../lib/router";
import { selectionConflicts, useLocalImports } from "../../stores/local-imports-store";
import type { LocalImportItem } from "../../types/local-imports";
import { ProviderLogo } from "../cli-login/ProviderLogo";
import "./local-imports.css";

const sources = ["claude", "codex"] as const;
const kinds = ["agent", "mcp", "skill"] as const;

export function LocalImportNotice() {
  const t = useT();
  const { notice, scan, dismiss } = useLocalImports();
  React.useEffect(() => {
    if (!window.codeBrainApp?.localImports) return;
    const idle = window.requestIdleCallback?.(() => void scan(true), { timeout: 5000 });
    if (idle !== undefined) return () => window.cancelIdleCallback(idle);
    void scan(true);
  }, [scan]);
  if (!notice) return null;
  return <aside role="status" className="cb-import-notice">
    <Import size={17} aria-hidden />
    <span>{t("imports.notice", { count: notice })}</span>
    <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => {
      dismiss();
      navigate("/settings", { query: { s: "localImports" } });
    }}>{t("imports.review")}</button>
    <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("imports.dismiss")} title={t("imports.dismiss")} onClick={dismiss}><X aria-hidden /></button>
  </aside>;
}

function ImportGroup({ items, selected, conflicts, toggle, disabled }: {
  items: LocalImportItem[];
  selected: Set<string>;
  conflicts: Set<string>;
  toggle: (items: LocalImportItem[], checked: boolean) => void;
  disabled: boolean;
}) {
  const t = useT();
  const { source, kind } = items[0];
  const available = items.filter((item) => item.status === "available");
  const count = available.filter((item) => selected.has(item.id)).length;
  const heading = t("imports.source." + source) + " · " + t("imports.kind." + kind);
  return <section className="cb-import-group" aria-label={heading}>
    <label className="cb-import-row cb-import-heading">
      <input type="checkbox" aria-label={t("imports.group", { heading })}
        checked={available.length > 0 && count === available.length}
        ref={(node) => { if (node) node.indeterminate = count > 0 && count < available.length; }}
        disabled={disabled || !available.length}
        onChange={(event) => toggle(available, event.target.checked)} />
      <ProviderLogo agent={source} />
      <strong>{heading}</strong>
      <span>{count} / {items.length}</span>
    </label>
    {items.map((item) => {
      const status = conflicts.has(item.id) ? "duplicate" : item.status;
      return <label key={item.id} className="cb-import-row" data-state={status}>
        <input type="checkbox" disabled={disabled || item.status !== "available"} checked={selected.has(item.id)}
          onChange={(event) => toggle([item], event.target.checked)} />
        <bdi>{item.name}</bdi>
        <span>{t("imports.status." + status)}</span>
      </label>;
    })}
  </section>;
}

export function LocalImportSettings({ onMcpImported }: {
  onMcpImported?: (result: { imported: number; skipped: number }) => void;
}) {
  const t = useT();
  const { items: allItems, scanned, busy, failed, scan, apply, notice, dismiss, result } = useLocalImports();
  const items = onMcpImported ? allItems.filter(item => item.kind === "mcp") : allItems;
  const [selected, setSelected] = React.useState(new Set<string>());
  const [approved, setApproved] = React.useState(false);
  const [search, setSearch] = React.useState("");
  React.useEffect(() => {
    if (!scanned) void scan();
    if (notice && !onMcpImported) dismiss();
  }, [scanned, scan, notice, dismiss, onMcpImported]);
  const conflicts = selectionConflicts(items, selected);
  const servers = items.filter((item) => item.kind === "mcp" && selected.has(item.id));
  const query = search.trim().toLowerCase();
  const filtered = items.filter((item) => item.name.toLowerCase().includes(query));
  const toggle = (members: LocalImportItem[], checked: boolean) => {
    setApproved(false);
    setSelected((previous) => {
      const next = new Set(previous);
      for (const member of members) {
        if (checked) next.add(member.id);
        else next.delete(member.id);
      }
      return next;
    });
  };
  const reset = () => {
    setSelected(new Set());
    setApproved(false);
  };
  const blocked = !!busy || !!conflicts.size || !selected.size || selected.size > 1000 || (!!servers.length && !approved);
  const submit = async () => {
    if (blocked || (onMcpImported && servers.length !== selected.size)) return;
    await apply(selected, approved);
    reset();
    const outcome = useLocalImports.getState().result;
    if (outcome) onMcpImported?.(outcome);
  };
  return <div className="cb-local-imports">
    <p>{t(onMcpImported ? "mcp.importHint" : "imports.description")}</p>
    <div className="cb-import-controls">
      <input type="search" value={search} placeholder={t("imports.search")} aria-label={t("imports.search")} onChange={(event) => setSearch(event.target.value)} />
      <button className="ui-button ui-button-variant-outline ui-button-size-sm" type="button" disabled={!!busy} onClick={() => { reset(); void scan(); }}>
        <RefreshCw aria-hidden />{t("imports.rescan")}
      </button>
    </div>
    {busy === "scan" && <p role="status">{t("imports.scanning")}</p>}
    {failed && <p role="alert">{t("imports.failed." + failed)}</p>}
    {!onMcpImported && result && <p role="status">{t("imports.result", { imported: result.imported, skipped: result.skipped })}</p>}
    {scanned && !busy && !failed && !filtered.length && <p>{t(items.length ? "imports.noMatches" : onMcpImported ? "mcp.importEmpty" : "imports.empty")}</p>}
    {kinds.flatMap((kind) => sources.map((source) => {
      const members = filtered.filter((item) => item.source === source && item.kind === kind);
      return members.length ? <ImportGroup key={kind + source} items={members} selected={selected} conflicts={conflicts} toggle={toggle} disabled={!!busy} /> : null;
    }))}
    {!!items.length && <footer>
      {selected.size > 1000 && <p role="alert">{t("imports.limit")}</p>}
      {!!conflicts.size && <p role="alert">{t("imports.duplicate")}</p>}
      {!!servers.length && <div className="cb-import-review">
        <strong>{t("imports.reviewServers")}</strong>
        <ul>{servers.map((item) => <li key={item.id}>{t("imports.source." + item.source)} · <bdi>{item.name}</bdi></li>)}</ul>
        <label><input type="checkbox" checked={approved} disabled={!!busy} onChange={(event) => setApproved(event.target.checked)} />{t("imports.confirmServers")}</label>
      </div>}
      <div className="cb-import-controls">
        <button className="ui-button ui-button-variant-ghost ui-button-size-sm" type="button" disabled={!!busy || !selected.size} onClick={reset}>{t("imports.clear")}</button>
        <button className="ui-button ui-button-variant-default ui-button-size-sm" type="button" disabled={blocked}
          onClick={() => void submit()}>{t(busy === "apply" ? "imports.applying" : "imports.apply", { count: selected.size })}</button>
      </div>
    </footer>}
  </div>;
}
