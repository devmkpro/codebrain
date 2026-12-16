/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/features/window/RailUsage.tsx e rail-hover-card.tsx, em React.
   Os dados são as cotas de conta que a Central já lê (accounts:list). */
import React from "react";
import { createPortal } from "react-dom";
import { ChartArea, LogIn, RefreshCw } from "lucide-react";
import { useFormat, useT } from "@/i18n";
import type { AccountStatus } from "../../types/electron";
import type { CliLoginStatus } from "../../types/chat";
import { useCliLogin } from "../cli-login/use-cli-login";
import { ProviderLogo, cliLogoVariant } from "../cli-login/ProviderLogo";
import { cliDisplayName } from "../cli-login/LoginCard";
import { LoginDialog } from "../cli-login/LoginDialog";
import { Button, Toaster } from "../ui/ob";

const REFRESH_MS = 60_000;
const OPEN_DELAY = 120;
const CLOSE_DELAY = 180;

export type UsageTone = "neutral" | "warning" | "critical";

export function usageTone(remaining: number | null): UsageTone {
  if (remaining === null || remaining >= 30) return "neutral";
  return remaining < 10 ? "critical" : "warning";
}

type QuotaWindow = AccountStatus["windows"][number];

/** Quanto resta na janela; a que já renovou volta a 100. null = o provedor não informou. */
export function windowRemaining(quota: QuotaWindow, now: number): number | null {
  if (quota.usedPct === null) return null;
  if (quota.resetsAt !== null && quota.resetsAt <= now) return 100;
  return Math.max(0, Math.round(100 - quota.usedPct));
}

/** O anel mostra a janela mais apertada da conta. */
export function accountRemaining(account: Pick<AccountStatus, "windows">, now: number): number | null {
  const known = account.windows.map((quota) => windowRemaining(quota, now)).filter((value): value is number => value !== null);
  return known.length ? Math.min(...known) : null;
}

export interface UsageRing {
  cli: string;
  accounts: Array<Pick<AccountStatus, "id" | "label" | "locked" | "windows" | "isDefault" | "sessionEnded">>;
  remaining: number | null;
}

/** CLIs conectados sem cotas disponíveis também aparecem, sem inventar percentuais. */
export function includeConnectedRings(rings: UsageRing[], statuses: readonly CliLoginStatus[]): UsageRing[] {
  const hiddenUsage = new Set(["gemini", "gemini-cli", "kiro", "kiro-cli"]);
  const result = rings.filter((ring) => !hiddenUsage.has(ring.cli) && (ring.cli !== "antigravity" || ring.remaining !== null));
  const shown = new Set(result.map((ring) => ring.cli));
  for (const status of statuses) {
    const cli = status.agent === "gemini-cli" ? "gemini" : status.agent;
    if (hiddenUsage.has(cli) || cli.startsWith("custom-acp:") || cli === "antigravity" || status.state !== "signed-in" || shown.has(cli)) continue;
    shown.add(cli);
    result.push({ cli, remaining: null, accounts: [{ id: `login:${cli}`, label: cliDisplayName(cli), locked: false, isDefault: true, windows: [] }] });
  }
  return result;
}

/** Um anel por CLI conectado. Vale a conta fixada; sem ela, a mais folgada, que é a que o Codebrain escolhe.
    Famílias de modelos da mesma conta não são alternativas: vale o limite mais apertado. */
export function usageRings(accounts: readonly AccountStatus[], now: number): UsageRing[] {
  const groups = new Map<string, AccountStatus[]>();
  for (const account of accounts) {
    // A que caiu continua no trilho: sumir esconderia que é preciso entrar de novo.
    if (account.loggedIn || account.sessionEnded) groups.set(account.cli, [...(groups.get(account.cli) ?? []), account]);
  }
  return [...groups].map(([cli, list]) => {
    if (list[0].modelGroup) {
      const known = list.map((group) => accountRemaining(group, now)).filter((value): value is number => value !== null);
      return { cli, accounts: list, remaining: known.length ? Math.min(...known) : null };
    }
    const sorted = [...list].sort(
      (a, b) => Number(Boolean(a.sessionEnded)) - Number(Boolean(b.sessionEnded)) || Number(b.locked) - Number(a.locked) || (accountRemaining(b, now) ?? -1) - (accountRemaining(a, now) ?? -1),
    );
    return { cli, accounts: sorted, remaining: accountRemaining(sorted[0], now) };
  });
}

