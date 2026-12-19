import { DensityPicker } from '../../components/shell/DensityPicker';
import { AccessPage } from "../../pages/access/AccessPage";
import { CustomAcpSettings } from "../../components/settings/CustomAcpSettings";
import { McpSettings } from "../../components/settings/McpSettings";
import { LocalImportSettings } from "../../components/settings/LocalImports";
import { useCustomAcpAgents } from "../../components/agents/use-custom-acp";
import React, { useState, useEffect } from 'react';
import {
  Terminal, Zap, ChevronDown, ChevronRight,
  AlertTriangle, CheckCircle2, Info, Save,
  Download, Trash2, RefreshCw,
  Type, Monitor, Plus, X, Variable, Gamepad2, Bell,
  Cpu, Link, Copy, Check, ExternalLink,
  Globe, Lock, FolderGit2,
  Store, SlidersHorizontal, Import, Cable,
} from 'lucide-react';
import { LanguageSelect, useT } from '../../i18n';
import {
  useTerminalSettings,
  FONT_OPTIONS,
  SCROLLBACK_OPTIONS,
  DEFAULT_SIZE,
  MIN_SIZE,
  MAX_SIZE,
} from '../../stores/terminal-settings-store';
import { useProvidersStore } from '../../stores/providers-store';
import { OpenAgentsOnStartSetting } from '../../components/settings/OpenAgentsOnStartSetting';
import { CommandApprovalSetting } from '../../components/settings/CommandApprovalSetting';
import { AgentSystemAccessSetting } from '../../components/settings/AgentSystemAccessSetting';
import { MarketplaceSection, type MarketplaceSummary } from '../../components/settings/MarketplaceSection';
import { HOST_LABELS } from '../../lib/resolve-spawn-target';
import { Select, Switch } from '../../components/ui/ob';
import { Eye, EyeOff } from 'lucide-react';
import { DetectedClis } from '../../components/settings/DetectedClis';
import { ProviderLogo } from '../../components/cli-login/ProviderLogo';
import { ProviderModelPicker, type PickerProvider } from '../../components/providers/ProviderModelPicker';
import { useInstallWithAdmin } from '../../components/settings/useInstallWithAdmin';
import { PreferredCliSelect, PREFERRED_PROVIDER_KEY, savePreferred } from '../../components/settings/PreferredCliSelect';
import { CustomProviderDialog } from '../../components/providers/CustomProviderDialog';
import '../../views/layout/area-c.css';
import { getLocation, navigate } from '../../lib/router';

type Section = 'git' | 'general' | 'terminal' | 'shell' | 'providers' | 'preferredAgent' | 'spawn' | 'envvars' | 'skill' | 'marketplace' | 'notifications' | 'discord' | 'localImports' | 'mcp';

// ─── Stepper ──────────────────────────────────────────────────────────────────
function Stepper({ value, onIncrease, onDecrease, onReset, unit = '' }: {
  value: number | string; onIncrease?: () => void; onDecrease?: () => void; onReset?: () => void; unit?: string;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-1">
      {onDecrease && <button type="button" onClick={onDecrease} aria-label={t('settings.stepper.decrease')} className="ui-button ui-button-variant-outline ui-button-size-icon-sm">−</button>}
      <span className="text-sm text-cb-fg-0 w-12 text-center tabular-nums">{value}{unit}</span>
      {onIncrease && <button type="button" onClick={onIncrease} aria-label={t('settings.stepper.increase')} className="ui-button ui-button-variant-outline ui-button-size-icon-sm">+</button>}
      {onReset && <button type="button" onClick={onReset} className="ui-button ui-button-variant-ghost ui-button-size-xs">{t('settings.stepper.reset')}</button>}
    </div>
  );
}

// ─── Seção: uma aba do SettingsModal do OpenBot ─────────────────────────────
function SectionCard({ id, title, badge, children, active, lead }: {
  id: Section; icon?: React.ReactNode; title: string; badge?: string; lead?: React.ReactNode;
  children: React.ReactNode; active: boolean; onToggle?: (s: Section) => void;
}) {
  if (!active) return null;
  return (
    <div id={`settings-${id}`} role="tabpanel" aria-labelledby={`settings-tab-${id}`} className="settings-modal-tab-panel" data-selected="" data-tab={id}>
      {lead}
      <section className="ui-settings-section" aria-label={title}>
        <div className="ui-item-group settings-modal-card" data-surface="default">{children}</div>
      </section>
    </div>
  );
}

/** Interruptor do OpenBot com a mesma API do Toggle antigo. */
function Toggle({ enabled, onChange, ...props }: { enabled: boolean; onChange: (value: boolean) => void; 'aria-label'?: string; disabled?: boolean }) {
  return <Switch checked={enabled} onCheckedChange={onChange} {...props} />;
}

/** Linha `.ui-item.settings-modal-row`; o interruptor recebe o texto da linha como rótulo. */
function Row({ label, description, children, wrap }: { label: string; description?: string; children: React.ReactNode; wrap?: boolean }) {
  const control = React.isValidElement(children) && children.type === Toggle
    ? React.cloneElement(children as React.ReactElement<{ 'aria-label'?: string }>, { 'aria-label': label })
    : children;
  return (
    <div className={wrap ? "ui-item settings-modal-row cb-row-wrap" : "ui-item settings-modal-row"} data-size="default">
      <div className="ui-item-content">
        <strong className="ui-item-title">{label}</strong>
        {description && <span className="ui-item-description">{description}</span>}
      </div>
      <div className="ui-item-actions">{control}</div>
    </div>
  );
}

/** As linhas do cartão já são separadas pelo CSS do OpenBot. */
function Divider() {
  return null;
}

function RangeLimits({ min, max }: { min: string; max: string }) {
  return <div className="flex justify-between text-xs text-cb-fg-2 -mt-3"><span>{min}</span><span>{max}</span></div>;
}

function StatusValue({ state, children }: { state: 'ok' | 'off' | 'unknown'; children: React.ReactNode }) {
  return <span className={state === 'ok' ? 'text-cb-success' : 'text-cb-fg-2'}>{children}</span>;
}

const PROVIDER_KIND_LABELS: Record<string, string> = {
  oauth: 'Conta', codex: 'Conta', cli: 'CLI', apikey: 'Chave de API', 'api-key': 'Chave de API',
  'openai-compat': 'Compatível com OpenAI', 'anthropic-compat': 'Compatível com Anthropic', 'gemini-compat': 'Compatível com Gemini', local: 'Local', ollama: 'Local',
};

const NAV_GROUPS: { label: string; items: { id: Section; icon: React.ReactNode; label: string }[] }[] = [
  { label: 'settings.group.general', items: [
    { id: 'general', icon: <SlidersHorizontal aria-hidden="true" />, label: 'settings.tab.general' },
    { id: 'notifications', icon: <Bell aria-hidden="true" />, label: 'settings.tab.notifications' },
  ] },
  { label: 'settings.group.agents', items: [
    { id: 'providers', icon: <Zap aria-hidden="true" />, label: 'settings.tab.providers' },
    { id: 'localImports', icon: <Import aria-hidden="true" />, label: 'imports.title' },
    { id: 'preferredAgent', icon: <Cpu aria-hidden="true" />, label: 'settings.tab.preferredAgent' },
    { id: 'spawn', icon: <Monitor aria-hidden="true" />, label: 'settings.tab.spawn' },
    { id: 'envvars', icon: <Variable aria-hidden="true" />, label: 'settings.tab.envvars' },
  ] },
  { label: 'settings.group.terminal', items: [
    { id: 'terminal', icon: <Type aria-hidden="true" />, label: 'settings.tab.terminal' },
    { id: 'shell', icon: <Terminal aria-hidden="true" />, label: 'settings.tab.shell' },
  ] },
  { label: 'settings.group.skills', items: [
    { id: 'skill', icon: <Download aria-hidden="true" />, label: 'settings.tab.skill' },
    { id: 'marketplace', icon: <Store aria-hidden="true" />, label: 'settings.tab.marketplace' },
  ] },
  { label: 'settings.group.integrations', items: [
    { id: 'mcp', icon: <Cable aria-hidden="true" />, label: 'mcp.title' },
    { id: 'git', icon: <FolderGit2 aria-hidden="true" />, label: 'settings.tab.git' },
    { id: 'discord', icon: <Gamepad2 aria-hidden="true" />, label: 'settings.tab.discord' },
  ] },
];

