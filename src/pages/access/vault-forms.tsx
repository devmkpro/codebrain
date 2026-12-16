/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Formulários do cofre de acessos (host e credencial) no padrão de
   formulário do OpenBot, com o mesmo comportamento do AccessVaultSection
   antigo: segredo só de escrita (nunca vai para o estado React nem volta do
   main), host novo sem permissão para agentes, túnel SSM e login AWS SSO. */
import React from "react";
import { navigate } from "../../lib/router";
import { useChatViewStore } from "../../components/chat/chat-view-store";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import type { AccessCredential, AccessCredentialKind, AccessHost, AccessHostInput } from "../../types/access-vault";
import { Select } from "../../components/ui/ob/Select";
import { ErrorLine, useText } from "../parts";

const vault = () => (window as any).codeBrainApp?.accessVault;
export const CREDENTIAL_KINDS: AccessCredentialKind[] = ["ssh-key-path", "password", "api-key"];

interface SshPane {
  id: string;
  cwd?: string;
  workspacePath?: string;
  ssh?: true;
}

/** Espera o pane do SSH aparecer (pane:added) e leva até ele, sem abrir outro. */
export async function showSshPane(paneId: string, timeoutMessage: string): Promise<void> {
  const state = () => usePanesStore.getState() as any;
  const find = () => (state().panes as SshPane[]).find((pane) => pane.id === paneId && pane.ssh === true);
  let pane = find();
  if (!pane) {
    pane = await new Promise<SshPane>((resolve, reject) => {
      const finish = () => {
        const found = find();
        if (found) {
          window.clearTimeout(timer);
          unsubscribe();
          resolve(found);
        }
      };
      const timer = window.setTimeout(() => {
        unsubscribe();
        reject(new Error(timeoutMessage));
      }, 3000);
      const unsubscribe = usePanesStore.subscribe(finish);
      finish();
    });
  }
  const nav = useNavStore.getState();
  const sshPanel = useChatViewStore.getState();
  const currentWorkspace = sshPanel.sshPaneIds.length > 0 ? nav.tabs[nav.activeTabIndex]?.workspacePath : undefined;
  const workspace = currentWorkspace || pane.workspacePath || pane.cwd;
  if (!workspace) throw new Error(timeoutMessage);
  nav.openWorkspace(workspace);
  navigate("/workspace", { query: { path: workspace } });
  sshPanel.openSshTerminal(paneId);
}

function check<T extends { ok?: boolean; error?: string }>(result: T | undefined, fallback: string): T {
  if (!result?.ok) throw new Error(result?.error || fallback);
  return result;
}

