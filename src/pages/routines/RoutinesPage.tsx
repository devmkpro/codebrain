/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Rotinas, no lugar do Cron. Padrão de SchedulePanel,
   RoutineScheduleCard, RoutineSchedulePicker e RoutineRunHistory do
   OpenBot: cartões com agenda legível, próxima e última execução, pausar,
   editar e excluir, e um editor com frequência + horário. Os dados vêm da
   mesma ponte `codeBrainApp.cron` (list, create, update, delete). */
import React from "react";
import { AlarmClock, Plus } from "lucide-react";
import { notify } from "../../lib/notify";
import { ProviderLogo } from "../../components/cli-login/ProviderLogo";
import { Select } from "../../components/ui/ob/Select";
import { Switch } from "../../components/ui/ob/Switch";
import type { CronJob } from "../../stores/cron-store";
import { useSquadProviders } from "../../squads/use-squad-installer";
import {
  DeleteButton,
  DetailPanel,
  EmptyState,
  ErrorLine,
  matchesQuery,
  ObPage,
  PageScroll,
  pathBase,
  RefreshButton,
  relative,
  SearchField,
  useActiveProject,
  useResource,
  useText,
} from "../parts";
import { DEFAULT_SCHEDULE, fromCron, scheduleSummary, toCron, validCron, weekdayName, type ScheduleDraft, type SchedulePreset } from "./schedule";

const PRESETS: SchedulePreset[] = ["hourly", "daily", "weekdays", "weekly", "custom"];
const cron = () => (window as any).codeBrainApp?.cron;
const CLI_NAMES: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini CLI",
  openclaude: "OpenClaude",
  antigravity: "Antigravity",
  kiro: "Kiro CLI",
  copilot: "GitHub Copilot",
  kimi: "Kimi",
  cursor: "Cursor",
  opencode: "OpenCode",
};

interface EditorState {
  id: string | null;
  name: string;
  instruction: string;
  agent: string;
  schedule: ScheduleDraft;
}

