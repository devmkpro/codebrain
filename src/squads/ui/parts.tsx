/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Cartão no desenho do FeatureCard de packages/ui/src/features/marketplace/MarketplaceAgents.tsx. */
import React from "react";
import { Check, Plus } from "lucide-react";
import { AgentAvatar } from "../../components/ui/ob/AgentAvatar";
import { usePanesStore } from "../../stores/panes-store";
import { useSquadsStore } from "../../stores/squads-store";
import { draftToView, recordToDraft } from "../custom";
import { useText, type TextApi } from "../i18n";
import { isInstalled } from "../install";
import { catalogViews, leadOf, usableProviders, type SquadProvider } from "../views";
import type { SquadView } from "../types";
import { useSquadUi } from "./squad-ui-store";
import "./squad-agent-template.css";
import "./squads.css";

const STACK_SIZE = { md: 36, lg: 44, xl: 56 } as const;

export function SquadAvatarStack({ squad, size = "md", max = 5 }: { squad: Pick<SquadView, "agents">; size?: "md" | "lg" | "xl"; max?: number }) {
  const shown = squad.agents.slice(0, max);
  const rest = squad.agents.length - shown.length;
  return (
    <span className="squad-avatar-stack" data-size={size} aria-hidden="true">
      {shown.map((agent) => (
        <span key={agent.id} className="squad-avatar-slot">
          <AgentAvatar seed={agent.avatarSeed} motion="hover" size={STACK_SIZE[size]} />
        </span>
      ))}
      {rest > 0 && <span className="squad-avatar-more">+{rest}</span>}
    </span>
  );
}

/** Os seis prontos, no idioma ativo, mais os personalizados salvos. */
export function useSquadCatalog(): { ready: SquadView[]; custom: SquadView[]; text: TextApi } {
  const text = useText();
  const squads = useSquadsStore((state) => state.squads);
  const loaded = useSquadsStore((state) => state.loaded);
  const load = useSquadsStore((state) => state.load);
  React.useEffect(() => {
    if (!loaded) void load().catch(() => {});
  }, [loaded, load]);
  const ready = React.useMemo(() => catalogViews(text), [text]);
  const custom = React.useMemo(
    () =>
      squads
        .filter((squad) => squad && squad.id && squad.name)
        .map((squad) => draftToView(recordToDraft(squad), text)),
    [squads, text],
  );
  return { ready, custom, text };
}

export function useLivePaneIds(): ReadonlySet<string> {
  const panes = usePanesStore((state: any) => state.panes) as { id: string }[];
  return React.useMemo(() => new Set(panes.map((pane) => pane.id)), [panes]);
}

export function SquadCard({ squad, workspace, live }: { squad: SquadView; workspace: string | null; live: ReadonlySet<string> }) {
  const { t } = useText();
  const openInstall = useSquadUi((state) => state.openInstall);
  const id = `squad-card-${squad.id}`;
  const lead = leadOf(squad);
  useSquadUi((state) => state.installs);
  const installed = isInstalled(squad.id, workspace, live);
  return (
    <article className="marketplace-card squad-card" aria-labelledby={id} data-squad={squad.id}>
      <button
        type="button"
        className="ui-button ui-button-variant-ghost marketplace-hitarea"
        aria-label={t("squads.card.open", { name: squad.name })}
        onClick={() => openInstall(squad)}
      />
      <div className="marketplace-card-head">
        <SquadAvatarStack squad={squad} size="md" max={4} />
        <div className="marketplace-card-action">
          {installed ? (
            <span className="marketplace-done">
              <Check aria-hidden="true" />
              {t("squads.card.installed")}
            </span>
          ) : (
            <button
              type="button"
              className="ui-button ui-button-variant-secondary ui-button-size-sm"
              aria-label={t("squads.card.addNamed", { name: squad.name })}
              onClick={() => openInstall(squad)}
            >
              <Plus aria-hidden="true" />
              {t("squads.card.add")}
            </button>
          )}
        </div>
      </div>
      <div className="squad-card-copy">
        <h4 id={id} className="squad-card-name">
          {squad.name}
        </h4>
        <span className="squad-card-meta">
          {squad.custom ? t("squads.card.custom") : t(`squads.category.${squad.category}`)}
        </span>
      </div>
      <p className="marketplace-card-body">{squad.tagline}</p>
      <div className="marketplace-card-foot squad-card-foot">
        <span>
          {t("squads.card.agents", { count: squad.agents.length })}
          {lead ? ` · ${t("squads.card.lead", { name: lead.name })}` : ""}
        </span>
      </div>
    </article>
  );
}

/* ── Seletor de CLI e modelo ─────────────────────────────────────────── */

const OPTION_SEPARATOR = "\u0001";

export function modelOptionValue(providerId: string, model: string): string {
  return `${providerId}${OPTION_SEPARATOR}${model}`;
}

export function parseModelOption(value: string): { providerId: string; model: string } | null {
  const [providerId, model] = value.split(OPTION_SEPARATOR);
  return providerId && model ? { providerId, model } : null;
}

export function providerLabel(provider: SquadProvider): string {
  return provider.label || provider.id;
}

export function ModelSelect({
  providers,
  value,
  onChange,
  label,
  autoLabel,
  id,
}: {
  providers: SquadProvider[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  autoLabel: string;
  id?: string;
}) {
  const usable = usableProviders(providers);
  return (
    <select id={id} className="ui-native-select" data-size="sm" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{autoLabel}</option>
      {usable.map((provider) => (
        <optgroup key={provider.id} label={providerLabel(provider)}>
          {(provider.models ?? []).map((model) => (
            <option key={model} value={modelOptionValue(provider.id, model)}>
              {model}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/* ── Foco do diálogo ─────────────────────────────────────────────────── */

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Esc fecha, Tab circula dentro, e o foco volta para quem abriu. */
export function useDialogFocus(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void, busy = false): void {
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  React.useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>("[data-autofocus]") ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (!ref.current) return;
      if (event.key === "Escape" && !event.defaultPrevented) {
        if (document.querySelector(".ui-action-menu")) return;
        event.preventDefault();
        if (!busy) closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) => item.offsetParent !== null || item === document.activeElement);
      if (items.length === 0) return;
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.({ preventScroll: true });
    };
  }, [open, ref, busy]);
}

export function folderSummary(text: TextApi, folders: SquadView["agents"][number]["folders"]): string {
  if (folders.mode === "all") return text.t("squads.folders.all");
  if (folders.mode === "workspace+folders") return text.t("squads.folders.workspacePlus", { count: folders.extra?.length ?? 0 });
  return text.t("squads.folders.workspace");
}

export function pathBase(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}
