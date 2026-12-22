/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/features/custom-providers/CustomProviderDialog.tsx, em
   React, com a mesma marcação e classes (custom-provider-*). Salva no formato de
   provider do Codebrain: openai-compat roda no OpenClaude e anthropic-compat no
   Claude Code; a chave vai para o env do provider, cifrado pelo provider-store. */
import React from "react";
import { RefreshCw, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useT } from "../../i18n";
import { fetchModelsFromEndpoint, isValidHttpBaseUrl, normalizeBaseUrl } from "../../lib/provider-utils";
import { useProvidersStore } from "../../stores/providers-store";
import { Button, Dialog, Field, Input, Select, Spinner } from "../ui/ob";
import "./custom-provider-dialog.css";

export type CustomProtocol = "openai-compat" | "anthropic-compat";

export interface CustomProviderDraft {
  id: string;
  label: string;
  protocol: CustomProtocol;
  baseUrl: string;
  apiKey: string;
  models: string[];
}

interface SavedProvider {
  id: string;
  label?: string;
  type?: string;
  host?: string;
  env?: Record<string, string>;
  models?: string[];
}

const KEYS: Record<CustomProtocol, { url: string; token: string; host: string; kind: "openai" | "anthropic" }> = {
  "openai-compat": { url: "OPENAI_BASE_URL", token: "OPENAI_API_KEY", host: "openclaude", kind: "openai" },
  "anthropic-compat": { url: "ANTHROPIC_BASE_URL", token: "ANTHROPIC_AUTH_TOKEN", host: "claude", kind: "anthropic" },
};

const MASK = /^\*+$/;

export function draftFromProvider(provider: SavedProvider | undefined): CustomProviderDraft {
  const protocol: CustomProtocol = provider?.type === "anthropic-compat" ? "anthropic-compat" : "openai-compat";
  const keys = KEYS[protocol];
  return {
    id: provider?.id ?? "",
    label: provider?.label ?? "",
    protocol,
    baseUrl: provider?.env?.[keys.url] ?? "",
    apiKey: "",
    models: provider?.models?.length ? [...provider.models] : [""],
  };
}

/** Provider no formato do Codebrain. Sem chave nova, a chave salva continua. */
export function providerFromDraft(draft: CustomProviderDraft, current?: SavedProvider): SavedProvider {
  const keys = KEYS[draft.protocol];
  const env: Record<string, string> = { [keys.url]: normalizeBaseUrl(draft.baseUrl.trim()) };
  const apiKey = draft.apiKey.trim();
  if (apiKey && !MASK.test(apiKey)) env[keys.token] = apiKey;
  else if (current?.env?.[keys.token]) env[keys.token] = current.env[keys.token];
  return {
    ...(current ?? {}),
    id: draft.id.trim(),
    label: draft.label.trim(),
    type: draft.protocol,
    host: keys.host,
    env,
    models: draft.models.map((model) => model.trim()).filter(Boolean),
  };
}

export function validateDraft(draft: CustomProviderDraft, taken: (id: string) => boolean): Partial<Record<"id" | "label" | "baseUrl" | "models", string>> {
  const errors: Partial<Record<"id" | "label" | "baseUrl" | "models", string>> = {};
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(draft.id.trim())) errors.id = "customProvider.error.id";
  else if (taken(draft.id.trim())) errors.id = "customProvider.error.idTaken";
  if (!draft.label.trim()) errors.label = "customProvider.error.label";
  if (!isValidHttpBaseUrl(draft.baseUrl.trim())) errors.baseUrl = "customProvider.error.baseUrl";
  if (!draft.models.some((model) => model.trim())) errors.models = "customProvider.error.models";
  return errors;
}

export interface CustomProviderDialogProps {
  open: boolean;
  onClose: () => void;
  /** Editar um provider existente; sem ele, cria um novo. */
  provider?: SavedProvider;
  onSaved?: (id: string) => void;
}

