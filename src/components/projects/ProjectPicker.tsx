/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { Folder, FolderGit2, FolderSearch, RefreshCw, Search, X } from "lucide-react";
import { useT } from "../../i18n";
import { useNavStore } from "../../stores/nav-store";
import { useWorkspaceStore } from "../../stores/workspace-store";
import type { DetectedProject, ProjectDetection } from "../../types/projects";
import { Button, Dialog } from "../ui/ob";
import "../../styles/openbot/features/search-picker.css";
import "./projects.css";

/* "Abrir projeto" (AUTO.md), no padrão HostFolderPicker + SearchPicker do
   OpenBot: recentes e repositórios git detectados, com busca, sem nunca ficar
   num estado vazio sem ação. "Procurar outra pasta" abre o diálogo nativo. */

const EMPTY: ProjectDetection = { recent: [], detected: [], roots: [], truncated: false };

export function matchesProject(project: Pick<DetectedProject, "name" | "path">, query: string): boolean {
  const fold = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = `${fold(project.name)} ${fold(project.path)}`;
  return terms.every((term) => haystack.includes(term));
}

/** Projetos para sugerir (recentes primeiro, depois detectados). */
export function useProjects(enabled = true): { data: ProjectDetection; loading: boolean; refresh: () => void } {
  const [data, setData] = React.useState<ProjectDetection>(EMPTY);
  const [loading, setLoading] = React.useState(false);
  const load = React.useCallback((refresh: boolean) => {
    const bridge = window.codeBrainApp?.projects;
    if (!bridge) {
      // App antigo sem detector: os recentes ainda servem de sugestão.
      void window.codeBrainApp?.workspaces?.recent?.()
        .then((list) => setData({ ...EMPTY, recent: (list ?? []).map((path) => ({ path, name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, source: "recent", git: false, modifiedAt: null, exists: true })) }))
        .catch(() => undefined);
      return;
    }
    setLoading(true);
    bridge.detect({ refresh })
      .then((value) => setData(value ?? EMPTY))
      .catch(() => setData(EMPTY))
      .finally(() => setLoading(false));
  }, []);
  React.useEffect(() => {
    if (enabled) load(false);
  }, [enabled, load]);
  return { data, loading, refresh: () => load(true) };
}

/** Primeira sugestão utilizável: o recente mais novo que existe, senão o detectado mais recente. */
export function firstSuggestion(data: ProjectDetection): string | null {
  return data.recent.find((item) => item.exists)?.path ?? data.detected[0]?.path ?? null;
}

/** Abre o projeto na janela, como o PaneLauncher e o "Abrir projeto" antigo. */
export async function openProjectPath(projectPath: string): Promise<void> {
  (useWorkspaceStore.getState() as { setPath?: (p: string) => void }).setPath?.(projectPath);
  (useNavStore.getState() as { openWorkspace: (p: string) => void }).openWorkspace(projectPath);
  await Promise.allSettled([window.codeBrainApp?.workspace?.set?.(projectPath), window.codeBrainApp?.workspaces?.touch?.(projectPath)]);
}

async function browseFolder(title: string): Promise<string | null> {
  const viaAgents = window.codeBrainApp?.agents?.pickFolder;
  if (viaAgents) return viaAgents({ title }).catch(() => null);
  return (await window.codeBrainApp?.workspace?.open?.().catch(() => null)) ?? null;
}

export interface ProjectPickerProps {
  open: boolean;
  onClose: () => void;
  /** Recebe o caminho escolhido. Quem chama decide abrir (openProjectPath) ou só guardar. */
  onPick: (path: string) => void;
  title?: string;
  /** Caminho já escolhido, marcado na lista. */
  current?: string | null;
}

