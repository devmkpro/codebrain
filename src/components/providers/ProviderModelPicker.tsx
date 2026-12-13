/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/components/ProviderModelPicker.tsx, em React, com a
   mesma marcação e classes (provider-model-*). O CSS vem de header-controls.css
   do OpenBot (porte pedido ao dono do design system). A fonte dos dados é o
   providers-store do Codebrain: cada provider vira um item da coluna, e os
   modelos dele, a lista com busca. */
import React from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal } from "lucide-react";
import { useT } from "../../i18n";
import { ProviderLogo } from "../cli-login/ProviderLogo";
import { LoginIndicator } from "../cli-login/LoginIndicator";
import { useCliLogin } from "../cli-login/use-cli-login";
import "./provider-model-picker.css";

export interface PickerProvider {
  id: string;
  label?: string;
  /** CLI que roda o provider (claude, codex…); define o logo e o login. */
  host?: string;
  type?: string;
  models?: string[];
  modelsLoading?: boolean;
  modelsFailed?: boolean;
  env?: Record<string, string>;
}

export interface ProviderModelValue {
  providerId: string;
  model: string;
}

export interface ProviderModelPickerProps {
  providers: readonly PickerProvider[];
  currentProvider?: PickerProvider;
  value: ProviderModelValue | null;
  onChange: (value: ProviderModelValue) => void;
  onProviderChange?: (id: string) => void;
  /** "pill" no cabeçalho do chat; "field" em formulários. */
  variant?: "pill" | "field";
  label?: string;
  ariaLabel?: string;
  description?: string;
  disabled?: boolean;
  disabledReason?: string;
  /** Abre o diálogo de provider próprio (botão + da coluna). */
  onAddProvider?: (trigger: HTMLElement) => void;
}

function ProviderMark({ provider, large }: { provider: PickerProvider | undefined; large?: boolean }) {
  const className = large ? "provider-model-mark provider-model-mark-large" : "provider-model-mark";
  if (!provider?.host || provider.type === "openai-compat" || provider.type === "anthropic-compat") {
    return <SlidersHorizontal className={className} aria-hidden="true" />;
  }
  return <ProviderLogo agent={provider.host} className={className} />;
}

function ChevronDownIcon() {
  return (
    <svg className="provider-model-chevron ui-glyph-16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m4.5 6.25 3.5 3.5 3.5-3.5" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg className="provider-model-check ui-glyph-16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m3 8.25 3.1 3.1L13 4.8" />
    </svg>
  );
}

function providerName(provider: PickerProvider | undefined): string {
  return provider?.label || provider?.id || "";
}

