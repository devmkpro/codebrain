/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Memória: abas Memórias e Padrões no padrão de AgentMemoriesView
   (packages/ui/src/features/conversation/AgentMemoriesView.tsx): busca,
   lista em grupo, leitura com ações e estado vazio humano. Substitui o
   MemoryPanel antigo. Os dados vêm da mesma ponte `codeBrainApp.memory`. */
import React from "react";
import { BookOpen, Brain, ChevronRight, Clock, Sparkles, StickyNote, Wrench } from "lucide-react";
import { SlidingTabs } from "../../components/ui/ob/SlidingTabs";
import { AgentFace, useAgentLookup } from "../board";
import { notify } from "../../lib/notify";
import { usePanesStore } from "../../stores/panes-store";
import type { MemoryEntry, PatternEntry } from "../../stores/memory-store";
import {
  CopyButton,
  DeleteButton,
  DetailPanel,
  EmptyState,
  ErrorLine,
  GoAgentsButton,
  matchesQuery,
  ObPage,
  pathBase,
  PageScroll,
  relative,
  SearchField,
  useResource,
  useText,
} from "../parts";

type Tab = "memories" | "patterns";
const TYPES = ["semantic", "procedural", "episodic", "working"] as const;
type MemoryType = (typeof TYPES)[number];

const TYPE_ICON: Record<MemoryType, React.ReactNode> = {
  semantic: <BookOpen aria-hidden="true" />,
  procedural: <Wrench aria-hidden="true" />,
  episodic: <Clock aria-hidden="true" />,
  working: <StickyNote aria-hidden="true" />,
};

const memory = () => (window as any).codeBrainApp?.memory;

/** Conteúdo gravado como JSON (registros de sessão): tira os campos legíveis. */
function jsonFields(content: string): Record<string, unknown> | null {
  const text = content.trim();
  if (!text.startsWith("{")) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const SUMMARY_KEYS = ["summary", "title", "description", "text", "message", "decision", "result", "task", "content"];
const SESSION_TAGS = new Set(["session_started", "session_ended", "agent-lifecycle", "hook", "lifecycle"]);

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

function readableText(entry: Pick<MemoryEntry, "content">): string | null {
  const fields = jsonFields(entry.content);
  if (!fields) return entry.content.trim() || null;
  for (const key of SUMMARY_KEYS) if (typeof fields[key] === "string" && String(fields[key]).trim()) return String(fields[key]).trim();
  return null;
}

/** Registro automático de sessão (início/fim de um agente), sem conteúdo para ler. */
export function isSessionEvent(entry: Pick<MemoryEntry, "content" | "tags">): boolean {
  if ((entry.tags ?? []).some((tag) => SESSION_TAGS.has(tag))) return true;
  const fields = jsonFields(entry.content);
  return Boolean(fields && (fields.paneId || fields.agent) && readableText(entry) === null);
}

/** Quem salvou e onde, no formato humano: "Codex · projeto-teste". */
export function memoryOrigin(entry: Pick<MemoryEntry, "content" | "agent_id" | "workspace">, agentLabel?: (id: string) => string | null): { label: string; seed: string | null } {
  const fields = jsonFields(entry.content) ?? {};
  const cli = typeof fields.agent === "string" ? CLI_NAMES[fields.agent] ?? fields.agent : null;
  const paneId = typeof fields.paneId === "string" ? fields.paneId : entry.agent_id ?? null;
  const named = paneId && agentLabel ? agentLabel(paneId) : null;
  const where = typeof fields.cwd === "string" ? fields.cwd : entry.workspace ?? null;
  const project = where ? where.split(/[\\/]/).filter(Boolean).pop() ?? null : null;
  return { label: [named ?? cli, project].filter(Boolean).join(" · "), seed: paneId };
}

/** Prévia em uma linha do conteúdo. */
export function memorySummary(entry: Pick<MemoryEntry, "content">): string {
  return (readableText(entry) ?? "").replace(/\s+/g, " ").slice(0, 160);
}

/** Título curto como no OpenBot: "Rótulo: texto" ou a primeira frase do conteúdo. */
export function memoryTitle(entry: Pick<MemoryEntry, "key" | "content">): string {
  const text = readableText(entry) ?? "";
  const label = /^([^:.!?\n]{2,40}?):\s+/.exec(text);
  if (label?.[1]) return label[1];
  const sentence = /^([^\n]{8,100}?[.!?])(\s|$)/.exec(text);
  if (sentence?.[1]) return sentence[1];
  if (text) return text.slice(0, 100);
  const key = entry.key?.trim();
  return key && !key.startsWith("{") ? key.replace(/[_-]+/g, " ") : "";
}

/** O que o cartão mostra embaixo do título, sem repetir o que o título já diz. */
export function memoryBody(entry: Pick<MemoryEntry, "content">, title: string): string {
  const body = memorySummary(entry);
  if (!body.startsWith(title)) return body;
  return body.slice(title.length).replace(/^[:\s]+/, "").replace(/^./, (letter) => letter.toUpperCase());
}

function formatBytes(text: ReturnType<typeof useText>, bytes: number): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return new Intl.NumberFormat(text.locale, { style: "unit", unit: units[unit], unitDisplay: "short", maximumFractionDigits: 1 }).format(value);
}