export function ProjectPicker({ open, onClose, onPick, title, current }: ProjectPickerProps) {
  const t = useT();
  const { data, loading, refresh } = useProjects(open);
  const [query, setQuery] = React.useState("");
  const [highlight, setHighlight] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    setQuery("");
    setHighlight(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const recent = data.recent.filter((item) => matchesProject(item, query));
  const detected = data.detected.filter((item) => matchesProject(item, query));
  const rows = [...recent, ...detected];
  const choosable = rows.filter((item) => item.exists);
  const total = data.recent.length + data.detected.length;

  const pick = (path: string) => {
    onPick(path);
    onClose();
  };
  const browse = async () => {
    const folder = await browseFolder(t("projects.picker.browseTitle"));
    if (folder) pick(folder);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((index) => Math.min(index + 1, Math.max(0, choosable.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter" && choosable[highlight]) {
      event.preventDefault();
      pick(choosable[highlight].path);
    }
  };

  const renderRow = (item: DetectedProject) => {
    const index = choosable.indexOf(item);
    const Icon = item.git ? FolderGit2 : Folder;
    return (
      <li key={`${item.source}:${item.path}`} role="presentation">
        <button
          type="button"
          role="option"
          id={index >= 0 ? `${listId}-opt-${index}` : undefined}
          className="search-picker-option cb-project-option"
          aria-selected={current ? item.path.toLowerCase() === current.toLowerCase() : false}
          data-highlighted={index === highlight && index >= 0 ? "" : undefined}
          disabled={!item.exists}
          title={item.path}
          onMouseEnter={() => index >= 0 && setHighlight(index)}
          onClick={() => pick(item.path)}
        >
          <Icon aria-hidden />
          <span className="cb-project-text">
            <span className="search-picker-name">{item.name}</span>
            <span className="cb-project-path" dir="ltr">{item.exists ? item.path : t("projects.picker.missing")}</span>
          </span>
        </button>
      </li>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} label={title ?? t("projects.picker.title")} className="cb-project-picker">
      <header className="cb-project-picker-header">
        <h2>{title ?? t("projects.picker.title")}</h2>
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("projects.picker.refresh")} title={t("projects.picker.refresh")} disabled={loading} onClick={refresh}>
          <RefreshCw aria-hidden className={loading ? "cb-spin" : undefined} />
        </button>
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm" aria-label={t("common.close")} title={t("common.close")} onClick={onClose}>
          <X aria-hidden />
        </button>
      </header>

      <div className="search-picker cb-project-picker-body" onKeyDown={onKeyDown}>
        <label className="search-picker-search">
          <Search aria-hidden />
          <input
            ref={inputRef}
            className="search-picker-search-input"
            value={query}
            placeholder={t("projects.picker.search")}
            aria-label={t("projects.picker.search")}
            aria-controls={listId}
            aria-activedescendant={choosable[highlight] ? `${listId}-opt-${highlight}` : undefined}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => { setQuery(event.target.value); setHighlight(0); }}
          />
        </label>

        <div className="search-picker-list cb-project-list" id={listId} role="listbox" aria-label={t("projects.picker.title")} aria-busy={loading ? "true" : "false"}>
          {recent.length > 0 && (
            <section aria-label={t("projects.picker.recent")}>
              <h3 className="cb-project-group">{t("projects.picker.recent")}</h3>
              <ul role="presentation">{recent.map(renderRow)}</ul>
            </section>
          )}
          {detected.length > 0 && (
            <section aria-label={t("projects.picker.detected")}>
              <h3 className="cb-project-group">{t("projects.picker.detected")}</h3>
              <ul role="presentation">{detected.map(renderRow)}</ul>
            </section>
          )}
          {rows.length === 0 && (
            <div className="search-picker-empty cb-project-empty" role="status">
              <FolderSearch aria-hidden />
              <p>
                {loading
                  ? t("projects.picker.searching")
                  : total > 0
                    ? t("projects.picker.noMatch", { query: query.trim() })
                    : t("projects.picker.none")}
              </p>
              {!loading && (
                <Button type="button" variant="outline" size="sm" onClick={() => void browse()}>
                  {t("projects.picker.browse")}
                </Button>
              )}
            </div>
          )}
          {data.truncated && rows.length > 0 && <p className="cb-project-note">{t("projects.picker.truncated")}</p>}
        </div>
      </div>

      <footer className="cb-project-picker-footer">
        <Button type="button" variant="ghost" onClick={() => void browse()}>
          <FolderSearch aria-hidden />
          {t("projects.picker.browse")}
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
      </footer>
    </Dialog>
  );
}
