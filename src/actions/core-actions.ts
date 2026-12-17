import { useTourStore } from "../stores/tour-store";
import {
  type Action,
  registerActions,
} from "../lib/actions";
import { navigate } from "../lib/router";
import { useAgentsUi } from "../components/agents/use-agents";
import { openPage, showAgents } from "../pages/parts";
import { useModalsStore } from "../stores/modals-store";
import { useNavStore } from "../stores/nav-store";
import { usePanesStore } from "../stores/panes-store";
import { useSessionHistoryStore } from "../stores/session-history-store";
import { useTerminalSettings } from "../stores/terminal-settings-store";
import { useWorkspaceStore } from "../stores/workspace-store";
import { useAgentsStore } from "../stores/agents-store";
import { notify } from "../lib/notify";
import { t } from "../i18n";

const coreActions: Action[] = [
  /* ── Agentes ───────────────────────────────────────────────────────── */
  {
    id: "pane.new",
    title: "Nova conversa",
    subtitle: "Com o agente aberto, ou cria um agente novo",
    group: "agentes",
    keywords: ["terminal", "spawn", "agente", "aba", "new pane", "pane_spawn", "tópico", "conversa"],
    shortcut: ["Ctrl", "T"],
    icon: "Plus",
    priority: 100,
    run: async () => {
      const { activePaneId } = usePanesStore.getState();
      const agent = activePaneId ? useAgentsStore.getState().agents.find((item) => item.paneIds?.includes(activePaneId)) : undefined;
      if (!agent) return useAgentsUi.getState().openNewAgent();
      const { openAgent } = await import("../components/agents/agent-launch");
      const result = await openAgent(agent, { newTopic: true }).catch(() => ({ ok: false as const, error: undefined }));
      if (!result.ok) notify(t("chat.header.openTopicFailed"), "error" in result ? result.error : undefined, "error");
    },
  },
  {
    id: "pane.close",
    title: "Encerrar conversa atual",
    group: "agentes",
    keywords: ["kill", "fechar", "pane", "matar", "close"],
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
    id: "agent.new",
    title: "Criar agente",
    subtitle: "Com nome, personagem e instruções",
    group: "agentes",
    keywords: ["novo agente", "new agent", "equipe", "personagem"],
    icon: "Bot",
    priority: 110,
    run: () => useAgentsUi.getState().openNewAgent(),
  },
  {
    id: "app.tour",
    title: "Conhecer o Codebrain",
    subtitle: "Reabre a apresentação do app",
    group: "agentes",
    keywords: ["tour", "onboarding", "apresentação", "novidades", "ajuda"],
    icon: "Sparkles",
    run: () => useTourStore.getState().show("welcome"),
  },
  {
    id: "agent.trash",
    title: "Lixeira",
    subtitle: "Recupera agentes excluídos",
    group: "agentes",
    keywords: ["restaurar", "excluído", "trash"],
    icon: "Trash2",
    run: () => useAgentsUi.getState().setTrashOpen(true),
  },
  {
    id: "squad.wizard",
    title: "Times",
    subtitle: "Squads prontos e os seus",
    group: "navegação",
    keywords: ["squad", "time", "equipe", "orquestrador", "worker", "multi-agente"],
    icon: "Users",
    priority: 80,
    run: () => openPage("/squads"),
  },
  {
    id: "providers.open",
    title: "Provedores de IA",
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
    title: "Conversas",
    subtitle: "Volta para o agente aberto",
    group: "navegação",
    keywords: ["início", "home", "chat", "agentes"],
    icon: "MessageCircle",
    priority: 90,
    run: () => showAgents(),
  },
  {
    id: "nav.workspaces",
    title: "Projetos",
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
    priority: 10,
    run: () => openPage("/settings"),
  },
  {
    id: "nav.progress",
    title: "Progresso",
    subtitle: "Níveis, sequência e conquistas",
    group: "navegação",
    keywords: ["xp", "nível", "conquista", "ranking", "meta", "streak", "level"],
    icon: "Trophy",
    priority: 60,
    run: () => openPage("/progresso"),
  },
  {
    id: "nav.usage",
    title: "Uso",
    subtitle: "Tokens, custo e limites das contas",
    group: "navegação",
    keywords: ["token", "custo", "limite", "cota", "gasto", "usage"],
    icon: "ChartLine",
    priority: 50,
    run: () => openPage("/uso"),
  },
  {
    id: "nav.skills",
    title: "Skills",
    subtitle: "O que cada agente sabe fazer",
    group: "navegação",
    keywords: ["habilidade", "skill"],
    icon: "Sparkles",
    priority: 28,
    run: () => openPage("/skills"),
  },
  {
    id: "nav.findings",
    title: "Findings",
    subtitle: "Problemas que os agentes encontraram",
    group: "navegação",
    keywords: ["bug", "defeito", "erro", "achado"],
    icon: "Bug",
    priority: 26,
    run: () => openPage("/findings"),
  },
  {
    id: "nav.access",
    title: "SSH e máquinas",
    subtitle: "Servidores e credenciais liberados",
    group: "navegação",
    keywords: ["acesso", "servidor", "ssh", "host", "credencial", "segredo"],
    icon: "Server",
    priority: 24,
    run: () => openPage("/acessos"),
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
    subtitle: "O que o time está fazendo",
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
    title: "Abrir projeto",
    subtitle: "Escolhe uma pasta e troca para ela",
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
    title: "Desempenho",
    subtitle: "Memória e CPU por conversa",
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
