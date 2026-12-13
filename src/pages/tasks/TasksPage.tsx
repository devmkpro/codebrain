/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Tarefas no padrão de packages/ui/src/features/tasks/TasksPage.tsx:
   seções por estado, linhas com marca, título, estado e avatar, e o painel
   lateral da tarefa. Substitui o TasksSidebar antigo. Os dados vêm da mesma
   ponte `codeBrainApp.tasks` (list, clear, onUpdated). */
import React from "react";
import { CheckCircle2, Circle, CircleAlert, ListTodo, LoaderCircle } from "lucide-react";
import { AgentAvatar } from "../../components/ui/ob/AgentAvatar";
import { navigateToPane } from "../../components/shell/shell-navigation";
import { notify } from "../../lib/notify";
import { usePanesStore } from "../../stores/panes-store";
import { taskWorkspaceKey } from "../../stores/tasks-store";
import type { Task } from "../../types/electron";
import { TaskStartForm } from "./TaskStartForm";
import {
  DetailPanel,
  EmptyState,
  ErrorLine,
  GoAgentsButton,
  matchesQuery,
  NeedsProject,
  ObPage,
  PageScroll,
  ProjectChip,
  RefreshButton,
  relative,
  SearchField,
  useActiveProject,
  useResource,
  useText,
} from "../parts";

export const TASK_SECTIONS = ["running", "pending", "error", "done"] as const;
type Section = (typeof TASK_SECTIONS)[number];
const CLOSED_SHOWN = 5;

const MARK: Record<Section, React.ReactNode> = {
  running: <LoaderCircle aria-hidden="true" className="composer-spinner" />,
  pending: <Circle aria-hidden="true" />,
  error: <CircleAlert aria-hidden="true" />,
  done: <CheckCircle2 aria-hidden="true" />,
};

const TONE: Record<Section, string> = { running: "working", pending: "", error: "danger", done: "" };

export function sectionOf(task: Pick<Task, "status">): Section {
  return (TASK_SECTIONS as readonly string[]).includes(task.status) ? (task.status as Section) : "pending";
}

interface PaneLike {
  id: string;
  label?: string;
  agent?: string;
  avatarSeed?: string;
}

function useAgentLookup() {
  const panes = usePanesStore((state: any) => state.panes) as PaneLike[];
  return React.useCallback(
    (id?: string | null) => {
      if (!id) return null;
      const pane = panes.find((item) => item.id === id);
      return { id, name: pane?.label || pane?.agent || id, seed: pane?.avatarSeed ?? id, live: Boolean(pane) };
    },
    [panes],
  );
}

export function TasksPage() {
  const { workspace, openProject } = useActiveProject();
  return <ProjectTasks key={workspace} workspace={workspace} openProject={openProject} />;
}

