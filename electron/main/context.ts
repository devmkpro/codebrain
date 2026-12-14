import { BrowserWindow } from "electron";
import * as path from "node:path";
import * as os from "node:os";
import { app } from "electron";

import { PtyManager } from "./pty-manager";
import { ProviderStore } from "./provider-store";
import { WorkspaceConfigStore } from "./workspace-config-store";
import { ConfigStore } from "./config-store";
import { CliDetector } from "./cli-detector";
import { AudioConfigStore } from "./audio-config-store";
import { HooksManager } from "./services/hooks";
import type { ChatService } from "./services/chat/chat-service";
import { createSessionWatchers, type SessionWatcherManager } from "./services/session-watchers";
import { ConversationTurnTracker } from "./services/conversation-turns";
import { NativeSessionStore } from "./services/native-session-store";
import type { NativeSession } from "../../src/types/native-session";

// Keep this dynamic. electron-vite moves this module into out/main/chunks,
// where a source-relative require("../../packages/…") no longer points at the
// application package directory.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createMemoryStore } = require(path.join(app.getAppPath(), "packages", "memory", "store.js"));

export interface McpServerInfo {
  port: number;
  sseUrl: string;
  streamableHttpUrl: string;
  agentStreamableHttpUrl?: (paneId: string) => string;
  listToolNames: () => string[];
  close: () => void;
}

export interface PaneConfig {
  folderAccess?: import("./services/spawn/folder-access").FolderAccessPolicy;
  session?: NativeSession;
  nativeSessionScope?: string;
  permissionMode?: string;
  agent: string;
  cwd: string;
  args: string[];
  providerId?: string;
  model?: string;
  hasAgent?: boolean;
  role?: string;
  squadOrchestratorWorkerId?: string;
  taskId?: string;
  activityId?: string;
  /** ID operacional; consumido pelo harness e pelo registro de atores. */
  missionId?: string;
  uiMissionId?: string;
  workspacePath?: string;
  label?: string;
  taskType?: string;
  effort?: string;
  accountLabel?: string;
  accountId?: string;
  allowedSkills?: string[];
  agentName?: string;
  codebrainContext?: string;
  codebrainCatalogPath?: string;
  parentPaneId?: string;
}

export interface PaneRegistryEntry {
  paneId: string;
  cwd: string;
  spawnedAt: number;
}

export interface ProviderHealth {
  providerId: string;
  successCount: number;
  errorCount: number;
  lastError?: string;
  lastErrorAt?: number;
  lastSuccessAt?: number;
  avgLatencyMs?: number;
}

export interface BrowserPendingEntry {
  resolve: (value: unknown) => void;
  timer: NodeJS.Timeout;
}

export interface NetworkLogEntry {
  id: string;
  timestamp: number;
  method: string;
  url: string;
  status: number;
  [key: string]: unknown;
}

export interface ConsoleLogEntry {
  id: string;
  timestamp: number;
  level: string;
  message: string;
  source?: string;
}

export interface CostTrackerLike {
  listModels: () => unknown;
  summary: (opts: Record<string, unknown>) => unknown;
  setBudget: (opts: Record<string, unknown>) => unknown;
  getBudget: (opts: Record<string, unknown>) => unknown;
  getAlerts: (opts: Record<string, unknown>) => unknown;
  estimateCost: (opts: Record<string, unknown>) => unknown;
  reset: (opts: Record<string, unknown>) => unknown;
  taskSummary: (opts: Record<string, unknown>) => unknown;
  setModelCost: (opts: Record<string, unknown>) => unknown;
  deleteModelCost: (opts: Record<string, unknown>) => unknown;
}

export function createAppContext() {
  const DATA_DIR = app.getPath("userData");
  const PROVIDERS_FILE = path.join(DATA_DIR, "providers.json");
  const WORKSPACES_FILE = path.join(DATA_DIR, "recent-workspaces.json");
  const AUDIO_CONFIG_FILE = path.join(DATA_DIR, "audio-config.json");
  const MEMORY_DB_FILE = path.join(DATA_DIR, "memory.db");

  const memoryStore = createMemoryStore(MEMORY_DB_FILE);

  return {
    // Window
    mainWindow: null as BrowserWindow | null,

    // Workspace state
    currentWorkspacePath: os.homedir(),

    // MCP server state
    mcpServerInfo: null as McpServerInfo | null,
    mcpServerReady: null as Promise<McpServerInfo> | null,


    // Pane tracking
    paneConfigs: new Map<string, PaneConfig>(),
    /** Cache das associações persistidas em configStore.missionAssociations. */
    missionAssociations: new Map<string, string>(),
    paneRegistry: new Map<string, PaneRegistryEntry>(),
    detachedPaneIds: new Set<string>(),
    hibernatedPanes: new Map<string, PaneConfig & { hibernatedAt: number }>(),

    // Provider health tracking
    providerHealth: new Map<string, ProviderHealth>(),

    // Browser state
    browserPending: new Map<string, BrowserPendingEntry>(),
    browserPaneIds: new Set<string>(),
    browserPaneWorkspace: new Map<string, string>(), // paneId → workspace path
    browserNetworkLog: [] as NetworkLogEntry[],
    browserConsoleLog: [] as ConsoleLogEntry[],

    // Singletons
    ptyManager: new PtyManager(),
    /** Criado em registerChatHandlers. */
    chat: undefined as ChatService | undefined,
    providerStore: new ProviderStore(PROVIDERS_FILE),
    workspaceConfigStore: new WorkspaceConfigStore(),
    configStore: new ConfigStore(),
    cliDetector: new CliDetector(),
    audioConfigStore: new AudioConfigStore(AUDIO_CONFIG_FILE),
    memoryStore,
    nativeSessions: new NativeSessionStore(path.join(DATA_DIR, "native-sessions")),
    conversationTurns: new ConversationTurnTracker(),
    paneTranscriptFiles: new Map<string, string>(),
    hooksManager: new HooksManager(),
    sessionWatchers: null as SessionWatcherManager | null,
    // Optional cost-tracking backend (budget/alerts/summary) — not yet wired to
    // a real instance; register-cost.ts falls back to static model pricing when null.
    costTracker: null as CostTrackerLike | null,

    // Paths
    DATA_DIR,
    WORKSPACES_FILE,
    AUDIO_CONFIG_FILE,
  };
}

export type AppContext = ReturnType<typeof createAppContext>;

export function safeSend(ctx: AppContext, channel: string, ...args: unknown[]): void {
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed() && !ctx.mainWindow.webContents.isDestroyed()) {
    ctx.mainWindow.webContents.send(channel, ...args);
  }
}
