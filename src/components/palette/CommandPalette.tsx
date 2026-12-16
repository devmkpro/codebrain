import { shortcutKeys } from "@/lib/platform";
import React from "react";
import * as Icons from "lucide-react";
import { Search } from "lucide-react";
import { useT } from "@/i18n";
import { type Action, actionSearchFields, availableActions, getActions, getActionsVersion, subscribeActions } from "../../lib/actions";
import { highlightSegments, rankItems } from "../../lib/fuzzy";
import { useAgentsStore } from "../../stores/agents-store";
import { usePaletteStore } from "../../stores/palette-store";
import type { Agent } from "../../types/agents";
import { openAgent } from "../agents/agent-launch";
import { HeatedAgentAvatar } from "../agents/HeatedAgentAvatar";
import { pathBasename } from "../panes/pane-identity";
import "./palette.css";

/* Busca (Ctrl+K): agentes, páginas e ações numa lista só. As ações vêm do
   registro (lib/actions); os agentes, da equipe salva. Tab troca o filtro. */

type Filter = "all" | "agents" | "pages" | "actions";
const FILTERS: Filter[] = ["all", "agents", "pages", "actions"];
const RECENT_SHOWN = 4;
const AGENTS_SHOWN = 5;

type Entry = Action & { agent?: Agent };
interface Row { entry: Entry; indices: number[]; heading?: string }

const filterOf = (entry: Entry): Filter => (entry.agent ? "agents" : entry.group === "navegação" ? "pages" : "actions");

function EntryMark({ entry }: { entry: Entry }) {
  if (entry.agent) return <HeatedAgentAvatar agentId={entry.agent.id} seed={entry.agent.avatar.seed} color={entry.agent.avatar.color} size={32} motion="idle" />;
  const Icon = (Icons as unknown as Record<string, React.ComponentType<{ "aria-hidden"?: boolean }>>)[entry.icon ?? ""] ?? Icons.Command;
  return <span className="cb-palette-icon" data-kind={filterOf(entry)}><Icon aria-hidden /></span>;
}

export function CommandPalette() {
  // A lista só existe com a busca aberta: fechada, não custa nada.
  return usePaletteStore((state) => state.open) ? <PaletteDialog /> : null;
}

