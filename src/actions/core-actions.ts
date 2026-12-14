import {
  type Action,
  registerActions,
} from "../lib/actions";
import { navigate } from "../lib/router";
import { openPage } from "../pages/parts";
import { useModalsStore } from "../stores/modals-store";
import { useNavStore } from "../stores/nav-store";
import { usePanesStore } from "../stores/panes-store";
import { useSessionHistoryStore } from "../stores/session-history-store";
import { useTerminalSettings } from "../stores/terminal-settings-store";
import { useWorkspaceStore } from "../stores/workspace-store";
import { usePaneLauncherStore } from "../stores/pane-launcher-store";

const coreActions: Action[] = [
  /* ── Agentes ───────────────────────────────────────────────────────── */
  {
    id: "pane.new",
    title: "Novo pane",
    subtitle: "Escolha o provider e depois um modelo compatível",
    group: "agentes",
    keywords: ["terminal", "spawn", "agente", "aba", "new pane", "pane_spawn"],
    shortcut: ["Ctrl", "T"],
    icon: "Terminal",
    priority: 100,
    run: () => usePaneLauncherStore.getState().show(),
  },
  {
    id: "pane.close",
    title: "Fechar pane ativo",
    group: "agentes",
    keywords: ["kill", "encerrar", "matar", "close"],
    shortcut: ["Ctrl", "W"],
    icon: "X",
    dangerous: true,
    enabled: () => usePanesStore.getState().activePaneId !== null,
    run: () => {
      const { activePaneId, removePane } = usePanesStore.getState();
      if (!activePaneId) return;
      window.codeBrainApp?.pty.kill(activePaneId);
      removePane(activePaneId);
    },
  },
  {
    id: "squad.wizard",
    title: "Abrir Squads",
    subtitle: "Times prontos e salvos",
    group: "agentes",
    keywords: ["squad", "time", "equipe", "orquestrador", "worker", "multi-agente"],
    icon: "Users",
    priority: 80,
    run: () => useModalsStore.getState().setShowSquad(true),
  },
  {
    id: "providers.open",
    title: "Providers",
    subtitle: "Chaves de API, modelos e templates",
    group: "agentes",
    keywords: ["provider", "modelo", "api key", "anthropic", "gemini", "mimo", "openclaude"],
    icon: "Cpu",
    priority: 70,
    run: () => useModalsStore.getState().openProviders("list"),
  },

  /* ── Navegação ─────────────────────────────────────────────────────── */
  {
    id: "nav.home",
    title: "Ir para a home",
    group: "navegação",
    keywords: ["início", "dashboard", "home"],
    icon: "Home",
    priority: 50,
    run: () => {
      useNavStore.getState().goHome();
      navigate("/");
    },
  },
  {
    id: "nav.workspaces",
    title: "Workspaces",
    group: "navegação",
    keywords: ["projeto", "pasta", "repositório", "workspace"],
    icon: "FolderOpen",
    run: () => {
      useNavStore.getState().goHome();
      navigate("/workspaces");
    },
  },
  {
    id: "nav.settings",
    title: "Configurações",
    group: "navegação",
    keywords: ["settings", "preferências", "opções", "ajustes"],
    icon: "Settings",
    priority: 40,
    run: () => {
      useNavStore.getState().goHome();
      navigate("/settings");
    },
  },

  {
    id: "panel.memory",
    title: "Memória",
    subtitle: "Memória compartilhada entre os agentes",
    group: "navegação",
    keywords: ["memory", "lembrar", "conhecimento", "memory_search", "sqlite"],
    icon: "Database",
    priority: 30,
    run: () => openPage("/memoria"),
  },
  {
    id: "panel.tasks",
    title: "Tarefas",
    subtitle: "Kanban compartilhado do squad",
    group: "navegação",
    keywords: ["task", "kanban", "todo", "backlog", "task_list"],
    icon: "ListTodo",
    priority: 30,
    run: () => openPage("/tarefas"),
  },
  {
    id: "panel.cron",
    title: "Rotinas",
    subtitle: "Tarefas autônomas agendadas",
    group: "navegação",
    keywords: ["cron", "agendar", "schedule", "periódico", "automático", "job"],
    icon: "Clock",
    run: () => openPage("/rotinas"),
  },
  {
    id: "panel.history",
    title: "Histórico de sessões",
    group: "painéis",
    keywords: ["histórico", "history", "sessão", "anterior", "retomar"],
    icon: "History",
    run: () => useSessionHistoryStore.getState().toggle(),
  },
  /* ── Workspace ─────────────────────────────────────────────────────── */
  {
    id: "workspace.open",
    title: "Abrir workspace…",
    subtitle: "Seleciona uma pasta e troca para ela",
    group: "workspace",
    keywords: ["abrir pasta", "trocar workspace", "projeto", "repositório"],
    shortcut: ["Ctrl", "O"],
    icon: "FolderPlus",
    priority: 60,
    run: async () => {
      const selected = await window.codeBrainApp.workspace.open();
      if (!selected) return;
      useWorkspaceStore.getState().setPath(selected);
      useNavStore.getState().openWorkspace(selected);
      await Promise.allSettled([
        window.codeBrainApp.workspace.set(selected),
        window.codeBrainApp.workspaces.touch(selected),
      ]);
    },
  },
  /* ── Aparência ─────────────────────────────────────────────────────── */
  {
    id: "appearance.theme",
    title: "Alternar tema claro/escuro",
    group: "aparência",
    keywords: ["tema", "theme", "claro", "escuro", "dark", "light"],
    icon: "Sun",
    run: () => {
      const settings = useTerminalSettings.getState() as {
        theme: string;
        setTheme?: (value: string) => void;
      };
      settings.setTheme?.(settings.theme === "light" ? "dark" : "light");
    },
  },
  {
    id: "appearance.zoom.in",
    title: "Aumentar zoom da interface",
    group: "aparência",
    keywords: ["zoom", "ampliar", "maior"],
    shortcut: ["Ctrl", "+"],
    run: () => useTerminalSettings.getState().increaseAppZoom(),
  },
  {
    id: "appearance.zoom.out",
    title: "Diminuir zoom da interface",
    group: "aparência",
    keywords: ["zoom", "reduzir", "menor"],
    shortcut: ["Ctrl", "-"],
    run: () => useTerminalSettings.getState().decreaseAppZoom(),
  },
  {
    id: "appearance.zoom.reset",
    title: "Restaurar zoom",
    group: "aparência",
    keywords: ["zoom", "resetar", "100%"],
    shortcut: ["Ctrl", "0"],
    run: () => {
      const settings = useTerminalSettings.getState();
      settings.resetAppZoom();
      settings.resetFontSize();
    },
  },

  /* ── Sistema ───────────────────────────────────────────────────────── */
  {
    id: "system.perfhud",
    title: "HUD de performance",
    subtitle: "Memória e CPU por pane",
    group: "sistema",
    keywords: ["performance", "perf", "hud", "memória", "cpu", "rss"],
    shortcut: ["Ctrl", "Shift", "M"],
    icon: "Activity",
    run: () => useModalsStore.getState().togglePerfHUD(),
  },
  {
    id: "system.reload",
    title: "Recarregar a interface",
    group: "sistema",
    keywords: ["reload", "recarregar", "refresh", "atualizar"],
    icon: "RotateCcw",
    run: () => window.codeBrainApp?.app.reloadShell().catch(() => {}),
  },
];

/**
 * Registra as ações do núcleo. Chamado uma vez no boot do renderer.
 * Devolve a função de remoção, por simetria — na prática só o HMR usa.
 */
export function registerCoreActions(): () => void {
  return registerActions(...coreActions);
}
