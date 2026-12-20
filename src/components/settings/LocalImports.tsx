import React from "react";
import { FolderSearch, Import, RefreshCw, X } from "lucide-react";
import { useT } from "../../i18n";
import { navigate } from "../../lib/router";
import { importDestination, useLocalImports } from "../../stores/local-imports-store";
import type { LocalImportItem } from "../../types/local-imports";
import { ProviderLogo } from "../cli-login/ProviderLogo";
import { SlidingTabs } from "../ui/ob/SlidingTabs";
import "./local-imports.css";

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
    <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("imports.dismiss")} title={t("imports.dismiss")} onClick={() => dismiss()}><X aria-hidden /></button>
  </aside>;
}

interface ImportRow {
  key: string;
  kind: LocalImportItem["kind"];
  name: string;
  description?: string;
  status: LocalImportItem["status"];
  /** A mesma skill em harness diferentes, com conteúdos diferentes: uma linha, escolha da origem. */
  variants: LocalImportItem[];
}

/** Uma linha por nome. A ordem das origens já vem do main, com a sugerida primeiro. */
export function importRows(items: readonly LocalImportItem[]): ImportRow[] {
  const rows = new Map<string, ImportRow>();
  for (const item of items) {
    const key = importDestination(item);
    const row = rows.get(key);
    if (!row) rows.set(key, { key, kind: item.kind, name: item.name, description: item.description, status: item.status, variants: [item] });
    else if (row.status === "available") { if (item.status === "available") row.variants.push(item); }
    else if (item.status === "available") rows.set(key, { ...row, name: item.name, description: item.description, status: "available", variants: [item] });
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const LABELS: Record<string, string> = { claude: "Claude Code", codex: "Codex" };
const labelOf = (item: LocalImportItem) => item.sourceLabel ?? LABELS[item.source] ?? item.source;
const originOf = (item: LocalImportItem) => [labelOf(item), item.project].filter(Boolean).join(" · ");

const ImportRowView = React.memo(function ImportRowView({ row, chosen, disabled, onToggle, onSource }: {
  row: ImportRow;
  /** Id da origem marcada; null quando a linha não está marcada. */
  chosen: string | null;
  disabled: boolean;
  onToggle: (row: ImportRow) => void;
  onSource: (row: ImportRow, id: string) => void;
}) {
  const t = useT();
  const available = row.status === "available";
  const picked = row.variants.find((item) => item.id === chosen) ?? row.variants[0];
  const several = available && row.variants.length > 1;
  return <li className="cb-import-item" data-state={row.status} data-checked={chosen ? "" : undefined}>
    <label>
      <input type="checkbox" disabled={disabled || !available} checked={chosen !== null} onChange={() => onToggle(row)} />
      <span className="cb-import-text">
        <bdi title={row.name}>{row.name}</bdi>
        <small title={row.description}>{available ? picked.description || originOf(picked) : t("imports.status." + row.status)}</small>
      </span>
    </label>
    {several
      ? <span className="cb-import-origins" role="group" aria-label={t("imports.chooseSource", { name: row.name })}>
        {row.variants.map((item) => <button key={item.id} type="button" disabled={disabled} aria-pressed={item.id === picked.id}
          aria-label={originOf(item)} title={originOf(item)} onClick={() => onSource(row, item.id)}><ProviderLogo agent={item.source} /></button>)}
      </span>
      : <span className="cb-import-origin" title={originOf(picked)}><ProviderLogo agent={picked.source} /></span>}
  </li>;
});

type Outcome = { imported: number; skipped: number };

/** Escolha do que importar: abas por tipo, filtro por origem e lista com rolagem própria. */
export function ImportPicker({ kinds: shown, preselect = false, onImported }: {
  kinds: ReadonlyArray<LocalImportItem["kind"]>;
  /** Começa com tudo o que está disponível marcado (primeira abertura do app). */
  preselect?: boolean;
  onImported?: (result: Outcome) => void;
}) {
  const t = useT();
  const { items, scanned, busy, failed, scan, apply, result, pickFolder } = useLocalImports();
  const [kind, setKind] = React.useState(shown[0]);
  const [source, setSource] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [others, setOthers] = React.useState(false);
  const [selected, setSelected] = React.useState<ReadonlyMap<string, string>>(new Map());
  const [approved, setApproved] = React.useState(false);
  const offered = React.useRef(new Set<string>());
  const query = React.useDeferredValue(search.trim().toLowerCase());

  React.useEffect(() => { if (!scanned) void scan(); }, [scanned, scan]);
  const rows = React.useMemo(() => importRows(items.filter((item) => shown.includes(item.kind))), [items, shown.join()]);
  React.useEffect(() => {
    setApproved(false);
    setSelected((previous) => {
      const next = new Map<string, string>();
      for (const row of rows) {
        if (row.status !== "available") continue;
        const kept = row.variants.find((item) => item.id === previous.get(row.key));
        // Servidor MCP executa comandos: nunca vem marcado.
        // O que a pessoa desmarcou continua desmarcado depois de importar o resto.
        if (kept || (preselect && row.kind !== "mcp" && !offered.current.has(row.key))) next.set(row.key, (kept ?? row.variants[0]).id);
      }
      return next;
    });
    return () => { for (const row of rows) offered.current.add(row.key); };
  }, [rows, preselect]);

  const ofKind = rows.filter((row) => row.kind === kind);
  const sources = [...new Map(ofKind.flatMap((row) => row.variants).map((item) => [item.source, labelOf(item)]))];
  const activeSource = source && sources.some(([id]) => id === source) ? source : null;
  const matching = ofKind.filter((row) => (!activeSource || row.variants.some((item) => item.source === activeSource)) &&
    (!query || row.name.toLowerCase().includes(query) || row.description?.toLowerCase().includes(query)));
  const available = matching.filter((row) => row.status === "available");
  const hidden = matching.length - available.length;
  const visible = others ? matching : available;
  const marked = available.filter((row) => selected.has(row.key)).length;
  const servers = rows.filter((row) => row.kind === "mcp" && selected.has(row.key));
  const count = (value: LocalImportItem["kind"]) => rows.filter((row) => row.kind === value && row.status === "available").length;

  const change = React.useCallback((edit: (next: Map<string, string>) => void) => {
    setApproved(false);
    setSelected((previous) => { const next = new Map(previous); edit(next); return next; });
  }, []);
  const toggle = React.useCallback((row: ImportRow) => change((next) => { if (!next.delete(row.key)) next.set(row.key, row.variants[0].id); }), [change]);
  const chooseSource = React.useCallback((row: ImportRow, id: string) => change((next) => next.set(row.key, id)), [change]);
  const toggleAll = (checked: boolean) => change((next) => {
    for (const row of available) {
      if (!checked) next.delete(row.key);
      else if (!next.has(row.key)) next.set(row.key, (row.variants.find((item) => item.source === activeSource) ?? row.variants[0]).id);
    }
  });

  const blocked = !!busy || !selected.size || selected.size > 1000 || (!!servers.length && !approved);
  const submit = async () => {
    if (blocked) return;
    await apply(new Set(selected.values()), approved);
    const outcome = useLocalImports.getState().result;
    if (outcome) onImported?.(outcome);
  };
  const empty = scanned && !busy && !failed && !visible.length;
  return <div className="cb-import-picker" aria-busy={!!busy}>
    {shown.length > 1 && <SlidingTabs className="cb-import-tabs" label={t("imports.kinds")} value={kind}
      onChange={(value) => setKind(value as LocalImportItem["kind"])}
      items={shown.map((value) => ({ value, label: <>{t("imports.kind." + value)}<span className="cb-import-count">{count(value)}</span></> }))} />}
    <div className="cb-import-tools">
      <input type="search" value={search} placeholder={t("imports.search")} aria-label={t("imports.search")} onChange={(event) => setSearch(event.target.value)} />
      <button className="ui-button ui-button-variant-ghost ui-button-size-sm" type="button" disabled={!!busy} onClick={() => void pickFolder(t("imports.pickProject"))}>
        <FolderSearch aria-hidden />{t("imports.pickProject")}
      </button>
      <button className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" type="button" disabled={!!busy} aria-label={t("imports.rescan")} title={t("imports.rescan")} onClick={() => void scan()}><RefreshCw aria-hidden /></button>
    </div>
    {sources.length > 1 && <div className="cb-import-sources" role="group" aria-label={t("imports.sources")}>
      <button type="button" aria-pressed={!activeSource} onClick={() => setSource(null)}>{t("imports.allSources")}</button>
      {sources.map(([id, label]) => <button key={id} type="button" aria-pressed={activeSource === id} onClick={() => setSource(id)}><ProviderLogo agent={id} />{label}</button>)}
    </div>}
    {failed && <p role="alert">{t("imports.failed." + failed)}</p>}
    {!onImported && result && !busy && <p role="status" className="cb-import-result">{t("imports.result", { imported: result.imported, skipped: result.skipped })}</p>}
    <div className="cb-import-panel">
      <div className="cb-import-all">
        <label>
          <input type="checkbox" checked={available.length > 0 && marked === available.length} disabled={!!busy || !available.length}
            ref={(node) => { if (node) node.indeterminate = marked > 0 && marked < available.length; }}
            onChange={(event) => toggleAll(event.target.checked)} />
          {t("imports.selectAll", { count: available.length })}
        </label>
        {hidden > 0 && <button type="button" aria-pressed={others} onClick={() => setOthers(!others)}>{t(others ? "imports.hideOthers" : "imports.showOthers", { count: hidden })}</button>}
      </div>
      {busy === "scan" && !visible.length ? <p role="status" className="cb-import-empty">{t("imports.scanning")}</p>
        : empty ? <p className="cb-import-empty">{t(query ? "imports.noMatches" : hidden ? "imports.allDone" : "imports.emptyKind")}</p>
          : <ul className="cb-import-list">{visible.map((row) => <ImportRowView key={row.key} row={row} chosen={selected.get(row.key) ?? null} disabled={!!busy} onToggle={toggle} onSource={chooseSource} />)}</ul>}
    </div>
    <footer>
      {selected.size > 1000 && <p role="alert">{t("imports.limit")}</p>}
      {!!servers.length && <div className="cb-import-review">
        <strong>{t("imports.reviewServers")}</strong>
        <ul>{servers.map((row) => { const item = row.variants.find((variant) => variant.id === selected.get(row.key)) ?? row.variants[0]; return <li key={row.key}>{originOf(item)} · <bdi>{row.name}</bdi></li>; })}</ul>
        <label><input type="checkbox" checked={approved} disabled={!!busy} onChange={(event) => setApproved(event.target.checked)} />{t("imports.confirmServers")}</label>
      </div>}
      <div className="cb-import-actions">
        <span>{t("imports.selected", { count: selected.size })}</span>
        <button className="ui-button ui-button-variant-ghost ui-button-size-sm" type="button" disabled={!!busy || !selected.size} onClick={() => change((next) => next.clear())}>{t("imports.clear")}</button>
        <button className="ui-button ui-button-variant-default ui-button-size-sm" type="button" disabled={blocked} onClick={() => void submit()}>{t(busy === "apply" ? "imports.applying" : "imports.apply", { count: selected.size })}</button>
      </div>
    </footer>
  </div>;
}

const ALL_KINDS = ["skill", "agent", "mcp"] as const;
const ONLY_MCP = ["mcp"] as const;

export function LocalImportSettings({ onMcpImported }: { onMcpImported?: (result: Outcome) => void }) {
  const t = useT();
  const notice = useLocalImports((state) => state.notice);
  const dismiss = useLocalImports((state) => state.dismiss);
  React.useEffect(() => { if (notice && !onMcpImported) dismiss(); }, [notice, dismiss, onMcpImported]);
  return <div className="cb-local-imports">
    <p>{t(onMcpImported ? "mcp.importHint" : "imports.description")}</p>
    <ImportPicker kinds={onMcpImported ? ONLY_MCP : ALL_KINDS} onImported={onMcpImported} />
  </div>;
}
