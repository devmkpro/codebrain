/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Acessos (contrato C6) no padrão VaultPanel/IntegrationLayout do
   OpenBot: PageHeader com busca e "Adicionar acesso", SlidingTabs Máquinas,
   Nuvem e Git, uma linha por item com estado e menu "…", painel lateral
   para detalhes e edição. Substitui a seção "SSH e máquinas" da Central, com
   as mesmas funções (hosts, credenciais, túnel SSM, login SSO, importar o
   .bat do SSM). Junta o cofre (`accessVault`, cujos dados nunca são
   tocados sem pedido) e o que já está neste computador (`access.detect`,
   só leitura). */
import React from "react";
import { Cloud, Ellipsis, GitBranch, KeyRound, LockKeyhole, Plus, Server, ShieldCheck } from "lucide-react";
import { ActionMenu, type ActionMenuItem } from "../../components/ui/ob/ActionMenu";
import { ConfirmDialog } from "../../components/ui/ob/ConfirmDialog";
import { SlidingTabs } from "../../components/ui/ob/SlidingTabs";
import { Switch } from "../../components/ui/ob/Switch";
import { notify } from "../../lib/notify";
import { navigate } from "../../lib/router";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { useShellStore } from "../../stores/shell-store";
import { MAX_SSM_LAUNCHER_BYTES, type AccessCredential, type AccessHost, type AccessHostInput } from "../../types/access-vault";
import type { AccessDetection, AccessState, AccessTestResult, DetectedAccess } from "../../types/access";
import {
  CopyButton,
  DetailPanel,
  EmptyState,
  ErrorLine,
  matchesQuery,
  ObPage,
  PageScroll,
  RefreshButton,
  SearchField,
  useResource,
  useText,
} from "../parts";
import { CredentialForm, showSshPane, VaultHostForm } from "./vault-forms";
import { hasServiceLogo, ServiceLogo } from "./ServiceLogo";
import { AccessAudit } from "./AgentAccessPage";

export type AccessTab = "machines" | "cloud" | "git";

export interface AccessRow {
  id: string;
  kind: DetectedAccess["kind"] | "vault";
  name: string;
  detail?: string;
  state: AccessState;
  source: string;
  command?: string;
  install?: string;
  knownHost?: boolean;
  vaultHost?: AccessHost;
  detected?: DetectedAccess;
}

/** Selo da linha: os estados que o usuário precisa distinguir. */
export type AccessBadge = "ready" | "untested" | "disconnected" | "error" | "missing";

export const TAB_OF: Record<AccessRow["kind"], AccessTab> = {
  vault: "machines",
  "ssh-host": "machines",
  "ssh-key": "machines",
  gcloud: "cloud",
  aws: "cloud",
  azure: "cloud",
  kubectl: "cloud",
  docker: "cloud",
  glab: "git",
  gh: "git",
};

const ICON: Record<AccessRow["kind"], React.ReactNode> = {
  vault: <Server aria-hidden="true" />,
  "ssh-host": <Server aria-hidden="true" />,
  "ssh-key": <KeyRound aria-hidden="true" />,
  gcloud: <Cloud aria-hidden="true" />,
  aws: <Cloud aria-hidden="true" />,
  azure: <Cloud aria-hidden="true" />,
  kubectl: <Cloud aria-hidden="true" />,
  docker: <Cloud aria-hidden="true" />,
  glab: <GitBranch aria-hidden="true" />,
  gh: <GitBranch aria-hidden="true" />,
};

const BADGE_TONE: Record<AccessBadge, string> = { ready: "success", untested: "muted", disconnected: "muted", error: "danger", missing: "muted" };
const TESTABLE = new Set(["ssh-host", "aws", "gcloud", "glab", "gh"]);
const app = () => (window as any).codeBrainApp;
const CREDENTIAL_KEY: Record<AccessCredential["kind"], string> = { "ssh-key-path": "sshKeyPath", password: "password", "api-key": "apiKey" };

export function badgeOf(state: AccessState): AccessBadge {
  if (state === "ready") return "ready";
  if (state === "missing") return "missing";
  // Deslogado não é erro: é "Desconectado", neutro, com a ação Entrar.
  if (state === "signed-out" || state === "expired") return "disconnected";
  return "untested";
}

/** Selo depois de um teste: Conectado, Desconectado ou Erro com motivo. */
export function badgeAfterTest(tested: AccessTestResult): AccessBadge {
  if (tested.ok) return "ready";
  if (tested.state === "signed-out" || tested.state === "expired") return "disconnected";
  return "error";
}