// ─── Add Env Var Row ─────────────────────────────────────────────────────────
function AddEnvVarRow({ onAdd }: { onAdd: (key: string, value: string) => void }) {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const handleAdd = () => {
    if (!key.trim()) return;
    onAdd(key.trim(), value);
    setKey('');
    setValue('');
  };
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="cb-env-row mt-2">
      <input
        type="text"
        value={key}
        onChange={e => setKey(e.target.value)}
        placeholder={t('settings.env.keyPlaceholder')}
        aria-label={t('settings.env.keyLabel')}
        spellCheck={false}
        className="ui-input"
        onKeyDown={e => e.key === 'Enter' && handleAdd()}
      />
      <input
        type={shown ? 'text' : 'password'}
        value={value}
        onChange={e => setValue(e.target.value)}
        placeholder={t('settings.env.valuePlaceholder')}
        aria-label={t('settings.env.valueLabel')}
        autoComplete="off"
        spellCheck={false}
        className="ui-input"
        onKeyDown={e => e.key === 'Enter' && handleAdd()}
      />
      <button type="button" onClick={() => setShown(v => !v)} aria-label={t(shown ? 'settings.env.hide' : 'settings.env.show')} title={t(shown ? 'settings.env.hide' : 'settings.env.show')} className="ui-button ui-button-variant-ghost ui-button-size-icon-sm">
        {shown ? <EyeOff aria-hidden="true" width="14" height="14" /> : <Eye aria-hidden="true" width="14" height="14" />}
      </button>
      <button
        type="button"
        onClick={handleAdd}
        disabled={!key.trim()}
        className="ui-button ui-button-variant-default ui-button-size-sm"
      >
        <Plus aria-hidden="true" width="14" height="14" /> {t('settings.env.add')}
      </button>
    </div>
  );
}

/** Variável salva: valor mascarado, com mostrar/ocultar; nunca exibido por padrão. */
function EnvVarRow({ name, value, onChange, onRemove }: { name: string; value: string; onChange: (value: string) => void; onRemove: () => void }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="cb-env-row">
      <input type="text" value={name} readOnly aria-label={t('settings.env.keyLabel')} className="ui-input" />
      <input type={shown ? 'text' : 'password'} value={value} onChange={e => onChange(e.target.value)} aria-label={t('settings.env.valueOf', { name })} autoComplete="off" spellCheck={false} className="ui-input" />
      <button type="button" onClick={() => setShown(v => !v)} aria-label={t(shown ? 'settings.env.hide' : 'settings.env.show')} title={t(shown ? 'settings.env.hide' : 'settings.env.show')} className="ui-button ui-button-variant-ghost ui-button-size-icon-sm">
        {shown ? <EyeOff aria-hidden="true" width="14" height="14" /> : <Eye aria-hidden="true" width="14" height="14" />}
      </button>
      <button type="button" onClick={onRemove} aria-label={t('settings.env.remove', { name })} title={t('settings.env.remove', { name })} className="ui-button ui-button-variant-ghost ui-button-size-icon-sm">
        <X aria-hidden="true" width="14" height="14" />
      </button>
    </div>
  );
}

