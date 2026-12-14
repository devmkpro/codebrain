import React from "react";
import { Cable, ClipboardPaste, Globe, Import, Pencil, Plus, RefreshCw, Terminal, Trash2, X } from "lucide-react";
import { useT } from "../../i18n";
import { useLocalImports } from "../../stores/local-imports-store";
import { LocalImportSettings } from "./LocalImports";
import type { McpDefinition, McpEntry, McpRequest, McpResult } from "../../types/mcp-settings";
import { Button, ConfirmDialog, Dialog, Field, Input, NativeSelect, Switch, Textarea } from "../ui/ob";
import "../providers/custom-provider-dialog.css";
import "./mcp-settings.css";

type Transport = McpDefinition["transport"];
type Editor = { mode: "paste" | "import" } | { mode: "form"; definition: McpDefinition; revision?: string };
type Success = Extract<McpResult, { ok: true }>;
const transports: Transport[] = ["http", "stdio", "sse"];
const example = JSON.stringify({ mcpServers: { docs: { type: "http", url: "https://example.org/mcp" } } }, null, 2);

function definitionFrom(form: FormData, transport: Transport): McpDefinition | null {
  const get = (key: string) => String(form.get(key) ?? "").trim();
  const name = get("name");
  if (transport === "stdio") {
    const args = String(form.get("args") ?? "").replace(/\r?\n$/, "");
    const envVars = get("envVars").split(/[\s,]+/).filter(Boolean);
    return { name, transport, command: get("command"), args: args ? args.split(/\r?\n/) : [], envVars };
  }
  const headers: [string, string][] = [];
  for (const line of get("headers").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const pair = line.split("=").map(part => part.trim());
    if (pair.length !== 2 || !pair[0] || !pair[1] || headers.some(([key]) => key.toLowerCase() === pair[0].toLowerCase())) return null;
    headers.push([pair[0], pair[1]]);
  }
  const token = get("bearer");
  return { name, transport, url: get("url"), ...(token ? { bearerTokenEnvVar: token } : {}),
    ...(headers.length ? { envHttpHeaders: Object.fromEntries(headers) } : {}) };
}

function ServerForm({ definition, editing, busy, save, invalid }: {
  definition: McpDefinition;
  editing: boolean;
  busy: boolean;
  save: (value: McpDefinition) => void;
  invalid: () => void;
}) {
  const t = useT();
  const [transport, setTransport] = React.useState(definition.transport);
  return <form id="cb-mcp-fields" className="custom-provider-fields" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    const value = definitionFrom(new FormData(event.currentTarget), transport);
    if (value) save(value);
    else invalid();
  }}>
    <Field label={t("mcp.name")} description={editing ? undefined : t("mcp.nameHint")} required>
      <Input name="name" defaultValue={definition.name} readOnly={editing} disabled={busy} maxLength={80} pattern="[A-Za-z0-9_\-]+" placeholder="docs" />
    </Field>
    <Field label={t("mcp.transport")} description={t("mcp.hint." + transport)}>
      <NativeSelect value={transport} disabled={busy} onChange={event => setTransport(event.target.value as Transport)}>
        {transports.map(kind => <option key={kind} value={kind}>{t("mcp.transport." + kind)}</option>)}
      </NativeSelect>
    </Field>
    <div className="custom-provider-fields" hidden={transport !== "stdio"}>
      <Field label={t("mcp.command")} required={transport === "stdio"}>
        <Input name="command" disabled={busy || transport !== "stdio"} defaultValue={definition.command} placeholder="npx" />
      </Field>
      <Field label={t("mcp.args")} description={t("mcp.argsHint")}>
        <Textarea name="args" rows={3} disabled={busy} spellCheck={false} defaultValue={definition.args?.join("\n")} placeholder={"-y\n@modelcontextprotocol/server-everything"} />
      </Field>
      <Field label={t("mcp.envVars")} description={t("mcp.envHint")}>
        <Input name="envVars" disabled={busy} defaultValue={definition.envVars?.join(", ")} placeholder="API_TOKEN, WORKSPACE_ID" />
      </Field>
    </div>
    <div className="custom-provider-fields" hidden={transport === "stdio"}>
      <Field label={t("mcp.url")} required={transport !== "stdio"}>
        <Input type="url" name="url" disabled={busy || transport === "stdio"} defaultValue={definition.url} placeholder="https://example.org/mcp" />
      </Field>
      <Field label={t("mcp.bearer")} description={t("mcp.bearerHint")}>
        <Input name="bearer" disabled={busy} defaultValue={definition.bearerTokenEnvVar} placeholder="DOCS_API_TOKEN" />
      </Field>
      <Field label={t("mcp.headers")} description={t("mcp.headersHint")}>
        <Textarea name="headers" rows={2} disabled={busy} spellCheck={false} defaultValue={Object.entries(definition.envHttpHeaders ?? {}).map(pair => pair.join("=")).join("\n")} placeholder="X-API-Key=DOCS_API_KEY" />
      </Field>
    </div>
  </form>;
}

