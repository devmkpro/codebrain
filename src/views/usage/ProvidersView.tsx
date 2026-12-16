/* Aba "Por provedor" da página Uso: todo CLI e provedor, com ou sem uso no período. */
import React from "react";
import { useFormat, useT } from "../../i18n";
import type { UsageProviderRow } from "../../types/usage";
import { ProviderLogo } from "../../components/cli-login/ProviderLogo";
import { cliDisplayName } from "../../components/cli-login/LoginCard";

export interface AccountQuota {
  cli: string;
  label: string;
  loggedIn: boolean;
  windows: { id: "5h" | "7d"; usedPct: number | null; resetsAt: number | null; origin?: "provider" | "session" }[];
}

export type AccountsLoader = () => Promise<{ ok: boolean; accounts?: AccountQuota[] }>;

const defaultLoader: AccountsLoader = async () => (await (window as any).codeBrainApp?.accounts?.list?.()) ?? { ok: false };

const hasUsage = (row: UsageProviderRow) => row.input + row.output + row.cacheRead + row.cacheWrite > 0;
const currentQuota = (window: AccountQuota["windows"][number]) =>
  window.usedPct !== null && (window.resetsAt === null || window.resetsAt > Date.now());

function QuotaOrigin({ account }: { account: AccountQuota }) {
  const t = useT();
  const origin = account.windows.find((window) => currentQuota(window) && window.origin)?.origin;
  return origin ? <p className="cb-usage-note">{t(`usage.quota.origin.${origin}`)}</p> : null;
}

/** Cotas das contas conectadas (Claude, Codex e Antigravity), separadas do custo de API. */
export function AccountQuotas({ loadAccounts = defaultLoader }: { loadAccounts?: AccountsLoader }) {
  const t = useT();
  const format = useFormat();
  const [accounts, setAccounts] = React.useState<AccountQuota[] | null | "error">(null);
  React.useEffect(() => {
    let active = true;
    loadAccounts().then(result => { if (active) setAccounts(result.ok ? result.accounts ?? [] : "error"); }).catch(() => { if (active) setAccounts("error"); });
    return () => { active = false; };
  }, [loadAccounts]);
  const connected = Array.isArray(accounts) ? accounts.filter(account => account.loggedIn) : [];
  const clis = [...new Set(connected.map(account => account.cli))];
  return <section className="cb-usage-quotas" aria-label={t("usage.quotas.title")}>
    <h3>{t("usage.quotas.title")}</h3>
    <p className="cb-usage-note">{t("usage.quotas.hint")}</p>
    {accounts === null ? <p className="cb-usage-note">{t("usage.quota.loading")}</p> : accounts === "error" ? <p className="cb-usage-note">{t("usage.quota.failed")}</p> : !clis.length ? <p className="cb-usage-note">{t("usage.quotas.signedOut")}</p> : <ul>
      {clis.map(cli => <li key={cli} className="cb-usage-card">
        <header>
          <span className="agent-usage-provider-icon"><ProviderLogo agent={cli} /></span>
          <h4>{cliDisplayName(cli)}</h4>
        </header>
        {connected.filter(account => account.cli === cli).map(account => <div key={account.label} className="cb-usage-quota">
          <p className="cb-usage-note">{account.label}</p>
          <QuotaOrigin account={account} />
          {account.windows.some(currentQuota) ? account.windows.filter(currentQuota).map(window => <div key={window.id} className="cb-usage-quota-row">
            <span>{t(`usage.quota.window.${window.id}`)}</span>
            <progress max={100} value={100 - window.usedPct!} data-level={window.usedPct! >= 90 ? "low" : window.usedPct! >= 70 ? "mid" : undefined} aria-label={t(`usage.quota.window.${window.id}`)} />
            <strong>{t("usage.codexQuota.remaining", { value: format.number((100 - window.usedPct!) / 100, { style: "percent", maximumFractionDigits: 0 }) })}</strong>
            {window.resetsAt !== null && <small>{t("usage.quota.resets", { date: format.dateTime(window.resetsAt) })}</small>}
          </div>) : <p className="cb-usage-note">{t("usage.quota.noData")}</p>}
        </div>)}
      </li>)}
    </ul>}
  </section>;
}