/** Nome, linha secundária e dica técnica de um acesso, no idioma ativo. */
export function presentRow(row: AccessRow, t: (key: string, vars?: Record<string, string | number>) => string): { name: string; detail?: string; hint?: string } {
  const meta = row.detected?.meta ?? {};
  if (row.kind === "docker") {
    const context = String(meta.context ?? row.name);
    const name = meta.desktop ? t("access.docker.desktop") : context;
    const detail = context === "default" || context === "desktop-linux"
      ? t(meta.current ? "access.docker.defaultCurrent" : "access.docker.default")
      : t(meta.current ? "access.docker.contextCurrent" : "access.docker.context", { name: context });
    return { name, detail, hint: typeof meta.endpoint === "string" ? meta.endpoint : undefined };
  }
  if (row.kind === "gcloud") {
    if (row.state === "signed-out") return { name: t("access.kind.gcloud"), detail: t("access.gcloud.signedOut") };
    const parts = [meta.active ? t("access.gcloud.active") : null, typeof meta.project === "string" ? t("access.gcloud.project", { name: meta.project }) : null].filter(Boolean);
    return { name: row.name, detail: parts.join(" · ") || undefined };
  }
  if (row.kind === "aws") return { name: row.name, detail: row.detail === "SSO" ? t("access.aws.sso") : t("access.aws.keys") };
  if ((row.kind === "glab" || row.kind === "gh") && row.state === "missing") return { name: row.name, detail: t("access.missing.detail") };
  if ((row.kind === "glab" || row.kind === "gh") && row.state === "signed-out") return { name: row.name, detail: t("access.git.signedOut", { host: row.detail?.split(" · ")[0] ?? "" }) };
  return { name: row.name, detail: row.detail };
}

/** Comando de login de um acesso desconectado (abre num terminal, sem Enter). */
export function loginCommand(row: Pick<AccessRow, "kind" | "command" | "name">): string | null {
  if (row.kind === "glab") return "glab auth login";
  if (row.kind === "gh") return "gh auth login";
  if (row.kind === "gcloud") return "gcloud auth login";
  if (row.kind === "aws") return row.command?.startsWith("aws sso login") ? row.command : `aws configure --profile ${row.name}`;
  return null;
}

function hostTarget(host: Pick<AccessHost, "username" | "hostname" | "port">): string {
  return `${host.username}@${host.hostname}${host.port && host.port !== 22 ? `:${host.port}` : ""}`;
}

/** Hosts do cofre primeiro; um host do ~/.ssh/config já salvo no cofre não se repete. */
export function accessRows(detection: AccessDetection | null, hosts: AccessHost[]): AccessRow[] {
  const vaultRows: AccessRow[] = hosts.map((host) => ({
    id: `vault:${host.id}`,
    kind: "vault",
    name: host.label,
    detail: `${hostTarget(host)}${host.ssmTunnel ? " · SSM" : ""}`,
    state: "unknown",
    source: "vault",
    command: host.useSshConfig ? `ssh ${host.hostname}` : `ssh ${host.username}@${host.hostname}${host.port && host.port !== 22 ? ` -p ${host.port}` : ""}`,
    vaultHost: host,
  }));
  const saved = new Set(hosts.filter((host) => host.useSshConfig).map((host) => host.hostname.toLowerCase()));
  const detected: AccessRow[] = (detection?.items ?? [])
    .filter((item) => !(item.kind === "ssh-host" && saved.has(item.name.toLowerCase())))
    .map((item) => ({ ...item, detected: item }));
  return [...vaultRows, ...detected];
}

/** Entrada de saveHost que recria o host como estava (para o desfazer e o conceder). */
export function hostInput(host: AccessHost, patch: Partial<AccessHostInput> = {}): AccessHostInput {
  return {
    label: host.label,
    hostname: host.hostname,
    port: host.port,
    username: host.username,
    credentialId: host.credentialId,
    useSshConfig: host.useSshConfig,
    ssmTunnel: host.ssmTunnel ?? null,
    allowAgentAccess: host.allowAgentAccess,
    ...patch,
  };
}

