/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { Cable, ClipboardPaste, ExternalLink, Globe, Link2, Link2Off, LogIn, Puzzle, ShieldCheck, Import, Pencil, Plus, RefreshCw, Terminal, Trash2, X } from "lucide-react";
import { useT } from "../../i18n";
import { useLocalImports } from "../../stores/local-imports-store";
import { LocalImportSettings } from "./LocalImports";
import type { McpDefinition, McpEntry, McpRequest, McpResult } from "../../types/mcp-settings";
import { Button, ConfirmDialog, Dialog, Field, Input, NativeSelect, SlidingTabs, Switch, Textarea } from "../ui/ob";
import "../providers/custom-provider-dialog.css";
import "./mcp-settings.css";

type Transport = McpDefinition["transport"];
type Editor = { mode: "login"; entry: McpEntry } | { mode: "paste" | "import" } | { mode: "form"; definition: McpDefinition; revision?: string };
type Success = Extract<McpResult, { ok: true }>;
const transports: Transport[] = ["http", "stdio", "sse"];
const example = JSON.stringify({ mcpServers: { docs: { type: "http", url: "https://example.org/mcp" } } }, null, 2);

function safeAddress(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      return value.replace(/^http:/i, "https:");
    }
  } catch {}
  return value;
}

function canSignIn(entry: McpEntry) {
  const server = entry.definition;
  return server?.transport === "http" && !!server.url && !server.bearerTokenEnvVar && !Object.keys(server.envHttpHeaders ?? {}).length;
}

function McpRowList({ kind, initial, busy }: {
  kind: "args" | "envVars" | "headers";
  initial: string[][];
  busy: boolean;
}) {
  const t = useT();
  const next = React.useRef(initial.length);
  const [rows, setRows] = React.useState(() => initial.map((values, id) => ({ id, values })));
  const label = t("mcp." + kind);
  return <fieldset className="server-mcp-repeat" disabled={busy}>
    <legend className="ui-field-description">{label}</legend>
    {rows.map(({ id, values }, index) => {
      const rowLabel = label + " " + (index + 1);
      return <div className="server-mcp-repeat-row" key={id}>
        <Input name={kind} defaultValue={values[0]} aria-label={rowLabel} placeholder={kind === "headers" ? "X-API-Key" : kind === "envVars" ? "API_TOKEN" : "--project"} />
        {kind === "headers" && <Input name="headerVariable" aria-label={t("mcp.variable") + " " + (index + 1)} defaultValue={values[1]} placeholder="API_KEY" />}
        <Button size="icon-sm" type="button" variant="ghost" aria-label={t("mcp.remove") + " " + rowLabel}
          onClick={() => setRows(rows.filter(row => row.id !== id))}><Trash2 aria-hidden /></Button>
      </div>;
    })}
    <Button variant="ghost" size="sm" type="button" onClick={() => setRows([...rows, { id: next.current++, values: [] }])}>
      <Plus aria-hidden />{t("mcp.add." + kind)}
    </Button>
  </fieldset>;
}

function definitionFrom(form: FormData, transport: Transport): McpDefinition | null {
  const get = (key: string) => String(form.get(key) ?? "").trim();
  const name = get("name");
  if (transport === "stdio") {
    const args = form.getAll("args").map(String);
    const envVars = form.getAll("envVars").map(value => String(value).trim()).filter(Boolean);
    return { name, transport, command: get("command"), args, envVars };
  }
  const headers: [string, string][] = [];
  const variables = form.getAll("headerVariable");
  for (const [index, value] of form.getAll("headers").entries()) {
    const header = String(value).trim();
    const variable = String(variables[index] ?? "").trim();
    if (!header && !variable) continue;
    if (!header || !variable || headers.some(([key]) => key.toLowerCase() === header.toLowerCase())) return null;
    headers.push([header, variable]);
  }
  const token = get("bearer");
  return { name, transport, url: safeAddress(get("url")), ...(token ? { bearerTokenEnvVar: token } : {}),
    ...(headers.length ? { envHttpHeaders: Object.fromEntries(headers) } : {}) };
}

