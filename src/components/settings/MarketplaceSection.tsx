/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Catálogo de skills nas Configurações, com as classes de cartão e lista do
   Marketplace do OpenBot (marketplace-*, settings-modal-card). */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, ExternalLink, Package, RefreshCw, Search } from "lucide-react";
import { useFormat, useT } from "../../i18n";
import { Button, SlidingTabs } from "../ui/ob";
import { useSkillInstalls } from "../../stores/skill-installs-store";

export interface MarketplaceItem {
  id: string;
  name: string;
  description: string;
  source?: string;
  sourceId?: string;
  sourceUrl?: string;
  installed?: boolean;
  scope?: string;
  localId?: string;
  path?: string;
}
interface SourceStatus {
  id: string;
  name: string;
  url: string;
  status: "online" | "cached" | "unavailable";
  fetchedAt?: string;
  error?: string;
}
interface MarketplaceResult {
  ok: boolean;
  index?: { skills: MarketplaceItem[] };
  installed?: MarketplaceItem[];
  sources?: SourceStatus[];
  error?: string;
}
export interface MarketplaceSummary { online: number; installed: number; loading: boolean }

export function MarketplaceSection({ onSummaryChange }: { onSummaryChange?: (summary: MarketplaceSummary) => void }) {
  const t = useT();
  const format = useFormat();
  const [catalog, setCatalog] = useState<MarketplaceItem[]>([]);
  const [installed, setInstalled] = useState<MarketplaceItem[]>([]);
  const [sources, setSources] = useState<SourceStatus[]>([]);
  const [tab, setTab] = useState<"discover" | "installed">("discover");
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const mounted = useRef(false);
  const requestNumber = useRef(0);
  const mutationBusy = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++requestNumber.current;
    setLoading(true);
    setError("");
    try {
      const api = window.codeBrainApp?.skill;
      if (!api?.registryIndex) throw new Error(t("settings.market.unavailable"));
      const settled = Object.keys(useSkillInstalls.getState().done);
      const result: MarketplaceResult = await api.registryIndex();
      if (result.ok) useSkillInstalls.getState().forget(settled);
      if (!mounted.current || request !== requestNumber.current) return;
      setCatalog(result.index?.skills ?? []);
      setInstalled(result.installed ?? []);
      setSources(result.sources ?? []);
      if (!result.ok) setError(result.error || t("settings.market.loadFailed"));
    } catch (reason) {
      if (mounted.current && request === requestNumber.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current && request === requestNumber.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; requestNumber.current++; };
  }, [refresh]);

  useEffect(() => {
    onSummaryChange?.({ online: catalog.length, installed: installed.length, loading });
  }, [catalog.length, installed.length, loading, onSummaryChange]);

  const running = useSkillInstalls(state => state.running);
  const done = useSkillInstalls(state => state.done);

  async function install(item: MarketplaceItem) {
    setError("");
    setNotice("");
    const result = await useSkillInstalls.getState().install(item.id);
    if (!mounted.current) return;
    if (!result.ok) { setError(result.error || t("settings.market.actionFailed")); return; }
    // O inventário só muda de verdade quando a última instalação termina.
    if (Object.keys(useSkillInstalls.getState().running).length === 0) await refresh();
    if (mounted.current) setNotice(t("settings.market.installedNotice", { name: item.name }));
  }

  async function remove(item: MarketplaceItem) {
    if (mutationBusy.current) return;
    mutationBusy.current = true;
    setBusy(item.id);
    setError("");
    setNotice("");
    try {
      const api = window.codeBrainApp?.skill;
      const result = await api?.uninstallSkill({ id: item.localId! });
      if (!result?.ok) throw new Error(result?.error || t("settings.market.actionFailed"));
      if (!mounted.current) return;
      await refresh();
      if (mounted.current) setNotice(t("settings.market.removedNotice", { name: item.name }));
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      mutationBusy.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  const sourceLabel = (source: SourceStatus) => source.status === "online"
    ? t("settings.market.source.online", { name: source.name })
    : source.status === "cached"
      ? source.fetchedAt
        ? t("settings.market.source.cachedAt", { name: source.name, date: format.dateTime(new Date(source.fetchedAt)) })
        : t("settings.market.source.cached", { name: source.name })
      : t("settings.market.source.unavailable", { name: source.name });

  const term = query.trim().toLocaleLowerCase();
  const visible = (tab === "discover" ? catalog : installed).filter(item =>
    (!sourceFilter || item.sourceId === sourceFilter) &&
    (!term || `${item.name} ${item.description} ${item.source ?? ""}`.toLocaleLowerCase().includes(term)));

  return (
    <>
      <div className="ui-item settings-modal-row cb-row-wrap" data-size="default">
        <div className="ui-item-content">
          <strong className="ui-item-title">{t("settings.market.title")}</strong>
          <span className="ui-item-description">{t("settings.market.hint")}</span>
        </div>
        <div className="ui-item-actions">
          <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading || busy !== null} aria-label={t("settings.market.refreshLabel")}>
            <RefreshCw aria-hidden="true" className={loading ? "animate-spin" : undefined} /> {t("settings.market.refresh")}
          </Button>
        </div>
      </div>
      <div className="cb-market-body">
        <div className="cb-market-sources" aria-label={t("settings.market.sources")}>
          {sources.map(source => (
            <span key={source.id} className="cb-ob-tag" data-tone={source.status === "online" ? "success" : "warning"} title={source.error || source.url}>
              {sourceLabel(source)}
            </span>
          ))}
        </div>
        {sources.some(source => source.status !== "online") && (
          <p role="status" className="cb-settings-note">{t("settings.market.sourcesDown")}</p>
        )}
        <SlidingTabs
          label={t("settings.market.view")}
          value={tab}
          onChange={(value) => { setTab(value as "discover" | "installed"); setSourceFilter(""); }}
          items={[
            { value: "discover", label: t("settings.market.discover", { count: catalog.length }) },
            { value: "installed", label: t("settings.market.installedTab", { count: installed.length }) },
          ]}
        />
        <div className="marketplace-toolbar">
          <label className="marketplace-search">
            <span className="sr-only">{t("settings.market.search")}</span>
            <Search aria-hidden="true" className="cb-market-search-icon" />
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("settings.market.searchPlaceholder")} className="ui-input cb-market-search-input" />
          </label>
          {tab === "discover" && (
            <label>
              <span className="sr-only">{t("settings.market.source")}</span>
              <select value={sourceFilter} onChange={event => setSourceFilter(event.target.value)} className="ui-native-select">
                <option value="">{t("settings.market.allSources")}</option>
                {sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {error && <p role="alert" className="cb-login-error">{error}</p>}
        {notice && <p role="status" className="cb-settings-note">{notice}</p>}
        {loading && <p role="status" className="cb-settings-note">{t("settings.market.loading")}</p>}
        <ul aria-busy={loading} className="marketplace-app-list cb-market-list">
          {visible.map(item => (
            <li key={item.id} className="marketplace-app-row cb-market-row">
              <span className="cb-ob-mark"><Package aria-hidden="true" /></span>
              <span className="marketplace-app-row-copy cb-market-copy">
                <h3 className="marketplace-app-row-name">{item.name}</h3>
                <span className="marketplace-app-row-tagline">{item.description || t("settings.market.noDescription")}</span>
                <span className="cb-market-meta">
                  <span>{item.source || t("settings.market.local")}</span>
                  {item.sourceUrl && (
                    <a href={item.sourceUrl} target="_blank" rel="noreferrer" aria-label={t("settings.market.originLabel", { name: item.name })}>
                      <ExternalLink aria-hidden="true" /> {t("settings.market.repository")}
                    </a>
                  )}
                  {tab === "installed" && item.path && <span className="cb-market-path">{item.path}</span>}
                </span>
              </span>
              <span className="marketplace-app-row-status">
                {tab === "discover" ? (
                  <Button variant={item.installed || done[item.id] ? "ghost" : "outline"} size="sm" disabled={Boolean(running[item.id] || done[item.id] || item.installed)} onClick={() => void install(item)} aria-label={t("settings.market.installLabel", { name: item.name })}>
                    {running[item.id] ? t("settings.cli.installing") : item.installed || done[item.id] ? t("settings.detected.installed") : <><Download aria-hidden="true" /> {t("settings.cli.install")}</>}
                  </Button>
                ) : item.scope === "codebrain" && item.localId ? (
                  <Button variant="ghost" size="sm" disabled={loading || busy !== null} onClick={() => void remove(item)} aria-label={t("settings.market.removeLabel", { name: item.name })}>
                    {busy === item.id ? t("settings.market.removing") : t("settings.market.remove")}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {!loading && visible.length === 0 && (
          <p className="cb-panel-empty">
            {term || sourceFilter ? t("settings.market.noMatch") : tab === "installed" ? t("settings.market.noneInstalled") : t("settings.market.offline")}
          </p>
        )}
        <p className="cb-settings-note">{t("settings.market.footer")}</p>
      </div>
    </>
  );
}
