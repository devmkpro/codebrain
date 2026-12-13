import React from "react";
import { resumeSavedPane } from "../../lib/native-resume";
import { useProvidersStore } from "../../stores/providers-store";
import { useT } from "../../i18n";
import "./session-history.css";

/** Explicit-ID fallback for older sessions and CLIs without a safe ID watcher. */
export function NativeResumeForm({ workspacePath, addPane, onResumed }: {
  workspacePath: string; addPane: (pane: any) => void; onResumed: (paneId: string) => void;
}) {
  const t = useT();
  const [harnesses, setHarnesses] = React.useState<{ id: string; evidence: string }[]>([]);
  const [accounts, setAccounts] = React.useState<{ id: string; cli: string; label: string }[]>([]);
  const [agent, setAgent] = React.useState("codex");
  const [accountId, setAccountId] = React.useState("");
  const [providerId, setProviderId] = React.useState("");
  const providers = useProvidersStore((state: any) => state.providers) as { id: string; host?: string; label?: string }[];
  const [id, setId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    const load = window.codeBrainApp?.session?.resumeHarnesses;
    if (!load) { setError(t("history.catalogUnavailable")); return; }
    load().then(setHarnesses).catch(() => setError(t("history.catalogUnavailable")));
    window.codeBrainApp?.accounts?.list().then((result: any) => setAccounts(Array.isArray(result) ? result : result?.accounts ?? [])).catch(() => {});
  }, [t]);
  return <details className="cb-native-resume" onClick={event => event.stopPropagation()}>
    <summary>{t("history.resumeById")}</summary>
    <form className="cb-native-resume-form" onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      setBusy(true); setError("");
      try {
        const result = await resumeSavedPane({ agent, cwd: workspacePath, accountId: accountId || undefined, providerId: providerId || undefined,
          session: { provider: agent, harnessId: agent, id: id.trim(), capturedAt: Date.now(), confidence: "high", source: "explicit-user-id" } }, workspacePath, addPane);
        onResumed(result.paneId);
      } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
      finally { setBusy(false); }
    }}>
      <label>{t("history.cli")}
        <select aria-label={t("history.cli")} value={agent} onChange={event => { setAgent(event.target.value); setAccountId(""); setProviderId(""); }} className="ui-input">
          {harnesses.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
        </select>
      </label>
      {agent === "openclaude" && <label>{t("history.originalProvider")}
        <select aria-label={t("history.originalProvider")} value={providerId} required onChange={event => setProviderId(event.target.value)} className="ui-input">
          <option value="">{t("history.chooseProvider")}</option>
          {providers.filter(provider => provider.host === "openclaude").map(provider => <option key={provider.id} value={provider.id}>{provider.label ?? provider.id}</option>)}
        </select>
      </label>}
      {accounts.some(account => account.cli === agent) && <label>{t("history.originalAccount")}
        <select aria-label={t("history.originalAccount")} value={accountId} onChange={event => setAccountId(event.target.value)} className="ui-input">
          <option value="">{t("history.defaultProfile")}</option>
          {accounts.filter(account => account.cli === agent).map(account => <option key={account.id} value={account.id}>{account.label}</option>)}
        </select>
      </label>}
      <label>{t("history.nativeId")}
        <input aria-label={t("history.nativeId")} value={id} onChange={event => setId(event.target.value)} required maxLength={256} autoComplete="off" className="ui-input" />
      </label>
      <p>{t("history.resumeHint")}</p>
      {error && <p role="alert" className="text-xs text-cb-danger">{error}</p>}
      <button type="submit" disabled={busy || !id.trim() || harnesses.length === 0} className="ui-button ui-button-variant-secondary">{t(busy ? "history.resuming" : "history.resume")}</button>
    </form>
  </details>;
}
