interface CustomAcpAgent { id: string; name: string; command: string; args: string[]; kind?: "kiro"; detected?: boolean }
// Window API exposed by the Electron preload script via contextBridge

import type { OperationsSnapshot } from "./operations";
import type { AccessVaultBridge } from "./access-vault";
import type { GitDigestBridge } from "./git-digest";
import type { NativeSession, NativeResumePane } from "./native-session";
import type { AgentsBridge } from "./agents";
import type { ProjectsBridge } from "./projects";
import type { FolderAccessPolicy, FolderAccessSupport } from "./folder-access";
import type { AudioConfig } from "./ipc/audio";
import type { Provider as IpcProvider } from "./ipc/provider";

export interface AuthStatus {
  authenticated: boolean;
  email?: string;
  reason?: "no_license" | "license_unavailable" | "session_expired" | "auth_failed";
}

export interface PtyConfig {
  accountId?: string;
  accountLabel?: string;
  paneId?: string;
  restoreAgentId?: string;
  backgroundAgentId?: string;
  deferCodexStart?: boolean;
  effort?: "low" | "medium" | "high";
  activityId?: string;
  agent: string;
  cwd?: string;
  workspacePath?: string;
  args?: string[];
  session?: Session;
  claudeSessionId?: string;
  providerId?: string;
  model?: string;
  permissionMode?: string;
  role?: string;
  sessionContext?: string;
  initialPrompt?: string;
  /** Nome do pane e do agente (C2). */
  label?: string;
  agentName?: string;
  /** Skills liberadas; ausente = todas. */
  allowedSkills?: string[];
  /** Acesso a pastas (C5). */
  folderAccess?: FolderAccessPolicy;
  env?: Record<string, string>;
}

export interface PtyInfo {
  paneId: string;
  ssh?: true;
  agent: string;
  cwd: string;
  workspacePath?: string;
  args?: string[];
  session?: Session;
  claudeSessionId?: string;
  providerId?: string;
  model?: string;
  label?: string;
  taskType?: string;
  effort?: string;
  accountLabel?: string;
}

export interface PaneMeta {
  paneId: string;
  label?: string;
  taskType?: string;
  effort?: string;
  accountLabel?: string;
  handoffStatus?: "done" | "blocked" | "error" | "rejected" | (string & {});
  evidence?: string;
  contractStatus?: "none" | "passed" | "failed";
}

export type HarnessResult<T> = ({ ok: true } & T) | ({ ok: false; error?: string } & Partial<T>);

export type AccountCli = "claude" | "codex";

export interface UsageWindow {
  id: "5h" | "7d";
  label: string;
  usedPct: number | null;
  tokens: number | null;
  resetsAt: number | null;
  source: "medido" | "estimado";
  origin?: "provider" | "session";
}

export interface CliAccount {
  id: string;
  cli: AccountCli;
  label: string;
  configDir: string;
  isDefault: boolean;
}

export interface AccountStatus extends Omit<CliAccount, "cli"> {
  /** "antigravity" só informa cota: não tem várias contas nem trava. */
  cli: AccountCli | "antigravity";
  /** Limites separados por família de modelos na mesma conta. */
  modelGroup?: boolean;
  locked: boolean;
  loggedIn: boolean;
  /** Já esteve conectada e o login caiu; diferente de nunca ter entrado. */
  sessionEnded?: boolean;
  windows: UsageWindow[];
  usedPct: number | null;
}

export interface CatalogItem {
  kind: "skill" | "agent";
  name: string;
  description: string;
  installedIn: { cli: string; path: string }[];
  disabled: boolean;
  category: string | null;
  builtin: boolean;
  allowedSkills?: string[];
}

export type MediaKind = "image" | "video";

export interface MediaItem {
  name: string;
  path: string;
  kind: MediaKind;
  createdAt: number;
  url: string;
}

export interface AgentMessage {
  id: string;
  from_pane: string;
  to_pane: string;
  content: string;
  type: string;
  task_id?: string | null;
  parent_id?: string | null;
  workspace?: string | null;
  read: number;
  created_at: number;
}

export interface Session extends NativeSession {}

export interface Provider extends IpcProvider {
  name?: string;
  apiKey?: string;
  model?: string;
  templateId?: string;
}

export type ProviderTemplate = import("./ipc/provider").ProviderTemplate;

export interface ProviderTemplateField {
  key: string;
  label: string;
  type: "text" | "password" | "select";
  required?: boolean;
  options?: string[];
}

export interface SessionHistoryEntry {
  id: string;
  workspacePath: string;
  savedAt: number;
  panes: NativeResumePane[];
  pane_id?: string;
  label?: string;
  agent?: string;
  model?: string;
  provider_id?: string;
  workspace?: string;
  started_at?: number;
  ended_at?: number;
  duration_ms?: number;
  exit_code?: number;
  output_preview?: string;
}

export interface Squad {
  id: string;
  name: string;
  description?: string;
  mode?: "sequential" | "parallel" | "auto";
  orchestrator: {
    providerId?: string;
    model?: string;
    cli?: string;
    effort?: "low" | "medium" | "high";
    allowedSkills?: string[] | null;
  };
  orchestratorInstructions?: string;
  orchestratorAllowedSkills?: string[] | null;
  nativeInstructions?: string;
  agents: SquadAgent[];
  createdAt: number;
  updatedAt?: number;
}

