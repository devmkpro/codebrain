/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Peças comuns das páginas no padrão do OpenBot: moldura PageHeader +
   ações, estado vazio (AgentMemoriesEmpty/TasksEmptyPitch), busca, painel de
   detalhe (SidePanel) e o projeto ativo. */
import React from "react";
import { AlertTriangle, Folder, RefreshCw, Search } from "lucide-react";
import { useAgentsUi } from "../components/agents/use-agents";
import { AgentAvatar } from "../components/ui/ob/AgentAvatar";
import type { AvatarActivity } from "../components/ui/ob/AvatarActivity";
import { PageHeader } from "../views/layout/PageHeader";
import { SidePanel } from "../views/layout/SidePanel";
import { useActiveProject } from "../squads/use-squad-installer";
import { useText, type TextApi } from "../squads/i18n";
import { navigate } from "../lib/router";
import { useNavStore } from "../stores/nav-store";
import { closeExclusivePanels } from "../components/shell/use-shell-panels";
import "../views/layout/area-c.css";
import "./tasks-page.css";
import "./ob-pages.css";
import "./page-cards.css";

export { useText, type TextApi };
export { useActiveProject };

/** Volta para a conversa do agente ativo (mesmo que showAgents da rail). */
export function showAgents(): void {
  closeExclusivePanels();
  useAgentsUi.getState().closeNewAgent();
  const nav = useNavStore.getState() as any;
  if (nav.tabs.length > 0) nav.setActiveTab(Math.min(nav.activeTabIndex, nav.tabs.length - 1));
  else navigate("/");
}

/** Abre uma página da rail. */
export function openPage(path: string): void {
  closeExclusivePanels();
  useAgentsUi.getState().closeNewAgent();
  (useNavStore.getState() as any).goHome?.();
  navigate(path);
}

export function pathBase(path: string | null | undefined): string {
  if (!path) return "";
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function ObPage({
  title,
  headingId,
  actions,
  className,
  children,
}: {
  title: string;
  headingId: string;
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`cb-ob-page ob-pages-page${className ? ` ${className}` : ""}`} aria-labelledby={headingId}>
      <div className="cb-ob-page-topbar cb-wco-safe">
        <PageHeader title={title} headingId={headingId}>
          {actions && <div className="ob-header-actions">{actions}</div>}
        </PageHeader>
      </div>
      <div className="ob-page-body">{children}</div>
    </section>
  );
}

export function PageScroll({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="ob-page-scroll">
      <div className="ob-page-frame" data-wide={wide ? "" : undefined}>
        {children}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  actions,
  activity = "wait",
}: {
  icon: React.ReactNode;
  /** O que o agente encena enquanto a página está vazia. */
  activity?: AvatarActivity;
  title: string;
  body?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="ob-empty" role="status">
      <span className="ob-empty-scene" aria-hidden="true">
        <AgentAvatar seed={title} size={112} activity={activity} />
        <span className="ob-empty-mark">{icon}</span>
      </span>
      <h2 className="ob-empty-title">{title}</h2>
      {body && <p className="ob-empty-body">{body}</p>}
      {actions && <div className="ob-empty-actions">{actions}</div>}
    </div>
  );
}

/** Ação padrão de estado vazio quando quem cria o conteúdo é um agente. */
export function GoAgentsButton() {
  const { t } = useText();
  return (
    <button type="button" className="ui-button ui-button-variant-default ui-button-size-sm" onClick={() => showAgents()}>
      {t("pages.goAgents")}
    </button>
  );
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="ob-search">
      <Search aria-hidden="true" />
      <input
        type="search"
        className="ui-input"
        data-size="sm"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            event.stopPropagation();
            onChange("");
          }
        }}
      />
    </label>
  );
}

