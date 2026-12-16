/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Uso, no lugar do Dashboard: AgentUsagePanel + AgentUsageReport +
   UsageChart do OpenBot (src/renderer/src/features/usage e
   packages/ui/src/features/usage), com os dados do token-tracker (C7). */
import React from "react";
import { RefreshCw } from "lucide-react";
import { useFormat, useT } from "../../i18n";
import type { UsageAmounts, UsageReport } from "../../types/usage";
import { Button, Select, SlidingTabs, SlidingTabsContent, SlidingTabsContentSlot, Spinner } from "../../components/ui/ob";
import { ProviderLogo } from "../../components/cli-login/ProviderLogo";
import { cliDisplayName } from "../../components/cli-login/LoginCard";
import { PageHeader } from "../layout/PageHeader";
import { navigate } from "../../lib/router";
import { AccountQuotas, ProvidersView, type AccountsLoader } from "./ProvidersView";
import "./usage-bars.css";

export type UsagePeriod = "days7" | "days30" | "days90" | "year" | "all";
export type UsageMetric = "cost" | "tokens";
type Breakdown = "agent" | "workspace" | "day";

const PERIOD_DAYS: Record<UsagePeriod, number | null> = { days7: 7, days30: 30, days90: 90, year: 365, all: null };
const PERIODS: UsagePeriod[] = ["days7", "days30", "days90", "year", "all"];
const SERIES = ["#d97757", "#10a37f", "#4285f4", "#a855f7", "#f59e0b", "#14b8a6", "#ec4899", "#64748b"];

/** Tokens sem leituras de cache, como `analyticsTokens` do OpenBot. */
export function usageTokens(row: UsageAmounts): number {
  return row.input + row.output + row.cacheWrite;
}

export function cacheHitRate(row: UsageAmounts): number | null {
  const input = row.input + row.cacheRead + row.cacheWrite;
  return input > 0 ? row.cacheRead / input : null;
}