export interface SquadAgent {
  id: string;
  agentName: string;
  category?: string;
  cli: string;
  model?: string;
  providerId?: string;
  effort?: "low" | "medium" | "high";
  allowedSkills?: string[] | null;
  delegateOnly?: boolean;
  invocable?: string;
  leaf?: boolean;
}

/** Resultado de cli.installCli / cli.installTool. error já vem traduzido. */
export interface CliInstallResult {
  ok: boolean;
  error?: string;
  code?: "accessDenied" | "elevationDeclined" | "timeout" | "download" | "failed" | "unsupported" | "wingetMissing";
  /** Por usuário não bastou: ofereça instalar como administrador, com confirmação. */
  needsAdmin?: boolean;
  elevated?: boolean;
  info?: object;
}

export interface SkillManifest {
  id: string;
  name: string;
  type: "prompt" | "squad";
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  entrypoint: string;
  tools?: string[];
}

export interface MarketplaceSkill extends SkillManifest {
  source: string;
  sourceId: string;
  sourceUrl: string;
  installed: boolean;
  scope?: string;
  localId?: string;
  path?: string;
}

export interface MarketplaceIndex {
  ok: boolean;
  index: { skills: MarketplaceSkill[] };
  installed: MarketplaceSkill[];
  /** Busca enviada ao skills.sh, quando houve. */
  query?: string;
  sources: Array<{
    id: string;
    name: string;
    url: string;
    status: "online" | "cached" | "unavailable";
    fetchedAt?: string;
    error?: string;
  }>;
  error?: string;
}

export interface Task {
  id: string;
  name?: string;
  label: string;
  status: "pending" | "running" | "done" | "error";
  column?: string;
  priority?: string;
  assigned_to?: string;
  description?: string;
  mission_id?: string;
  result?: string;
  interruptedByRestart?: boolean;
  workspacePath?: string;
  paneId?: string;
  activityId?: string;
  createdAt: number;
  updatedAt?: number;
}

export interface TasksState {
  tasks: Task[];
}

export interface WorkspaceConfig {
  [key: string]: unknown;
}

export interface AppConfig {
  theme?: "dark" | "light";
  autoRestore?: boolean;
  /** false: os agentes salvos só abrem com um clique ou quando outro agente escreve para eles. */
  openAgentsOnStart?: boolean;
  agentCommandApproval?: "always" | "ask";
  agentFullSystemAccess?: boolean;
  preferredAgent?: string;
  notifications?: {
    onTaskComplete?: boolean;
    onMessage?: boolean;
    onBuildResult?: boolean;
  };
  [key: string]: unknown;
}

export interface LogEntry {
  level: string;
  message: string;
  timestamp: string;
  data?: unknown;
}

export interface UpdateInfo {
  version: string;
  releaseDate?: string;
  releaseNotes?: string;
}

export interface DownloadProgress {
  percent: number;
  bytesPerSecond: number;
  total: number;
  transferred: number;
}

export interface DiagnosticsSnapshot {
  panes: unknown[];
  processes: unknown[];
  memory: unknown;
  [key: string]: unknown;
}

export interface McpStatus {
  active: boolean;
  port: number | null;
  route: string | null;
  toolCount: number;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  extension?: string;
}

export interface NetworkEntry {
  id: string;
  timestamp: number;
  method: string;
  url: string;
  status: number;
  duration?: number;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  requestBody?: string;
  responseBody?: string;
  error?: string;
}