export function ErrorLine({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useText();
  return (
    <p className="ob-error" role="alert">
      <span className="ob-error-text">
        <AlertTriangle aria-hidden="true" width={14} height={14} />
        {message}
      </span>
      {onRetry && (
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-xs" onClick={onRetry}>
          {t("pages.retry")}
        </button>
      )}
    </p>
  );
}

export function RefreshButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  const { t } = useText();
  return (
    <button
      type="button"
      className="ui-button ui-button-variant-ghost ui-button-size-icon-sm"
      aria-label={t("pages.refresh")}
      title={t("pages.refresh")}
      disabled={busy}
      onClick={onClick}
    >
      <RefreshCw aria-hidden="true" />
    </button>
  );
}

/** Mostra o projeto das listas por projeto e deixa trocar. */
export function ProjectChip({ workspace, onChange }: { workspace: string | null; onChange: () => void }) {
  const { t } = useText();
  return (
    <span className="ob-project">
      <Folder aria-hidden="true" />
      <span className="ob-project-name" title={workspace ?? undefined}>
        {workspace ? pathBase(workspace) : t("pages.project.none")}
      </span>
      <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-xs" onClick={onChange}>
        {workspace ? t("pages.project.change") : t("pages.project.open")}
      </button>
    </span>
  );
}

export function NeedsProject({ icon, title, onOpen }: { icon: React.ReactNode; title: string; onOpen: () => void }) {
  const { t } = useText();
  return (
    <EmptyState
      icon={icon}
      title={title}
      body={t("pages.project.needed")}
      actions={
        <button type="button" className="ui-button ui-button-variant-default ui-button-size-sm" onClick={onOpen}>
          {t("pages.project.open")}
        </button>
      }
    />
  );
}

export function DetailPanel({
  title,
  onClose,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useText();
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[role=dialog], [role=menu], [role=listbox], input, textarea, select")) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <SidePanel title={title} onClose={onClose} closeLabel={t("pages.close")} width={400} footer={footer}>
      {children}
    </SidePanel>
  );
}

/** Excluir em dois cliques, sem diálogo: o padrão do OpenBot para itens pequenos. */
export function DeleteButton({ onConfirm, disabled }: { onConfirm: () => void; disabled?: boolean }) {
  const { t } = useText();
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
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? t("pages.deleteConfirm") : t("pages.delete")}
    </button>
  );
}

export function CopyButton({ text }: { text: string }) {
  const { t } = useText();
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      className="ui-button ui-button-variant-ghost ui-button-size-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          /* sem área de transferência */
        }
      }}
    >
      {copied ? t("pages.copied") : t("pages.copy")}
    </button>
  );
}

/** Carrega um recurso do preload com estado de carregamento e erro. */
export function useResource<T>(load: () => Promise<T>, deps: React.DependencyList, initial: T) {
  const [state, setState] = React.useState<{ data: T; loading: boolean; error: string | null }>({ data: initial, loading: true, error: null });
  const seq = React.useRef(0);
  const reload = React.useCallback(async () => {
    const id = ++seq.current;
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await load();
      if (id === seq.current) setState({ data, loading: false, error: null });
    } catch (error) {
      if (id === seq.current) setState((current) => ({ ...current, loading: false, error: error instanceof Error ? error.message : String(error) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  React.useEffect(() => {
    void reload();
  }, [reload]);
  return { ...state, reload, setData: (data: T) => setState((current) => ({ ...current, data })) };
}

/** Datas em segundos (SQLite) ou milissegundos. */
export function toMillis(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "string" ? Number(value) || Date.parse(value) : value;
  if (!Number.isFinite(number) || number <= 0) return null;
  return number < 10_000_000_000 ? number * 1000 : number;
}

export function relative(text: TextApi, value: number | string | null | undefined): string {
  const ms = toMillis(value);
  return ms === null ? text.t("pages.unknownDate") : text.formatRelative(ms);
}

export function matchesQuery(query: string, ...fields: Array<string | null | undefined>): boolean {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fields.filter(Boolean).join(" ").toLocaleLowerCase();
  return words.every((word) => haystack.includes(word));
}