function folderName(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

type Loader = (days: number | null) => Promise<{ ok: boolean; data?: UsageReport; error?: string }>;

export interface UsagePageProps {
  /** Para testes; por padrão usa window.codeBrainApp.usage.report. */
  load?: Loader;
  now?: () => number;
  /** Para testes; por padrão usa window.codeBrainApp.accounts.list. */
  loadAccounts?: AccountsLoader;
}

export function UsagePage({ load, loadAccounts, now = Date.now }: UsagePageProps = {}) {
  const t = useT();
  const format = useFormat();
  const [period, setPeriod] = React.useState<UsagePeriod>("days30");
  const [metric, setMetric] = React.useState<UsageMetric>("cost");
  const [breakdown, setBreakdown] = React.useState<Breakdown>("agent");
  const [view, setView] = React.useState<"overview" | "providers">("overview");
  const [report, setReport] = React.useState<UsageReport | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = React.useState<number | null>(null);
  const requestGeneration = React.useRef(0);

  const fetchReport = React.useCallback(async () => {
    const request = ++requestGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const run: Loader = load ?? ((days) => window.codeBrainApp.usage.report({ days }));
      const result = await run(PERIOD_DAYS[period]);
      if (request !== requestGeneration.current) return;
      if (!result.ok || !result.data) throw new Error(result.error || "load");
      setReport(result.data);
      setUpdatedAt(now());
    } catch {
      if (request === requestGeneration.current) setError(t("usage.panel.loadFailed"));
    } finally {
      if (request === requestGeneration.current) setLoading(false);
    }
  }, [load, period, now, t]);

  React.useEffect(() => { void fetchReport(); return () => { requestGeneration.current++; }; }, [fetchReport]);

  const totals = report?.totals;
  const measuredProviders = (report?.providers ?? []).filter((row) => usageTokens(row) + row.cacheRead > 0);
  // Nenhum modelo do período tem preço: a página mostra tokens e some com o custo.
  const noKnownCost = totals?.costUsd === 0 && measuredProviders.length > 0 && measuredProviders.every((row) => row.cost === "unavailable" || row.cost === "none");
  const cost = metric === "cost" && !noKnownCost;
  const unpriced = (key: string) => report?.providers?.find((row) => row.key === key)?.cost === "unavailable";
  const money = (value: number) => format.number(value, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 1 ? 4 : 2 });
  const compact = (value: number) => format.number(value, { notation: "compact", maximumFractionDigits: 1 });
  const amount = (row: UsageAmounts) => (cost ? money(row.costUsd) : compact(usageTokens(row)));
  const totalValue = totals ? (cost ? totals.costUsd : usageTokens(totals)) : 0;
  const share = (row: UsageAmounts) => {
    const value = cost ? row.costUsd : usageTokens(row);
    return totalValue > 0 ? format.number(value / totalValue, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "—";
  };
  const hasData = Boolean(totals && (usageTokens(totals) || totals.cacheRead || totals.costUsd));

  // Uma linha por provedor com uso (a mesma fonte da aba "Por provedor");
  // sem o catálogo, uma por CLI, como os provedores do OpenBot.
  const clis = React.useMemo(() => {
    const measured = (report?.providers ?? []).filter((row) => usageTokens(row) + row.cacheRead > 0);
    if (measured.length) {
      return measured
        .map((row): [string, UsageAmounts, string, string] => [row.key, row, row.cli || "other", row.kind === "unknown" ? "" : row.name])
        .sort((a, b) => (cost ? b[1].costUsd - a[1].costUsd : usageTokens(b[1]) - usageTokens(a[1])));
    }
    const map = new Map<string, UsageAmounts>();
    for (const row of report?.agents ?? []) {
      const key = row.agent || "other";
      const current = map.get(key) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
      map.set(key, { input: current.input + row.input, output: current.output + row.output, cacheRead: current.cacheRead + row.cacheRead, cacheWrite: current.cacheWrite + row.cacheWrite, costUsd: current.costUsd + row.costUsd });
    }
    return [...map.entries()]
      .sort((a, b) => (cost ? b[1].costUsd - a[1].costUsd : usageTokens(b[1]) - usageTokens(a[1])))
      .map(([agent, row]): [string, UsageAmounts, string, string] => [agent, row, agent, agent === "other" ? "" : cliDisplayName(agent)]);
  }, [report, cost]);

  const rate = totals ? cacheHitRate(totals) : null;
  const totalRows: { label: string; value: string }[] = totals
    ? [
        { label: t("usage.totals.tokens"), value: compact(usageTokens(totals)) },
        ...(rate === null ? [] : [{ label: t("usage.totals.cacheHitRate"), value: format.number(rate, { style: "percent", maximumFractionDigits: 1 }) }]),
        { label: t("usage.totals.processedTokens"), value: compact(usageTokens(totals) + totals.cacheRead) },
        { label: t("usage.totals.cachedInput"), value: compact(totals.cacheRead) },
        { label: t("usage.totals.uncachedInput"), value: compact(totals.input) },
        { label: t("usage.totals.cacheCreation"), value: compact(totals.cacheWrite) },
        { label: t("usage.totals.output"), value: compact(totals.output) },
        ...(noKnownCost ? [] : [{ label: t("usage.totals.cost"), value: money(totals.costUsd) }]),
      ]
    : [];

  const periodOptions = PERIODS.map((value) => ({ value, label: t(`usage.period.${value}`), textValue: t(`usage.period.${value}`) }));
  const metricOptions = (["cost", "tokens"] as UsageMetric[]).map((value) => ({ value, label: t(`usage.metric.${value}`), textValue: t(`usage.metric.${value}`) }));

  return (
    <section className="agent-usage" aria-label={t("usage.panel.label")}>
      <PageHeader className="agent-usage-header" title={t("usage.panel.title")}>
        <div className="agent-usage-controls">
          {!noKnownCost && <Select size="sm" aria-label={t("usage.panel.metric")} value={metric} onChange={setMetric} options={metricOptions} />}
          <Select size="sm" aria-label={t("usage.panel.period")} value={period} onChange={setPeriod} options={periodOptions} />
          <Button variant="ghost" size="icon-sm" aria-label={t("usage.panel.refresh")} title={t("usage.panel.refresh")} disabled={loading} onClick={() => void fetchReport()}>
            <RefreshCw aria-hidden="true" />
          </Button>
        </div>
      </PageHeader>
      <div className="agent-usage-body">
        {loading && !report && (
          <p className="agent-usage-loading" role="status">
            <Spinner size="sm" /> {t("usage.panel.loading")}
          </p>
        )}
        {error && (
          <div className="agent-usage-notice" role="alert">
            <p>{error}</p>
            <Button variant="secondary" size="sm" onClick={() => void fetchReport()}>{t("usage.panel.retry")}</Button>
          </div>
        )}
        {report && !error && (
          <div className="agent-usage-report" data-stale={loading ? "" : undefined}>
            <SlidingTabs
              label={t("usage.view.label")}
              value={view}
              onChange={(value) => setView(value as "overview" | "providers")}
              items={[
                { value: "overview", label: t("usage.view.overview") },
                { value: "providers", label: t("usage.view.providers") },
              ]}
            />
            {view === "overview" && <AccountQuotas loadAccounts={loadAccounts} />}
            {view === "providers" ? (
              <ProvidersView rows={report.providers ?? []} loadAccounts={loadAccounts} money={money} compact={compact} />
            ) : !hasData ? (
              <div className="agent-usage-notice" role="status">
                <p>{t("usage.empty")}</p>
                <p>{t("usage.emptyHint")}</p>
                <Button variant="secondary" size="sm" onClick={() => navigate("/")}>{t("usage.emptyAction")}</Button>
              </div>
            ) : (
              <>
                <div className="agent-usage-overview">
                  <section className="agent-usage-summary" aria-label={t("usage.summary")}>
                    <div>
                      <p className="agent-usage-hero">{cost ? money(totals!.costUsd) : compact(usageTokens(totals!))}</p>
                      <p className="agent-usage-secondary">
                        {t("usage.agents", { count: report.agents.length, agents: format.number(report.agents.length) })} · {cost ? t("usage.costEstimate") : t("usage.knownTokens")}
                      </p>
                      {cost && report.providers?.some((row) => row.cost === "unavailable" || row.cost === "partial") && (
                        <p className="agent-usage-secondary">{t("usage.costPartial")}</p>
                      )}
                      {rate !== null && (
                        <p className="agent-usage-secondary">{t("usage.cacheHitRate.summary", { rate: format.number(rate, { style: "percent", maximumFractionDigits: 1 }) })}</p>
                      )}
                    </div>
                    <div className="agent-usage-providers">
                      {clis.map(([key, row, agent, name], index) => (
                        <div key={key} className="agent-usage-provider">
                          <div className="agent-usage-provider-heading">
                            <span>
                              <span className="agent-usage-series-dot" style={{ background: SERIES[index % SERIES.length] }} aria-hidden="true" />
                              <span className="agent-usage-provider-icon"><ProviderLogo agent={agent} /></span>
                              {name || t("usage.otherCli")}
                            </span>
                            <strong>{cost && unpriced(key) ? t("usage.tokensAmount", { tokens: compact(usageTokens(row)) }) : amount(row)}</strong>
                          </div>
                          {!(cost && unpriced(key)) && (
                            <p>
                              {cost ? t("usage.provider.shareOfCost", { share: share(row) }) : t("usage.provider.shareOfTokens", { share: share(row) })}
                              {cost ? ` · ${t("usage.tokensAmount", { tokens: compact(usageTokens(row)) })}` : !noKnownCost && !unpriced(key) && ` · ${money(row.costUsd)}`}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                  <section className="agent-usage-trend" aria-label={t(cost ? "usage.dailyCost" : "usage.dailyTokens")}>
                    <div className="agent-usage-section-header">
                      <h3>{t(cost ? "usage.dailyCost" : "usage.dailyTokens")}</h3>
                      <Button variant="ghost" size="xs" onClick={() => setBreakdown("day")}>{t("usage.viewDailyData")}</Button>
                    </div>
                    <UsageBars days={fillDays(report.daily, PERIOD_DAYS[period], now())} color={SERIES[0]} cost={cost} label={t(cost ? "usage.dailyCost" : "usage.dailyTokens")} emptyText={t("usage.empty")} format={(value) => (cost ? money(value) : compact(value))} />
                  </section>
                </div>
                <section aria-label={t("usage.totals.title")}>
                  <h3>{t("usage.totals.title")}</h3>
                  <dl className="agent-usage-totals">
                    {totalRows.map((row) => (
                      <div key={row.label}>
                        <dt>{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section>
                  <div className="agent-usage-section-header">
                    <h3>{t("usage.breakdown.title")}</h3>
                    <SlidingTabs
                      label={t("usage.breakdown.label")}
                      value={breakdown}
                      onChange={(value) => setBreakdown(value as Breakdown)}
                      items={[
                        { value: "agent", label: t("usage.breakdown.agent") },
                        { value: "workspace", label: t("usage.breakdown.workspace") },
                        { value: "day", label: t("usage.breakdown.day") },
                      ]}
                    />
                  </div>
                  <SlidingTabsContentSlot className="agent-usage-breakdown">
                    <SlidingTabsContent value="agent" active={breakdown}>
                      <BreakdownTable
                        caption={t("usage.breakdown.byAgent")}
                        first={t("usage.breakdown.agent")}
                        t={t}
                        rows={report.agents.map((row) => ({ key: row.paneId, label: row.agent && row.name === row.agent ? cliDisplayName(row.agent) : row.name, agent: row.agent, title: folderName(row.workspacePath), row }))}
                        amount={amount}
                        share={share}
                        cost={cost}
                        showCost={!noKnownCost}
                        money={money}
                        compact={compact}
                      />
                    </SlidingTabsContent>
                    <SlidingTabsContent value="workspace" active={breakdown}>
                      <BreakdownTable
                        caption={t("usage.breakdown.byWorkspace")}
                        first={t("usage.breakdown.workspace")}
                        t={t}
                        rows={report.workspaces.map((row) => ({ key: row.workspacePath || "none", label: row.workspacePath ? folderName(row.workspacePath) : t("usage.noWorkspace"), title: row.workspacePath, row }))}
                        amount={amount}
                        share={share}
                        cost={cost}
                        showCost={!noKnownCost}
                        money={money}
                        compact={compact}
                      />
                    </SlidingTabsContent>
                    <SlidingTabsContent value="day" active={breakdown}>
                      <div className="agent-usage-table">
                        <table>
                          <caption className="sr-only">{t("usage.breakdown.byDay")}</caption>
                          <thead>
                            <tr>
                              <th scope="col">{t("usage.column.date")}</th>
                              {!noKnownCost && <th scope="col">{t("usage.column.costUsd")}</th>}
                              <th scope="col">{t("usage.column.tokens")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {[...report.daily].reverse().map((day) => (
                              <tr key={day.date}>
                                <th scope="row">{format.date(new Date(`${day.date}T12:00:00`))}</th>
                                {!noKnownCost && <td>{day.costStatus === "unavailable" ? "—" : <>{format.number(day.costUsd, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}{day.costStatus === "partial" && <> · {t("usage.providers.cost.partial")}</>}</>}</td>}
                                <td>{format.number(usageTokens(day))}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </SlidingTabsContent>
                  </SlidingTabsContentSlot>
                </section>
              </>
            )}
            <footer className="agent-usage-footer">
              <p>
                {t("usage.footer", {
                  started: report.firstSeen ? format.date(report.firstSeen) : t("usage.updatedNever"),
                  updated: updatedAt ? format.dateTime(updatedAt) : t("usage.updatedNever"),
                })}
              </p>
              <details>
                <summary>{t("usage.about.title")}</summary>
                <p>{t("usage.about.body")}</p>
                <p>{t("usage.about.tokens")}</p>
                <p>{t("usage.about.cacheHitRate")}</p>
              </details>
            </footer>
          </div>
        )}
      </div>
    </section>
  );
}

interface BreakdownRow {
  key: string;
  label: string;
  agent?: string;
  title?: string;
  row: UsageAmounts;
}

function BreakdownTable({ caption, first, rows, amount, share, cost, showCost, money, compact, t }: {
  caption: string;
  first: string;
  rows: BreakdownRow[];
  amount: (row: UsageAmounts) => string;
  share: (row: UsageAmounts) => string;
  cost: boolean;
  /** false quando nenhum modelo do período tem preço. */
  showCost: boolean;
  money: (value: number) => string;
  compact: (value: number) => string;
  t: ReturnType<typeof useT>;
}) {
  const sorted = [...rows].sort((a, b) => (cost ? b.row.costUsd - a.row.costUsd : usageTokens(b.row) - usageTokens(a.row)));
  return (
    <div className="agent-usage-table">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{first}</th>
            {showCost && <th scope="col">{t("usage.column.cost")}</th>}
            <th scope="col">{t("usage.column.share")}</th>
            <th scope="col">{t("usage.column.tokens")}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map(({ key, label, agent, title, row }) => (
            <tr key={key}>
              <th scope="row" title={title}>
                <span className="agent-usage-model-name">
                  {agent && <span className="agent-usage-provider-icon"><ProviderLogo agent={agent} /></span>}
                  <span>{label}</span>
                </span>
              </th>
              {showCost && <td>{money(row.costUsd)}</td>}
              <td>{share(row)}</td>
              <td>{cost ? compact(usageTokens(row)) : amount(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function dayKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Um ponto por dia do período (dias sem uso = 0), para as barras terem largura estável. */
export function fillDays(days: UsageReport["daily"], periodDays: number | null, now: number): UsageReport["daily"] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const first = periodDays ? now - (periodDays - 1) * 86_400_000 : days.length ? new Date(`${days[0].date}T12:00:00`).getTime() : now;
  const out: UsageReport["daily"] = [];
  for (let time = first; dayKey(time) <= dayKey(now) && out.length < 3660; time += 86_400_000) {
    const key = dayKey(time);
    out.push(byDate.get(key) ?? { date: key, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 });
  }
  return out;
}

/** Barras por dia em SVG (o UsageChart do OpenBot sem a biblioteca de gráficos). */
function UsageBars({ days, cost, label, emptyText, format, color }: { days: UsageReport["daily"]; cost: boolean; color: string; label: string; emptyText: string; format: (value: number) => string }) {
  const dates = useFormat();
  const values = days.map((day) => (cost ? day.costUsd : usageTokens(day)));
  const max = Math.max(0, ...values);
  if (!days.length || max <= 0) return <p className="ui-chart-empty">{emptyText}</p>;
  const width = 600;
  const height = 160;
  const slot = width / days.length;
  const bar = Math.min(24, Math.max(1, slot * 0.7));
  return (
    <figure className="ui-chart cb-usage-bars" aria-label={label}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
        {days.map((day, index) => {
          const h = Math.max(1, (values[index] / max) * (height - 4));
          return (
            <rect key={day.date} x={index * slot + (slot - bar) / 2} y={height - h} width={bar} height={h} rx={Math.min(3, bar / 2)} style={{ fill: color }}>
              <title>{`${day.date}: ${format(values[index])}`}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="cb-usage-axis" aria-hidden>
        {[0, Math.floor((days.length - 1) / 2), days.length - 1].filter((value, index, all) => all.indexOf(value) === index).map((index) => <span key={index}>{dates.dateTime(new Date(`${days[index]!.date}T12:00`), { day: "2-digit", month: "short" })}</span>)}
      </figcaption>
    </figure>
  );
}