export interface ConsoleEntry {
  id: string;
  timestamp: number;
  level: "log" | "warn" | "error";
  message: string;
  source?: string;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementInfo {
  selector: string;
  tag: string;
  role?: string;
  text?: string;
  value?: string;
  href?: string;
  id?: string;
  classes: string[];
  attributes: Record<string, string>;
  bounds: Bounds;
  visible: boolean;
  disabled: boolean;
  checked?: boolean;
  focused: boolean;
}

export interface Annotation {
  type: "box" | "arrow" | "text";
  x: number;
  y: number;
  w?: number;
  h?: number;
  label?: string;
  color?: string;
}

export interface CostModelSummary {
  cost: number;
  inputTokens: number;
  outputTokens: number;
  sessions: number;
}

export interface CostSummaryData {
  totalCost: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  byModel: Record<string, CostModelSummary>;
  byAgent: Record<string, CostModelSummary>;
}

export interface StoredNotification {
  id: string;
  type: string;
  title: string;
  body?: string;
  level: string;
  provider?: string;
  read: boolean;
  created_at: number;
}

export interface CostBudget {
  dailyLimit: number;
  monthlyLimit: number;
  spentToday: number;
  spentMonth: number;
  lastReset: number;
}

export interface CostAlert {
  timestamp: number;
  type: string;
  message: string;
  sessionId?: string;
  cost?: number;
}

export interface CostTaskEntry {
  taskId: string | null;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  sessions: number;
  model: string;
  agentId?: string;
  startedAt: number;
}

export interface CostTaskSummaryData {
  tasks: CostTaskEntry[];
  totalTasks: number;
}

export interface TokenCounts {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  cost_usd: number;
}

export interface CodebrainApp {
  /** Idioma da interface (C3). */
  i18n?: {
    setLocale: (code: string) => Promise<string>;
    getLocale: () => Promise<{ locale: string; available: string[] }>;
  };
  app: {
    version: () => Promise<string>;
    copyToClipboard: (text: string) => Promise<boolean>;
    readFromClipboard: () => Promise<string>;
    onReloadShortcut: (callback: () => void) => () => void;
    reloadShell: () => Promise<void>;
    setZoomFactor: (factor: number) => Promise<number>;
    setWindowTheme: (theme: "dark" | "light") => Promise<boolean>;
    openExternal?: (url: string) => Promise<boolean>;
  };
  auth: {
    status: () => Promise<AuthStatus>;
    profile: () => Promise<{ email: string; [key: string]: unknown }>;
    logout: () => Promise<void>;
    openLogin: () => Promise<void>;
    openSignup: () => Promise<void>;
    openTerms: () => Promise<void>;
    openPrivacy: () => Promise<void>;
    openBilling: () => Promise<void>;
    onAuthSuccess: (callback: (data: { email: string }) => void) => () => void;
    onAuthState: (callback: (state: AuthStatus) => void) => () => void;
    onAuthenticating: (callback: (data: { email: string }) => void) => () => void;
  };
  workspaces: {
    recent: () => Promise<string[]>;
    touch: (path: string) => Promise<void>;
    remove: (path: string) => Promise<{ ok: boolean; error?: string }>;
  };
  agents: AgentsBridge;
  goals?: import("./goals").GoalsBridge;
  mcpSettings?: import("./mcp-settings").McpSettingsBridge;
  gitBranches?: import("./git-branches").GitBranchesBridge;
  localImports?: import("./local-imports").LocalImportsBridge;
  teams: import("./teams").TeamsBridge;
  projects?: ProjectsBridge;
  pty: {
    spawn: (config: PtyConfig) => Promise<{
      ok: boolean;
      deferred?: boolean;
      paneId?: string;
      agent?: string;
      providerId?: string;
      model?: string;
      cwd?: string;
      missionId?: string;
      promptSubmitted?: boolean;
      promptError?: string;
      error?: string;
    }>;
    write: (paneId: string, data: string) => Promise<{ ok: boolean; error?: string }>;
    read: (paneId: string, lastN?: number) => Promise<string[]>;
    readRaw: (paneId: string, lastN?: number) => Promise<Uint8Array>;
    readRawText: (paneId: string) => Promise<string>;
    replaySshOutput: (paneId: string, requestId: string) => Promise<boolean>;
    kill: (paneId: string) => Promise<void>;
    hibernate: (paneId: string) => Promise<{ ok: boolean; error?: string }>;
    wake: (paneId: string) => Promise<{ ok: boolean; error?: string }>;
    detach: (paneId: string) => Promise<{ ok: boolean; error?: string }>;
    list: () => Promise<PtyInfo[]>;
    resize: (paneId: string, cols: number, rows: number) => Promise<void>;
    getRole: (paneId: string) => Promise<{ ok: boolean; role: string | null; missionId: string | null; error?: string }>;
    onOutput: (callback: (paneId: string, data: string, echo?: boolean, replayId?: string) => void, expectedReplayId?: string) => () => void;
    onExit: (callback: (paneId: string, exitCode: number) => void) => () => void;
    onPaneAdded: (callback: (info: PtyInfo) => void) => () => void;
    onPaneRemoved: (callback: (info: { paneId: string }) => void) => () => void;
    onPaneReattached: (callback: (paneId: string) => void) => () => void;
    onPaneSession: (callback: (info: { paneId: string; session?: Session; claudeSessionId?: string }) => void) => () => void;
  };
  pane: {
    onMeta: (callback: (meta: PaneMeta) => void) => () => void;
  };
  harness: {
    getTable: () => Promise<HarnessResult<{ table: any }>>;
    saveTable: (table: any) => Promise<HarnessResult<{ table: any }>>;
    receipts: (args: { workspace?: string | null }) => Promise<HarnessResult<{ receipts: any[] }>>;
    deciderProviders: () => Promise<HarnessResult<{ providers: { id: string; label: string; models: string[]; transport?: "cli" | "api"; cli?: string; authentication?: "existing-login" }[] }>>;
    testDecider: (args: { prompt: string }) => Promise<{ ok: boolean; decision: any | null; reason: string | null; taskName?: string; error?: string }>;
  };
  findings: {
    list: (args: { workspace: string; status?: string }) => Promise<HarnessResult<{ findings: any[] }>>;
    update: (args: { workspace: string; id: string; status: string; actor?: string; note?: string; commit?: string; evidence?: string }) => Promise<{ ok: boolean; id?: string; status?: string; error?: string }>;
    stats: (args: { workspace: string }) => Promise<HarnessResult<{ counts: Record<string, number> }>>;
  };
  agentCatalog: {
    scan: (args?: { workspace?: string | null }) => Promise<HarnessResult<{ items: CatalogItem[] }>>;
    setMeta: (args: { kind: "skill" | "agent"; name: string; disabled?: boolean; category?: string | null; allowedSkills?: string[] | null }) => Promise<{ ok: boolean; error?: string }>;
    copyTo: (args: { name: string; cli: string; workspace?: string | null; kind?: "skill" | "agent" }) => Promise<{ ok: boolean; copied?: string[]; mode?: "native-skill" | "skill-persona" | "codebrain-files"; error?: string }>;
  };
  accounts: {
    list: () => Promise<HarnessResult<{ accounts: AccountStatus[] }>>;
    add: (args: { cli: AccountCli; label: string }) => Promise<HarnessResult<{ account: CliAccount }>>;
    remove: (args: { id: string }) => Promise<{ ok: boolean; error?: string }>;
    lock: (args: { cli: AccountCli; id: string | null }) => Promise<{ ok: boolean; error?: string }>;
    login: (args: { id: string; cwd?: string }) => Promise<HarnessResult<{ paneId: string }>>;
  };
  media: {
    providers: () => Promise<HarnessResult<{ providers: { id: string; label: string; kinds: MediaKind[] }[] }>>;
    list: (args: { workspace: string }) => Promise<HarnessResult<{ items: MediaItem[] }>>;
    generate: (args: { kind: MediaKind; prompt: string; provider?: string; size?: string; style?: string; workspace: string }) => Promise<{ ok: boolean; path?: string; relativePath?: string; kind?: MediaKind; provider?: string; model?: string; error?: string }>;
  };
  gitDigest: GitDigestBridge;
  chat: import("./chat").ChatBridge;
  usage: import("./usage").UsageBridge;
  conversation: {
    list: (args: { paneId: string; workspace?: string; limit?: number }) => Promise<{ ok: boolean; messages?: AgentMessage[]; count?: number; error?: string }>;
    send: (args: { toPane: string; content: string; workspace?: string; parentId?: string }) => Promise<{ ok: boolean; id?: string; error?: string }>;
    onUpdated: (callback: (paneId: string) => void) => () => void;
  };
  operations: {
    snapshot: (args?: { workspace?: string; limit?: number }) => Promise<OperationsSnapshot>;
    archive: (args: { workspace: string; missionId: string; confirmedActive?: boolean }) => Promise<{ ok: boolean; error?: string; requiresConfirmation?: boolean; activePaneIds?: string[] }>;
    onUpdated: (callback: (info: { workspace?: string; at: number }) => void) => () => void;
  };
  accessVault: AccessVaultBridge;
  access?: import("./access").AccessBridge;
  workspace: {
    open: () => Promise<string | null>;
    set: (dir: string) => Promise<void>;
    save: (config: WorkspaceConfig) => Promise<void>;
    preparationStatus: (workspace: string) => Promise<{ ok: boolean; initialized: boolean; workspace: string; stack: string[]; commands: string[]; skills: { id: string; title: string; guidance: string }[]; files: string[]; git: boolean; error?: string }>;
    prepare: (args: { workspace: string; createCommit?: boolean }) => Promise<{ ok: boolean; initialized: boolean; workspace: string; stack: string[]; commands: string[]; skills: { id: string; title: string; guidance: string }[]; files: string[]; git: boolean; created?: string[]; commit?: string; commitError?: string; error?: string }>;
    scan: (path: string) => Promise<FileEntry[]>;
    detect: (dir?: string) => Promise<{ path: string; autoDetected: boolean; fromRecent?: boolean; fallback?: boolean } | null>;
  };
  session: {
    resumeHarnesses: () => Promise<{ id: string; evidence: string }[]>;
    load: (workspacePath: string) => Promise<unknown>;
    loadAll: (workspacePath: string) => Promise<SessionHistoryEntry[]>;
    clear: (workspacePath: string) => Promise<void>;
    deleteOne: (workspacePath: string, sessionId: string) => Promise<{ ok: boolean; error?: string }>;
    saveSnapshot: (workspacePath: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
    loadSnapshot: (workspacePath: string) => Promise<{ ok: boolean; snapshot?: unknown; error?: string }>;
    export: (opts: { paneId?: string; format: "markdown" | "json"; includeAll?: boolean }) => Promise<{ ok: boolean; path?: string; error?: string }>;
  };
  claude: {
    summary: (sessionId: string) => Promise<string>;
    sessions: (workspacePath: string) => Promise<unknown[]>;
  };
  files: {
    list: (workspacePath: string, subPath?: string) => Promise<{ ok: boolean; items: FileEntry[]; error?: string }>;
    read: (workspacePath: string, relPath: string) => Promise<string>;
    write: (workspacePath: string, relPath: string, content: string) => Promise<void>;
    pathForFile: (file: File) => string;
    saveDropped: (name: string, bytes: ArrayBuffer) => Promise<string>;
  };
  customAcp: {
    list: () => Promise<CustomAcpAgent[]>;
    models: (id: string, paneId?: string) => Promise<string[]>;
    save: (draft: Omit<CustomAcpAgent, "id"> & { id?: string }) => Promise<{ ok: boolean; error?: string; agent?: CustomAcpAgent }>;
    delete: (id: string) => Promise<{ ok: boolean }>;
  };
  providers: {
    list: () => Promise<Provider[]>;
    templates: () => Promise<ProviderTemplate[]>;
    save: (provider: Provider) => Promise<{ ok: boolean; error?: string }>;
    delete: (id: string) => Promise<{ ok: boolean; error?: string }>;
    testToken: (args: { providerId: string; token: string } | { type: string; host: string; baseUrl: string; token: string }) => Promise<{ ok: boolean; error?: string; status?: number; reason?: string; hint?: string }>;
    listModels: (args: { baseUrl: string; apiKey: string; type: string }) => Promise<{ ok: boolean; models?: string[]; error?: string }>;
    listOpenRouterModels: () => Promise<{ ok: boolean; models?: Array<{ id: string; name: string; context_length: number; pricing?: { prompt: number; completion: number } }>; error?: string }>;
    listClaudeOAuthModels: () => Promise<{ ok: boolean; models?: string[]; error?: string }>;
    syncModels: (args?: { providerIds?: string[]; force?: boolean; resetManual?: boolean }) => Promise<{ updated: Array<{ providerId: string; count: number; source: string }>; failed: Array<{ providerId: string; error: string }>; skipped?: Array<{ providerId: string; reason?: string }> }>;
    healthCheck: (args: { baseUrl: string; apiKey: string; type: string; model?: string }) => Promise<{ ok: boolean; status: string; checks: Record<string, unknown>; warnings: string[]; error?: string }>;
    onUpdated: (callback: (providers: Provider[]) => void) => () => void;
  };
  diagnostics: {
    snapshot: () => Promise<DiagnosticsSnapshot>;
    perfSnap: () => Promise<{
      totalRssMB: number;
      electronRssMB: number;
      panesRssMB: number;
      otherRssMB: number;
      processTreeAvailable: boolean;
      paneCount: number;
      panes: Array<{ paneId: string; agent: string; model?: string | null; pid: number | null; rssMB: number | null }>;
    }>;
  };
  /** Monitor de FPS e travamentos. Existe apenas em modo dev. */
  devPerf?: {
    drain: () => {
      calls: Array<{ channel: string; start: number; ms: number; ok: boolean }>;
      incoming: Array<{ channel: string; count: number; chars: number; ms: number }>;
    };
    main: () => Promise<{
      loop: { mean: number; p50: number; p99: number; max: number };
      utilization: number;
      stalls: Array<{ at: number; ms: number }>;
      processes: Array<{ pid: number; type: string; name?: string; cpu: number; memMB: number }>;
    }>;
    save: (json: string) => Promise<{ ok: boolean }>;
  };
  tokens: {
    byPane: (args: { paneId: string }) => Promise<{ ok: boolean; data?: TokenCounts | null; error?: string }>;
    byMission: (args: { missionId?: string; paneIds: string[] }) => Promise<{ ok: boolean; data?: TokenCounts; error?: string }>;
    byWorkspace: (args: { workspacePath: string; sinceMs?: number }) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  };
  mcp: {
    status: () => Promise<McpStatus>;
  };
  skill: {
    status: () => Promise<{ installed: boolean }>;
    list: () => Promise<string[]>;
    openFolder: () => Promise<void>;
    install: () => Promise<{ ok: boolean; action?: string; path?: string; error?: string }>;
    uninstall: () => Promise<{ ok: boolean; error?: string }>;
    listInstalled: (args?: { type?: string }) => Promise<Array<{ manifest: SkillManifest; path: string }>>;
    get: (args: { id: string }) => Promise<{ ok: boolean; manifest?: SkillManifest; content?: Record<string, string>; error?: string }>;
    installFromRegistry: (args: { id: string; targets?: SkillInstallTarget[] }) => Promise<SkillInstallResult>;
    uninstallSkill: (args: { id: string }) => Promise<{ ok: boolean; error?: string }>;
    sync: (args: { direction: "pull" | "push" }) => Promise<SkillUpdateResult>;
    registryIndex: (args?: { query?: string; refresh?: boolean }) => Promise<MarketplaceIndex>;
    details: (args: { id: string }) => Promise<{ ok: true; id: string; description: string; url: string } | { ok: false; error: string }>;
    claudeConfigStatus: () => Promise<{ installed: boolean }>;
    installClaudeConfig: () => Promise<{ ok: boolean; path?: string; error?: string }>;
    uninstallClaudeConfig: () => Promise<{ ok: boolean; error?: string }>;
    openClaudeConfigFolder: () => Promise<void>;
  };
  audio: {
    getConfig: () => Promise<AudioConfig>;
    saveConfig: (
      patch: Partial<AudioConfig>,
    ) => Promise<{ ok: boolean; config?: AudioConfig; error?: string }>;
    transcribe: (args: {
      bytes: ArrayBuffer;
      mimeType?: string;
      context?: string;
      preserveLanguage?: boolean;
    }) => Promise<{ ok: boolean; text?: string; error?: string }>;
    hardwareInfo: () => Promise<{
      ok: boolean;
      hardware?: {
        cpuModel: string;
        cpuCores: number;
        totalRamGb: number;
        tier: "strong" | "ok" | "weak";
        recommendation: "local";
        reason: string;
        recommendedModel: "tiny" | "base" | "small" | "medium" | "large-v3";
      };
      error?: string;
    }>;
    installWhisper: (args: {
      targetDir?: string;
      model?: "tiny" | "base" | "small" | "medium" | "large-v3";
    }) => Promise<{
      ok: boolean;
      output?: string;
      error?: string;
      warnings?: string[];
      config?: AudioConfig;
    }>;
    onInstallProgress: (cb: (line: string) => void) => () => void;
  };
  workspaceConfig: {
    get: (wsPath: string) => Promise<WorkspaceConfig>;
    set: (wsPath: string, cfg: WorkspaceConfig) => Promise<void>;
  };
  appConfig: {
    get: () => Promise<AppConfig>;
    set: (patch: Partial<AppConfig>) => Promise<void>;
  };
  shells: {
    list: () => Promise<string[]>;
  };
  recipe: {
    enrichCatalog: (args?: { model?: string; force?: boolean }) => Promise<{
      ok: boolean;
      data?: Array<{ name: string; kind: "agent" | "skill"; role: string; blurb: string }>;
      cached?: boolean;
      fallback?: boolean;
      error?: string;
    }>;
    propose: (args?: { model?: string; agents?: string[]; skills?: string[]; llms?: string[] }) => Promise<{
      ok: boolean;
      data?: Array<{
        name: string;
        deliverable: string;
        favoriteModel: string;
        questions: string[];
        steps: Array<{
          role: string;
          skill: string;
          agent: string;
          model: string;
          produces: string;
          parallel: boolean;
          gap?: string;
        }>;
        delivery: string;
      }>;
      error?: string;
    }>;
    getCatalog: () => Promise<{
      ok: boolean;
      data?: { version: number; updatedAt: string | null; items: Array<{ name: string; kind: string; role: string; blurb: string }> };
    }>;
    save: (args: { recipe: any }) => Promise<{ ok: boolean; key?: string; name?: string; error?: string }>;
    list: () => Promise<{ ok: boolean; data?: any[] }>;
    delete: (args: { name: string }) => Promise<{ ok: boolean; error?: string }>;
    ingredients: () => Promise<{
      ok: boolean;
      data?: { agents: string[]; skills: string[]; llms: string[] };
    }>;
  };
  cron: {
    create: (args: { name: string; schedule: string; task_prompt: string; agent?: string; model?: string; label?: string; workspace?: string }) => Promise<{
      ok: boolean;
      id?: string;
      nextFireAt?: number | null;
      error?: string;
    }>;
    list: (args?: { workspace?: string; status?: string }) => Promise<{
      ok: boolean;
      jobs?: Array<{
        id: string;
        name: string;
        schedule: string;
        status: "active" | "paused";
        workspace: string | null;
        task_prompt: string;
        agent: string;
        model: string | null;
        label: string | null;
        next_fire_at: number | null;
        last_fired_at: number | null;
        last_error: string | null;
        created_at: number;
        updated_at: number;
      }>;
      error?: string;
    }>;
    delete: (args: { id: string }) => Promise<{ ok: boolean; error?: string }>;
    update: (args: { id: string; name?: string; schedule?: string; status?: string; task_prompt?: string; agent?: string; model?: string; label?: string }) => Promise<{ ok: boolean; error?: string }>;
  };
  cli: {
    detect: () => Promise<{ found: boolean; path?: string }>;
    redetect: () => Promise<{ found: boolean; path?: string }>;
    install: () => Promise<{ ok: boolean; error?: string; info?: object }>;
    /** elevated só depois de o usuário confirmar o pedido de administrador. */
    installCli: (cli: string, options?: { elevated?: boolean }) => Promise<CliInstallResult>;
    installTool: (tool: "gh" | "glab" | "gcloud" | "aws", options?: { elevated?: boolean }) => Promise<CliInstallResult>;
    registry: () => Promise<Array<{
      id: string;
      label: string;
      found: boolean;
      path?: string;
      version?: string;
      verified: boolean;
      supportedPlatforms?: string[];
      capabilities: Record<"model" | "effort" | "systemPrompt" | "mcp" | "resume" | "multiAccount" | "skills" | "skipPermissions", boolean>;
      loginCommand: string | null;
      docsUrl: string;
      folderAccess?: FolderAccessSupport;
    }>>;
    ping9Router: (baseUrl?: string) => Promise<{ ok: boolean; baseUrl?: string; modelCount?: number; error?: string }>;
  };
  remoteBridge: {
    start: (args?: { port?: number }) => Promise<{ ok: boolean; data?: { port: number; bindAddr: string; alreadyRunning?: boolean }; error?: string }>;
    stop: () => Promise<{ ok: boolean; error?: string }>;
    status: () => Promise<{ ok: boolean; data?: { running: boolean; port: number; bindAddr: string; connectedClients: number; authenticatedClients: number; pairCode: { code: string; expiresAt: number }; tokenCount: number }; error?: string }>;
    pairCode: () => Promise<{ ok: boolean; data?: { code: string; expiresAt: number }; error?: string }>;
    revokeTokens: () => Promise<{ ok: boolean; error?: string }>;
  };
  discord: {
    updatePresence: (args: { details: string; state?: string }) => Promise<{ ok: boolean; connected?: boolean; error?: string }>;
    status: () => Promise<{ connected: boolean; clientId: string }>;
    setClientId: (clientId: string) => Promise<{ ok: boolean; error?: string }>;
  };
  office?: {
    /** pane_send_message entre dois panes (só from/to/type, sem o conteúdo). */
    onMessage: (callback: (event: { id: string; from: string; to: string; type: string; timestamp: number }) => void) => () => void;
  };
  tasks: {
    start: (args: import("./local-task").StartLocalTask) => Promise<import("./local-task").StartLocalTaskResult>;
    list: (opts: { workspace: string; mission_id?: string }) => Promise<{ ok: boolean; workspace: string | null; tasks: Task[]; activeTaskId: string | null; error?: string }>;
    clear: (args: { workspace: string; scope: "done" | "all"; ids: string[] }) => Promise<{ ok: boolean; workspace: string | null; deleted: number; error?: string }>;
    onUpdated: (cb: (state: { workspace?: string | null; at: number }) => void) => () => void;
  };
  squads: {
    list: () => Promise<Squad[]>;
    save: (squad: Squad) => Promise<{ ok: boolean; error?: string }>;
    delete: (id: string) => Promise<{ ok: boolean; error?: string }>;
    onUpdated: (cb: (squads: Squad[]) => void) => () => void;
  };
  browser: {
    // Navigation
    navigate(url: string, paneId?: string): Promise<{ ok: boolean; finalUrl?: string; title?: string }>;
    open(url: string): Promise<{ ok: boolean; paneId?: string; finalUrl?: string }>;
    back(paneId?: string): Promise<{ ok: boolean }>;
    forward(paneId?: string): Promise<{ ok: boolean }>;
    reload(hard?: boolean, paneId?: string): Promise<{ ok: boolean }>;
    // DOM reading
    getHtml(selector?: string, paneId?: string): Promise<{ ok: boolean; html?: string; lengthChars?: number }>;
    getText(selector?: string, paneId?: string): Promise<{ ok: boolean; text?: string }>;
    getA11yTree(maxDepth?: number, paneId?: string): Promise<{ ok: boolean; tree?: unknown }>;
    findByText(text: string, role?: string, exact?: boolean, paneId?: string): Promise<{ ok: boolean; elements?: ElementInfo[] }>;
    getElement(selector: string, paneId?: string): Promise<{ ok: boolean; element?: ElementInfo }>;
    getUrl(paneId?: string): Promise<{ ok: boolean; url?: string; title?: string }>;
    // DOM interaction
    click(selector: string, paneId?: string): Promise<{ ok: boolean; error?: string }>;
    fill(selector: string, value: string, clearFirst?: boolean, paneId?: string): Promise<{ ok: boolean; error?: string }>;
    select(selector: string, valueOrText: string, paneId?: string): Promise<{ ok: boolean; selectedValue?: string }>;
    check(selector: string, checked?: boolean, paneId?: string): Promise<{ ok: boolean; isChecked?: boolean }>;
    clear(selector: string, paneId?: string): Promise<{ ok: boolean; error?: string }>;
    focus(selector: string, paneId?: string): Promise<{ ok: boolean; error?: string }>;
    hover(selector: string, paneId?: string): Promise<{ ok: boolean; bounds?: Bounds }>;
    // Coordinate interaction
    clickAt(x: number, y: number, button?: string, paneId?: string): Promise<{ ok: boolean; elementAtPoint?: ElementInfo }>;
    hoverAt(x: number, y: number, paneId?: string): Promise<{ ok: boolean; elementAtPoint?: ElementInfo }>;
    drag(x1: number, y1: number, x2: number, y2: number, steps?: number, paneId?: string): Promise<{ ok: boolean }>;
    scroll(selector: string | undefined, direction: string, amount: number, paneId?: string): Promise<{ ok: boolean; scrollY?: number; scrollX?: number }>;
    // Keyboard
    type(text: string, delayMs?: number, paneId?: string): Promise<{ ok: boolean }>;
    key(key: string, paneId?: string): Promise<{ ok: boolean }>;
    shortcut(keys: string, paneId?: string): Promise<{ ok: boolean }>;
    // Wait
    waitFor(selector: string, timeoutMs?: number, paneId?: string): Promise<{ ok: boolean; found?: boolean; timedOut?: boolean; waitedMs?: number }>;
    waitForText(text: string, selector?: string, timeoutMs?: number, paneId?: string): Promise<{ ok: boolean; found?: boolean; timedOut?: boolean }>;
    waitForUrl(pattern: string, timeoutMs?: number, paneId?: string): Promise<{ ok: boolean; matched?: boolean; finalUrl?: string }>;
    waitForLoad(timeoutMs?: number, paneId?: string): Promise<{ ok: boolean; loadTimeMs?: number }>;
    // Screenshots
    screenshot(fullPage?: boolean, paneId?: string): Promise<{ ok: boolean; path?: string }>;
    screenshotElement(selector: string, paneId?: string): Promise<{ ok: boolean; path?: string; bounds?: Bounds }>;
    annotate(screenshotPath: string, annotations: Annotation[]): Promise<{ ok: boolean; path?: string }>;
    // Eval
    eval(js: string, paneId?: string): Promise<{ ok: boolean; result?: unknown; error?: string }>;
    // Logs
    consoleLog(level?: string, sinceMs?: number, limit?: number, paneId?: string): Promise<{ ok: boolean; entries?: ConsoleEntry[]; total?: number }>;
    clearConsole(): Promise<{ ok: boolean }>;
    networkLog(urlFilter?: string, method?: string, status?: string, sinceMs?: number, limit?: number, paneId?: string): Promise<{ ok: boolean; entries?: NetworkEntry[]; total?: number }>;
    networkWait(pattern: string, method?: string, timeoutMs?: number): Promise<{ ok: boolean; entry?: NetworkEntry | null; timedOut?: boolean }>;
    clearNetwork(): Promise<{ ok: boolean }>;
    // Send console entry from renderer to main
    reportConsoleEntry(entry: ConsoleEntry): void;
    // Send network entry from JS interceptor to main process
    reportNetworkEntry(entry: NetworkEntry): void;
    // Register/unregister browser pane IDs with main process
    registerPane(paneId: string, workspacePath?: string): void;
    unregisterPane(paneId: string): void;
    // Events
    onNetworkEntry(cb: (entry: NetworkEntry) => void): () => void;
    onConsoleEntry(cb: (entry: ConsoleEntry) => void): () => void;
  };
  cost: {
    summary: (opts?: { workspace?: string; sessionId?: string; period?: "today" | "week" | "month" | "all" }) => Promise<{ ok: boolean; data?: CostSummaryData }>;
    taskSummary: (opts?: { workspace?: string; period?: "today" | "week" | "month" | "all" }) => Promise<{ ok: boolean; data?: CostTaskSummaryData }>;
    setBudget: (opts: { workspace: string; dailyLimit?: number; monthlyLimit?: number }) => Promise<{ ok: boolean; error?: string }>;
    getBudget: (opts: { workspace: string }) => Promise<{ ok: boolean; data?: CostBudget; error?: string }>;
    getAlerts: (opts?: { limit?: number; type?: string }) => Promise<{ ok: boolean; data?: CostAlert[] }>;
    listModels: () => Promise<{ ok: boolean; data?: Record<string, { input: number; output: number }> }>;
    estimate: (opts: { model: string; inputTokens: number; outputTokens: number }) => Promise<{ ok: boolean; data?: { cost: number }; error?: string }>;
    reset: (opts?: { workspace?: string }) => Promise<{ ok: boolean; cleared?: { sessions: number; alerts: number; budgets: number } }>;
    setModelCost: (opts: { model: string; inputCost: number; outputCost: number }) => Promise<{ ok: boolean; error?: string }>;
    deleteModelCost: (opts: { model: string }) => Promise<{ ok: boolean; error?: string }>;
  };
  notifications: {
    list: (opts?: { limit?: number }) => Promise<{ ok: boolean; notifications?: StoredNotification[]; count?: number; error?: string }>;
    count: () => Promise<{ ok: boolean; count?: number; error?: string }>;
    markRead: (args: { id: string }) => Promise<{ ok: boolean; error?: string }>;
    markAllRead: () => Promise<{ ok: boolean; error?: string }>;
    dismiss: (args: { id: string }) => Promise<{ ok: boolean; error?: string }>;
    clear: () => Promise<{ ok: boolean; error?: string }>;
  };
  memory: {
    list: (opts?: Record<string, unknown>) => Promise<any>;
    search: (opts: Record<string, unknown>) => Promise<any>;
    read: (opts: Record<string, unknown>) => Promise<any>;
    delete: (opts: Record<string, unknown>) => Promise<any>;
    stats: () => Promise<any>;
    maintain: (opts?: { maxWorkingAgeDays?: number; maxWorkingCount?: number; optimize?: boolean }) => Promise<any>;
    listPatterns: (opts?: Record<string, unknown>) => Promise<any>;
    deletePattern: (opts: Record<string, unknown>) => Promise<any>;
  };
  notify: (title: string, body: string) => void;
  log: {
    list: (opts?: Record<string, unknown>) => Promise<LogEntry[]>;
    onAppended: (callback: (entry: LogEntry) => void) => () => void;
  };
  update: {
    check: () => Promise<void>;
    install: () => Promise<{ ok: boolean; error?: string }>;
    onChecking: (cb: () => void) => () => void;
    onAvailable: (cb: (data: UpdateInfo) => void) => () => void;
    onNone: (cb: () => void) => () => void;
    onProgress: (cb: (data: DownloadProgress) => void) => () => void;
    onDownloaded: (cb: (data: UpdateInfo) => void) => () => void;
    onError: (cb: (data: { message: string }) => void) => () => void;
    onInstalling: (cb: () => void) => () => void;
  };
}

declare global {
  interface Window {
    codeBrainApp: CodebrainApp;
  }
}