function MemoryRows({
  entries,
  selected,
  onOpen,
  agentLabel,
  event,
}: {
  entries: MemoryEntry[];
  selected: string | null;
  onOpen: (entry: MemoryEntry) => void;
  agentLabel: (id: string) => string | null;
  event?: boolean;
}) {
  const text = useText();
  const { t } = text;
  const agentOf = useAgentLookup();
  return (
    <ul className="cb-memory-grid">
      {entries.map((entry) => {
        const origin = memoryOrigin(entry, agentLabel);
        const agent = agentOf(origin.seed);
        const title = event ? t("memory.event.title") : memoryTitle(entry) || t("memory.untitled");
        const body = event ? "" : memoryBody(entry, title);
        return (
          <li key={entry.id}>
            <button type="button" className="cb-memory-card" data-type={entry.type} aria-pressed={selected === entry.id} onClick={() => onOpen(entry)}>
              <span className="cb-memory-kind" aria-hidden="true">{TYPE_ICON[(entry.type as MemoryType) ?? "semantic"] ?? <Brain />}</span>
              <strong dir="auto">{title}</strong>
              {body && <p dir="auto">{body}</p>}
              <span className="cb-board-who">
                {agent && <AgentFace agent={agent} size={22} />}
                <span>{origin.label}</span>
                <time>{relative(text, entry.updated_at)}</time>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function MemoriesTab({ active }: { active: boolean }) {
  const text = useText();
  const { t } = text;
  const [query, setQuery] = React.useState("");
  const [type, setType] = React.useState<"" | MemoryType>("");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [maintaining, setMaintaining] = React.useState(false);
  const list = useResource<MemoryEntry[]>(
    async () => {
      const api = memory();
      if (!api?.list) return [];
      const result = query.trim() ? await api.search({ query: query.trim(), limit: 100 }) : await api.list({ type: type || undefined, limit: 200 });
      if (result && result.ok === false) throw new Error(result.error || t("memory.loadFailed"));
      return (result?.memories ?? []) as MemoryEntry[];
    },
    [query, type],
    [],
  );
  const stats = useResource(async () => {
    const result = await memory()?.stats?.();
    return result?.ok ? (result as { total: number; database?: { sizeBytes: number } }) : null;
  }, [], null as { total: number; database?: { sizeBytes: number } } | null);

  // A busca é feita pelo índice do main (memory.search); aqui só o filtro de tipo.
  const filtered = list.data.filter((entry) => !type || entry.type === type);
  // Registros automáticos de início de sessão não são memórias para ler: ficam atrás de um botão.
  const events = filtered.filter((entry) => isSessionEvent(entry));
  const shown = filtered.filter((entry) => !isSessionEvent(entry));
  const [showEvents, setShowEvents] = React.useState(false);
  const groups = TYPES.map((kind) => ({ kind, entries: shown.filter((entry) => entry.type === kind) })).filter((group) => group.entries.length > 0);
  const others = shown.filter((entry) => !TYPES.includes(entry.type as MemoryType));
  const current = list.data.find((entry) => entry.id === openId) ?? null;
  const searching = query.trim() !== "" || type !== "";

  const remove = async (entry: MemoryEntry) => {
    await memory()?.delete?.({ id: entry.id });
    setOpenId(null);
    notify(t("memory.detail.deleted"), undefined, "info");
    await Promise.all([list.reload(), stats.reload()]);
  };

  const maintain = async () => {
    setMaintaining(true);
    try {
      const result = await memory()?.maintain?.();
      if (!result?.ok) throw new Error(result?.error);
      notify(t("memory.maintain.done", { count: result.pruned ?? 0 }), undefined, "success");
      await Promise.all([list.reload(), stats.reload()]);
    } catch {
      notify(t("memory.maintain.failed"), undefined, "error");
    } finally {
      setMaintaining(false);
    }
  };

  const empty = !list.loading && !list.error && list.data.length === 0 && !searching;
  const panes = usePanesStore((state: any) => state.panes) as { id: string; label?: string }[];
  /** Nome do agente que salvou; id de pane sem agente vivo não é nome para o usuário. */
  const agentLabel = (id: string): string | null => panes.find((pane) => pane.id === id)?.label ?? (/\s/.test(id) || id.length < 16 ? id : null);

  return (
    <>
      <PageScroll>
        {empty ? (
          <EmptyState activity="read" icon={<Brain />} title={t("memory.empty.title")} body={t("memory.empty.body")} actions={<GoAgentsButton />} />
        ) : (
          <>
            <div className="ob-page-toolbar">
              <SearchField label={t("memory.search")} value={query} onChange={setQuery} />
              <div className="cb-chips" role="group" aria-label={t("memory.filter.label")}>
                {(["", ...TYPES] as const).map((kind) => (
                  <button key={kind} type="button" aria-pressed={type === kind} onClick={() => setType(kind)}>{kind ? t(`memory.group.${kind}`) : t("memory.filter.allShort")}</button>
                ))}
              </div>
              <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={maintaining || !active} onClick={() => void maintain()}>
                <Sparkles aria-hidden="true" />
                {t("memory.maintain")}
              </button>
            </div>
            {stats.data && (
              <p className="ob-detail-meta">
                {/* Conta só memórias reais; eventos de sessão aparecem separados. */}
                {t("memory.statsSplit", { memories: shown.length, events: events.length, size: formatBytes(text, stats.data.database?.sizeBytes ?? 0) })}
              </p>
            )}
            {list.error && <ErrorLine message={t("memory.loadFailed")} onRetry={() => void list.reload()} />}
            {list.loading && list.data.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
            {groups.length > 0 && <div className="cb-memory-groups">{groups.map((group) => (
              <section key={group.kind} className="ob-group" aria-labelledby={`memory-group-${group.kind}`}>
                <h2 id={`memory-group-${group.kind}`} className="ob-group-title">
                  {t(`memory.group.${group.kind}`)}
                  <span className="ob-group-count">{text.formatNumber(group.entries.length)}</span>
                </h2>
                <MemoryRows entries={group.entries} selected={openId} agentLabel={agentLabel} onOpen={(entry) => setOpenId(entry.id)} />
              </section>
            ))}</div>}
            {others.length > 0 && <MemoryRows entries={others} selected={openId} agentLabel={agentLabel} onOpen={(entry) => setOpenId(entry.id)} />}
            {!list.loading && shown.length === 0 && events.length > 0 && !searching && (
              <EmptyState activity="read" icon={<Brain />} title={t("memory.empty.title")} body={t("memory.empty.body")} />
            )}
            {events.length > 0 && (
              <section className="ob-group" aria-label={t("memory.event.group")}>
                <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm ob-events-toggle" aria-expanded={showEvents} onClick={() => setShowEvents(!showEvents)}>
                  {t(showEvents ? "memory.event.hide" : "memory.event.show", { count: events.length })}
                </button>
                {showEvents && <MemoryRows entries={events} selected={openId} agentLabel={agentLabel} event onOpen={(entry) => setOpenId(entry.id)} />}
              </section>
            )}
            {!list.loading && shown.length === 0 && searching && (
              <div className="ob-empty" role="status">
                <p className="ob-empty-body">{t("pages.noMatch")}</p>
                <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => { setQuery(""); setType(""); }}>
                  {t("pages.clearSearch")}
                </button>
              </div>
            )}
          </>
        )}
      </PageScroll>
      {active && current && (
        <DetailPanel title={isSessionEvent(current) ? t("memory.event.title") : memoryTitle(current) || t("memory.untitled")} onClose={() => setOpenId(null)}>
          <div className="ob-detail">
            {isSessionEvent(current) ? (<><p className="ob-detail-text">{t("memory.event.body", { origin: memoryOrigin(current, agentLabel).label || t("memory.untitled"), when: relative(text, current.updated_at) })}</p><details className="ob-details"><summary>{t("memory.event.technical")}</summary><pre className="squad-member-prose">{JSON.stringify(jsonFields(current.content) ?? current.content, null, 2)}</pre></details></>) : (<p className="ob-detail-text">{readableText(current) ?? current.content}</p>)}
            <p className="ob-detail-meta">
              {[
                t(`memory.type.${current.type}`),
                memoryOrigin(current, agentLabel).label || null,

                t("memory.detail.uses", { count: current.access_count ?? 0 }),
                t("pages.updated", { when: relative(text, current.updated_at) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {current.tags?.length > 0 && (
              <section className="ob-detail-section" aria-label={t("memory.detail.tags")}>
                <p className="ob-detail-label">{t("memory.detail.tags")}</p>
                <ul className="ob-chips">
                  {current.tags.map((tag) => (
                    <li key={tag} className="ob-chip">
                      {tag}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div className="ob-detail-actions">
              <CopyButton text={current.content} />
              <DeleteButton onConfirm={() => void remove(current)} />
            </div>
          </div>
        </DetailPanel>
      )}
    </>
  );
}

function PatternsTab({ active }: { active: boolean }) {
  const text = useText();
  const { t } = text;
  const [query, setQuery] = React.useState("");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const list = useResource<PatternEntry[]>(
    async () => {
      const result = await memory()?.listPatterns?.({ limit: 200 });
      if (result && result.ok === false) throw new Error(result.error);
      return (result?.patterns ?? []) as PatternEntry[];
    },
    [],
    [],
  );
  const shown = list.data.filter((pattern) => matchesQuery(query, pattern.pattern_type, pattern.description));
  const current = list.data.find((pattern) => pattern.id === openId) ?? null;
  const remove = async (pattern: PatternEntry) => {
    await memory()?.deletePattern?.({ id: pattern.id });
    setOpenId(null);
    notify(t("memory.pattern.deleted"), undefined, "info");
    await list.reload();
  };
  const empty = !list.loading && !list.error && list.data.length === 0;
  return (
    <>
      <PageScroll>
        {empty ? (
          <EmptyState activity="read" icon={<Sparkles />} title={t("memory.patterns.empty.title")} body={t("memory.patterns.empty.body")} actions={<GoAgentsButton />} />
        ) : (
          <>
            <div className="ob-page-toolbar">
              <SearchField label={t("memory.searchPatterns")} value={query} onChange={setQuery} />
            </div>
            {list.error && <ErrorLine message={t("memory.loadFailed")} onRetry={() => void list.reload()} />}
            {list.loading && list.data.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
            {shown.length > 0 && (
              <ul className="ob-rows">
                {shown.map((pattern) => (
                  <li key={pattern.id}>
                    <button type="button" className="ui-button ui-button-variant-ghost ob-row" aria-pressed={openId === pattern.id} onClick={() => setOpenId(pattern.id)}>
                      <span className="ob-row-icon">
                        <Sparkles aria-hidden="true" />
                      </span>
                      <span className="ob-row-copy">
                        <span className="ob-row-title">{pattern.description.split("\n")[0]}</span>
                        <span className="ob-row-meta">
                          {pattern.pattern_type} · {t("memory.pattern.results", { success: pattern.success_count ?? 0, failure: pattern.failure_count ?? 0 })}
                        </span>
                      </span>
                      <span className="ob-row-trailing">
                        {t("memory.pattern.quality", { value: new Intl.NumberFormat(text.locale, { style: "percent", maximumFractionDigits: 0 }).format(pattern.quality_score ?? 0) })}
                        <ChevronRight aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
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
      {active && current && (
        <DetailPanel title={current.pattern_type} onClose={() => setOpenId(null)}>
          <div className="ob-detail">
            <p className="ob-detail-text">{current.description}</p>
            <p className="ob-detail-meta">
              {t("memory.pattern.results", { success: current.success_count ?? 0, failure: current.failure_count ?? 0 })} ·{" "}
              {t("pages.updated", { when: relative(text, current.updated_at) })}
            </p>
            <div className="ob-detail-actions">
              <CopyButton text={current.description} />
              <DeleteButton onConfirm={() => void remove(current)} />
            </div>
          </div>
        </DetailPanel>
      )}
    </>
  );
}

export function MemoryPage({ initialTab = "memories" }: { initialTab?: Tab }) {
  const { t } = useText();
  const [tab, setTab] = React.useState<Tab>(initialTab);
  return (
    <ObPage title={t("memory.title")} headingId="memory-page-title">
      <div className="ob-tabbed">
        <div className="ob-tabbed-tabs">
          <SlidingTabs
            label={t("memory.tabs.label")}
            value={tab}
            onChange={(value) => setTab(value as Tab)}
            items={[
              { value: "memories", label: t("memory.tab.memories") },
              { value: "patterns", label: t("memory.tab.patterns") },
            ]}
          />
        </div>
        <div className="ob-page-body">{tab === "memories" ? <MemoriesTab active /> : <PatternsTab active />}</div>
      </div>
    </ObPage>
  );
}