function resetText(resetsAt: number | null, now: number): string | null {
  if (resetsAt === null || resetsAt <= now) return null;
  const minutes = Math.ceil((resetsAt - now) / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return hours > 0 ? `${hours}h ${minutes % 60}min` : `${minutes}min`;
}

interface RingActions {
  ring: UsageRing;
  now: number;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenUsage: () => void;
  onLogin: (cli: string) => void;
}

function UsageCard({ ring, now, refreshing, onRefresh, onOpenUsage, onLogin }: RingActions) {
  const t = useT();
  const format = useFormat();
  const several = ring.accounts.length > 1;
  return (
    <section className="usage-rail-section">
      <div className="usage-rail-heading">
        <div className="usage-rail-provider">
          <ProviderLogo agent={ring.cli} className="account-usage-provider-logo" />
          {cliDisplayName(ring.cli)}
          {!several && ring.accounts[0].label !== cliDisplayName(ring.cli) && <span className="usage-rail-name" title={ring.accounts[0].label}>{ring.accounts[0].label}</span>}
        </div>
        <button
          type="button"
          className="ui-button ui-button-variant-ghost ui-button-size-icon-sm"
          disabled={refreshing}
          aria-label={t("shell.usage.refresh")}
          title={t("shell.usage.refresh")}
          onClick={onRefresh}
        >
          <RefreshCw className={refreshing ? "icon-spinning" : undefined} aria-hidden />
        </button>
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("shell.usage.open")} title={t("shell.usage.open")} onClick={onOpenUsage}>
          <ChartArea aria-hidden />
        </button>
      </div>
      {ring.accounts.map((account) => {
        const windows = account.windows.filter((quota) => quota.usedPct !== null);
        return (
          <div key={account.id}>
            {several && (
              <div className="usage-rail-outside">
                {account.label}
                {account.locked && ` · ${t("shell.usage.current")}`}
              </div>
            )}
            {account.sessionEnded ? (
              <div className="usage-rail-ended" role="status">
                <span>{t("shell.usage.ended")}</span>
                {/* O login do app entra na conta padrão do CLI. */}
                {account.isDefault && (
                  <Button size="sm" onClick={() => onLogin(ring.cli)}>
                    <LogIn aria-hidden="true" />
                    {t("shell.usage.signIn")}
                  </Button>
                )}
              </div>
            ) : windows.length === 0 ? (
              <span className="usage-rail-unavailable" role="status">{t(refreshing ? "shell.usage.loading" : "shell.usage.unknown")}</span>
            ) : (
              <div className="usage-rail-meters">
                {windows.map((quota) => {
                  const remaining = windowRemaining(quota, now) ?? 0;
                  const reset = resetText(quota.resetsAt, now);
                  return (
                    <div key={quota.id} className="usage-rail-meter" data-usage-tone={usageTone(remaining)}>
                      <div className="usage-rail-figure">
                        <strong>{format.number(remaining / 100, { style: "percent" })}</strong>
                        <span>{t(quota.id === "5h" ? "shell.usage.window.5h" : "shell.usage.window.7d")}</span>
                        {reset && <span className="usage-rail-reset">{t("shell.usage.resetsIn", { time: reset })}</span>}
                      </div>
                      <span className="account-usage-window-bar" aria-hidden>
                        <span className="account-usage-window-fill" style={{ inlineSize: `${remaining}%` }} />
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function RailUsageRing(props: RingActions) {
  const { ring } = props;
  const t = useT();
  const format = useFormat();
  const anchor = React.useRef<HTMLButtonElement>(null);
  const card = React.useRef<HTMLDivElement>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  const open = rect !== null;

  const measure = () => anchor.current?.getBoundingClientRect() ?? null;
  const hold = () => window.clearTimeout(timer.current);
  const settle = (next: boolean) => {
    hold();
    timer.current = window.setTimeout(() => setRect(next ? measure() : null), next ? OPEN_DELAY : CLOSE_DELAY);
  };
  const close = React.useCallback(() => {
    window.clearTimeout(timer.current);
    if (card.current?.contains(document.activeElement)) anchor.current?.focus();
    setRect(null);
  }, []);

  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!card.current?.contains(target) && !anchor.current?.contains(target)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, close]);

  const name = cliDisplayName(ring.cli);
  const { remaining } = ring;
  const ended = ring.accounts[0]?.sessionEnded === true;
  const label = ended
    ? t("shell.usage.ringEnded", { name })
    : remaining === null
      ? t("shell.usage.ringUnknown", { name })
      : t("shell.usage.ring", { name, percent: format.number(remaining / 100, { style: "percent" }) });

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="ui-button ui-button-variant-ghost window-rail-button window-rail-usage window-rail-provider"
        data-provider={cliLogoVariant(ring.cli)}
        data-session-ended={ended ? "" : undefined}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={() => settle(true)}
        onPointerLeave={() => settle(false)}
        onClick={() => {
          hold();
          setRect(measure());
        }}
      >
        <svg className="window-rail-usage-ring" viewBox="0 0 34 34" fill="none" aria-hidden>
          <circle className="window-rail-usage-track" cx="17" cy="17" r="15" strokeWidth="2.5" pathLength={100} strokeDasharray={remaining === null ? "4 6" : undefined} />
          {remaining !== null && remaining > 0 && (
            <circle
              className="window-rail-usage-arc"
              data-usage-tone={usageTone(remaining)}
              cx="17"
              cy="17"
              r="15"
              strokeWidth="2.5"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${remaining} 100`}
            />
          )}
        </svg>
        <ProviderLogo agent={ring.cli} className="window-rail-usage-logo" />
      </button>
      {rect &&
        createPortal(
          <div className="ob-floating-anchor" data-interactive="" style={{ left: `${rect.right + 10}px`, top: `${rect.bottom}px`, transform: "translateY(-100%)" }}>
            <div ref={card} role="dialog" aria-label={t("shell.usage.title")} className="ui-popover-menu-surface usage-rail-panel" onPointerEnter={hold} onPointerLeave={() => settle(false)}>
              <UsageCard
                {...props}
                onOpenUsage={() => {
                  close();
                  props.onOpenUsage();
                }}
                onLogin={(cli) => {
                  close();
                  props.onLogin(cli);
                }}
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Anéis de uso do plano no trilho, um por CLI conectado. */
export function RailUsage({ onOpenUsage }: { onOpenUsage: () => void }) {
  const t = useT();
  const { statuses } = useCliLogin();
  const [accounts, setAccounts] = React.useState<AccountStatus[]>([]);
  const [now, setNow] = React.useState(() => Date.now());
  const [refreshing, setRefreshing] = React.useState(false);
  const alive = React.useRef(true);
  const pending = React.useRef(false);

  const refresh = React.useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setRefreshing(true);
    try {
      const result = await window.codeBrainApp?.accounts?.list?.();
      if (alive.current && result?.ok && Array.isArray(result.accounts)) setAccounts(result.accounts);
    } catch {
      // Uso é informativo: fica a última leitura.
    } finally {
      pending.current = false;
      if (alive.current) {
        setNow(Date.now());
        setRefreshing(false);
      }
    }
  }, []);

  React.useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const rings = includeConnectedRings(usageRings(accounts, now), statuses);
  const ended = accounts.find((account) => account.sessionEnded && account.isDefault);
  const endedId = ended?.id;
  const [loginCli, setLoginCli] = React.useState<string | null>(null);
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  // Entrou de novo: a próxima queda volta a avisar.
  React.useEffect(() => { if (!endedId) setDismissed(null); }, [endedId]);
  // Login feito fora do app (terminal): percebe ao voltar para a janela.
  React.useEffect(() => {
    if (!endedId) return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [endedId, refresh]);
  const closeLogin = React.useCallback(() => {
    setLoginCli(null);
    void refresh();
  }, [refresh]);
  const missingClaude = accounts.some(account => account.cli === "claude" && account.loggedIn && accountRemaining(account, now) === null);
  React.useEffect(() => {
    if (!missingClaude) return;
    const retry = () => void refresh();
    const timer = window.setTimeout(retry, 16_000);
    window.addEventListener("focus", retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", retry);
    };
  }, [missingClaude, refresh]);

  return (
    <>
      {rings.map((ring) => (
        <RailUsageRing key={ring.cli} ring={ring} now={now} refreshing={refreshing} onRefresh={() => void refresh()} onOpenUsage={onOpenUsage} onLogin={setLoginCli} />
      ))}
      {ended && ended.id !== dismissed && !loginCli && createPortal(
        <Toaster
          entries={[{
            id: `session-ended-${ended.id}`,
            type: "warning",
            title: t("shell.usage.endedTitle", { name: cliDisplayName(ended.cli) }),
            description: t("shell.usage.endedDescription"),
            action: { label: t("shell.usage.signIn"), onClick: () => setLoginCli(ended.cli) },
          }]}
          onDismiss={() => setDismissed(ended.id)}
          closeButton
        />,
        document.body,
      )}
      {loginCli && <LoginDialog agent={loginCli} open onClose={closeLogin} />}
    </>
  );
}