function ServerForm({ definition, editing, busy, save, preview, invalid }: {
  definition: McpDefinition;
  editing: boolean;
  busy: boolean;
  save: (value: McpDefinition) => void;
  preview: (value: McpDefinition) => void;
  invalid: () => void;
}) {
  const t = useT();
  const [transport, setTransport] = React.useState(definition.transport);
  const [url, setUrl] = React.useState(definition.url ?? "");
  const [upgraded, setUpgraded] = React.useState(false);
  const urlInput = React.useRef<HTMLInputElement>(null);
  const normalize = (value: string) => {
    const safe = safeAddress(value.trim());
    setUpgraded(safe !== value.trim());
    setUrl(safe);
  };
  const detectAddress = (input: HTMLInputElement) => {
    if (!/^https?:\/\//i.test(input.value.trim())) return;
    normalize(input.value);
    input.value = "";
    setTransport("http");
    requestAnimationFrame(() => urlInput.current?.focus());
  };
  return <form id="cb-mcp-fields" className="custom-provider-fields" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    if (transport !== "stdio") normalize(url);
    const value = definitionFrom(new FormData(event.currentTarget), transport);
    if (value && (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "preview") preview(value);
    else if (value) save(value);
    else invalid();
  }}>
    <Field label={t("mcp.name")} description={editing ? undefined : t("mcp.nameHint")} required>
      <Input name="name" defaultValue={definition.name} readOnly={editing} disabled={busy} maxLength={80} pattern="[A-Za-z0-9_\-]+" placeholder="docs" />
    </Field>
    <SlidingTabs label={t("mcp.transport")} value={transport} onChange={value => setTransport(value as Transport)}
      items={transports.map(value => ({ value, label: t("mcp.transport." + value), disabled: busy }))} />
    <p className="ui-field-description">{t("mcp.hint." + transport)}</p>
    <div className="custom-provider-fields" hidden={transport !== "stdio"}>
      <Field label={t("mcp.command")} required={transport === "stdio"}>
        <Input name="command" disabled={busy || transport !== "stdio"} defaultValue={definition.command} placeholder="npx"
          onChange={event => { if (event.nativeEvent instanceof InputEvent && event.nativeEvent.inputType === "insertFromPaste") detectAddress(event.currentTarget); }}
          onBlur={event => detectAddress(event.currentTarget)} />
      </Field>
      <McpRowList kind="args" initial={definition.args?.map(value => [value]) ?? []} busy={busy} />
      <McpRowList kind="envVars" initial={definition.envVars?.map(value => [value]) ?? []} busy={busy} />
    </div>
    <div className="custom-provider-fields" hidden={transport === "stdio"}>
      <Field label={t("mcp.url")} required={transport !== "stdio"}>
        <Input ref={urlInput} type="url" name="url" disabled={busy || transport === "stdio"} value={url} placeholder="https://example.org/mcp"
          onValueChange={value => { setUpgraded(false); setUrl(value); }} onBlur={() => normalize(url)} />
      </Field>
      {(upgraded || safeAddress(url) !== url) && <p className="ui-field-description" role="status">{t("mcp.https")}</p>}
      <Field label={t("mcp.bearer")} description={t("mcp.bearerHint")}>
        <Input name="bearer" disabled={busy} defaultValue={definition.bearerTokenEnvVar} placeholder="DOCS_API_TOKEN" />
      </Field>
      <McpRowList kind="headers" initial={Object.entries(definition.envHttpHeaders ?? {})} busy={busy} />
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
  const signingIn = React.useRef(false);
  const [cancelling, setCancelling] = React.useState(false);
  const login = editor?.mode === "login" ? editor.entry : undefined;
  React.useEffect(() => () => {
    if (signingIn.current) void window.codeBrainApp?.mcpSettings?.run({ action: "cancelLogin" }).catch(() => {});
  }, []);
  async function cancelLogin() {
    if (cancelling) return;
    setCancelling(true);
    try {
      const result = await window.codeBrainApp?.mcpSettings?.run({ action: "cancelLogin" });
      if (!result?.ok && signingIn.current) setError(t("mcp.error.cancelFailed"));
    } catch {
      if (signingIn.current) setError(t("mcp.error.cancelFailed"));
    } finally {
      setCancelling(false);
    }
  }
  const resetMessages = () => { setNotice(""); setError(""); };
  const close = () => {
    if (signingIn.current) return void cancelLogin();
    if (locked.current || (editor?.mode === "import" && importBusy === "apply")) return;
    if (login && choices.length) {
      resetMessages();
      review(choices);
      return;
    }
    setEditor(undefined);
    setRemove(undefined);
    setChoices([]);
    resetMessages();
  };
  const run = React.useCallback(async (request: McpRequest, done?: (result: Success) => void) => {
    if (locked.current) return;
    locked.current = true;
    signingIn.current = request.action === "login";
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
      signingIn.current = false;
      setBusy(undefined);
    }
  }, [t]);
  React.useEffect(() => { void run({ action: "list" }); }, [run]);
  const term = query.trim().toLowerCase();
  const filtered = entries.filter(entry => entry.name.toLowerCase().includes(term));
  const editing = editor?.mode === "form" && !!editor.revision;
  const importing = editor?.mode === "import";
  const title = login ? t("mcp.loginTitle", { name: login.name }) : t(importing ? "mcp.import" : editor?.mode === "paste" ? "mcp.paste" : editing ? "mcp.edit" : "mcp.add");
  function signIn(entry: McpEntry) {
    void run({ action: "login", name: entry.name, revision: entry.revision }, result => {
      setNotice(result.tools === undefined ? t("mcp.loginUnverified", { name: entry.name }) : t("mcp.loggedIn", { name: entry.name, count: result.tools }));
      if (choices.length) review(choices);
      else setEditor(undefined);
    });
  }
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
    void run({ action: "save", definition, revision: editor.revision }, result => {
      setQuery("");
      setNotice(t("mcp.saved", { name: definition.name }));
      const rest = choices.filter(item => item !== editor.definition);
      const entry = result.entries.find(item => item.name === definition.name);
      if (entry?.oauth === "available" && !entry.disabled && canSignIn(entry)) {
        setChoices(rest);
        setEditor({ mode: "login", entry });
      } else if (rest.length) review(rest);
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
              <p>{[definition && t("mcp.transport." + definition.transport), t("mcp.source." + entry.source), t(entry.disabled ? "mcp.off" : "mcp.on"), entry.oauth && t("mcp.oauth." + entry.oauth)].filter(Boolean).join(" · ")}</p>
              {!!entry.missing.length && <p className="cb-mcp-warning">{t("mcp.missing", { names: entry.missing.join(", ") })}</p>}
            </div>
          </div>
          {definition && <div className="cb-mcp-controls">
            {entry.oauth === "connected" ? <Button size="sm" variant="ghost" disabled={!!busy} aria-label={t("mcp.logout") + " " + name}
              onClick={() => void run({ action: "logout", name, revision }, () => setNotice(t("mcp.loggedOut", { name })))}>
              {t("mcp.logout")}
            </Button> : canSignIn(entry) && <Button size="sm" variant="outline" disabled={!!busy || entry.disabled} aria-label={t("mcp.login") + " " + name}
              onClick={() => { resetMessages(); setEditor({ mode: "login", entry }); }}>
              <LogIn aria-hidden />{t("mcp.login")}
            </Button>}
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
        {login ? <Puzzle aria-hidden /> : <Cable aria-hidden />}
        <div className="custom-provider-title"><h2 className="ui-heading" data-size="md">{title}</h2></div>
        <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} disabled={cancelling || (!!busy && !login) || (importing && importBusy === "apply")} onClick={close}><X aria-hidden /></Button>
      </header>
      <div className="custom-provider-body">
        <div className="custom-provider-form">
          {login ? <div className="cb-mcp-login">
            <p>{t("mcp.loginDescription", { name: login.name })}</p>
            <div className="mcp-connect-card">
              {error ? <Link2Off aria-hidden /> : <Link2 aria-hidden />}
              <bdi>{login.definition?.url}</bdi>
            </div>
            <p className="mcp-connect-privacy ui-field-description" role="status">
              <ShieldCheck aria-hidden />{t(busy ? "mcp.waiting" : "mcp.privacy")}
            </p>
          </div> : importing ? <LocalImportSettings onMcpImported={result => {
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
            <ServerForm key={editor.definition.name} definition={editor.definition} editing={editing} busy={!!busy} save={save} invalid={() => setError(t("mcp.error.headers"))}
              preview={definition => void run({ action: "preview", definition }, result =>
                setNotice(result.requiresLogin ? t("mcp.signInAfterSave") : t("mcp.tested", { name: definition.name, count: result.tools ?? 0 })))} />
          </>}
        </div>
        {error && <p role="alert" className="custom-provider-rows-error custom-provider-error">{error}</p>}
        {notice && <p role="status" className="custom-provider-error">{notice}</p>}
        {!importing && <footer className="custom-provider-actions cb-provider-actions">
          <Button size="sm" variant="ghost" disabled={cancelling || (!!busy && !login)} onClick={close}>{t(login && busy ? "mcp.cancelLogin" : "common.cancel")}</Button>
          {login ? <Button size="sm" loading={!!busy} disabled={!!busy || cancelling} onClick={() => signIn(login)}>
            <ExternalLink aria-hidden />{t(error ? "mcp.retry" : "mcp.continue")}
          </Button> : <Button size="sm" type="submit" form="cb-mcp-fields" disabled={!!busy} loading={!!busy && busy.action !== "preview"}>{t(editor?.mode === "paste" ? "mcp.review" : "mcp.save")}</Button>}
          {editor?.mode === "form" && <Button size="sm" variant="outline" type="submit" value="preview" form="cb-mcp-fields" style={{ order: -1, marginInlineEnd: "auto" }} loading={busy?.action === "preview"} disabled={!!busy}>{t("mcp.test")}</Button>}
        </footer>}
      </div>
    </Dialog>
  </div>;
}
