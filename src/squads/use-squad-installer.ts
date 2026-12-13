import React from "react";
import { navigateToPane } from "../components/shell/shell-navigation";
import { notify } from "../lib/notify";
import { useNavStore } from "../stores/nav-store";
import { usePanesStore } from "../stores/panes-store";
import { useProvidersStore } from "../stores/providers-store";
import { useWorkspaceStore } from "../stores/workspace-store";
import { useText } from "./i18n";
import {
  installSquad,
  recordInstall,
  type SquadAgentsBridge,
  type SquadInstallResult,
  type SquadModelOverride,
  type SquadSpawnConfig,
} from "./install";
import type { SquadProvider } from "./views";
import type { SquadView } from "./types";
import { useSquadUi } from "./ui/squad-ui-store";

/* Liga a instalaÃ§Ã£o Ã s stores e ao preload do app. */

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function readString(key: string): string | undefined {
  try {
    return localStorage.getItem(key) || undefined;
  } catch {
    return undefined;
  }
}

/** O projeto ativo, pela mesma regra do PaneLauncher (MASTER, pedido 12). */
export function useActiveProject(): { workspace: string | null; openProject: () => Promise<string | null> } {
  const tabs = useNavStore((state: any) => state.tabs) as Array<{ workspacePath: string }>;
  const activeTabIndex = useNavStore((state: any) => state.activeTabIndex) as number;
  const storedWorkspace = useWorkspaceStore((state: any) => state.path) as string | null;
  const [recent, setRecent] = React.useState<string | null>(null);
  const direct = tabs[activeTabIndex]?.workspacePath || storedWorkspace || tabs[tabs.length - 1]?.workspacePath || null;
  React.useEffect(() => {
    if (direct) return;
    let cancelled = false;
    window.codeBrainApp?.workspaces?.recent?.()
      .then((list: unknown) => {
        if (!cancelled && Array.isArray(list) && typeof list[0] === "string") setRecent(list[0]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [direct]);
  const openProject = React.useCallback(async () => {
    const selected = await window.codeBrainApp?.workspace?.open?.();
    if (!selected) return null;
    (useWorkspaceStore.getState() as any).setPath?.(selected);
    (useNavStore.getState() as any).openWorkspace(selected);
    await Promise.allSettled([window.codeBrainApp.workspace.set(selected), window.codeBrainApp.workspaces.touch(selected)]);
    return selected as string;
  }, []);
  return { workspace: direct || recent, openProject };
}

export function useSquadProviders(): SquadProvider[] {
  const providers = useProvidersStore((state: any) => state.providers) as SquadProvider[];
  const load = useProvidersStore((state: any) => state.load) as (() => Promise<void>) | undefined;
  React.useEffect(() => {
    if ((providers?.length ?? 0) === 0) void load?.();
  }, [providers?.length, load]);
  return providers ?? [];
}

/** A ponte do C2, quando o FAZ TUDO publicar `codeBrainApp.agents` no preload. */
function c2Agents(): SquadAgentsBridge | undefined {
  const agents = (window as any).codeBrainApp?.agents;
  return typeof agents?.create === "function" && typeof agents?.update === "function" && typeof agents?.attachPane === "function" && typeof agents?.remove === "function"
    ? { create: (input) => agents.create(input), update: (args) => agents.update(args), attachPane: (args) => agents.attachPane(args), remove: (args) => agents.remove(args) }
    : undefined;
}

export function useSquadInstaller() {
  const { t } = useText();
  const providers = useSquadProviders();
  const addPane = usePanesStore((state: any) => state.addPane) as (pane: Record<string, unknown>) => void;
  const [installing, setInstalling] = React.useState<string | null>(null);

  const install = React.useCallback(
    async (squad: SquadView, workspace: string, overrides?: Record<string, SquadModelOverride>, folderName = squad.name): Promise<SquadInstallResult> => {
      setInstalling(squad.id);
      try {
        const result = await installSquad(
          {
            squad,
            workspace,
            folderName,
            providers,
            overrides,
            permissionMode: readString("codebrain.permissionMode") ?? "bypassPermissions",
            preferredAgent: readString("codebrain.preferredAgent"),
            providerDefaultModels: readJson<Record<string, string>>("codebrain.providerDefaultModels", {}),
          },
          {
            spawn: (config: SquadSpawnConfig) => window.codeBrainApp.pty.spawn(config) as Promise<{ ok?: boolean; paneId?: string; error?: string }>,
            addPane: (pane) => {
              // O main costuma criar o pane antes (pane:added) e o addPane devolve
              // o existente sem mudar nada: o avatar e o agente entram por update.
              addPane(pane);
              const { id, label, avatarSeed, agentId, role, squadId, squadName } = pane as Record<string, unknown>;
              (usePanesStore.getState() as any).updatePane?.(id as string, {
                label,
                avatarSeed,
                squadId,
                squadName,
                ...(agentId ? { agentId } : {}),
                ...(role ? { role } : {}),
              });
            },
            agents: c2Agents(),
            teams: (window as any).codeBrainApp?.teams,
          },
        );
        const errorKeys: Record<string, string> = { "team-unavailable": "teamUnavailable", "agent-create": "agentCreate", "team-links": "teamLinks", "team-create": "teamCreate", "team-cleanup": "teamCleanup", "team-recovery": "teamRecovery" };
        for (const failure of result.failed) if (errorKeys[failure.error]) failure.error = t(`squads.install.error.${errorKeys[failure.error]}`);
        if (result.created.length > 0) {
          recordInstall({ squadId: squad.id, workspace, paneIds: result.created.map((entry) => entry.paneId), at: Date.now() });
          useSquadUi.getState().markInstalled();
          const lead = result.created.find((entry) => entry.paneId === result.leadPaneId);
          notify(t("squads.install.added", { name: squad.name }), t("squads.install.ready", { lead: lead?.name ?? squad.agents[0]?.name ?? "" }), "success");
          if (result.leadPaneId) navigateToPane(result.leadPaneId);
        }
        if (result.failed.length > 0 && result.created.length > 0) {
          notify(
            t("squads.install.failed"),
            t("squads.install.partial", {
              done: result.created.length,
              total: squad.agents.length,
              failed: result.failed.map((entry) => entry.name).join(", "),
              reason: result.failed[0]?.error ?? "",
            }),
            "warning",
          );
        }
        return result;
      } finally {
        setInstalling(null);
      }
    },
    [addPane, providers, t],
  );

  return { install, installing, providers };
}