export function VaultHostForm({
  host,
  credentials,
  onSaved,
  onCancel,
}: {
  host?: AccessHost;
  credentials: AccessCredential[];
  onSaved: (label: string) => void;
  onCancel: () => void;
}) {
  const { t } = useText();
  const [form, setForm] = React.useState({
    label: host?.label ?? "",
    hostname: host?.hostname ?? "",
    username: host?.username ?? "",
    port: String(host?.port ?? 22),
    credentialId: host?.credentialId ?? "",
    useSshConfig: host?.useSshConfig ?? false,
    allow: host?.allowAgentAccess ?? false,
    useSsm: Boolean(host?.ssmTunnel),
    instanceId: host?.ssmTunnel?.instanceId ?? "",
    region: host?.ssmTunnel?.region ?? "",
    profile: host?.ssmTunnel?.profile ?? "default",
    localPort: String(host?.ssmTunnel?.localPort ?? 2222),
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sso, setSso] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));

  const save = async () => {
    if (!form.label.trim() || !form.hostname.trim() || !form.username.trim()) return setError(t("access.form.error"));
    if (form.useSsm && (!form.instanceId.trim() || !form.region.trim() || !form.profile.trim())) return setError(t("access.form.ssmError"));
    const input: AccessHostInput = {
      ...(host ? { id: host.id } : {}),
      label: form.label.trim(),
      hostname: form.hostname.trim(),
      username: form.username.trim(),
      port: Number(form.port) || 22,
      credentialId: form.credentialId || null,
      useSshConfig: form.useSshConfig,
      allowAgentAccess: form.allow,
      ...(form.useSsm
        ? { ssmTunnel: { instanceId: form.instanceId.trim(), region: form.region.trim(), profile: form.profile.trim(), localPort: Number(form.localPort) || 2222 } }
        : host?.ssmTunnel
          ? { ssmTunnel: null }
          : {}),
    };
    setBusy(true);
    setError(null);
    try {
      check(await vault()?.saveHost?.(input), t("access.loadFailed"));
      onSaved(input.label);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const loginSso = async () => {
    setSso(t("access.form.ssoPending"));
    try {
      check(await vault()?.loginSso?.({ profile: form.profile.trim() }), t("access.loadFailed"));
      setSso(t("access.form.ssoDone"));
    } catch (cause) {
      setSso(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <form
      className="ob-form"
      aria-label={host ? t("access.form.editTitle", { name: host.label }) : t("access.form.title")}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="ob-field">
        <span className="ui-label">{t("access.form.label")}</span>
        <input className="ui-input" data-size="sm" autoFocus maxLength={120} value={form.label} placeholder={t("access.form.labelPlaceholder")} onChange={(event) => set({ label: event.target.value })} />
      </label>
      <label className="ob-field">
        <span className="ui-label">{form.useSshConfig ? t("access.form.alias") : t("access.form.hostname")}</span>
        <input className="ui-input" data-size="sm" spellCheck={false} maxLength={253} value={form.hostname} onChange={(event) => set({ hostname: event.target.value })} />
      </label>
      <div className="ob-form-row">
        <label className="ob-field">
          <span className="ui-label">{t("access.form.username")}</span>
          <input className="ui-input" data-size="sm" spellCheck={false} maxLength={64} value={form.username} onChange={(event) => set({ username: event.target.value })} />
        </label>
        <label className="ob-field">
          <span className="ui-label">{t("access.form.port")}</span>
          <input className="ui-input" data-size="sm" type="number" min={1} max={65535} value={form.port} onChange={(event) => set({ port: event.target.value })} />
        </label>
      </div>
      <label className="ob-field">
        <span className="ui-label">{t("access.form.auth")}</span>
        <Select<string>
          size="sm"
          aria-label={t("access.form.auth")}
          value={form.credentialId}
          onChange={(value) => set({ credentialId: value })}
          options={[
            { value: "", label: t("access.form.authAgent") },
            ...credentials
              .filter((credential) => credential.kind !== "api-key")
              .map((credential) => ({
                value: credential.id,
                label: `${credential.label} · ${t(`access.credential.kind.${credential.kind === "ssh-key-path" ? "sshKeyPath" : "password"}`)}`,
              })),
          ]}
        />
      </label>
      <label className="ob-check">
        <input type="checkbox" checked={form.useSshConfig} onChange={(event) => set({ useSshConfig: event.target.checked })} />
        {t("access.form.useSshConfig")}
      </label>
      <label className="ob-check">
        <input type="checkbox" checked={form.useSsm} onChange={(event) => set({ useSsm: event.target.checked })} />
        {t("access.form.useSsm")}
      </label>
      {form.useSsm && (
        <>
          <div className="ob-form-row">
            <label className="ob-field">
              <span className="ui-label">{t("access.form.ssmInstance")}</span>
              <input className="ui-input" data-size="sm" spellCheck={false} value={form.instanceId} placeholder="i-0123456789abcdef0" onChange={(event) => set({ instanceId: event.target.value })} />
            </label>
            <label className="ob-field">
              <span className="ui-label">{t("access.form.ssmRegion")}</span>
              <input className="ui-input" data-size="sm" spellCheck={false} value={form.region} placeholder="sa-east-1" onChange={(event) => set({ region: event.target.value })} />
            </label>
          </div>
          <div className="ob-form-row">
            <label className="ob-field">
              <span className="ui-label">{t("access.form.ssmProfile")}</span>
              <input className="ui-input" data-size="sm" spellCheck={false} value={form.profile} onChange={(event) => set({ profile: event.target.value })} />
            </label>
            <label className="ob-field">
              <span className="ui-label">{t("access.form.ssmPort")}</span>
              <input className="ui-input" data-size="sm" type="number" min={1} max={65535} value={form.localPort} onChange={(event) => set({ localPort: event.target.value })} />
            </label>
          </div>
          <p className="ob-field-hint">{t("access.form.ssmHint")}</p>
          <div className="ob-detail-actions">
            <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" disabled={busy || !form.profile.trim()} onClick={() => void loginSso()}>
              {t("access.form.sso")}
            </button>
          </div>
          {sso && (
            <p className="ob-field-hint" role="status">
              {sso}
            </p>
          )}
        </>
      )}
      <label className="ob-check">
        <input type="checkbox" checked={form.allow} onChange={(event) => set({ allow: event.target.checked })} />
        {t("access.grant.label")}
      </label>
      <p className="ob-field-hint">{t("access.grant.hint")}</p>
      {error && <ErrorLine message={error} />}
      <div className="ob-form-actions">
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={busy} onClick={onCancel}>
          {t("pages.cancel")}
        </button>
        <button type="submit" className="ui-button ui-button-variant-default ui-button-size-sm" disabled={busy}>
          {t("pages.save")}
        </button>
      </div>
    </form>
  );
}

export function CredentialForm({ credential, onSaved, onCancel }: { credential?: AccessCredential; onSaved: (label: string) => void; onCancel: () => void }) {
  const { t } = useText();
  const [label, setLabel] = React.useState(credential?.label ?? "");
  const [kind, setKind] = React.useState<AccessCredentialKind>(credential?.kind ?? "ssh-key-path");
  const [allow, setAllow] = React.useState(credential?.allowAgentAccess ?? false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // O segredo nunca entra no estado React nem vem do main: lido do campo e apagado na hora.
  const secret = React.useRef<HTMLInputElement>(null);

  const save = async () => {
    const value = secret.current?.value ?? "";
    if (secret.current) secret.current.value = "";
    if (!label.trim()) return setError(t("access.credential.errorLabel"));
    if (!credential && !value) return setError(t("access.credential.errorSecret"));
    setBusy(true);
    setError(null);
    try {
      check(await vault()?.saveCredential?.({ ...(credential ? { id: credential.id } : {}), label: label.trim(), kind, allowAgentAccess: allow, ...(value ? { secret: value } : {}) }), t("access.loadFailed"));
      onSaved(label.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="ob-form"
      aria-label={credential ? t("access.credential.editTitle", { name: credential.label }) : t("access.credential.title")}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="ob-field">
        <span className="ui-label">{t("access.credential.label")}</span>
        <input className="ui-input" data-size="sm" autoFocus maxLength={120} value={label} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <div className="ob-field">
        <span className="ui-label">{t("access.credential.kind")}</span>
        <Select<AccessCredentialKind>
          size="sm"
          aria-label={t("access.credential.kind")}
          value={kind}
          onChange={(value) => {
            setKind(value);
            if (secret.current) secret.current.value = "";
          }}
          options={CREDENTIAL_KINDS.map((value) => ({
            value,
            label: t(`access.credential.kind.${value === "ssh-key-path" ? "sshKeyPath" : value === "api-key" ? "apiKey" : "password"}`),
          }))}
        />
      </div>
      <label className="ob-field">
        <span className="ui-label">{kind === "ssh-key-path" ? t("access.credential.path") : t("access.credential.secret")}</span>
        <input ref={secret} className="ui-input" data-size="sm" type="password" autoComplete="new-password" spellCheck={false} maxLength={65536} defaultValue="" />
        <span className="ob-field-hint">{credential ? t("access.credential.keep") : t("access.credential.writeOnly")}</span>
      </label>
      <p className="ob-field-hint">{kind === "ssh-key-path" ? t("access.credential.pathHint") : t("access.credential.secretHint")}</p>
      <label className="ob-check">
        <input type="checkbox" checked={allow} onChange={(event) => setAllow(event.target.checked)} />
        {t("access.credential.allow")}
      </label>
      {error && <ErrorLine message={error} />}
      <div className="ob-form-actions">
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={busy} onClick={onCancel}>
          {t("pages.cancel")}
        </button>
        <button type="submit" className="ui-button ui-button-variant-default ui-button-size-sm" disabled={busy}>
          {t("pages.save")}
        </button>
      </div>
    </form>
  );
}
