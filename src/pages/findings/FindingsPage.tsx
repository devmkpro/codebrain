/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Página Findings: placar do que já foi resolvido, um quadro por estado com
   gravidade e quem registrou, e o painel do finding com passos,
   evidências e o próximo passo (corrigir, confirmar, reabrir, pedir
   decisão). Substitui a seção Findings da Central. Dados: a mesma ponte
   `codeBrainApp.findings` (list, update). As regras de transição são as do
   main (finding_update), repetidas aqui só para a UI oferecer o que vale. */
import React from "react";
import { Bug } from "lucide-react";
import { notify } from "../../lib/notify";
import { AgentFace, Board, BoardColumn, useAgentLookup } from "../board";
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

export type FindingStatus = "open" | "fixed" | "reopened" | "needs_decision" | "verified";
export type FindingSeverity = "high" | "medium" | "low";

export interface Finding {
  id: string;
  title: string;
  severity: FindingSeverity;
  status: FindingStatus;
  category?: string | null;
  location?: string | null;
  steps?: string | null;
  expected?: string | null;
  observed?: string | null;
  evidence?: { text: string; actor?: string | null; at?: number | null }[] | null;
  reporter?: string | null;
  fixed_by?: string | null;
  fix_note?: string | null;
  fix_commit?: string | null;
  verified_by?: string | null;
  created_at?: number | null;
  updated_at?: number | null;
}

export const FINDING_TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  open: ["fixed", "needs_decision"],
  fixed: ["verified", "reopened"],
  reopened: ["fixed", "needs_decision"],
  needs_decision: ["open"],
  verified: ["reopened"],
};

const SECTIONS = ["needs_decision", "open", "fixed", "verified"] as const;
type Section = (typeof SECTIONS)[number];
const TONE = { needs_decision: "warning", open: "danger", fixed: "info", verified: "success" } as const;
const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
const ACTOR = "usuario";
/** Chave de texto em camelCase (C3): needs_decision → needsDecision. */
const keyOf = (value: string) => value.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

export function findingSection(finding: Pick<Finding, "status">): Section {
  if (finding.status === "reopened") return "open";
  return (SECTIONS as readonly string[]).includes(finding.status) ? (finding.status as Section) : "open";
}

export function fieldFor(target: FindingStatus): "note" | "evidence" | null {
  if (target === "fixed") return "note";
  if (target === "verified" || target === "reopened") return "evidence";
  return null;
}

/** Chave de erro, ou null quando a transição pode seguir. */
export function transitionError(finding: Pick<Finding, "status" | "fixed_by">, target: FindingStatus, input: { note?: string; evidence?: string; actor?: string }): string | null {
  if (!FINDING_TRANSITIONS[finding.status]?.includes(target)) return "findings.error.transition";
  if (target === "fixed" && !input.note?.trim()) return "findings.error.note";
  if ((target === "verified" || target === "reopened") && !input.evidence?.trim()) return "findings.error.evidence";
  if (target === "verified" && input.actor && input.actor === finding.fixed_by) return "findings.error.sameActor";
  return null;
}