// ─── CliRow — reutilizável para cada CLI na seção Skill & CLI ────────────────
function CliRow({
  label, description, status, installKey, cliBusy, onDetect, onInstalled, setCliBusy,
}: {
  label: string;
  description: React.ReactNode;
  status: { found: boolean; path?: string; version?: string } | null;
  installKey: string | null; // null = sem auto-install (ex: Claude Code)
  cliBusy: boolean;
  onDetect: () => void;
  onInstalled: ((key: string) => void) | null;
  setCliBusy: (v: boolean) => void;
}) {
  const t = useT();
  // Por usuário primeiro; se o Windows exigir administrador, o hook confirma antes do UAC.
  const installer = useInstallWithAdmin(() => { if (installKey) onInstalled?.(installKey); onDetect(); });
  const installing = installer.busy;
  const installErr = installer.error;

  const handleInstall = async () => {
    if (!installKey) return;
    await installer.install(label, (options) => window.codeBrainApp?.cli?.installCli?.(installKey, options));
  };

  const isInstalling = installing || (cliBusy && installing);

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5">
          <p className="ui-item-title" title={status?.found ? [status.path, status.version].filter(Boolean).join(' · ') || undefined : undefined}>{label}</p>
          {status && (
            <span className={`cb-badge ${status.found ? 'cb-badge--success' : 'cb-badge--warn'}`}>
              {status.found ? t('settings.cli.installed') : t('settings.cli.missing')}
            </span>
          )}
        </div>
        <p className="ui-item-description">{description}</p>
        {installErr && (
          <p role="alert" className="text-xs text-cb-danger mt-1 leading-relaxed">{installErr}</p>
        )}
        {installer.notice && <p role="status" className="cb-settings-note mt-1">{installer.notice}</p>}
        {installer.dialog}
      </div>
      <div className="flex gap-2 shrink-0">
        {installKey && !status?.found && (
          <button
            onClick={handleInstall}
            disabled={isInstalling || cliBusy}
            className="ui-button ui-button-variant-default ui-button-size-sm"
          >
            {isInstalling
              ? <RefreshCw size={11} className="animate-spin" />
              : <Download size={11} />}
            {isInstalling ? t('settings.cli.installing') : t('settings.cli.install')}
          </button>
        )}
        <button
          onClick={onDetect}
          disabled={cliBusy}
          className="ui-button ui-button-variant-outline ui-button-size-sm"
        >
          <RefreshCw size={11} className={cliBusy ? 'animate-spin' : ''} /> {t('settings.cli.detect')}
        </button>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export function SettingsPage() {
  const [activeSection, setActiveSection] = useState<Section>(() => {
    if (getLocation().query.s === 'mcp' && window.codeBrainApp?.mcpSettings) return 'mcp';
    if (getLocation().query.s === 'localImports' && window.codeBrainApp?.localImports) return 'localImports';
    try {
      const saved = localStorage.getItem('codebrain.settings.openSection');
      if (saved) {
        localStorage.removeItem('codebrain.settings.openSection');
        if (NAV_GROUPS.some((group) => group.items.some((item) => item.id === saved))) return saved as Section;
      }
    } catch {}
    return 'general';
  });
  const t = useT();
  const open = [activeSection];
  const [customDialog, setCustomDialog] = useState<{ provider?: any } | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const selectSection = (id: Section) => {
    setActiveSection(id);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };
  const [saved,     setSaved]  = useState(false);
  const [shells,    setShells] = useState<string[]>([]);
  const [skillStatus, setSkillStatus] = useState<{ installed: boolean } | null>(null);
  const [installedSkills, setInstalledSkills] = useState<string[]>([]);
  const [cliStatus,        setCliStatus]        = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [claudeCliStatus,  setClaudeCliStatus]  = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [codexCliStatus,   setCodexCliStatus]   = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [antigravityCliStatus, setAntigravityCliStatus] = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [kimiCliStatus,    setKimiCliStatus]    = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [cursorCliStatus,  setCursorCliStatus]  = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [copilotCliStatus, setCopilotCliStatus] = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [nineRouterCliStatus, setNineRouterCliStatus] = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [nineRouterServer, setNineRouterServer] = useState<{ checked: boolean; running: boolean; modelCount?: number; error?: string } | null>(null);
  const [nineRouterChecking, setNineRouterChecking] = useState(false);
  const [nineRouterInstalling, setNineRouterInstalling] = useState(false);
  const [nineRouterInstallErr, setNineRouterInstallErr] = useState<string | null>(null);
  const [skillBusy,   setSkillBusy]   = useState(false);
  // Marketplace
  const [marketplaceSummary, setMarketplaceSummary] = useState<MarketplaceSummary | null>(null);
  const [cliBusy,     setCliBusy]     = useState(false);
  // Discord RPC
  const [discordClientId, setDiscordClientId] = useState('');
  const [discordConnected, setDiscordConnected] = useState(false);
  const [discordMsg, setDiscordMsg] = useState<string | null>(null);
  // Global env vars
  const [globalEnv, setGlobalEnv] = useState<Record<string, string>>({});
  const envRevision = React.useRef<string | undefined>(undefined);
  const envDirty = React.useRef(false);
  const [envStale, setEnvStale] = useState(false);
  const reloadEnvironment = async () => {
    const cfg = await (window as any).codeBrainApp?.appConfig?.get?.();
    setGlobalEnv(cfg?.globalEnv ?? {});
    envRevision.current = cfg?.globalEnvRevision;
    envDirty.current = false;
    setEnvStale(false);
  };
  const [envMsg, setEnvMsg] = useState<string | null>(null);
  const [outputSaver, setOutputSaver] = useState(true);
  const [outputSaverError, setOutputSaverError] = useState(false);
  // Notification settings
  const [notifOnTaskComplete, setNotifOnTaskComplete] = useState(true);
  const [notifOnMessage, setNotifOnMessage] = useState(true);
  const [notifOnBuildResult, setNotifOnBuildResult] = useState(false);

  // Default spawn config (per workspace + per provider)
  const [activeWorkspace, setActiveWorkspace] = useState<string | null>(null);
  const [defaultProviderId, setDefaultProviderId] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [spawnMsg, setSpawnMsg] = useState<string | null>(null);
  const [providerDefaultModels, setProviderDefaultModels] = useState<Record<string, string>>({});
  const [preferredAgent, setPreferredAgent] = useState<string | null>(null);
  const [preferredProvider, setPreferredProvider] = useState<string | null>(() => { try { return localStorage.getItem(PREFERRED_PROVIDER_KEY); } catch { return null; } });

  // Terminal settings
  const fontSize         = useTerminalSettings(s => s.fontSize);
  const fontFamily       = useTerminalSettings(s => s.fontFamily);
  const lineHeight       = useTerminalSettings(s => s.lineHeight);
  const theme            = useTerminalSettings(s => s.theme);
  const appZoom          = useTerminalSettings(s => s.appZoom);
  const defaultShellPath = useTerminalSettings(s => s.defaultShellPath);
  const setFontSize      = useTerminalSettings(s => s.setFontSize);
  const setFontFamily    = useTerminalSettings(s => s.setFontFamily);
  const setLineHeight    = useTerminalSettings(s => s.setLineHeight);
  const setTheme         = useTerminalSettings(s => s.setTheme);
  const setDefaultShell  = useTerminalSettings(s => s.setDefaultShellPath);
  const increaseFontSize = useTerminalSettings(s => s.increaseFontSize);
  const decreaseFontSize = useTerminalSettings(s => s.decreaseFontSize);
  const resetFontSize    = useTerminalSettings(s => s.resetFontSize);
  const increaseAppZoom  = useTerminalSettings(s => s.increaseAppZoom);
  const decreaseAppZoom  = useTerminalSettings(s => s.decreaseAppZoom);
  const resetAppZoom     = useTerminalSettings(s => s.resetAppZoom);
  const cursorBlink      = useTerminalSettings(s => s.cursorBlink);
  const setCursorBlink   = useTerminalSettings(s => s.setCursorBlink);
  const lowGpuMode       = useTerminalSettings(s => s.lowGpuMode);
  const setLowGpuMode    = useTerminalSettings(s => s.setLowGpuMode);
  const scrollbackSize   = useTerminalSettings(s => (s as any).scrollbackSize ?? 5000);
  const setScrollbackSize = useTerminalSettings(s => (s as any).setScrollbackSize);
  const reducedAnimations = useTerminalSettings(s => (s as any).reducedAnimations ?? false);
  const setReducedAnimations = useTerminalSettings(s => (s as any).setReducedAnimations);
  const disableBackdropBlur = useTerminalSettings(s => (s as any).disableBackdropBlur ?? false);
  const setDisableBackdropBlur = useTerminalSettings(s => (s as any).setDisableBackdropBlur);

  // Providers
  const providers    = useProvidersStore(s => s.providers) as any[];
  const hasCustomKiro = useCustomAcpAgents().some(agent => agent.kind === 'kiro');
  const visibleProviders = hasCustomKiro ? providers.filter(provider => provider.host !== 'kiro') : providers;
  const loadProviders = useProvidersStore(s => s.load);

  useEffect(() => {
    // Load shells
    (window as any).codeBrainApp?.shells?.list?.()
      .then((s: string[]) => setShells(s ?? []))
      .catch(() => {});
    // Load skill status
    (window as any).codeBrainApp?.skill?.status?.()
      .then((s: any) => setSkillStatus(s))
      .catch(() => {});
    // Load skills list
    (window as any).codeBrainApp?.skill?.list?.()
      .then((skills: string[]) => setInstalledSkills(skills))
      .catch(() => {});
    // Load CLI status — detect returns AllCliInfo { openclaude, claude, shell }
    (window as any).codeBrainApp?.cli?.detect?.()
      .then((s: any) => {
        setCliStatus(s?.openclaude ?? null);
        setClaudeCliStatus(s?.claude ?? null);
        setCodexCliStatus(s?.codex ?? null);
        setAntigravityCliStatus(s?.antigravity ?? null);
        setKimiCliStatus(s?.kimi ?? null);
        setCursorCliStatus(s?.cursor ?? null);
        setCopilotCliStatus(s?.copilot ?? null);
        setNineRouterCliStatus(s?.["9router"] ?? null);
      })
      .catch(() => {});
    loadProviders().catch(() => {});
    // Load active workspace + default spawn config
    (async () => {
      const recentWs = await (window as any).codeBrainApp?.workspaces?.recent?.().catch(() => []) ?? [];
      const ws = recentWs[0] ?? null;
      setActiveWorkspace(ws);
      if (ws) {
        const cfg = await (window as any).codeBrainApp?.workspaceConfig?.get?.(ws).catch(() => null);
        if (cfg?.favoritePane) {
          setDefaultProviderId(cfg.favoritePane.providerId ?? '');
          setDefaultModel(cfg.favoritePane.model ?? '');
        }
      }
      // Load per-provider default models from localStorage
      try {
        const saved = JSON.parse(localStorage.getItem('codebrain.providerDefaultModels') ?? '{}');
        setProviderDefaultModels(saved);
      } catch {}
    })();
    // Load appConfig (globalEnv, discordClientId, notifications)
    (window as any).codeBrainApp?.appConfig?.get?.()
      .then((cfg: any) => {
        if (cfg && typeof cfg.globalEnv === 'object' && cfg.globalEnv) setGlobalEnv(cfg.globalEnv as Record<string, string>);
        envRevision.current = cfg?.globalEnvRevision;
        setOutputSaver(cfg?.outputSaver !== false);
        if (cfg?.discordClientId) setDiscordClientId(cfg.discordClientId);
        if (cfg?.preferredAgent) setPreferredAgent(cfg.preferredAgent);
        if (typeof cfg?.preferredProvider === 'string') setPreferredProvider(cfg.preferredProvider);
        if (cfg?.notifications) {
          if (cfg.notifications.onTaskComplete !== undefined) setNotifOnTaskComplete(cfg.notifications.onTaskComplete);
          if (cfg.notifications.onMessage !== undefined) setNotifOnMessage(cfg.notifications.onMessage);
          if (cfg.notifications.onBuildResult !== undefined) setNotifOnBuildResult(cfg.notifications.onBuildResult);
        }
      })
      .catch(() => {});
    // Load Discord status
    (window as any).codeBrainApp?.discord?.status?.()
      .then((s: any) => {
        if (s?.clientId) setDiscordClientId(s.clientId);
        setDiscordConnected(s?.connected ?? false);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    return (window as any).codeBrainApp?.appConfig?.onEnvironmentChanged?.(() => {
      if (envDirty.current) setEnvStale(true);
      else void reloadEnvironment();
    });
  }, []);

  const toggleSection = (s: Section) => selectSection(s);

  const handleSave = () => { setSaved(true); setTimeout(() => setSaved(false), 2500); };

  const handleSkillToggle = async () => {
    if (skillBusy) return;
    setSkillBusy(true);
    try {
      if (skillStatus?.installed) {
        await (window as any).codeBrainApp?.skill?.uninstall?.();
        setSkillStatus({ installed: false });
      } else {
        await (window as any).codeBrainApp?.skill?.install?.();
        setSkillStatus({ installed: true });
      }
      // Update skills list
      const list = await (window as any).codeBrainApp?.skill?.list?.();
      if (list) setInstalledSkills(list);
    } catch {
      (window as any).codeBrainApp?.notify?.('Erro', 'Falha ao alterar skill.');
    } finally {
      setSkillBusy(false);
    }
  };

  const handleRedetectCli = async () => {
    if (cliBusy) return;
    setCliBusy(true);
    try {
      const res = await (window as any).codeBrainApp?.cli?.redetect?.();
      // redetect returns [{name,found,path,version}, ...]
      if (Array.isArray(res)) {
        const oc = res.find((r: any) => r.name === 'openclaude');
        const cl = res.find((r: any) => r.name === 'claude');
        const cx = res.find((r: any) => r.name === 'codex');
        const ag = res.find((r: any) => r.name === 'antigravity');
        const ki = res.find((r: any) => r.name === 'kimi');
        const cu = res.find((r: any) => r.name === 'cursor');
        const co = res.find((r: any) => r.name === 'copilot');
        const nr = res.find((r: any) => r.name === '9router');
        if (oc) setCliStatus(oc);
        if (cl) setClaudeCliStatus(cl);
        if (cx) setCodexCliStatus(cx);
        if (ag) setAntigravityCliStatus(ag);
        if (ki) setKimiCliStatus(ki);
        if (cu) setCursorCliStatus(cu);
        if (co) setCopilotCliStatus(co);
        if (nr) setNineRouterCliStatus(nr);
      } else {
        setCliStatus(res?.openclaude ?? res);
        setClaudeCliStatus(res?.claude ?? null);
        setCodexCliStatus(res?.codex ?? null);
        setAntigravityCliStatus(res?.antigravity ?? null);
        setKimiCliStatus(res?.kimi ?? null);
        setCursorCliStatus(res?.cursor ?? null);
        setCopilotCliStatus(res?.copilot ?? null);
        setNineRouterCliStatus(res?.["9router"] ?? null);
      }
    } catch {} finally { setCliBusy(false); }
  };

  const handleInstall9Router = async () => {
    setNineRouterInstalling(true);
    setNineRouterInstallErr(null);
    try {
      const r = await (window as any).codeBrainApp?.cli?.installCli?.('9router');
      if (r?.ok) {
        setNineRouterCliStatus({ found: true });
        handleRedetectCli();
      } else {
        setNineRouterInstallErr(r?.error || t('settings.cli.installFailed'));
      }
    } catch (e) {
      setNineRouterInstallErr(String(e));
    } finally {
      setNineRouterInstalling(false);
    }
  };

  const handleCheck9RouterServer = async () => {
    if (nineRouterChecking) return;
    setNineRouterChecking(true);
    try {
      const r = await (window as any).codeBrainApp?.cli?.ping9Router?.();
      setNineRouterServer({ checked: true, running: !!r?.ok, modelCount: r?.modelCount, error: r?.ok ? undefined : (r?.error || 'não respondeu') });
    } catch (e) {
      setNineRouterServer({ checked: true, running: false, error: String(e) });
    } finally {
      setNineRouterChecking(false);
    }
  };

  const activeItem = NAV_GROUPS.flatMap((group) => group.items).find((item) => item.id === activeSection) ?? NAV_GROUPS[0].items[0];

  return (
    <div className="settings-page cb-settings-page">
      <div className="settings-page-nav">
        <h1 className="settings-page-title" tabIndex={-1}>{t('settings.title')}</h1>
        <div className="settings-page-sections">
          <div className="settings-page-nav-group">
            <div className="settings-modal-nav" role="tablist" aria-orientation="vertical" aria-label={t('settings.sections')}>
              {NAV_GROUPS.map((group) => (
                <React.Fragment key={group.label}>
                  <div className="settings-modal-nav-heading" aria-hidden="true">{t(group.label)}</div>
                  {group.items.filter(({ id }) => (id !== 'localImports' || window.codeBrainApp?.localImports) && (id !== 'mcp' || window.codeBrainApp?.mcpSettings)).map(({ id, icon, label }) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      id={`settings-tab-${id}`}
                      aria-selected={activeSection === id}
                      aria-controls={`settings-${id}`}
                      aria-current={activeSection === id ? "page" : undefined}
                      data-selected={activeSection === id ? "" : undefined}
                      onClick={() => selectSection(id)}
                      className="settings-modal-nav-item"
                    >
                      {icon}
                      <span>{t(label)}</span>
                    </button>
                  ))}
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
        <div className="settings-page-footer" />
      </div>
      <div className="settings-page-path-row" />
      <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm settings-page-close" aria-label={t('settings.close')} onClick={() => navigate('/')}>
        <X aria-hidden="true" />
      </button>
      <div className="settings-page-content">
        <section className="settings-modal settings-modal-page app-settings-modal-shell" aria-labelledby="settings-page-heading" aria-describedby="settings-page-description">
          <div className="settings-modal-main">
            <p id="settings-page-description" className="settings-page-description">{t('settings.description')}</p>
            <div className="settings-modal-scroll-frame">
              <div ref={scrollRef} className="settings-modal-content">
                <h2 id="settings-page-heading" className="settings-page-heading">{t(activeItem.label)}</h2>
                <SectionCard id="mcp" title={t('mcp.title')} active={activeSection === 'mcp'}>
                  <McpSettings />
                </SectionCard>
                <SectionCard id="localImports" title={t('imports.title')} active={activeSection === 'localImports'}>
                  <LocalImportSettings />
                </SectionCard>

          {/* ── Terminal ─────────────────────────────────────────────── */}
          <SectionCard id="general" title={t('settings.tab.general')} active={open.includes('general')}>
            <Row label={t('settings.outputSaver.title')} description={t(outputSaverError ? 'settings.outputSaver.error' : 'settings.outputSaver.description')}>
              <Toggle aria-label={t('settings.outputSaver.title')} enabled={outputSaver} onChange={async (value) => {
                try {
                  await (window as any).codeBrainApp.appConfig.set({ outputSaver: value });
                  setOutputSaver(value);
                  setOutputSaverError(false);
                } catch { setOutputSaverError(true); }
              }} />
            </Row>
            <Row label={t('settings.language.title')} description={t('settings.language.description')}>
              <LanguageSelect />
            </Row>
            <Row label={t('settings.general.lightTheme')} description={t('settings.general.lightThemeHint')}>
              <Toggle enabled={theme === 'light'} onChange={v => setTheme(v ? 'light' : 'dark')} />
            </Row>
            <Row label={t('shell.density.label')} description={t('shell.density.hint')}>
              <DensityPicker />
            </Row>
            <Divider />

            <Row label={t('settings.general.zoom')} description={t('settings.general.zoomNow', { zoom: (appZoom * 100).toFixed(0) })}>
              <Stepper value={`${(appZoom * 100).toFixed(0)}%`} onIncrease={increaseAppZoom} onDecrease={decreaseAppZoom} onReset={resetAppZoom} />
            </Row>
            <div>
              <input type="range" min={50} max={200} step={10} value={Math.round(appZoom * 100)} onChange={e => useTerminalSettings.setState({ appZoom: Math.max(0.5, Math.min(3, Number(e.target.value) / 100)) })} className="w-full" />
              <div className="mt-3"><RangeLimits min="50%" max="200%" /></div>
            </div>
            <Divider />

            <Row label={t('settings.general.lowGpu')} description={t('settings.general.lowGpuHint')}>
              <Toggle enabled={lowGpuMode} onChange={setLowGpuMode} />
            </Row>
            <Divider />

            <Row label={t('settings.general.reduceMotion')} description={t('settings.general.reduceMotionHint')}>
              <Toggle enabled={reducedAnimations} onChange={setReducedAnimations} />
            </Row>
            <Divider />

            <Row label={t('settings.general.noBlur')} description={t('settings.general.noBlurHint')}>
              <Toggle enabled={disableBackdropBlur} onChange={setDisableBackdropBlur} />
            </Row>
            <Divider />

          </SectionCard>

          <SectionCard id="terminal" icon={<Type size={13} />} title={t('settings.tab.terminal')} active={open.includes('terminal')} onToggle={toggleSection}>
            <Row label={t('settings.terminal.fontSize')} description={t('settings.terminal.fontSizeNow', { size: fontSize })}>
              <Stepper value={fontSize} unit="px" onIncrease={increaseFontSize} onDecrease={decreaseFontSize} onReset={resetFontSize} />
            </Row>
            <div>
              <input type="range" min={MIN_SIZE} max={MAX_SIZE} value={fontSize} onChange={e => setFontSize(Number(e.target.value))} className="w-full" />
              <div className="mt-3"><RangeLimits min={`${MIN_SIZE}px`} max={`${MAX_SIZE}px`} /></div>
            </div>
            <Divider />

            <Row label={t('settings.terminal.fontFamily')}>
              <Select size="sm" aria-label={t('settings.terminal.fontFamily')} value={fontFamily} onChange={(v) => setFontFamily(v)} options={FONT_OPTIONS.map(f => ({ value: f.id, label: f.label, textValue: f.label }))} />
            </Row>
            <Divider />

            <Row label={t('settings.terminal.lineHeight')} description={t('settings.terminal.lineHeightHint')}>
              <Stepper
                value={lineHeight.toFixed(1)}
                onIncrease={() => setLineHeight(Math.min(2, +(lineHeight + 0.1).toFixed(1)))}
                onDecrease={() => setLineHeight(Math.max(1, +(lineHeight - 0.1).toFixed(1)))}
                onReset={() => setLineHeight(1)}
              />
            </Row>
            <Divider />

            <Row label={t('settings.terminal.cursorBlink')} description={t('settings.terminal.cursorBlinkHint')}>
              <Toggle enabled={cursorBlink} onChange={setCursorBlink} />
            </Row>
            <Divider />

            <Row label={t('settings.terminal.scrollback')} description={t('settings.terminal.scrollbackHint')}>
              <Select size="sm" aria-label={t('settings.terminal.scrollback')} value={scrollbackSize} onChange={(v) => setScrollbackSize(Number(v))} options={SCROLLBACK_OPTIONS.map(o => ({ value: o.value, label: o.label, textValue: String(o.label) }))} />
            </Row>
          </SectionCard>

          {/* ── Shell ────────────────────────────────────────────────── */}
          <SectionCard id="shell" icon={<Terminal size={13} />} title={t('settings.tab.shell')} active={open.includes('shell')} onToggle={toggleSection}>
            {shells.length > 0 ? (
              <Row label={t('settings.shell.title')} description={t('settings.shell.hint')}>
                <Select size="sm" aria-label={t('settings.shell.title')} value={defaultShellPath ?? ''} onChange={(v) => setDefaultShell(v || null)} options={[{ value: '', label: t('settings.shell.system'), textValue: t('settings.shell.system') }, ...shells.map(sh => ({ value: sh, label: sh.split(/[\\/]/).pop() ?? sh, textValue: sh }))]} />
              </Row>
            ) : (
              <p className="cb-settings-note">{t('settings.shell.none')}</p>
            )}
            {defaultShellPath && (
              <p className="cb-settings-note truncate" title={defaultShellPath}>{t('settings.shell.current', { path: defaultShellPath })}</p>
            )}
          </SectionCard>

          {/* ── Providers ────────────────────────────────────────────── */}
          <SectionCard id="providers" icon={<Zap size={13} />} title={t('settings.tab.providers')} lead={<DetectedClis />} active={open.includes('providers')} onToggle={toggleSection}>
            <Row wrap label={t('settings.providers.models')} description={t('settings.providers.modelsHint')}>
              <button
                type="button"
                onClick={() => setCustomDialog({})}
                className="ui-button ui-button-variant-default ui-button-size-sm"
              >
                <Plus aria-hidden="true" width="14" height="14" /> {t('settings.providers.add')}
              </button>
              <button type="button" onClick={() => loadProviders()} className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t('settings.providers.reload')}>
                <RefreshCw aria-hidden="true" width="14" height="14" />
              </button>
            </Row>
            {visibleProviders.length === 0 ? (
              <div className="ui-item settings-modal-row" data-size="default">
                <div className="ui-item-content">
                  <strong className="ui-item-title">{t('settings.providers.emptyTitle')}</strong>
                  <span className="ui-item-description">{t('settings.providers.emptyHint')}</span>
                </div>
              </div>
            ) : (
              visibleProviders.map((p: any) => {
                const models: string[] = p.models ?? [];
                return (
                  <div key={p.id} className="ui-item settings-modal-row" data-size="default">
                    <div className="ui-item-media">
                      <span className="cb-ob-mark cb-provider-mark"><ProviderLogo agent={p.host === 'claude' && p.type !== 'oauth' && p.type !== 'cli' ? 'claude' : p.host} /></span>
                    </div>
                    <div className="ui-item-content">
                      <strong className="ui-item-title">{p.label ?? p.id}</strong>
                      <span className="ui-item-description" title={models.join(", ")}>
                        {[p.host ? (HOST_LABELS[p.host] ?? p.host) : null, models.length ? `${models.length} ${models.length === 1 ? "modelo" : "modelos"}: ${models.slice(0, 3).join(", ")}${models.length > 3 ? "…" : ""}` : "Sem modelos listados"].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    <div className="ui-item-actions">
                      {(p.type === 'openai-compat' || p.type === 'anthropic-compat') && (
                        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-xs" aria-label={t('settings.providers.editLabel', { name: p.label ?? p.id })} onClick={() => setCustomDialog({ provider: p })}>
                          {t('settings.providers.edit')}
                        </button>
                      )}
                      <span className="cb-ob-tag">{PROVIDER_KIND_LABELS[String(p.type ?? "").toLowerCase()] ?? "Personalizado"}</span>
                    </div>
                  </div>
                );
              })
            )}
            <CustomAcpSettings />
          </SectionCard>

          {/* ── Agent/CLI Preferido ──────────────────────────────────── */}
          <SectionCard id="preferredAgent" icon={<Cpu size={13} />} title={t('settings.tab.preferredAgent')} active={open.includes('preferredAgent')} onToggle={toggleSection}>
            <p className="cb-settings-note">
              {t('settings.preferred.hint')}
            </p>
            <div className="mt-3 space-y-3">
              <div>
                <label className="cb-settings-label block mb-1.5">{t('settings.preferred.label')}</label>
                <PreferredCliSelect
                  providers={providers}
                  agent={preferredAgent}
                  providerId={preferredProvider}
                  onChange={(next) => {
                    setPreferredAgent(next.agent);
                    setPreferredProvider(next.providerId);
                    savePreferred(next);
                  }}
                />
              </div>
              <p className="cb-settings-note">
                {preferredProvider
                  ? t('settings.preferred.active', { name: providers.find((p: any) => p.id === preferredProvider)?.label ?? preferredProvider })
                  : preferredAgent
                  ? t('settings.preferred.active', { name: HOST_LABELS[preferredAgent] ?? preferredAgent })
                  : t('settings.preferred.none')}
              </p>
            </div>
          </SectionCard>

          {/* ── Spawn Padrão ─────────────────────────────────────────── */}
          <SectionCard id="spawn" icon={<Monitor size={13} />} title={t('settings.tab.spawn')} active={open.includes('spawn')} onToggle={toggleSection}>
            <OpenAgentsOnStartSetting />
            <CommandApprovalSetting />
            <AgentSystemAccessSetting />
            <p className="cb-settings-note">
              {activeWorkspace ? t('settings.spawn.hintProject', { project: activeWorkspace.split(/[\\/]/).pop() ?? activeWorkspace }) : t('settings.spawn.hint')}
            </p>
            <div className="space-y-3 mt-2">
              <div>
                <ProviderModelPicker
                  variant="field"
                  label={t('settings.spawn.model')}
                  ariaLabel={t('settings.spawn.model')}
                  providers={providers as PickerProvider[]}
                  value={defaultProviderId ? { providerId: defaultProviderId, model: defaultModel } : null}
                  onChange={({ providerId, model }) => { setDefaultProviderId(providerId); setDefaultModel(model); }}
                  onAddProvider={() => setCustomDialog({})}
                />
                {defaultProviderId && (
                  <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-xs mt-1" onClick={() => { setDefaultProviderId(''); setDefaultModel(''); }}>
                    {t('settings.spawn.none')}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={async () => {
                    try {
                      const agent = providers.find((p: any) => p.id === defaultProviderId)?.host ?? 'openclaude';
                      if (activeWorkspace) {
                        const existing = await (window as any).codeBrainApp?.workspaceConfig?.get?.(activeWorkspace).catch(() => ({})) ?? {};
                        await (window as any).codeBrainApp?.workspaceConfig?.set?.(activeWorkspace, {
                          ...existing,
                          favoritePane: defaultProviderId ? { providerId: defaultProviderId, model: defaultModel || undefined, agent } : undefined,
                        });
                      }
                      // Also persist per-provider default
                      if (defaultProviderId && defaultModel) {
                        const next = { ...providerDefaultModels, [defaultProviderId]: defaultModel };
                        setProviderDefaultModels(next);
                        localStorage.setItem('codebrain.providerDefaultModels', JSON.stringify(next));
                      }
                      setSpawnMsg(t('settings.saved'));
                      setTimeout(() => setSpawnMsg(null), 2500);
                    } catch {
                      setSpawnMsg(t('settings.saveFailed'));
                      setTimeout(() => setSpawnMsg(null), 2500);
                    }
                  }}
                  className="ui-button ui-button-variant-default ui-button-size-sm"
                >{t('settings.spawn.save')}</button>
                {spawnMsg && <span className={`text-xs ${spawnMsg === t('settings.saveFailed') ? 'text-cb-danger' : 'text-cb-success'}`}>{spawnMsg}</span>}
              </div>
            </div>
            {providers.length > 0 && (
              <>
                <Divider />
                <p className="cb-settings-label block mb-2">{t('settings.spawn.perProvider')}</p>
                <div className="space-y-2">
                  {providers.map((p: any) => {
                    const models: string[] = p.models ?? [];
                    return (
                      <div key={p.id} className="flex items-center gap-2">
                        <span className="text-xs text-cb-fg-1 w-28 truncate shrink-0">{p.label ?? p.id}</span>
                        {models.length > 0 ? (
                          <ProviderModelPicker
                            variant="field"
                            label=""
                            ariaLabel={t('settings.spawn.modelFor', { name: p.label ?? p.id })}
                            providers={[p] as PickerProvider[]}
                            value={{ providerId: p.id, model: providerDefaultModels[p.id] ?? models[0] }}
                            onChange={({ model }) => {
                              const next = { ...providerDefaultModels, [p.id]: model };
                              setProviderDefaultModels(next);
                              localStorage.setItem('codebrain.providerDefaultModels', JSON.stringify(next));
                            }}
                          />
                        ) : (
                          <input
                            type="text"
                            placeholder={t('settings.spawn.modelPlaceholder')}
                            aria-label={t('settings.spawn.modelFor', { name: p.label ?? p.id })}
                            value={providerDefaultModels[p.id] ?? ''}
                            onChange={e => {
                              const next = { ...providerDefaultModels, [p.id]: e.target.value };
                              setProviderDefaultModels(next);
                              localStorage.setItem('codebrain.providerDefaultModels', JSON.stringify(next));
                            }}
                            className="ui-input flex-1"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </SectionCard>

          {/* ── Custom Env Vars ───────────────────────────────────────── */}
          <SectionCard id="envvars" icon={<Variable size={13} />} title={t('settings.tab.envvars')} active={open.includes('envvars')} onToggle={toggleSection}>
            <p className="cb-settings-note mb-3">
              {t('settings.env.hint')}
            </p>
            <div className="space-y-2">
              {Object.entries(globalEnv).map(([key, value]) => (
                <EnvVarRow
                  key={key}
                  name={key}
                  value={value}
                  onChange={(next) => { envDirty.current = true; setGlobalEnv({ ...globalEnv, [key]: next }); }}
                  onRemove={() => {
                    envDirty.current = true;
                    const next = { ...globalEnv };
                    delete next[key];
                    setGlobalEnv(next);
                  }}
                />
              ))}
              {Object.keys(globalEnv).length === 0 && (
                <p className="cb-settings-note py-2 text-center">{t('settings.env.empty')}</p>
              )}
            </div>
            <AddEnvVarRow onAdd={(k, v) => { envDirty.current = true; setGlobalEnv(prev => ({ ...prev, [k]: v })); }} />
            {envStale && <div className="cb-settings-note mt-2">{t('settings.env.changed')} <button type="button" className="ui-button ui-button-variant-default ui-button-size-sm" onClick={() => void reloadEnvironment()}>{t('settings.env.reload')}</button></div>}
            <div className="flex items-center gap-3 mt-3">
              <button
                onClick={async () => {
                  try {
                    await (window as any).codeBrainApp?.appConfig?.set?.({ globalEnv, globalEnvRevision: envRevision.current });
                    await reloadEnvironment();
                    setEnvMsg(t('settings.saved'));
                    setTimeout(() => setEnvMsg(null), 2500);
                  } catch {
                    setEnvStale(true);
                    setEnvMsg(t('settings.saveFailed'));
                    setTimeout(() => setEnvMsg(null), 2500);
                  }
                }}
                className="ui-button ui-button-variant-default ui-button-size-sm"
              >
                {t('settings.env.save')}
              </button>
              {envMsg && (
                <span className={`text-xs ${envMsg.startsWith('Erro') ? 'text-cb-danger' : 'text-cb-success'}`}>
                  {envMsg}
                </span>
              )}
            </div>
            <p className="cb-settings-note mt-2">{t('settings.env.footer')}</p>
            <button
              type="button"
              className="ui-button ui-button-variant-default ui-button-size-sm mt-2"
              onClick={async () => {
                try {
                  await (window as any).codeBrainApp?.appConfig?.set?.({ revokeProtectedApiGrants: true });
                  setEnvMsg(t('settings.env.apiRevoked'));
                } catch {
                  setEnvMsg(t('settings.saveFailed'));
                }
              }}
            >
              {t('settings.env.revokeApiGrants')}
            </button>
          </SectionCard>

          {/* ── Skill & CLI ──────────────────────────────────────────── */}
          <SectionCard id="skill" icon={<Download size={13} />} title={t('settings.tab.skill')} active={open.includes('skill')} onToggle={toggleSection}>
            {/* Outras skills */}
            <div className="flex flex-col gap-3 mb-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="ui-item-title">{t('settings.skill.local')}</p>
                  <p className="ui-item-description">{t('settings.skill.localHint', { path: '~/.claude/skills' })}</p>
                </div>
                <button
                  onClick={() => (window as any).codeBrainApp?.skill?.openFolder?.()}
                  className="ui-button ui-button-variant-outline ui-button-size-sm"
                >
                  {t('settings.skill.openFolder')}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {installedSkills.length === 0 ? (
                  <span className="cb-settings-note">{t('settings.skill.empty')}</span>
                ) : (
                  installedSkills.map(skill => (
                    <span key={skill} className="cb-ob-tag cb-skill-chip" data-tone={skill === 'codebrain-skill' ? 'success' : undefined}>
                      {skill}
                    </span>
                  ))
                )}
              </div>
            </div>

            <Divider />

            {/* Codebrain Skill */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="ui-item-title">{t('settings.skill.codebrain')}</p>
                <p className="ui-item-description">{t('settings.skill.codebrainHint')}</p>
                {skillStatus && (
                  <p className={`text-xs mt-1 ${skillStatus.installed ? 'text-cb-success' : 'text-cb-fg-2'}`}>
                    {skillStatus.installed ? t('settings.skill.installedState') : t('settings.skill.missingState')}
                  </p>
                )}
              </div>
              <button
                onClick={handleSkillToggle}
                disabled={skillBusy || skillStatus === null}
                className={skillStatus?.installed ? 'ui-button ui-button-variant-destructive ui-button-size-sm' : 'ui-button ui-button-variant-default ui-button-size-sm'}
              >
                {skillBusy ? '…' : skillStatus?.installed ? t('settings.skill.uninstall') : t('settings.cli.install')}
              </button>
            </div>

            <Divider />

            <p className="cb-settings-note">
              {t('settings.cli.loginInProviders')}{' '}
              <button type="button" className="ui-button ui-button-variant-link ui-button-size-xs cb-settings-providers-link" onClick={() => selectSection('providers')}>{t('settings.cli.openProviders')}</button>
            </p>

            {/* OpenClaude CLI */}
            <CliRow
              label="OpenClaude"
              description={t('settings.cli.openclaude')}
              status={cliStatus}
              installKey="openclaude"
              cliBusy={cliBusy}
              onDetect={handleRedetectCli}
              onInstalled={(k) => { setCliStatus({ found: true }); }}
              setCliBusy={setCliBusy}
            />

            <Divider />

            {/* Claude CLI (official) */}
            <CliRow
              label="Claude Code"
              description={t('settings.cli.claude')}
              status={claudeCliStatus}
              installKey={null}
              cliBusy={cliBusy}
              onDetect={handleRedetectCli}
              onInstalled={null}
              setCliBusy={setCliBusy}
            />

            <Divider />

            {/* Codex CLI (OpenAI) */}
            <CliRow
              label="Codex"
              description={t('settings.cli.codex')}
              status={codexCliStatus}
              installKey="codex"
              cliBusy={cliBusy}
              onDetect={handleRedetectCli}
              onInstalled={(k) => { setCodexCliStatus({ found: true }); }}
              setCliBusy={setCliBusy}
            />

            <Divider />

            {/* Antigravity CLI (Google) */}
            <CliRow
              label="Antigravity"
              description={t('settings.cli.antigravity')}
              status={antigravityCliStatus}
              installKey="antigravity"
              cliBusy={cliBusy}
              onDetect={handleRedetectCli}
              onInstalled={() => { setAntigravityCliStatus({ found: true }); }}
              setCliBusy={setCliBusy}
            />

            <Divider />

            {/* Kimi CLI (Moonshot) */}
            <CliRow
              label="Kimi Code"
              description={t('settings.cli.kimi')}
              status={kimiCliStatus}
              installKey="kimi"
              cliBusy={cliBusy}
              onDetect={handleRedetectCli}
              onInstalled={(k) => { setKimiCliStatus({ found: true }); }}
              setCliBusy={setCliBusy}
            />

            <Divider />

            {/* Cursor CLI */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="ui-item-title">Cursor CLI</p>
                <p className="ui-item-description">
                  {t(cursorCliStatus?.found ? 'settings.cli.cursor' : 'settings.cli.cursorInstall')}
                </p>
                {cursorCliStatus && (
                  <span className={`cb-badge mt-1 ${cursorCliStatus.found ? 'cb-badge--success' : 'cb-badge--warn'}`} title={cursorCliStatus.found ? [cursorCliStatus.path, cursorCliStatus.version].filter(Boolean).join(' · ') || undefined : undefined}>
                    {cursorCliStatus.found ? t('settings.cli.installed') : t('settings.cli.missing')}
                  </span>
                )}
              </div>
              <button
                onClick={handleRedetectCli}
                disabled={cliBusy}
                className="ui-button ui-button-variant-outline ui-button-size-sm"
              >
                <RefreshCw size={11} className={cliBusy ? 'animate-spin' : ''} /> {t('settings.cli.detect')}
              </button>
            </div>

            <Divider />

            {/* Copilot CLI (GitHub) */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="ui-item-title">GitHub Copilot CLI</p>
                <p className="ui-item-description">
                  {t(copilotCliStatus?.found ? 'settings.cli.copilot' : 'settings.cli.copilotInstall')}
                </p>
                {copilotCliStatus && (
                  <span className={`cb-badge mt-1 ${copilotCliStatus.found ? 'cb-badge--success' : 'cb-badge--warn'}`} title={copilotCliStatus.found ? [copilotCliStatus.path, copilotCliStatus.version].filter(Boolean).join(' · ') || undefined : undefined}>
                    {copilotCliStatus.found ? t('settings.cli.installed') : t('settings.cli.missing')}
                  </span>
                )}
              </div>
              <button
                onClick={handleRedetectCli}
                disabled={cliBusy}
                className="ui-button ui-button-variant-outline ui-button-size-sm"
              >
                <RefreshCw size={11} className={cliBusy ? 'animate-spin' : ''} /> {t('settings.cli.detect')}
              </button>
            </div>

            <Divider />

            {/* 9Router (proxy/roteador de LLMs — self-host ou instância remota) */}
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <p className="ui-item-title" title={nineRouterCliStatus?.found ? [nineRouterCliStatus.path, nineRouterCliStatus.version].filter(Boolean).join(' · ') || undefined : undefined}>9Router</p>
                  {nineRouterCliStatus && (
                    <span className={`cb-badge ${nineRouterCliStatus.found ? 'cb-badge--success' : 'cb-badge--warn'}`}>
                      {nineRouterCliStatus.found ? t('settings.cli.installed') : t('settings.cli.missing')}
                    </span>
                  )}
                </div>
                <p className="ui-item-description">
                  {t('settings.cli.ninerouter')}
                </p>
                {nineRouterInstallErr && (
                  <p className="text-xs font-mono text-cb-danger mt-1 leading-relaxed">{nineRouterInstallErr}</p>
                )}
                {nineRouterServer?.checked && (
                  <p className={`text-xs font-mono mt-1 ${nineRouterServer.running ? 'text-cb-success' : 'text-cb-warn'}`}>
                    {nineRouterServer.running
                      ? t('settings.cli.ninerouterOk', { count: nineRouterServer.modelCount ?? 0 })
                      : t('settings.cli.ninerouterDown', { error: String(nineRouterServer.error ?? '') })}
                  </p>
                )}
              </div>
              <div className="flex gap-2 shrink-0">
                {!nineRouterCliStatus?.found && (
                  <button
                    onClick={handleInstall9Router}
                    disabled={nineRouterInstalling || cliBusy}
                    className="ui-button ui-button-variant-default ui-button-size-sm"
                  >
                    {nineRouterInstalling ? <RefreshCw size={11} className="animate-spin" /> : <Download size={11} />}
                    {nineRouterInstalling ? t('settings.cli.installing') : t('settings.cli.install')}
                  </button>
                )}
                <button
                  onClick={handleCheck9RouterServer}
                  disabled={nineRouterChecking}
                  className="ui-button ui-button-variant-outline ui-button-size-sm"
                >
                  <Link size={11} className={nineRouterChecking ? 'animate-spin' : ''} /> {t('settings.cli.checkServer')}
                </button>
                <button
                  onClick={handleRedetectCli}
                  disabled={cliBusy}
                  className="ui-button ui-button-variant-outline ui-button-size-sm"
                >
                  <RefreshCw size={11} className={cliBusy ? 'animate-spin' : ''} /> {t('settings.cli.detect')}
                </button>
              </div>
            </div>
          </SectionCard>

          {/* ── Marketplace ─────────────────────────────────────────────── */}
          <SectionCard id="marketplace" icon={<Store size={13} />} title={t('settings.tab.marketplace')} active={open.includes("marketplace")} onToggle={toggleSection}>
            <MarketplaceSection onSummaryChange={setMarketplaceSummary} />
          </SectionCard>

          {/* ── Notificações ──────────────────────────────────────────── */}
          <SectionCard id="notifications" icon={<Bell size={13} />} title={t('settings.tab.notifications')} active={open.includes('notifications')} onToggle={toggleSection}>
            <p className="cb-settings-note mb-3">
              {t('settings.notifications.hint')}
            </p>
            <Row label={t('settings.notifications.taskDone')} description={t('settings.notifications.taskDoneHint')}>
              <Toggle
                enabled={notifOnTaskComplete}
                onChange={async (v) => {
                  setNotifOnTaskComplete(v);
                  await (window as any).codeBrainApp?.appConfig?.set?.({ notifications: { onTaskComplete: v, onMessage: notifOnMessage, onBuildResult: notifOnBuildResult } });
                }}
              />
            </Row>
            <Divider />
            <Row label={t('settings.notifications.message')} description={t('settings.notifications.messageHint')}>
              <Toggle
                enabled={notifOnMessage}
                onChange={async (v) => {
                  setNotifOnMessage(v);
                  await (window as any).codeBrainApp?.appConfig?.set?.({ notifications: { onTaskComplete: notifOnTaskComplete, onMessage: v, onBuildResult: notifOnBuildResult } });
                }}
              />
            </Row>
            <Divider />
            <Row label={t('settings.notifications.build')} description={t('settings.notifications.buildHint')}>
              <Toggle
                enabled={notifOnBuildResult}
                onChange={async (v) => {
                  setNotifOnBuildResult(v);
                  await (window as any).codeBrainApp?.appConfig?.set?.({ notifications: { onTaskComplete: notifOnTaskComplete, onMessage: notifOnMessage, onBuildResult: v } });
                }}
              />
            </Row>
            <p className="text-xs text-cb-fg-2 font-mono mt-3">
              {t('settings.notifications.saved')}
            </p>
          </SectionCard>



          {/* ── Discord ──────────────────────────────────────────────── */}
          {open.includes("git") && <div id="settings-git" role="tabpanel" aria-labelledby="settings-tab-git" className="settings-modal-tab-panel" data-selected="" data-tab="git"><AccessPage initialTab="git" gitSettings /></div>}
          <SectionCard id="discord" icon={<Gamepad2 size={13} />} title={t('settings.tab.discord')} active={open.includes('discord')} onToggle={toggleSection}>
            <p className="cb-settings-note">
              {t('settings.discord.hint')}{' '}
              <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="text-cb-accent hover:underline">{t('settings.discord.portal')}</a>
            </p>

            <div className="flex items-center gap-2 mt-2">
              <div className="cb-dot" style={{ '--cb-dot-color': discordConnected ? 'var(--cb-success)' : 'var(--cb-fg-3)' } as React.CSSProperties} />
              <span className="text-xs text-cb-fg-1">{discordConnected ? t('settings.discord.connected') : t('settings.discord.disconnected')}</span>
            </div>

            <div className="mt-3 space-y-2">
              <label className="cb-settings-label">{t('settings.discord.appId')}</label>
              <input
                type="text"
                value={discordClientId}
                onChange={e => { setDiscordClientId(e.target.value); setDiscordMsg(null); }}
                placeholder="1510333918245683380"
                className="ui-input w-full"
              />
            </div>

            <button
              onClick={async () => {
                const id = discordClientId.trim();
                if (!id) { setDiscordMsg(t('settings.discord.needId')); return; }
                try {
                  await (window as any).codeBrainApp?.discord?.setClientId?.(id);
                  setDiscordMsg(t('settings.discord.reconnecting'));
                  setTimeout(async () => {
                    const s = await (window as any).codeBrainApp?.discord?.status?.();
                    setDiscordConnected(s?.connected ?? false);
                    setDiscordMsg(s?.connected ? t('settings.discord.connected') : t('settings.discord.failed'));
                  }, 2000);
                } catch { setDiscordMsg(t('settings.saveFailed')); }
              }}
              className="ui-button ui-button-variant-default ui-button-size-sm mt-3"
            >
              <Save size={11} /> {t('settings.discord.save')}
            </button>

            {discordMsg && <p className="text-xs text-cb-fg-1 mt-1">{discordMsg}</p>}
          </SectionCard>

          {/* ── GitLab · Diário ──────────────────────────────────────── */}

          {/* ── Laboratório ──────────────────────────────────────────── */}


              </div>
            </div>
            <div className="settings-modal-footer" />
            {customDialog && <CustomProviderDialog open provider={customDialog.provider} onClose={() => setCustomDialog(null)} onSaved={() => void loadProviders()} />}
          </div>
        </section>
      </div>
    </div>
  );
}