function ProjectTasks({ workspace, openProject }: ReturnType<typeof useActiveProject>) {
  const text = useText();
  const { t } = text;
  const agentOf = useAgentLookup();
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<string | null>(null);
  const [showAllDone, setShowAllDone] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const [composing, setComposing] = React.useState(false);
  const list = useResource<Task[]>(
    async () => {
      if (!workspace) return [];
      const api = window.codeBrainApp?.tasks;
      const result = await api?.list?.({ workspace });
      const key = taskWorkspaceKey(workspace);
      if (!result?.ok || taskWorkspaceKey(result.workspace) !== key) {
        throw new Error(result?.error || t("tasks.loadFailed"));
      }
      return result.tasks.filter((task) => !task.workspacePath || taskWorkspaceKey(task.workspacePath) === key);
    },
    [workspace],
    [],
  );

  React.useEffect(() => {
    if (!workspace) return;
    const key = taskWorkspaceKey(workspace);
    const off = window.codeBrainApp?.tasks?.onUpdated?.((event) => {
      if (!event?.workspace || taskWorkspaceKey(event.workspace) === key) void list.reload();
    });
    return () => off?.();
  }, [workspace, list.reload]);

  const shown = list.data.filter((task) => matchesQuery(query, task.label, task.name, task.description, task.result));
  const sections = TASK_SECTIONS.map((id) => ({ id, tasks: shown.filter((task) => sectionOf(task) === id) }));
  const done = list.data.filter((task) => task.status === "done");
  const current = list.data.find((task) => task.id === selected) ?? null;

  const clearDone = async () => {
    if (!workspace || done.length === 0) return;
    setClearing(true);
    try {
      const result = await (window as any).codeBrainApp?.tasks?.clear?.({ workspace, scope: "done", ids: done.map((task) => task.id) });
      if (!result?.ok) throw new Error(result?.error);
      notify(t("tasks.cleared", { count: result.deleted ?? done.length }), undefined, "success");
      setSelected(null);
      await list.reload();
    } catch (error) {
      notify(t("tasks.loadFailed"), error instanceof Error ? error.message : undefined, "error");
    } finally {
      setClearing(false);
    }
  };

  const status = (task: Task) => t(`tasks.status.${sectionOf(task)}`);

  return (
    <ObPage
      title={t("tasks.title")}
      headingId="tasks-page-title"
      actions={
        <>
          <ProjectChip workspace={workspace} onChange={() => void openProject()} />
          {workspace && <RefreshButton onClick={() => void list.reload()} busy={list.loading} />}
          {workspace && <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" onClick={() => { setSelected(null); setComposing(true); }}>{t("tasks.start.new")}</button>}
        </>
      }
    >
      <PageScroll>
        {!workspace ? (
          <NeedsProject icon={<ListTodo />} title={t("tasks.title")} onOpen={() => void openProject()} />
        ) : !list.loading && !list.error && list.data.length === 0 ? (
          <EmptyState icon={<ListTodo />} title={t("tasks.empty.title")} body={t("tasks.empty.body")} actions={<GoAgentsButton />} />
        ) : (
          <>
            <div className="ob-page-toolbar">
              <SearchField label={t("tasks.search")} value={query} onChange={setQuery} />
              {done.length > 0 && <DeleteLikeButton label={t("tasks.clearDone")} confirm={t("tasks.clearDone.confirm", { count: done.length })} disabled={clearing} onConfirm={() => void clearDone()} />}
            </div>
            {list.error && <ErrorLine message={t("tasks.loadFailed")} onRetry={() => void list.reload()} />}
            {list.loading && list.data.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
            {sections.map((section) => {
              if (section.tasks.length === 0) return null;
              const limited = section.id === "done" && !showAllDone ? section.tasks.slice(0, CLOSED_SHOWN) : section.tasks;
              return (
                <section key={section.id} className="tasks-page-section" data-closed={section.id === "done" ? "" : undefined} aria-labelledby={`tasks-${section.id}`}>
                  <h2 id={`tasks-${section.id}`} className="tasks-page-section-heading">
                    <span>{t(`tasks.section.${section.id}`)}</span>
                    <span className="tasks-page-count">{text.formatNumber(section.tasks.length)}</span>
                  </h2>
                  <ul className="tasks-page-list">
                    {limited.map((task) => {
                      const agent = agentOf(task.assigned_to ?? task.paneId);
                      return (
                        <li key={task.id}>
                          <button
                            type="button"
                            className="ui-button ui-button-variant-ghost tasks-page-row"
                            data-selected={selected === task.id ? "" : undefined}
                            aria-pressed={selected === task.id}
                            aria-label={t("tasks.row", { title: task.label || task.name || task.id, agent: agent?.name ?? t("tasks.agentUnknown"), status: status(task) })}
                            onClick={() => { setComposing(false); setSelected(selected === task.id ? null : task.id); }}
                          >
                            <span className="task-list-glyph" aria-hidden="true">
                              {MARK[sectionOf(task)]}
                            </span>
                            <span className="tasks-page-row-title" title={task.label}>
                              {task.label || task.name || task.id}
                            </span>
                            <span className="tasks-page-status" data-tone={TONE[sectionOf(task)] || undefined}>
                              {status(task)}
                            </span>
                            {agent ? <AgentAvatar seed={agent.seed} size={18} className="tasks-page-avatar" /> : <span />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {section.id === "done" && section.tasks.length > CLOSED_SHOWN && (
                    <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm tasks-page-show-all" aria-expanded={showAllDone} onClick={() => setShowAllDone(!showAllDone)}>
                      {showAllDone ? t("tasks.showLess") : t("tasks.showAll", { count: section.tasks.length })}
                    </button>
                  )}
                </section>
              );
            })}
            {!list.loading && list.data.length > 0 && shown.length === 0 && (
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
      {composing && workspace && (
        <DetailPanel title={t("tasks.start.new")} onClose={() => setComposing(false)}>
          <TaskStartForm workspace={workspace} onStarted={(id) => { setComposing(false); setQuery(""); setSelected(id); void list.reload(); }} />
        </DetailPanel>
      )}
      {current && (
        <DetailPanel title={current.label || t("tasks.detail.title")} onClose={() => setSelected(null)}>
          <TaskDetail task={current} />
        </DetailPanel>
      )}
    </ObPage>
  );

  function TaskDetail({ task }: { task: Task }) {
    const agent = agentOf(task.assigned_to ?? task.paneId);
    return (
      <div className="ob-detail">
        <p className="ob-detail-meta">
          <span className="ob-tone" data-tone={sectionOf(task) === "error" ? "danger" : sectionOf(task) === "done" ? "success" : "info"}>
            {status(task)}
          </span>{" "}
          · {t("tasks.detail.created", { when: relative(text, task.createdAt) })}
        </p>
        <section className="ob-detail-section">
          <p className="ob-detail-label">{t("tasks.detail.agent")}</p>
          <p className="ob-detail-text">{agent?.name ?? t("tasks.agentUnknown")}</p>
          {agent?.live && (
            <div className="ob-detail-actions">
              <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" onClick={() => navigateToPane(agent.id)}>
                {t("tasks.detail.openAgent")}
              </button>
            </div>
          )}
        </section>
        {task.description && (
          <section className="ob-detail-section">
            <p className="ob-detail-label">{t("tasks.detail.description")}</p>
            <p className="ob-detail-text">{task.description}</p>
          </section>
        )}
        {(task.result || task.status === "error" || task.status === "done") && (
          <section className="ob-detail-section">
            <p className="ob-detail-label">{t("tasks.detail.result")}</p>
            <p className="ob-detail-text">{task.result || t(task.interruptedByRestart
              ? "tasks.detail.restartReport"
              : task.status === "error" ? "tasks.detail.failedReport" : "tasks.detail.emptyReport")}</p>
          </section>
        )}
      </div>
    );
  }
}

/** Botão de dois cliques com rótulos próprios (o DeleteButton com texto de limpar). */
function DeleteLikeButton({ label, confirm, disabled, onConfirm }: { label: string; confirm: string; disabled?: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={`ui-button ui-button-size-sm ${armed ? "ui-button-variant-destructive" : "ui-button-variant-ghost"}`}
      disabled={disabled}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? confirm : label}
    </button>
  );
}