export function ProvidersView({ rows, loadAccounts = defaultLoader, money, compact }: {
  rows: UsageProviderRow[];
  loadAccounts?: AccountsLoader;
  money: (value: number) => string;
  compact: (value: number) => string;
}) {
  const t = useT();
  const format = useFormat();
  // null = carregando; "error" = não deu para ler.
  const [accounts, setAccounts] = React.useState<AccountQuota[] | null | "error">(null);

  React.useEffect(() => {
    let alive = true;
    loadAccounts()
      .then((result) => alive && setAccounts(result.ok ? result.accounts ?? [] : "error"))
      .catch(() => alive && setAccounts("error"));
    return () => { alive = false; };
  }, []);

  const quota = (row: UsageProviderRow) => {
    if (!row.quota) return null;
    if (accounts === null) return <p className="cb-usage-note">{t("usage.quota.loading")}</p>;
    if (accounts === "error") return <p className="cb-usage-note">{t("usage.quota.failed")}</p>;
    const mine = accounts.filter((account) => account.cli === row.cli && account.loggedIn);
    if (!mine.length) return <p className="cb-usage-note">{t("usage.quota.signedOut")}</p>;
    return mine.map((account) => (
      <div key={account.label} className="cb-usage-quota">
        <p className="cb-usage-note">{t("usage.quota.account", { account: account.label })}</p>
        <QuotaOrigin account={account} />
        {account.windows.some(currentQuota) ? (
          account.windows.filter(currentQuota).map((window) => (
            <div key={window.id} className="cb-usage-quota-row">
              <span>{t(`usage.quota.window.${window.id}`)}</span>
              <progress max={100} value={window.usedPct!} aria-label={t(`usage.quota.window.${window.id}`)} />
              <strong>{format.number(window.usedPct! / 100, { style: "percent", maximumFractionDigits: 0 })}</strong>
              {window.resetsAt !== null && <small>{t("usage.quota.resets", { date: format.dateTime(window.resetsAt) })}</small>}
            </div>
          ))
        ) : (
          <p className="cb-usage-note">{t("usage.quota.noData")}</p>
        )}
      </div>
    ));
  };

  const used = rows.filter(hasUsage);
  // Conta conectada com cota não é "sem dados": vem logo depois das que têm uso.
  const connected = new Set(Array.isArray(accounts) ? accounts.filter((account) => account.loggedIn && account.windows.some((window) => window.usedPct !== null)).map((account) => account.cli) : []);
  const idle = rows.filter((row) => !hasUsage(row) && row.quota && connected.has(row.cli));
  const unused = rows.filter((row) => !hasUsage(row) && !idle.includes(row));

  const card = (row: UsageProviderRow) => (
    <li key={row.key} className="cb-usage-card" data-empty={hasUsage(row) ? undefined : ""}>
      <header>
        <span className="agent-usage-provider-icon"><ProviderLogo agent={row.cli || "other"} /></span>
        <h4>{row.kind === "unknown" ? t("usage.providers.unknown") : row.name}</h4>
      </header>
      <p className="cb-usage-note">
        {row.kind === "provider" && `${t("usage.providers.custom", { cli: row.cli })} · `}
        {row.installed === false && `${t("usage.providers.notInstalled")} · `}
        {t(`usage.providers.method.${row.method}`)}
      </p>
      {hasUsage(row) ? (
        <dl>
          <div><dt>{t("usage.totals.uncachedInput")}</dt><dd>{compact(row.input + row.cacheWrite)}</dd></div>
          <div><dt>{t("usage.totals.output")}</dt><dd>{compact(row.output)}</dd></div>
          <div><dt>{t("usage.totals.cachedInput")}</dt><dd>{compact(row.cacheRead)}</dd></div>
          {row.cost !== "unavailable" && row.cost !== "none" && (
            <div>
              <dt>{t("usage.column.cost")}</dt>
              <dd>
                {money(row.costUsd)}
                <small>{t(`usage.providers.cost.${row.cost}`)}</small>
              </dd>
            </div>
          )}
        </dl>
      ) : (
        <p>{t("usage.providers.noData")}</p>
      )}
      {(row.quota || hasUsage(row)) && quota(row)}
    </li>
  );

  return (
    <div className="cb-usage-providers">
      <p className="cb-usage-note">{t("usage.providers.intro")}</p>
      {used.length > 0 && (
        <section aria-label={t("usage.providers.used")}>
          <h3>{t("usage.providers.used")}</h3>
          <ul>{used.map(card)}</ul>
        </section>
      )}
      {idle.length > 0 && (
        <section aria-label={t("usage.providers.idle")}>
          <h3>{t("usage.providers.idle")}</h3>
          <ul>{idle.map(card)}</ul>
        </section>
      )}
      {unused.length > 0 && (
        <section aria-label={t("usage.providers.unused")}>
          <h3>{t("usage.providers.unused")}</h3>
          <ul>{unused.map(card)}</ul>
        </section>
      )}
    </div>
  );
}