function RoutineEditor({ initial, workspace, onDone, onCancel }: { initial: EditorState; workspace: string | null; onDone: () => void; onCancel: () => void }) {
  const text = useText();
  const { t } = text;
  const providers = useSquadProviders();
  const clis = [...new Set(providers.filter((provider) => (provider.models?.length ?? 0) > 0).map((provider) => provider.host).filter(Boolean) as string[])];
  const [state, setState] = React.useState<EditorState>({ ...initial, agent: initial.agent || clis[0] || "claude" });
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const schedule = state.schedule;
  const setSchedule = (patch: Partial<ScheduleDraft>) => setState((current) => ({ ...current, schedule: { ...current.schedule, ...patch } }));

  const save = async () => {
    if (!state.name.trim()) return setError(t("routines.editor.error.name"));
    if (!state.instruction.trim()) return setError(t("routines.editor.error.instruction"));
    const expression = toCron(schedule);
    if (!validCron(expression)) return setError(t("routines.editor.error.cron"));
    setSaving(true);
    setError(null);
    try {
      const payload = { name: state.name.trim(), schedule: expression, task_prompt: state.instruction.trim(), agent: state.agent };
      const result = state.id
        ? await cron()?.update?.({ id: state.id, ...payload })
        : await cron()?.create?.({ ...payload, ...(workspace ? { workspace } : {}) });
      if (!result?.ok) throw new Error(result?.error || t("routines.failed"));
      notify(t("routines.saved"), undefined, "success");
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.failed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="ob-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="ob-field">
        <span className="ui-label">{t("routines.editor.name")}</span>
        <input className="ui-input" data-size="sm" autoFocus value={state.name} placeholder={t("routines.editor.namePlaceholder")} onChange={(event) => setState({ ...state, name: event.target.value })} />
      </label>
      <fieldset className="ob-field ob-fieldset">
        <legend className="ui-label">{t("routines.editor.when")}</legend>
        <div className="ob-segmented" role="group" aria-label={t("routines.editor.when")}>
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="ui-button ui-button-variant-ghost ui-button-size-sm"
              aria-pressed={schedule.preset === preset}
              onClick={() => setSchedule({ preset, cron: preset === "custom" ? toCron(schedule) : schedule.cron })}
            >
              {t(`routines.schedule.${preset}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="ob-form-row">
        {schedule.preset === "hourly" && (
          <label className="ob-field">
            <span className="ui-label">{t("routines.editor.time")}</span>
            <input className="ui-input" data-size="sm" type="number" min={0} max={59} value={schedule.minute} onChange={(event) => setSchedule({ minute: Number(event.target.value) || 0 })} />
          </label>
        )}
        {(schedule.preset === "daily" || schedule.preset === "weekdays" || schedule.preset === "weekly") && (
          <label className="ob-field">
            <span className="ui-label">{t("routines.editor.time")}</span>
            <input className="ui-input" data-size="sm" type="time" value={schedule.time} onChange={(event) => setSchedule({ time: event.target.value })} />
          </label>
        )}
        {schedule.preset === "weekly" && (
          <label className="ob-field">
            <span className="ui-label">{t("routines.editor.weekday")}</span>
            <Select<number>
              size="sm"
              aria-label={t("routines.editor.weekday")}
              value={schedule.weekday}
              onChange={(value) => setSchedule({ weekday: value })}
              options={[1, 2, 3, 4, 5, 6, 0].map((day) => ({ value: day, label: weekdayName(text.locale, day) }))}
            />
          </label>
        )}
        {schedule.preset === "custom" && (
          <label className="ob-field">
            <span className="ui-label">{t("routines.editor.cron")}</span>
            <input className="ui-input" data-size="sm" spellCheck={false} value={schedule.cron} onChange={(event) => setSchedule({ cron: event.target.value })} />
            <span className="ob-field-hint">{t("routines.editor.cronHelp")}</span>
          </label>
        )}
        <label className="ob-field">
          <span className="ui-label">{t("routines.editor.agent")}</span>
          <Select<string>
            size="sm"
            aria-label={t("routines.editor.agent")}
            value={state.agent}
            onChange={(value) => setState({ ...state, agent: value })}
            options={[...new Set([state.agent, ...clis])].filter(Boolean).map((cli) => ({ value: cli, label: CLI_NAMES[cli] ?? cli }))}
          />
        </label>
      </div>
      <p className="ob-field-hint">{scheduleSummary(text, toCron(schedule))}</p>
      <label className="ob-field">
        <span className="ui-label">{t("routines.editor.instruction")}</span>
        <textarea className="ui-textarea" data-size="sm" rows={6} value={state.instruction} placeholder={t("routines.editor.instructionPlaceholder")} onChange={(event) => setState({ ...state, instruction: event.target.value })} />
      </label>
      {workspace && !state.id && (
        <p className="ob-field-hint">
          {t("routines.editor.project")}: {pathBase(workspace)}
        </p>
      )}
      {error && <ErrorLine message={error} />}
      <div className="ob-form-actions">
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={saving} onClick={onCancel}>
          {t("pages.cancel")}
        </button>
        <button type="submit" className="ui-button ui-button-variant-default ui-button-size-sm" disabled={saving}>
          {t("pages.save")}
        </button>
      </div>
    </form>
  );
}

/** Mostrador com a hora da rotina; de hora em hora mostra só o minuto. */
function ClockFace({ cron: expression }: { cron: string }) {
  const draft = fromCron(expression);
  const [hour, minute] = draft.preset === "hourly" ? [0, draft.minute] : draft.time.split(":").map(Number) as [number, number];
  return (
    <svg viewBox="0 0 48 48">
      <circle cx="24" cy="24" r="22" className="cb-clock-face" />
      {[0, 90, 180, 270].map((angle) => <path key={angle} d="M24 5.5v3" transform={`rotate(${angle} 24 24)`} className="cb-clock-tick" />)}
      {draft.preset !== "hourly" && draft.preset !== "custom" && <path d="M24 24V14" transform={`rotate(${(hour % 12) * 30 + minute / 2} 24 24)`} className="cb-clock-hour" />}
      <path d="M24 24V9.5" transform={`rotate(${draft.preset === "custom" ? 0 : minute * 6} 24 24)`} className="cb-clock-minute" />
      <circle cx="24" cy="24" r="2.6" className="cb-clock-pin" />
    </svg>
  );
}

const DAY_MS = 86_400_000;

/** Linha do tempo com o que vai rodar nas próximas 24 horas. */
function Upcoming({ jobs }: { jobs: CronJob[] }) {
  const text = useText();
  const { t } = text;
  const now = Date.now();
  const hour = new Intl.DateTimeFormat(text.locale, { hour: "2-digit", minute: "2-digit" });
  const next = jobs
    .flatMap((job) => (job.next_fire_at ? [{ job, at: job.next_fire_at < 10_000_000_000 ? job.next_fire_at * 1000 : job.next_fire_at }] : []))
    .filter((item) => item.at >= now && item.at - now <= DAY_MS)
    .sort((a, b) => a.at - b.at);
  return (
    <section className="cb-upcoming" aria-labelledby="routines-upcoming">
      <h2 id="routines-upcoming">{t("routines.upcoming")}</h2>
      {next.length === 0 ? <p>{t("routines.upcoming.empty")}</p> : (
        <div className="cb-upcoming-track">
          <span className="cb-upcoming-hours" aria-hidden="true">{[0, 6, 12, 18].map((offset) => <i key={offset} style={{ insetInlineStart: `${(offset / 24) * 100}%` }}>{offset === 0 ? t("routines.now") : hour.format(now + offset * 3_600_000)}</i>)}</span>
          <ol>
            {next.slice(0, 8).map(({ job, at }, index) => (
              <li key={job.id} data-row={index % 3} data-end={at - now > DAY_MS * 0.78 ? "" : undefined} style={{ insetInlineStart: `${((at - now) / DAY_MS) * 100}%` }}>
                <time dateTime={new Date(at).toISOString()}>{hour.format(at)}</time> <span>{job.name}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function RoutineCard({ job, onEdit, onChanged }: { job: CronJob; onEdit: () => void; onChanged: () => void }) {
  const text = useText();
  const { t } = text;
  const [busy, setBusy] = React.useState(false);
  const paused = job.status === "paused";
  const runs = job.recent_runs ?? [];
  const runTime = new Intl.DateTimeFormat(text.locale, { dateStyle: "short", timeStyle: "short" });
  const run = async (action: () => Promise<any>, done?: string) => {
    setBusy(true);
    try {
      const result = await action();
      if (!result?.ok) throw new Error(result?.error);
      if (done) notify(done, undefined, "info");
      onChanged();
    } catch (cause) {
      notify(t("routines.failed"), cause instanceof Error ? cause.message : undefined, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="ob-routine-card" data-paused={paused ? "" : undefined} aria-labelledby={`routine-${job.id}`}>
      <div className="ob-routine-head">
        <span className="cb-routine-clock" aria-hidden="true"><ClockFace cron={job.schedule} /></span>
        <span className="ob-row-copy">
          <span id={`routine-${job.id}`} className="ob-row-title">{job.name}</span>
          <span className="ob-row-meta">{scheduleSummary(text, job.schedule)}</span>
        </span>
        <Switch size="sm" aria-label={t("routines.toggle", { name: job.name })} checked={!paused} disabled={busy} onCheckedChange={(checked: boolean) => void run(() => cron()?.update?.({ id: job.id, status: checked ? "active" : "paused" }))} />
      </div>
      <p className="ob-routine-instruction">{job.task_prompt}</p>
      {job.last_error && <p className="ob-tone" data-tone="danger">{t("routines.lastError", { error: job.last_error })}</p>}
      <div className="ob-routine-foot">
        <span className="cb-routine-cli"><ProviderLogo agent={job.agent} />{CLI_NAMES[job.agent] ?? job.agent}{job.workspace ? ` · ${pathBase(job.workspace)}` : ""}</span>
        <span>{paused ? t("routines.status.paused") : job.next_fire_at ? t("routines.next", { when: relative(text, job.next_fire_at) }) : job.last_fired_at ? t("routines.last", { when: relative(text, job.last_fired_at) }) : t("routines.never")}</span>
      </div>
      <div className="cb-routine-actions">
        <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" disabled={busy} onClick={onEdit}>{t("routines.edit")}</button>
        <DeleteButton disabled={busy} onConfirm={() => void run(() => cron()?.delete?.({ id: job.id }), t("routines.deleted"))} />
      </div>
      <details className="ob-routine-history">
        <summary>
          <span>{t("routines.history.title")}</span>
          <span className="cb-routine-runs" aria-hidden="true">{runs.slice(0, 12).reverse().map((entry) => <i key={entry.scheduled_for} data-status={entry.status} />)}</span>
        </summary>
        {runs.length === 0 ? (
          <p className="ob-field-hint">{t("routines.history.empty")}</p>
        ) : (
          <ul>
            {runs.map((entry) => (
              <li key={entry.scheduled_for}>
                <time dateTime={new Date(entry.scheduled_for).toISOString()}>
                  {runTime.format(entry.scheduled_for)}
                </time>
                <span className="ob-tone" data-tone={entry.status === "failed" ? "danger" : "muted"}>
                  {t(`routines.history.${entry.status}`)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </article>
  );
}

export function RoutinesPage() {
  const { workspace } = useActiveProject();
  return <ProjectRoutines key={workspace} workspace={workspace} />;
}

function ProjectRoutines({ workspace }: { workspace: string | null }) {
  const text = useText();
  const { t } = text;
  const [query, setQuery] = React.useState("");
  const [editor, setEditor] = React.useState<EditorState | null>(null);
  const list = useResource<CronJob[]>(
    async () => {
      const result = await cron()?.list?.(workspace ? { workspace } : undefined);
      if (!result || result.ok === false) throw new Error(result?.error || t("routines.loadFailed"));
      return (result.jobs ?? []) as CronJob[];
    },
    [workspace],
    [],
  );
  const shown = list.data.filter((job) => matchesQuery(query, job.name, job.task_prompt, job.agent));
  const active = shown.filter((job) => job.status !== "paused");
  const paused = shown.filter((job) => job.status === "paused");
  const create = () => setEditor({ id: null, name: "", instruction: "", agent: "", schedule: DEFAULT_SCHEDULE });
  const edit = (job: CronJob) => setEditor({ id: job.id, name: job.name, instruction: job.task_prompt, agent: job.agent, schedule: fromCron(job.schedule) });
  const empty = !list.loading && !list.error && list.data.length === 0;

  return (
    <ObPage
      title={t("routines.title")}
      headingId="routines-page-title"
      actions={
        <>
          <RefreshButton onClick={() => void list.reload()} busy={list.loading} />
          <button type="button" className="ui-button ui-button-variant-secondary ui-button-size-sm" onClick={create}>
            <Plus aria-hidden="true" />
            {t("routines.new")}
          </button>
        </>
      }
    >
      <PageScroll>
        {empty ? (
          <EmptyState
            icon={<AlarmClock />}
            title={t("routines.empty.title")}
            body={t("routines.empty.body")}
            actions={
              <button type="button" className="ui-button ui-button-variant-default ui-button-size-sm" onClick={create}>
                {t("routines.new")}
              </button>
            }
          />
        ) : (
          <>
            <div className="ob-page-toolbar">
              <SearchField label={t("routines.search")} value={query} onChange={setQuery} />
            </div>
            {list.error && <ErrorLine message={t("routines.loadFailed")} onRetry={() => void list.reload()} />}
            {list.loading && list.data.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
            {list.data.length > 0 && <Upcoming jobs={list.data.filter((job) => job.status !== "paused")} />}
            {[
              { id: "active", jobs: active },
              { id: "paused", jobs: paused },
            ].map((group) =>
              group.jobs.length === 0 ? null : (
                <section key={group.id} className="ob-group" aria-labelledby={`routines-${group.id}`}>
                  <h2 id={`routines-${group.id}`} className="ob-group-title">
                    {t(`routines.section.${group.id}`)}
                    <span className="ob-group-count">{text.formatNumber(group.jobs.length)}</span>
                  </h2>
                  <div className="cb-routine-grid">
                    {group.jobs.map((job) => (
                      <RoutineCard key={job.id} job={job} onEdit={() => edit(job)} onChanged={() => void list.reload()} />
                    ))}
                  </div>
                </section>
              ),
            )}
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
      {editor && (
        <DetailPanel title={t(editor.id ? "routines.editor.titleEdit" : "routines.editor.title")} onClose={() => setEditor(null)}>
          <RoutineEditor
            key={editor.id ?? "new"}
            initial={editor}
            workspace={workspace}
            onCancel={() => setEditor(null)}
            onDone={() => {
              setEditor(null);
              void list.reload();
            }}
          />
        </DetailPanel>
      )}
    </ObPage>
  );
}