export function ProviderModelPicker({
  providers,
  currentProvider,
  value,
  onChange,
  onProviderChange,
  variant = "pill",
  label,
  ariaLabel,
  description,
  disabled,
  disabledReason,
  onAddProvider,
}: ProviderModelPickerProps) {
  const t = useT();
  const { statusFor } = useCliLogin();
  const [open, setOpen] = React.useState(false);
  const [rail, setRail] = React.useState<string | null>(value?.providerId ?? providers[0]?.id ?? null);
  const [search, setSearch] = React.useState("");
  const root = React.useRef<HTMLDivElement>(null);
  const popover = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const field = variant === "field";
  const panelId = React.useId();
  const [position, setPosition] = React.useState<{ left: number; top: number; maxHeight: number } | null>(null);

  const active = providers.find((provider) => provider.id === value?.providerId);
  const displayProvider = currentProvider ?? active;
  const railProvider = providers.find((provider) => provider.id === rail) ?? active ?? providers[0];

  React.useEffect(() => {
    if (!open) return;
    const initial = active?.id ?? providers[0]?.id ?? null;
    setRail(initial);
    if (initial) onProviderChange?.(initial);
    setSearch("");
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node) && !popover.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    queueMicrotask(() => searchInput.current?.focus({ preventScroll: true }));
    return () => document.removeEventListener("mousedown", onPointer);
    // A coluna volta ao provider escolhido só ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  React.useLayoutEffect(() => {
    if (!open) { setPosition(null); return; }
    const place = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const panel = popover.current;
      if (!anchor || !panel) return;
      const margin = 12, gap = 8;
      const width = Math.min(360, window.innerWidth - margin * 2);
      const above = anchor.top - gap - margin;
      const below = window.innerHeight - anchor.bottom - gap - margin;
      const height = Math.min(panel.scrollHeight, 520, window.innerHeight - margin * 2);
      const upward = below < height && above > below;
      const maxHeight = Math.max(0, upward ? above : below);
      const displayed = Math.min(height, maxHeight);
      setPosition({ left: Math.max(margin, Math.min(field ? anchor.left : anchor.right - width, window.innerWidth - width - margin)), top: upward ? anchor.top - gap - displayed : anchor.bottom + gap, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, field]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  };

  const term = search.trim().toLocaleLowerCase();
  const defaultName = t("modelPicker.defaultModel");
  const models = (railProvider?.models ?? []).filter((model) => !term || (model || defaultName).toLocaleLowerCase().includes(term));
  const triggerName = value?.model || (displayProvider ? providerName(displayProvider) : t("modelPicker.choose"));
  const summary = displayProvider && value?.model ? `${providerName(displayProvider)} · ${triggerName}` : triggerName;

  return (
    <div ref={root} className={field ? "provider-model-picker provider-model-picker-field" : "provider-model-picker"}>
      <button
        ref={trigger}
        type="button"
        className={field ? "provider-model-trigger provider-model-trigger-field" : "provider-model-trigger"}
        aria-label={`${ariaLabel ?? t("modelPicker.agentModel")}: ${summary}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={disabled}
        title={disabled ? disabledReason : summary}
        onClick={() => setOpen((shown) => !shown)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {field && label !== "" && <span className="provider-model-field-label">{label ?? t("modelPicker.model")}</span>}
        <span className="provider-model-trigger-value">
          <span className="provider-model-trigger-mark"><ProviderMark provider={displayProvider} /></span>
          <span className="provider-model-trigger-name">{triggerName}</span>
        </span>
        <ChevronDownIcon />
      </button>

      {open && createPortal(
        <div
          ref={popover}
          id={panelId}
          role="dialog"
          aria-label={t("modelPicker.title")}
          aria-describedby={description ? `${panelId}-description` : undefined}
          className="provider-model-popover provider-model-popover-floating"
          data-expanded=""
          style={{ position: "fixed", zIndex: 10000, minHeight: 0, left: position?.left ?? 0, top: position?.top ?? 0, maxHeight: position?.maxHeight, visibility: position ? "visible" : "hidden" }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <div className="provider-model-layout">
            <div className="provider-model-rail">
              <div className="provider-model-rail-tabs" role="tablist" aria-orientation="vertical" aria-label={t("modelPicker.providers")}>
                {providers.map((provider) => {
                  const selected = railProvider?.id === provider.id;
                  return (
                    <div key={provider.id} className="provider-model-rail-tooltip-trigger">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        data-selected={selected ? "" : undefined}
                        className={selected ? "provider-model-rail-button provider-model-rail-button-selected" : "provider-model-rail-button"}
                        data-state="available"
                        aria-label={providerName(provider)}
                        title={providerName(provider)}
                        onClick={() => { setRail(provider.id); setSearch(""); onProviderChange?.(provider.id); }}
                      >
                        <ProviderMark provider={provider} large />
                      </button>
                    </div>
                  );
                })}
              </div>
              {onAddProvider && (
                <div className="provider-model-rail-tooltip-trigger">
                  <button
                    type="button"
                    className="ui-button ui-button-variant-ghost ui-button-size-icon provider-model-rail-button provider-model-rail-add"
                    aria-label={t("modelPicker.addProvider")}
                    title={t("modelPicker.addProvider")}
                    onClick={() => {
                      close();
                      if (trigger.current) onAddProvider(trigger.current);
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                  </button>
                </div>
              )}
            </div>

            {railProvider ? (
              <div role="tabpanel" className="provider-model-panel" data-selected="" aria-label={t("modelPicker.models", { name: providerName(railProvider) })}>
                <div className="provider-model-heading">
                  <div className="provider-model-heading-text">
                    <strong>{providerName(railProvider)}</strong>
                    {!railProvider.modelsLoading && !railProvider.modelsFailed && <span>{t("modelPicker.count", { count: railProvider.models?.length ?? 0 })}</span>}
                  </div>
                  <LoginIndicator status={statusFor(railProvider.host)} />
                </div>
                {description && <p id={`${panelId}-description`} className="provider-model-description">{description}</p>}
                <input
                  ref={searchInput}
                  className="ui-input provider-model-search"
                  aria-label={t("modelPicker.search")}
                  placeholder={t("modelPicker.search")}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <div className="provider-model-scroll">
                  {models.length > 0 ? (
                    <div role="listbox" className="provider-model-list" aria-label={t("modelPicker.models", { name: providerName(railProvider) })}>
                      {models.map((model) => {
                        const selected = value?.providerId === railProvider.id && value.model === model;
                        return (
                          <button
                            key={model}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            data-selected={selected ? "" : undefined}
                            className={selected ? "provider-model-option provider-model-option-selected" : "provider-model-option"}
                            onClick={() => {
                              onChange({ providerId: railProvider.id, model });
                              close();
                            }}
                          >
                            <span className="provider-model-option-name"><span>{model || defaultName}</span></span>
                            {selected && <CheckIcon />}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="provider-model-empty" role="status">
                      {railProvider.modelsLoading ? t("modelPicker.loadingModels") : term ? t("modelPicker.noMatches") : t("modelPicker.noModels", { name: providerName(railProvider) })}
                      {railProvider.modelsFailed && <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" onClick={() => onProviderChange?.(railProvider.id)}>{t("modelPicker.retryModels")}</button>}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="provider-model-panel" data-selected="">
                {description && <p id={`${panelId}-description`} className="provider-model-description">{description}</p>}
                <div className="provider-model-empty" role="status">{t("modelPicker.noProviders")}</div>
              </div>
            )}
          </div>
        </div>, document.body,
      )}
    </div>
  );
}