function PaletteDialog() {
  const t = useT();
  const close = usePaletteStore((state) => state.closePalette);
  const recent = usePaletteStore((state) => state.recent);
  const markUsed = usePaletteStore((state) => state.markUsed);
  const version = React.useSyncExternalStore(subscribeActions, getActionsVersion, getActionsVersion);
  const agents = useAgentsStore((state) => state.agents);
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");
  const [cursor, setCursor] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    // Devolve o foco só se a ação escolhida não o levou para outro lugar.
    return () => { if (before?.isConnected && document.activeElement === document.body) before.focus(); };
  }, []);

  const entries = React.useMemo<Entry[]>(() => [
    ...agents.map((agent): Entry => ({
      id: `agent:${agent.id}`,
      title: agent.name,
      subtitle: [agent.title, pathBasename(agent.workspacePath)].filter(Boolean).join(" · ") || undefined,
      group: "agentes",
      agent,
      run: async () => { await openAgent(agent); },
    })),
    ...availableActions(getActions()),
  ], [agents, version]);

  const rows = React.useMemo<Row[]>(() => {
    const allowed = entries.filter((entry) => filter === "all" || filterOf(entry) === filter);
    const text = query.trim();
    if (text) return rankItems(text, allowed, { primary: (entry) => entry.title, secondary: actionSearchFields }).map(({ item, indices }) => ({ entry: item, indices }));
    const result: Row[] = [];
    const used = new Set<string>();
    const add = (heading: string, items: Entry[]) => items.forEach((entry, index) => {
      used.add(entry.id);
      result.push({ entry, indices: [], heading: index === 0 ? heading : undefined });
    });
    if (filter === "all") add(t("palette.recent"), recent.flatMap((id) => entries.find((entry) => entry.id === id) ?? []).slice(0, RECENT_SHOWN));
    for (const kind of ["agents", "pages", "actions"] as const) {
      const items = allowed.filter((entry) => filterOf(entry) === kind && !used.has(entry.id));
      add(t(`palette.filter.${kind}`), kind === "agents" && filter === "all" ? items.slice(0, AGENTS_SHOWN) : items);
    }
    return result;
  }, [entries, filter, query, recent, t]);

  const selected = Math.min(cursor, Math.max(0, rows.length - 1));
  React.useEffect(() => {
    list.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [selected, rows]);

  const run = async (entry: Entry) => {
    // Fecha antes: várias ações abrem diálogo e precisam do foco.
    close();
    markUsed(entry.id);
    try {
      await entry.run();
    } catch (error) {
      console.error(`[palette] "${entry.id}":`, error);
    }
  };
  const choose = (next: Filter) => { setFilter(next); setCursor(0); input.current?.focus(); };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const size = Math.max(1, rows.length);
    const moves: Record<string, () => void> = {
      ArrowDown: () => setCursor((selected + 1) % size),
      ArrowUp: () => setCursor((selected - 1 + size) % size),
      Tab: () => choose(FILTERS[(FILTERS.indexOf(filter) + (event.shiftKey ? FILTERS.length - 1 : 1)) % FILTERS.length]),
      Enter: () => { if (rows[selected]) void run(rows[selected].entry); },
      Escape: close,
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };

  return (
    <div className="cb-palette-layer">
      <div className="cb-palette-scrim" onClick={close} aria-hidden />
      <div className="cb-palette" role="dialog" aria-modal="true" aria-label={t("palette.label")} onKeyDown={onKeyDown}>
        <div className="cb-palette-search">
          <Search aria-hidden />
          <input
            ref={input}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setCursor(0); }}
            placeholder={t("palette.placeholder")}
            aria-label={t("palette.label")}
            role="combobox"
            aria-expanded
            aria-controls="cb-palette-list"
            aria-activedescendant={rows.length ? `cb-palette-item-${selected}` : undefined}
            spellCheck={false}
          />
          <button type="button" tabIndex={-1} className="cb-palette-esc" onClick={close} aria-label={t("palette.close")}><kbd>Esc</kbd></button>
        </div>
        <div className="cb-palette-filters" role="group" aria-label={t("palette.filters")}>
          {FILTERS.map((item) => (
            <button key={item} type="button" tabIndex={-1} aria-pressed={filter === item} onClick={() => choose(item)}>{t(`palette.filter.${item}`)}</button>
          ))}
        </div>
        {rows.length === 0 && (
          <div className="cb-palette-empty" role="status">
            <p>{query.trim() ? t("palette.empty", { query: query.trim() }) : t("palette.emptyFilter")}</p>
            {filter !== "all" && <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => choose("all")}>{t("palette.searchAll")}</button>}
          </div>
        )}
        <div ref={list} id="cb-palette-list" role="listbox" aria-label={t("palette.results")} className="cb-palette-list">
          {rows.map(({ entry, indices, heading }, index) => (
            <React.Fragment key={entry.id}>
              {heading && <div className="cb-palette-heading" role="presentation">{heading}</div>}
              <button
                type="button"
                role="option"
                tabIndex={-1}
                id={`cb-palette-item-${index}`}
                data-index={index}
                data-danger={entry.dangerous ? "" : undefined}
                aria-selected={index === selected}
                className="cb-palette-row"
                onClick={() => void run(entry)}
                onMouseMove={() => setCursor(index)}
              >
                <EntryMark entry={entry} />
                <span className="cb-palette-copy">
                  <span>{highlightSegments(entry.title, indices).map((part, at) => (part.matched ? <mark key={at}>{part.text}</mark> : <React.Fragment key={at}>{part.text}</React.Fragment>))}</span>
                  {entry.subtitle && <small>{entry.subtitle}</small>}
                </span>
                {entry.shortcut && <span className="cb-palette-keys">{shortcutKeys(entry.shortcut).map((key) => <kbd key={key}>{key}</kbd>)}</span>}
              </button>
            </React.Fragment>
          ))}
        </div>
        <div className="cb-palette-foot" aria-hidden>
          <span><kbd>↑</kbd><kbd>↓</kbd>{t("palette.hint.move")}</span>
          <span><kbd>↵</kbd>{t("palette.hint.open")}</span>
          <span><kbd>Tab</kbd>{t("palette.hint.filter")}</span>
        </div>
      </div>
    </div>
  );
}