function FindingActions({ finding, workspace, onDone }: { finding: Finding; workspace: string; onDone: () => void }) {
  const { t } = useText();
  const [target, setTarget] = React.useState<FindingStatus | null>(null);
  const [value, setValue] = React.useState("");
  const [commit, setCommit] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const field = target ? fieldFor(target) : null;

  const send = async (next: FindingStatus) => {
    const kind = fieldFor(next);
    const input = { actor: ACTOR, note: kind === "note" ? value : undefined, evidence: kind === "evidence" ? value : undefined };
    const problem = transitionError(finding, next, input);
    if (problem) return setError(t(problem));
    setBusy(true);
    setError(null);
    try {
      const result = await (window as any).codeBrainApp?.findings?.update?.({
        workspace,
        id: finding.id,
        status: next,
        ...input,
        ...(next === "fixed" && commit.trim() ? { commit: commit.trim() } : {}),
      });
      if (!result || result.ok === false) throw new Error(result?.error || t("findings.loadFailed"));
      notify(t("findings.updated"), undefined, "success");
      setTarget(null);
      setValue("");
      setCommit("");
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ob-detail-section">
      <div className="ob-detail-actions">
        {FINDING_TRANSITIONS[finding.status].map((next) => (
          <button
            key={next}
            type="button"
            className={`ui-button ui-button-size-sm ${target === next ? "ui-button-variant-default" : "ui-button-variant-secondary"}`}
            disabled={busy}
            onClick={() => {
              setError(null);
              if (fieldFor(next)) setTarget(target === next ? null : next);
              else void send(next);
            }}
          >
            {t(`findings.action.${keyOf(next)}`)}
          </button>
        ))}
      </div>
      {target && field && (
        <form
          className="ob-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send(target);
          }}
        >
          <label className="ob-field">
            <span className="ui-label">{t(`findings.field.${field}`)}</span>
            <textarea className="ui-textarea" data-size="sm" rows={4} autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
          </label>
          {target === "fixed" && (
            <label className="ob-field">
              <span className="ui-label">{t("findings.field.commit")}</span>
              <input className="ui-input" data-size="sm" spellCheck={false} value={commit} onChange={(event) => setCommit(event.target.value)} />
            </label>
          )}
          <div className="ob-form-actions">
            <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={() => setTarget(null)}>
              {t("pages.cancel")}
            </button>
            <button type="submit" className="ui-button ui-button-variant-default ui-button-size-sm" disabled={busy}>
              {t("findings.send")}
            </button>
          </div>
        </form>
      )}
      {error && <ErrorLine message={error} />}
    </section>
  );
}

export function FindingsPage() {
  const { workspace, openProject } = useActiveProject();
  return <ProjectFindings key={workspace} workspace={workspace} openProject={openProject} />;
}