export function McpSettings() {
  const t = useT();
  const importBusy = useLocalImports(state => state.busy);
  const [entries, setEntries] = React.useState<McpEntry[]>([]);
  const [query, setQuery] = React.useState("");
  const [editor, setEditor] = React.useState<Editor>();
  const [remove, setRemove] = React.useState<McpEntry>();
  const [busy, setBusy] = React.useState<McpRequest>();
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [choices, setChoices] = React.useState<McpDefinition[]>([]);
  const [ready, setReady] = React.useState(false);
  const locked = React.useRef(false);
  const resetMessages = () => { setNotice(""); setError(""); };
  const close = () => {
    if (locked.current || (editor?.mode === "import" && importBusy === "apply")) return;
    setEditor(undefined);
    setRemove(undefined);
    setChoices([]);
    resetMessages();
  };
  const run = React.useCallback(async (request: McpRequest, done?: (result: Success) => void) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(request);
    setError("");
    setNotice("");
    try {
      const result = await window.codeBrainApp?.mcpSettings?.run(request);
      if (!result || result.ok === false) {
        setError(t("mcp.error." + (result && result.ok === false ? result.error : "unavailable")));
        return;
      }
      if (request.action !== "parse") {
        setEntries(result.entries);
        setReady(true);
      }
      done?.(result);
    } catch {
      setError(t("mcp.error.unavailable"));
    } finally {
      locked.current = false;
      setBusy(undefined);
    }
  }, [t]);
  React.useEffect(() => { void run({ action: "list" }); }, [run]);
  const term = query.trim().toLowerCase();
  const filtered = entries.filter(entry => entry.name.toLowerCase().includes(term));
  const editing = editor?.mode === "form" && !!editor.revision;
  const importing = editor?.mode === "import";
  const title = t(importing ? "mcp.import" : editor?.mode === "paste" ? "mcp.paste" : editing ? "mcp.edit" : "mcp.add");
  function review(servers: McpDefinition[]) {
    if (!servers.length) return setError(t("mcp.error.invalid"));
    setChoices(servers);
    setEditor({ mode: "form", definition: servers[0] });
  }
  function save(definition: McpDefinition) {
    if (editor?.mode !== "form") return;
    if (!editor.revision && entries.some(item => item.name.toLowerCase() === definition.name.toLowerCase())) {
      setError(t("mcp.error.conflict"));
      return;
    }
    void run({ action: "save", definition, revision: editor.revision }, () => {
      setQuery("");
      setNotice(t("mcp.saved", { name: definition.name }));
      const rest = choices.filter(item => item !== editor.definition);
      if (rest.length) review(rest);
      else { setEditor(undefined); setChoices([]); }
    });
  }
  return <div className="cb-mcp-settings">
    <p>{t("mcp.description")}</p>
    <div className="cb-mcp-toolbar">
      <Button size="sm" disabled={!ready || !!busy} onClick={() => { resetMessages(); setEditor({ mode: "form", definition: { name: "", transport: "http" } }); }}>
        <Plus aria-hidden />{t("mcp.add")}
      </Button>
      <Button size="sm" variant="outline" disabled={!ready || !!busy} onClick={() => { resetMessages(); setEditor({ mode: "paste" }); }}>
        <ClipboardPaste aria-hidden />{t("mcp.paste")}
      </Button>
      {window.codeBrainApp?.localImports && <Button size="sm" variant="ghost" disabled={!!busy || !!importBusy} onClick={() => {
        resetMessages();
        void useLocalImports.getState().scan();
        setEditor({ mode: "import" });
      }}>
        <Import aria-hidden />{t("mcp.import")}
      </Button>}
    </div>
    <div className="cb-mcp-toolbar">
      <Input type="search" size="sm" value={query} onValueChange={setQuery} placeholder={t("mcp.filter")} aria-label={t("mcp.filter")} />
      <Button size="icon-sm" variant="ghost" title={t("mcp.reload")} aria-label={t("mcp.reload")} loading={busy?.action === "list"} disabled={!!busy} onClick={() => void run({ action: "list" })}><RefreshCw aria-hidden /></Button>
    </div>
    {!editor && !remove && error && <p role="alert">{error}</p>}
    {!editor && notice && <p role="status">{notice}</p>}
    {ready && !filtered.length && <p className="cb-mcp-empty">{t(term ? "mcp.noMatches" : "mcp.empty")}</p>}
    <div>
      {filtered.map(entry => {
        const { definition, name, revision } = entry;
        const test = t("mcp.test");
        const edit = t("mcp.edit");
        const removeLabel = t("mcp.remove");
        return <div className="cb-mcp-row" key={name}>
          <div className="cb-mcp-name">
            {definition?.transport === "stdio" ? <Terminal aria-hidden /> : <Globe aria-hidden />}
            <div>
              <strong><bdi>{name}</bdi></strong>
              <p>{[definition && t("mcp.transport." + definition.transport), t("mcp.source." + entry.source), t(entry.disabled ? "mcp.off" : "mcp.on")].filter(Boolean).join(" · ")}</p>
              {!!entry.missing.length && <p className="cb-mcp-warning">{t("mcp.missing", { names: entry.missing.join(", ") })}</p>}
            </div>
          </div>
          {definition && <div className="cb-mcp-controls">
            <Button size="sm" variant="outline" loading={busy?.action === "test" && busy.name === name} disabled={!!busy || !!entry.missing.length} aria-label={test + " " + name} onClick={() => void run({ action: "test", name, revision }, result => setNotice(t("mcp.tested", { name, count: result.tools ?? 0 })))}>
              {test}
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={edit + " " + name} title={edit} disabled={!!busy} onClick={() => { resetMessages(); setEditor({ mode: "form", definition, revision }); }}><Pencil aria-hidden /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={removeLabel + " " + name} title={removeLabel} disabled={!!busy} onClick={() => { resetMessages(); setRemove(entry); }}><Trash2 aria-hidden /></Button>
            <Switch checked={!entry.disabled} aria-label={t("mcp.enabled", { name })} disabled={!!busy} onCheckedChange={enabled => void run({ action: enabled ? "enable" : "disable", name, revision })} />
          </div>}
        </div>;
      })}
    </div>
    <ConfirmDialog open={!!remove} title={t("mcp.removeTitle", { name: remove?.name ?? "" })} description={t("mcp.removeHint")}
      pending={!!busy} error={error} confirmLabel={t("mcp.remove")} onCancel={close}
      onConfirm={async () => { if (remove) await run({ action: "remove", name: remove.name, revision: remove.revision }, () => setRemove(undefined)); }} />
    <Dialog open={!!editor} onClose={close} label={title} closeOnOverlayClick={false}
      className="custom-provider-dialog cb-mcp-dialog" overlayClassName="cb-provider-dialog-overlay">
      <header className="custom-provider-header">
        <Cable aria-hidden />
        <div className="custom-provider-title"><h2 className="ui-heading" data-size="md">{title}</h2></div>
        <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} disabled={!!busy || (importing && importBusy === "apply")} onClick={close}><X aria-hidden /></Button>
      </header>
      <div className="custom-provider-body">
        <div className="custom-provider-form">
          {importing ? <LocalImportSettings onMcpImported={result => {
            setEditor(undefined);
            setQuery("");
            void run({ action: "list" }, () => setNotice(t("imports.result", result)));
          }} /> : <p className="ui-field-description">{t("mcp.trust")}</p>}
          {editor?.mode === "paste" && <form id="cb-mcp-fields" onSubmit={event => {
            event.preventDefault();
            const text = String(new FormData(event.currentTarget).get("text") ?? "");
            void run({ action: "parse", text }, result => review(result.definitions ?? []));
          }}>
            <Field label={t("mcp.config")} description={t("mcp.reviewHint")} required>
              <Textarea name="text" rows={10} required disabled={!!busy} spellCheck={false} autoComplete="off" placeholder={example} />
            </Field>
          </form>}
          {editor?.mode === "form" && <>
            {choices.length > 1 && <Field label={t("mcp.choose")} description={t("mcp.chooseHint")}>
              <NativeSelect disabled={!!busy} value={choices.indexOf(editor.definition)} onChange={event => {
                resetMessages();
                setEditor({ mode: "form", definition: choices[Number(event.target.value)] });
              }}>
                {choices.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}
              </NativeSelect>
            </Field>}
            <ServerForm key={editor.definition.name} definition={editor.definition} editing={editing} busy={!!busy} save={save} invalid={() => setError(t("mcp.error.headers"))} />
          </>}
        </div>
        {error && <p role="alert" className="custom-provider-rows-error custom-provider-error">{error}</p>}
        {notice && <p role="status" className="custom-provider-error">{notice}</p>}
        {!importing && <footer className="custom-provider-actions cb-provider-actions">
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={close}>{t("common.cancel")}</Button>
          <Button size="sm" type="submit" form="cb-mcp-fields" loading={!!busy}>{t(editor?.mode === "paste" ? "mcp.review" : "mcp.save")}</Button>
        </footer>}
      </div>
    </Dialog>
  </div>;
}