function AccessDetail({
  row,
  badge,
  tested,
  testing,
  credentialLabel,
  onTest,
  onTerminal,
  onLogin,
  onSave,
  onGrant,
  onEdit,
}: {
  row: AccessRow;
  badge: AccessBadge;
  tested?: AccessTestResult;
  testing: boolean;
  credentialLabel?: string;
  onTest: (connect: boolean) => void;
  onTerminal: () => void;
  onLogin: (hostname: string) => void;
  onSave: () => void;
  onGrant: (allow: boolean) => void;
  onEdit: () => void;
}) {
  const { t } = useText();
  const [hostname, setHostname] = React.useState(row.detail?.split(" ? ")[0] || (row.kind === "gh" ? "github.com" : "gitlab.com"));
  const gitLogin = (row.kind === "gh" || row.kind === "glab") && row.state !== "missing";
  const validHost = /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?(?::[0-9]{1,5})?$/.test(hostname);
  const canTest = (Boolean(row.detected) && TESTABLE.has(row.kind) && row.state !== "missing") || Boolean(row.vaultHost);
  const shown = presentRow(row, t);
  const login = badge === "disconnected" ? loginCommand(row) : null;
  const message = !tested
    ? null
    : tested.hostKey === "unknown"
      ? { tone: "warning", text: t("access.test.hostUnknown") }
      : tested.hostKey === "changed"
        ? { tone: "danger", text: t("access.test.hostChanged") }
        : tested.state === "expired"
          ? { tone: "warning", text: t("access.test.expired", { command: row.command ?? "" }) }
          : tested.ok
            ? { tone: "success", text: t("access.test.ok", { summary: tested.summary ?? "" }) }
            : { tone: "danger", text: t("access.test.failed", { summary: tested.summary ?? tested.error ?? "" }) };
  const host = row.vaultHost;
  return (
    <div className="ob-detail">
      <p className="ob-detail-meta">
        <span className="ob-tone" data-tone={BADGE_TONE[badge]}>
          {t(`access.badge.${badge}`)}
        </span>{" "}
        · {t(`access.kind.${row.kind}`)} · {row.source === "vault" ? t("access.source.vault") : t("access.source.detected")}
      </p>
      {shown.detail && <p className="ob-detail-text">{shown.detail}</p>}
      {shown.hint && <p className="ob-detail-meta">{shown.hint}</p>}
      {gitLogin && (
        <section className="ob-detail-section">
          <label className="ob-detail-label" htmlFor="git-login-host">{t("access.git.host")}</label>
          <input id="git-login-host" value={hostname} onChange={(event) => setHostname(event.target.value)} />
          <div className="ob-detail-actions">
            <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" disabled={!validHost} onClick={() => onLogin(hostname)}>{t("access.git.connect")}</button>
          </div>
          <p className="ob-detail-meta">{t("access.git.loginHint")}</p>
        </section>
      )}
      {login && !gitLogin && (
        <section className="ob-detail-section">
          <p className="ob-notice">{t("access.login.hint", { command: login })}</p>
          <div className="ob-detail-actions">
            <CopyButton text={login} />
          </div>
        </section>
      )}
      {host && (
        <p className="ob-detail-meta">
          {[
            host.ssmTunnel ? t("access.form.ssm", { instance: host.ssmTunnel.instanceId, region: host.ssmTunnel.region, profile: host.ssmTunnel.profile }) : null,
            host.useSshConfig ? t("access.detail.alias") : null,
            credentialLabel ? t("access.detail.credential", { name: credentialLabel }) : t("access.detail.agentAuth"),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {row.kind === "ssh-host" && (
        <p className="ob-detail-meta">
          <span className="ob-tone" data-tone={row.knownHost ? "success" : "warning"}>
            {t(row.knownHost ? "access.knownHost" : "access.unknownHost")}
          </span>
        </p>
      )}
      {row.command && !login && (
        <section className="ob-detail-section">
          <p className="ob-detail-label">{t("access.action.copy")}</p>
          <code className="ob-chip">{row.command}</code>
        </section>
      )}
      <div className="ob-detail-actions">
        {canTest && (
          <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" disabled={testing} onClick={() => onTest(false)}>
            {testing ? t("access.testing") : t(row.vaultHost ? "access.action.connect" : "access.action.test")}
          </button>
        )}
        {canTest && row.kind === "ssh-host" && (
          <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" disabled={testing} onClick={() => onTest(true)}>
            {t("access.action.connect")}
          </button>
        )}
        {host && (
          <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" onClick={onTerminal}>
            {t("access.action.terminal")}
          </button>
        )}
        {host && (
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={onEdit}>
            {t("access.action.edit")}
          </button>
        )}
        {row.command && row.command !== login && <CopyButton text={row.command} />}
        {row.kind === "ssh-host" && (
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={onSave}>
            {t("access.action.save")}
          </button>
        )}
      </div>
      {message && (
        <p className="ob-notice" role="status">
          <span className="ob-tone" data-tone={message.tone}>
            {message.text}
          </span>
        </p>
      )}
      {host && (
        <section className="ob-detail-section">
          <div className="agent-settings-switch-row">
            <span className="settings-link-label">{t("access.grant.label")}</span>
            <Switch aria-label={t("access.grant.label")} size="sm" checked={host.allowAgentAccess} onCheckedChange={(checked: boolean) => onGrant(checked)} />
          </div>
          <p className="ob-detail-meta">{t("access.grant.hint")}</p>
        </section>
      )}
      {host && <AccessAudit hostId={host.id} />}
      {row.install && (
        <section className="ob-detail-section">
          <p className="ob-notice">{t("access.install.confirm", { command: row.install })}</p>
          <div className="ob-detail-actions">
            <CopyButton text={row.install} />
          </div>
        </section>
      )}
    </div>
  );
}

function LearnMore({ backend }: { backend: string | null }) {
  const { t } = useText();
  return (
    <div className="ob-detail">
      {(["vault", "detect", "agents", "hostKey", "keys"] as const).map((key) => (
        <section key={key} className="ob-detail-section">
          <p className="ob-detail-label">{t(`access.learn.${key}Title`)}</p>
          <p className="ob-detail-text">{t(`access.learn.${key}`, { backend: backend ?? "—" })}</p>
        </section>
      ))}
    </div>
  );
}

/* ── Página ──────────────────────────────────────────────────────────── */

type Panel =
  | { kind: "detail"; id: string }
  | { kind: "new" }
  | { kind: "edit"; id: string }
  | { kind: "credential"; id: string | null }
  | { kind: "learn" }
  | null;

type Undo = { host: AccessHost; hiddenAliasId?: string } | null;
type Pending = { kind: "host"; row: AccessRow } | { kind: "credential"; credential: AccessCredential } | null;

function sshVisibilityId(row: AccessRow): string {
  return row.kind === "ssh-host" ? row.id.toLowerCase() : row.id;
}

export function AccessPage({ initialTab = "machines", gitSettings = false }: { initialTab?: AccessTab; gitSettings?: boolean }) {
  const text = useText();
  const { t } = text;
  const [tab, setTab] = React.useState<AccessTab>(initialTab);
  const [query, setQuery] = React.useState("");
  const [panel, setPanel] = React.useState<Panel>(null);
  const [fresh, setFresh] = React.useState(0);
  const [tests, setTests] = React.useState<Record<string, AccessTestResult>>({});
  const [testing, setTesting] = React.useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<Pending>(null);
  const [undo, setUndo] = React.useState<Undo>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [showHidden, setShowHidden] = React.useState(false);
  const hiddenSshAccessIds = useShellStore((state) => state.hiddenSshAccessIds);
  const setSshAccessHidden = useShellStore((state) => state.setSshAccessHidden);
  const launcher = React.useRef<HTMLInputElement>(null);

  const detection = useResource<AccessDetection | null>(
    async () => {
      const result = await app()?.access?.detect?.({ fresh: fresh > 0 });
      if (result && result.ok === false) throw new Error(result.error);
      return result?.detection ?? null;
    },
    [fresh],
    null,
  );
  const vault = useResource<{ hosts: AccessHost[]; credentials: AccessCredential[]; locked: string | null; backend: string | null }>(
    async () => {
      const status = await app()?.accessVault?.status?.();
      if (status?.ok && status.status && !status.status.available) return { hosts: [], credentials: [], locked: status.status.reason ?? "", backend: null };
      const list = await app()?.accessVault?.list?.();
      if (list && list.ok === false) throw new Error(list.error);
      return { hosts: (list?.hosts ?? []) as AccessHost[], credentials: (list?.credentials ?? []) as AccessCredential[], locked: null, backend: status?.status?.backend ?? null };
    },
    [fresh],
    { hosts: [], credentials: [], locked: null, backend: null },
  );

  // Hosts que um agente registra aparecem ao voltar para a janela.
  React.useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void vault.reload();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [vault.reload]);

  React.useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const reload = () => setFresh((value) => value + 1);
  const all = accessRows(detection.data, vault.data.hosts);
  const hiddenIds = new Set(hiddenSshAccessIds);
  const isHidden = (row: AccessRow) => hiddenIds.has(sshVisibilityId(row));
  const visible = all.filter((row) => !isHidden(row));
  const hiddenCount = all.length - visible.length;
  const credentials = vault.data.credentials;
  const badge = (row: AccessRow): AccessBadge => (tests[row.id] ? badgeAfterTest(tests[row.id]!) : badgeOf(row.state));
  // Credenciais não são máquinas: a contagem da aba é só de máquinas e contas.
  const counts = { machines: 0, cloud: 0, git: 0 } as Record<AccessTab, number>;
  for (const row of visible) counts[TAB_OF[row.kind]] += 1;
  const rows = (showHidden ? all : visible).filter((row) => TAB_OF[row.kind] === tab && matchesQuery(query, row.name, row.detail, row.source, t(`access.kind.${row.kind}`)));
  const shownCredentials = tab === "machines" ? credentials.filter((credential) => matchesQuery(query, credential.label)) : [];
  const loading = detection.loading || vault.loading;
  const current = panel && (panel.kind === "detail" || panel.kind === "edit") ? all.find((row) => row.id === panel.id) ?? null : null;
  const currentCredential = panel?.kind === "credential" && panel.id ? credentials.find((credential) => credential.id === panel.id) : undefined;

  const test = async (row: AccessRow, connect: boolean) => {
    setTesting(row.id);
    const outcome = (await app()?.access?.test?.({ id: row.id, connect })) as AccessTestResult | undefined;
    setTesting(null);
    if (outcome) setTests((value) => ({ ...value, [row.id]: outcome }));
  };

  const loginGit = async (row: AccessRow, hostname: string) => {
    try {
      const nav = useNavStore.getState() as any;
      const cwd = nav.tabs[nav.activeTabIndex]?.workspacePath || (await app()?.workspaces?.recent?.())?.[0];
      if (!cwd) throw new Error(t("access.git.workspaceRequired"));
      const result = await app()?.pty?.spawn?.({ agent: "shell", cwd });
      if (!result?.ok || !result.paneId) throw new Error(result?.error || t("access.git.openFailed"));
      usePanesStore.getState().addPane({ id: result.paneId, agent: "shell", cwd, workspacePath: cwd, externallySpawned: true });
      nav.openWorkspace(cwd);
      navigate("/workspace", { query: { path: cwd } });
      const written = await app()?.pty?.write?.(result.paneId, `${row.kind} auth login --hostname ${hostname}\r`);
      if (!written?.ok) throw new Error(written?.error || t("access.git.openFailed"));
    } catch (cause) {
      notify(t("access.git.openFailed"), cause instanceof Error ? cause.message : undefined, "error");
    }
  };

  const terminal = async (row: AccessRow) => {
    if (!row.vaultHost) return;
    try {
      const outcome = await app()?.accessVault?.openSsh?.({ hostId: row.vaultHost.id });
      if (!outcome?.ok || !outcome.paneId) throw new Error(outcome?.error ?? t("access.loadFailed"));
      await showSshPane(outcome.paneId, t("access.ssh.notShown"));
      notify(t(outcome.interactive ? "access.ssh.password" : "access.ssh.opened"), undefined, "info");
    } catch (cause) {
      notify(t("access.ssh.failed"), cause instanceof Error ? cause.message : undefined, "error");
    }
  };

  const saveDetected = async (row: AccessRow) => {
    const user = /^([^@\s]+)@/.exec(row.detail ?? "")?.[1] ?? "";
    const outcome = await app()?.accessVault?.saveHost?.({ label: row.name, hostname: row.name, username: user || "root", useSshConfig: true });
    if (!outcome?.ok) return notify(t("access.loadFailed"), outcome?.error, "error");
    notify(t("access.saved", { name: row.name }), undefined, "success");
    setPanel(null);
    reload();
  };

  const grant = async (row: AccessRow, allow: boolean) => {
    const host = row.vaultHost;
    if (!host) return;
    const outcome = await app()?.accessVault?.saveHost?.({ id: host.id, ...hostInput(host, { allowAgentAccess: allow }) });
    if (!outcome?.ok) return notify(t("access.loadFailed"), outcome?.error, "error");
    notify(t(allow ? "access.grant.on" : "access.grant.off", { name: host.label }), undefined, "info");
    reload();
  };

  const confirmRemove = async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    if (target.kind === "host") {
      const host = target.row.vaultHost;
      if (!host) return;
      const outcome = await app()?.accessVault?.deleteHost?.({ id: host.id, confirmed: true });
      if (!outcome?.ok) return notify(t("access.loadFailed"), outcome?.error, "error");
      const aliasId = host.useSshConfig ? `ssh-host:${host.hostname.toLowerCase()}` : undefined;
      const hiddenAliasId = aliasId && !useShellStore.getState().hiddenSshAccessIds.includes(aliasId) ? aliasId : undefined;
      if (hiddenAliasId) setSshAccessHidden(hiddenAliasId, true);
      setUndo({ host, hiddenAliasId });
    } else {
      const outcome = await app()?.accessVault?.deleteCredential?.({ id: target.credential.id, confirmed: true });
      if (!outcome?.ok) return notify(t("access.loadFailed"), outcome?.error, "error");
      notify(t("access.credential.deleted", { name: target.credential.label }), undefined, "info");
    }
    setPanel(null);
    reload();
  };

  const restore = async () => {
    const target = undo;
    setUndo(null);
    if (!target) return;
    const outcome = await app()?.accessVault?.saveHost?.(hostInput(target.host));
    if (!outcome?.ok) return notify(t("access.loadFailed"), outcome?.error, "error");
    if (target.hiddenAliasId) setSshAccessHidden(target.hiddenAliasId, false);
    reload();
  };

  const importLauncher = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_SSM_LAUNCHER_BYTES) return notify(t("access.ssm.tooBig"), undefined, "error");
    const outcome = await app()?.accessVault?.importSsmLauncher?.({ contents: await file.text() });
    if (!outcome?.ok) return notify(t("access.loadFailed"), outcome?.error, "error");
    setNotice(outcome.imported ? t("access.ssm.imported", { count: outcome.imported, skipped: outcome.skipped ?? 0 }) : t("access.ssm.none"));
    reload();
  };

  const menuFor = (row: AccessRow): ActionMenuItem[] => {
    if (isHidden(row)) {
      return [{ id: "restore", label: t("access.hidden.restore"), onSelect: () => {
        setSshAccessHidden(sshVisibilityId(row), false);
        if (hiddenCount === 1) setShowHidden(false);
      } }];
    }
    const items: ActionMenuItem[] = [];
    if (row.vaultHost) items.push({ id: "terminal", label: t("access.action.terminal"), onSelect: () => void terminal(row) });
    if (row.vaultHost) items.push({ id: "test", label: t("access.action.connect"), onSelect: () => void test(row, true) });
    if (row.detected && TESTABLE.has(row.kind) && row.state !== "missing") items.push({ id: "test", label: t("access.action.test"), onSelect: () => void test(row, false) });
    if (row.vaultHost) items.push({ id: "edit", label: t("access.action.edit"), onSelect: () => setPanel({ kind: "edit", id: row.id }) });
    if (row.kind === "ssh-host") items.push({ id: "save", label: t("access.action.save"), onSelect: () => void saveDetected(row) });
    if (row.vaultHost) items.push({ id: "grant", label: t("access.grant.label"), checked: row.vaultHost.allowAgentAccess || undefined, onSelect: () => void grant(row, !row.vaultHost!.allowAgentAccess) });
    if (row.command) items.push({ id: "copy", label: t("access.action.copy"), onSelect: () => void navigator.clipboard?.writeText(row.command!).catch(() => {}) });
    if (row.vaultHost) items.push({ id: "delete", label: t("pages.delete"), danger: true, onSelect: () => setPendingDelete({ kind: "host", row }) });
    if (row.kind === "ssh-host" || row.kind === "ssh-key") {
      items.push({ id: "hide", label: t("access.hidden.remove"), onSelect: () => {
        setSshAccessHidden(sshVisibilityId(row), true);
        setPanel((current) => current?.kind === "detail" && current.id === row.id ? null : current);
      } });
    }
    return items;
  };

  const addItems: ActionMenuItem[] = [
    { id: "host", label: t("access.addHost"), icon: <Server aria-hidden="true" />, onSelect: () => setPanel({ kind: "new" }) },
    { id: "credential", label: t("access.addCredential"), icon: <LockKeyhole aria-hidden="true" />, onSelect: () => setPanel({ kind: "credential", id: null }) },
    { id: "ssm", label: t("access.ssm.import"), icon: <Cloud aria-hidden="true" />, onSelect: () => launcher.current?.click() },
  ];

  const empty = !loading && !detection.error && all.length === 0 && credentials.length === 0;
  const pendingName = pendingDelete ? (pendingDelete.kind === "host" ? pendingDelete.row.name : pendingDelete.credential.label) : "";

  return (
    <ObPage
      title={gitSettings ? t("access.tab.git", { count: counts.git }) : t("access.title")}
      headingId="access-page-title"
      actions={
        <>
          {!gitSettings && <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={() => setPanel({ kind: "learn" })}>
            {t("access.learn.open")}
          </button>}
          <RefreshButton onClick={reload} busy={loading} />
          <input ref={launcher} type="file" accept=".bat,.cmd" aria-label={t("access.ssm.import")} hidden onChange={(event) => void importLauncher(event)} />
          {!gitSettings && <ActionMenu
            label={t("access.add")}
            align="end"
            items={addItems}
            trigger={
              <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm">
                <Plus aria-hidden="true" />
                {t("access.add")}
              </button>
            }
          />}
        </>
      }
    >
      <div className="ob-tabbed">
        <div className="ob-page-body">
          <PageScroll>
        <div className="ob-access-bar">
          {!gitSettings && <SlidingTabs
            label={t("access.tabs.label")}
            value={tab}
            onChange={(value) => {
              setTab(value as AccessTab);
              setPanel((current) => (current?.kind === "detail" || current?.kind === "edit" ? null : current));
            }}
            items={(["machines", "cloud"] as AccessTab[]).map((value) => ({ value, label: t(`access.tab.${value}`, { count: counts[value] }) }))}
          />}
          <SearchField label={t("access.search")} value={query} onChange={setQuery} />
          {tab === "machines" && hiddenCount > 0 && (
            <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" aria-pressed={showHidden} onClick={() => setShowHidden((value) => !value)}>
              {t("access.hidden.show", { count: hiddenCount })}
            </button>
          )}
        </div>
            {vault.data.locked !== null && <p className="ob-notice">{t("access.vault.locked", { reason: vault.data.locked })}</p>}
            {notice && (
              <p className="ob-notice" role="status">
                {notice}
              </p>
            )}
            {undo && (
              <p className="ob-notice ob-undo" role="status">
                <span>{t("access.deleted", { name: undo.host.label })}</span>
                <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-xs" onClick={() => void restore()}>
                  {t("access.undo")}
                </button>
              </p>
            )}
            {(detection.error || vault.error) && <ErrorLine message={t("access.loadFailed")} onRetry={reload} />}
            {loading && all.length === 0 && <EmptyState activity="search" icon={<ShieldCheck />} title={t("pages.loading")} />}
            {empty ? (
              <EmptyState
                icon={<ShieldCheck />}
                title={t("access.empty.title")}
                body={t("access.empty.body")}
                actions={
                  <button type="button" className="ui-button ui-button-variant-default ui-button-size-sm" onClick={() => setPanel({ kind: "new" })}>
                    {t("access.addHost")}
                  </button>
                }
              />
            ) : (
              <>
                {rows.length > 0 && (
                  <ul className="ob-rows">
                    {rows.map((row) => {
                      const state = badge(row);
                      const hidden = isHidden(row);
                      const stateLabel = t(hidden ? "access.hidden.badge" : `access.badge.${state}`);
                      const menu = menuFor(row);
                      return (
                        <li key={row.id} className="ob-row-with-menu">
                          <button
                            type="button"
                            className="ui-button ui-button-variant-ghost ob-row"
                            aria-pressed={panel?.kind === "detail" && panel.id === row.id}
                            aria-label={t("access.row", { name: presentRow(row, t).name, kind: t(`access.kind.${row.kind}`), state: stateLabel })}
                            onClick={() => setPanel({ kind: "detail", id: row.id })}
                          >
                            <span className="ob-row-icon">{hasServiceLogo(row.kind) ? <ServiceLogo kind={row.kind} className="ob-service-logo" /> : ICON[row.kind]}</span>
                            <span className="ob-row-copy">
                              <span className="ob-row-title">{presentRow(row, t).name}</span>
                              <span className="ob-row-meta" title={presentRow(row, t).hint}>
                                {state === "error" && tests[row.id]?.summary ? tests[row.id]!.summary : presentRow(row, t).detail ?? t(`access.kind.${row.kind}`)}
                              </span>
                            </span>
                            <span className="ob-row-trailing">
                              <span className="ob-tone" data-tone={hidden ? "muted" : BADGE_TONE[state]}>
                                {!hidden && testing === row.id ? t("access.testing") : stateLabel}
                              </span>
                            </span>
                          </button>
                          {menu.length > 0 && (
                            <ActionMenu
                              label={t("access.menu", { name: row.name })}
                              align="end"
                              items={menu}
                              trigger={
                                <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm ob-row-menu" aria-label={t("access.menu", { name: row.name })}>
                                  <Ellipsis aria-hidden="true" />
                                </button>
                              }
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {shownCredentials.length > 0 && (
                  <section className="ob-group" aria-labelledby="access-credentials">
                    <h2 id="access-credentials" className="ob-group-title">
                      {t("access.credential.group")}
                      <span className="ob-group-count">{text.formatNumber(shownCredentials.length)}</span>
                    </h2>
                    <ul className="ob-rows">
                      {shownCredentials.map((credential) => (
                        <li key={credential.id} className="ob-row-with-menu">
                          <button
                            type="button"
                            className="ui-button ui-button-variant-ghost ob-row"
                            aria-label={t("access.credential.row", { name: credential.label, kind: t(`access.credential.kind.${CREDENTIAL_KEY[credential.kind]}`) })}
                            onClick={() => setPanel({ kind: "credential", id: credential.id })}
                          >
                            <span className="ob-row-icon">
                              <LockKeyhole aria-hidden="true" />
                            </span>
                            <span className="ob-row-copy">
                              <span className="ob-row-title">{credential.label}</span>
                              <span className="ob-row-meta">{t(`access.credential.kind.${CREDENTIAL_KEY[credential.kind]}`)}</span>
                            </span>
                            <span className="ob-row-trailing">{credential.allowAgentAccess ? t("access.credential.forAgents") : null}</span>
                          </button>
                          <ActionMenu
                            label={t("access.menu", { name: credential.label })}
                            align="end"
                            items={[
                              { id: "edit", label: t("access.action.edit"), onSelect: () => setPanel({ kind: "credential", id: credential.id }) },
                              { id: "delete", label: t("pages.delete"), danger: true, onSelect: () => setPendingDelete({ kind: "credential", credential }) },
                            ]}
                            trigger={
                              <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm ob-row-menu" aria-label={t("access.menu", { name: credential.label })}>
                                <Ellipsis aria-hidden="true" />
                              </button>
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {!loading && !query && rows.length === 0 && shownCredentials.length === 0 && <EmptyState activity="search" icon={<ShieldCheck />} title={t(`access.tabEmpty.${tab}`)} body={t(`access.tabEmpty.${tab}.body`)} />}
                {!loading && query && rows.length === 0 && shownCredentials.length === 0 && (
                  <div className="ob-empty" role="status">
                    <p className="ob-empty-body">{t("pages.noMatch")}</p>
                    <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => setQuery("")}>
                        {t("pages.clearSearch")}
                      </button>
                  </div>
                )}
              </>
            )}
          </PageScroll>
          {panel?.kind === "detail" && current && (
            <DetailPanel title={presentRow(current, t).name} onClose={() => setPanel(null)}>
              <AccessDetail
                key={current.id}
                row={current}
                badge={badge(current)}
                tested={tests[current.id]}
                testing={testing === current.id}
                credentialLabel={current.vaultHost?.credentialId ? credentials.find((credential) => credential.id === current.vaultHost!.credentialId)?.label : undefined}
                onTest={(connect) => void test(current, connect)}
                onTerminal={() => void terminal(current)}
                onLogin={(hostname) => void loginGit(current, hostname)}
                onSave={() => void saveDetected(current)}
                onGrant={(allow) => void grant(current, allow)}
                onEdit={() => setPanel({ kind: "edit", id: current.id })}
              />
            </DetailPanel>
          )}
          {panel?.kind === "edit" && current?.vaultHost && (
            <DetailPanel title={t("access.form.editTitle", { name: current.name })} onClose={() => setPanel(null)}>
              <VaultHostForm
                key={current.id}
                host={current.vaultHost}
                credentials={credentials}
                onCancel={() => setPanel(null)}
                onSaved={(name) => {
                  notify(t("access.saved", { name }), undefined, "success");
                  setPanel(null);
                  reload();
                }}
              />
            </DetailPanel>
          )}
          {panel?.kind === "new" && (
            <DetailPanel title={t("access.form.title")} onClose={() => setPanel(null)}>
              <VaultHostForm
                credentials={credentials}
                onCancel={() => setPanel(null)}
                onSaved={(name) => {
                  notify(t("access.saved", { name }), undefined, "success");
                  setPanel(null);
                  reload();
                }}
              />
            </DetailPanel>
          )}
          {panel?.kind === "credential" && (
            <DetailPanel title={currentCredential ? t("access.credential.editTitle", { name: currentCredential.label }) : t("access.credential.title")} onClose={() => setPanel(null)}>
              <CredentialForm
                key={currentCredential?.id ?? "new"}
                credential={currentCredential}
                onCancel={() => setPanel(null)}
                onSaved={(name) => {
                  notify(t("access.saved", { name }), undefined, "success");
                  setPanel(null);
                  reload();
                }}
              />
            </DetailPanel>
          )}
          {panel?.kind === "learn" && (
            <DetailPanel title={t("access.learn.title")} onClose={() => setPanel(null)}>
              <LearnMore backend={vault.data.backend} />
            </DetailPanel>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={pendingDelete !== null}
        tone="destructive"
        title={t("access.delete.title", { name: pendingName })}
        description={t(pendingDelete?.kind === "credential" ? "access.credential.deleteBody" : "access.delete.body")}
        confirmLabel={t("pages.delete")}
        cancelLabel={t("pages.cancel")}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => confirmRemove()}
      />
    </ObPage>
  );
}