function ProjectFindings({ workspace, openProject }: ReturnType<typeof useActiveProject>) {
  const text = useText();
  const { t } = text;
  const agentOf = useAgentLookup();
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<string | null>(null);
  const list = useResource<Finding[]>(
    async () => {
      if (!workspace) return [];
      const result = await (window as any).codeBrainApp?.findings?.list?.({ workspace });
      if (!result || result.ok === false) throw new Error(result?.error || t("findings.loadFailed"));
      return ((result.findings ?? []) as Finding[]).sort(
        (a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3) || a.id.localeCompare(b.id, undefined, { numeric: true }),
      );
    },
    [workspace],
    [],
  );
  const shown = list.data.filter((finding) => matchesQuery(query, finding.title, finding.location, finding.category, finding.observed));
  const current = list.data.find((finding) => finding.id === selected) ?? null;
  const status = (finding: Finding) => t(`findings.status.${keyOf(finding.status)}`);
  const severity = (finding: Finding) => t(`findings.severity.${finding.severity}`);

  return (
    <ObPage
      title={t("findings.title")}
      headingId="findings-page-title"
      className="findings-page"
      actions={
        <>
          <ProjectChip workspace={workspace} onChange={() => void openProject()} />
          {workspace && <RefreshButton onClick={() => void list.reload()} busy={list.loading} />}
        </>
      }
    >
      <PageScroll>
        {!workspace ? (
          <NeedsProject icon={<Bug />} title={t("findings.title")} onOpen={() => void openProject()} />
        ) : !list.loading && !list.error && list.data.length === 0 ? (
          <EmptyState activity="search" icon={<Bug />} title={t("findings.empty.title")} body={t("findings.empty.body")} actions={<GoAgentsButton />} />
        ) : (
          <>
            {list.data.length > 0 && (
              <div className="cb-health">
                <strong>{t("findings.health", { done: list.data.filter((finding) => finding.status === "verified").length, total: list.data.length })}</strong>
                <span className="cb-health-bar" aria-hidden>
                  {(["verified", "fixed", "needs_decision", "open"] as const).map((part) => {
                    const size = list.data.filter((finding) => findingSection(finding) === part).length;
                    return size > 0 && <i key={part} data-part={part} style={{ flex: size }} />;
                  })}
                </span>
              </div>
            )}
            <div className="ob-page-toolbar">
              <SearchField label={t("findings.search")} value={query} onChange={setQuery} />
            </div>
            {list.error && <ErrorLine message={t("findings.loadFailed")} onRetry={() => void list.reload()} />}
            {list.loading && list.data.length === 0 && <p className="ob-state">{t("pages.loading")}</p>}
            {shown.length > 0 && <Board>
              {SECTIONS.map((section) => {
                const items = shown.filter((finding) => findingSection(finding) === section);
                return (
                  <BoardColumn key={section} id={`findings-${section}`} title={t(`findings.section.${keyOf(section)}`)} count={text.formatNumber(items.length)} tone={TONE[section]} closed={section === "verified"} empty={t(`findings.column.empty.${keyOf(section)}`)}>
                    {items.map((finding) => {
                      const person = finding.status === "fixed" ? finding.fixed_by : finding.status === "verified" ? finding.verified_by : finding.reporter;
                      const agent = agentOf(person);
                      return (
                        <li key={finding.id}>
                          <button
                            type="button"
                            className="cb-board-card"
                            aria-pressed={selected === finding.id}
                            aria-label={t("findings.row", { title: finding.title, severity: severity(finding), status: status(finding) })}
                            onClick={() => setSelected(selected === finding.id ? null : finding.id)}
                          >
                            <span className="cb-board-tags">
                              <span className="cb-severity" data-severity={finding.severity}>{severity(finding)}</span>
                              <small>{finding.status === "reopened" ? status(finding) : finding.category}</small>
                            </span>
                            <strong dir="auto">{finding.title}</strong>
                            {finding.location && <code title={finding.location}>{finding.location.split(/[\\/]/).pop()}</code>}
                            {(agent || person) && (
                              <span className="cb-board-who">
                                {agent && <AgentFace agent={agent} size={22} />}
                                <span>{agent?.name ?? person}</span>
                                <time>{relative(text, finding.updated_at ?? finding.created_at)}</time>
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </BoardColumn>
                );
              })}
            </Board>}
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
      {current && workspace && (
        <DetailPanel title={current.title || t("findings.detail.title")} onClose={() => setSelected(null)}>
          <div className="ob-detail">
            <p className="ob-detail-meta">
              <span className="cb-severity" data-severity={current.severity}>{severity(current)}</span>{" "}
              · {status(current)} · {relative(text, current.updated_at ?? current.created_at)}
            </p>
            {(
              [
                ["location", current.location],
                ["steps", current.steps],
                ["expected", current.expected],
                ["observed", current.observed],
                ["fixNote", current.fix_note],
              ] as const
            ).map(([key, value]) =>
              value ? (
                <section key={key} className="ob-detail-section">
                  <p className="ob-detail-label">{t(`findings.detail.${key}`)}</p>
                  <p className="ob-detail-text">{value}</p>
                </section>
              ) : null,
            )}
            {(current.evidence ?? []).length > 0 && (
              <section className="ob-detail-section">
                <p className="ob-detail-label">{t("findings.detail.evidence")}</p>
                {(current.evidence ?? []).map((item, index) => (
                  <p key={index} className="ob-detail-text">
                    {item.text}
                    {item.actor ? <span className="ob-detail-meta"> · {item.actor}</span> : null}
                  </p>
                ))}
              </section>
            )}
            <p className="ob-detail-meta">
              {[
                current.reporter ? t("findings.detail.reporter", { name: current.reporter }) : null,
                current.fixed_by ? t("findings.detail.fixedBy", { name: current.fixed_by }) : null,
                current.verified_by ? t("findings.detail.verifiedBy", { name: current.verified_by }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <FindingActions key={`${current.id}:${current.status}`} finding={current} workspace={workspace} onDone={() => void list.reload()} />
          </div>
        </DetailPanel>
      )}
    </ObPage>
  );
}