export function CustomProviderDialog({ open, onClose, provider, onSaved }: CustomProviderDialogProps) {
  const t = useT();
  const providers = useProvidersStore((state: any) => state.providers) as SavedProvider[];
  const save = useProvidersStore((state: any) => state.save) as (provider: SavedProvider) => Promise<{ ok?: boolean; error?: string } | undefined>;
  const [draft, setDraft] = React.useState<CustomProviderDraft>(() => draftFromProvider(provider));
  const [touched, setTouched] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [discovery, setDiscovery] = React.useState<{ status: "idle" | "loading" | "done" | "error"; found?: string[]; message?: string }>({ status: "idle" });
  const titleId = React.useId();
  const editing = Boolean(provider);
  const keyKept = editing && Boolean(provider?.env?.[KEYS[draft.protocol].token]);

  React.useEffect(() => {
    if (!open) return;
    setDraft(draftFromProvider(provider));
    setTouched(false);
    setError(null);
    setDiscovery({ status: "idle" });
  }, [open, provider]);

  const errors = validateDraft(draft, (id) => !editing && providers.some((entry) => entry.id === id));
  const shown = touched ? errors : {};
  const update = (patch: Partial<CustomProviderDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const discover = async () => {
    if (!isValidHttpBaseUrl(draft.baseUrl.trim())) { setTouched(true); return; }
    setDiscovery({ status: "loading" });
    try {
      const token = draft.apiKey.trim() || provider?.env?.[KEYS[draft.protocol].token] || "";
      const found = await fetchModelsFromEndpoint(normalizeBaseUrl(draft.baseUrl.trim()), token, KEYS[draft.protocol].kind);
      setDiscovery({ status: "done", found });
      if (found.length) {
        setDraft((current) => {
          const kept = current.models.map((model) => model.trim()).filter(Boolean);
          return { ...current, models: kept.length ? Array.from(new Set([...kept, ...found])) : found };
        });
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const status = /^HTTP (\d{3})$/.exec(message)?.[1];
      setDiscovery({
        status: "error",
        message: status === "401" || status === "403" ? t("customProvider.discovery.unauthorized", { status })
          : status === "404" ? t("customProvider.discovery.notFound")
            : t("customProvider.discovery.failed", { reason: message }),
      });
    }
  };

  const submit = async () => {
    setTouched(true);
    if (Object.keys(errors).length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await save(providerFromDraft(draft, provider));
      if (result && result.ok === false) throw new Error(result.error || t("customProvider.error.save"));
      onSaved?.(draft.id.trim());
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("customProvider.error.save"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? () => {} : onClose} labelledBy={titleId} className="custom-provider-dialog" overlayClassName="cb-provider-dialog-overlay">
      <header className="custom-provider-header">
        <span className="custom-provider-mark" aria-hidden="true"><SlidersHorizontal /></span>
        <div className="custom-provider-title">
          <h2 id={titleId} className="ui-heading" data-size="md">{editing ? t("customProvider.editTitle") : t("customProvider.title")}</h2>
          <p className="ui-text" data-variant="caption" data-tone="muted">{t("customProvider.subtitle")}</p>
        </div>
        <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm custom-provider-close" aria-label={t("common.close")} disabled={busy} onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </header>

      <form className="custom-provider-body" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div className="custom-provider-form">
          <div className="custom-provider-fields">
            <Field label={t("customProvider.field.id")} description={t("customProvider.field.idHint")} error={shown.id && t(shown.id)} required>
              <Input value={draft.id} onValueChange={(value) => update({ id: value.toLowerCase() })} placeholder="minha-api" autoComplete="off" spellCheck={false} maxLength={40} disabled={busy || editing} />
            </Field>
            <Field label={t("customProvider.field.label")} error={shown.label && t(shown.label)} required>
              <Input value={draft.label} onValueChange={(value) => update({ label: value })} placeholder={t("customProvider.field.labelPlaceholder")} maxLength={60} disabled={busy} />
            </Field>
            <Field label={t("customProvider.field.protocol")} description={t("customProvider.field.protocolHint")}>
              <Select
                aria-label={t("customProvider.field.protocol")}
                className="w-full"
                value={draft.protocol}
                disabled={busy}
                onChange={(value) => update({ protocol: value as CustomProtocol })}
                options={[
                  { value: "openai-compat", label: t("customProvider.protocol.openai"), textValue: t("customProvider.protocol.openai") },
                  { value: "anthropic-compat", label: t("customProvider.protocol.anthropic"), textValue: t("customProvider.protocol.anthropic") },
                ]}
              />
            </Field>
            <Field label={t("customProvider.field.baseUrl")} error={shown.baseUrl && t(shown.baseUrl)} required>
              <Input value={draft.baseUrl} onValueChange={(value) => update({ baseUrl: value })} placeholder="https://api.exemplo.com/v1" inputMode="url" autoComplete="off" spellCheck={false} disabled={busy} />
            </Field>
            <Field label={t("customProvider.field.apiKey")} description={keyKept ? t("customProvider.field.apiKeyKept") : t("customProvider.field.apiKeyHint")}>
              <Input type="password" value={draft.apiKey} onValueChange={(value) => update({ apiKey: value })} autoComplete="off" spellCheck={false} disabled={busy} />
            </Field>
          </div>

          <section className="custom-provider-rows" aria-labelledby={`${titleId}-models`}>
            <div className="custom-provider-rows-head">
              <h3 id={`${titleId}-models`} className="ui-label">{t("customProvider.models")}</h3>
              <Button type="button" variant="ghost" size="xs" className="custom-provider-discover" disabled={busy || !draft.baseUrl.trim() || discovery.status === "loading"} onClick={() => void discover()}>
                <RefreshCw aria-hidden="true" />
                {discovery.status === "idle" ? t("customProvider.discovery.find") : t("customProvider.discovery.refresh")}
              </Button>
            </div>
            {discovery.status === "loading" && (
              <div className="custom-provider-discovery-status" role="status"><Spinner size="sm" /><span className="ui-text" data-variant="caption" data-tone="muted">{t("customProvider.discovery.loading", { url: draft.baseUrl.trim() })}</span></div>
            )}
            {discovery.status === "error" && <p className="custom-provider-rows-error" role="alert">{discovery.message}</p>}
            {discovery.status === "done" && (
              <p className="ui-text" data-variant="caption" data-tone="muted" role="status">
                {discovery.found?.length ? t("customProvider.discovery.found", { count: discovery.found.length }) : t("customProvider.discovery.empty")}
              </p>
            )}
            <div className="custom-provider-model-list">
              {draft.models.map((model, index) => (
                <div key={index} className="custom-provider-model-row">
                  <Input
                    value={model}
                    aria-label={t("customProvider.model.label", { number: index + 1 })}
                    placeholder={t("customProvider.model.placeholder")}
                    spellCheck={false}
                    disabled={busy}
                    onValueChange={(value) => setDraft((current) => ({ ...current, models: current.models.map((entry, position) => (position === index ? value : entry)) }))}
                  />
                  <button
                    type="button"
                    className="ui-button ui-button-variant-ghost ui-button-size-icon-sm"
                    aria-label={t("customProvider.model.remove", { number: index + 1 })}
                    disabled={busy || draft.models.length === 1}
                    onClick={() => setDraft((current) => ({ ...current, models: current.models.filter((_, position) => position !== index) }))}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
            {shown.models && <p className="custom-provider-rows-error" role="alert">{t(shown.models)}</p>}
            <Button type="button" variant="ghost" size="xs" disabled={busy || draft.models.length >= 100} onClick={() => setDraft((current) => ({ ...current, models: [...current.models, ""] }))}>
              {t("customProvider.model.add")}
            </Button>
          </section>
        </div>

        {error && <p className="custom-provider-rows-error custom-provider-error" role="alert">{error}</p>}
        <footer className="custom-provider-actions">
          <Button type="submit" loading={busy}>{editing ? t("customProvider.saveEdit") : t("customProvider.save")}</Button>
        </footer>
      </form>
    </Dialog>
  );
}
