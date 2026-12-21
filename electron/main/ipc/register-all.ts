import type { AppContext } from "../context";
import { registerAppHandlers } from "./register-app";
import { registerPaneHandlers } from "./register-pane";
import { registerChatHandlers } from "./register-chat";
import { registerUsageHandlers } from "./register-usage";
import { registerWorkspaceHandlers } from "./register-workspace";
import { registerProviderHandlers } from "./register-providers";
import { registerBrowserHandlers } from "./register-browser";
import { registerAudioHandlers } from "./register-audio";
import { registerSessionHandlers } from "./register-session";
import { registerCliHandlers } from "./register-cli";
import { registerCustomAcpHandlers } from "./register-custom-acp";
import { registerSkillHandlers } from "./register-skill";
import { registerMiscHandlers } from "./register-misc";
import { registerMemoryIpc } from "./register-memory";
import { registerDiscordHandlers } from "./register-discord";
import { registerNotificationHandlers } from "./register-notifications";
import { registerRecipeHandlers } from "./register-recipe";
import { registerRemoteBridgeHandlers } from "./register-remote-bridge";
import { registerCronHandlers } from "./register-cron";
import { registerSquadHandlers } from "./register-squads";
import { registerCostIpc } from "./register-cost";
import { registerOperationsHandlers } from "./register-operations";
import { registerHarnessHandlers } from "./register-harness";
import { registerAccessVaultHandlers } from "./register-access-vault";
import { registerAccessHandlers } from "./register-access";
import { registerOfficeHandlers } from "./register-office";
import { registerI18nHandlers } from "./register-i18n";
import { registerAgentsHandlers } from "./register-agents";
import { registerMcpSettings } from "./register-mcp-settings";
import { registerGoalsHandlers } from "./register-goals";
import { registerGitBranches } from "./register-git-branches";
import { registerLocalImports } from "./register-local-imports";
import { registerTeamsHandlers } from "./register-teams";
import { registerProjectHandlers } from "./register-projects";
import { getAccessVault } from "../services/access-vault-runtime";

export function registerAllIpcHandlers(ctx: AppContext): void {
  // Each group is isolated: a throw in one registration must not abort the
  // rest (previously a failure in an early group silently dropped every
  // handler registered after it — e.g. remote-bridge/cron).
  const groups: [string, (c: AppContext) => void][] = [
    ["i18n", registerI18nHandlers],
    ["app", registerAppHandlers],
    ["pane", registerPaneHandlers],
    ["chat", registerChatHandlers],
    ["usage", registerUsageHandlers],
    ["agents", registerAgentsHandlers],
    ["goals", registerGoalsHandlers],
    ["mcp-settings", registerMcpSettings],
    ["git-branches", registerGitBranches],
    ["local-imports", registerLocalImports],
    ["teams", registerTeamsHandlers],
    ["projects", registerProjectHandlers],
    ["workspace", registerWorkspaceHandlers],
    ["provider", registerProviderHandlers],
    ["browser", registerBrowserHandlers],
    ["audio", registerAudioHandlers],
    ["session", registerSessionHandlers],
    ["cli", registerCliHandlers],
    ["custom-acp", registerCustomAcpHandlers],
    ["skill", registerSkillHandlers],
    ["misc", registerMiscHandlers],
    ["memory", registerMemoryIpc],
    ["discord", registerDiscordHandlers],
    ["notification", registerNotificationHandlers],
    ["recipe", registerRecipeHandlers],
    ["remote-bridge", registerRemoteBridgeHandlers],
    ["cron", registerCronHandlers],
    ["squads", registerSquadHandlers],
    ["cost", registerCostIpc],
    ["operations", registerOperationsHandlers],
    ["harness", registerHarnessHandlers],
    ["office", registerOfficeHandlers],
    ["access-vault", (context) => { registerAccessVaultHandlers(context, { vault: getAccessVault(context) }); }],
    ["access", registerAccessHandlers],
  ];
  for (const [name, fn] of groups) {
    try {
      fn(ctx);
    } catch (err) {
      console.error(`[ipc] FAILED to register "${name}" handlers:`, err);
    }
  }
}
