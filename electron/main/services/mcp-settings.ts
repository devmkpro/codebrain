import { createHash } from "node:crypto";
import { parse } from "smol-toml";
import type { McpOAuth } from "./mcp-oauth";
import type { McpDefinition, McpEntry, McpRequest, McpResult } from "../../../src/types/mcp-settings";
import type { TransportMcpServer } from "./chat/transports/types";
import { safeMcpName, validImportedServer, type ImportedMcpServer } from "./external-mcp";
import { normalize, registry, resolveMcpServer, updateRegistry } from "./local-import-mcp";

type Data = Record<string, unknown>;
type Approve = (action: "test" | "enable" | "save" | "login", definition: McpDefinition) => Promise<boolean>;

function record(value: unknown): value is Data {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function stamp(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function definition(name: string, server: ImportedMcpServer): McpDefinition {
  if ("command" in server) return { name, transport: "stdio", command: server.command, args: server.args, envVars: server.envVars };
  return { name, transport: server.type, url: server.url, envHttpHeaders: server.envHttpHeaders, bearerTokenEnvVar: server.bearerTokenEnvVar };
}

function encode(input: McpDefinition) {
  if (!input || typeof input.name !== "string" || !safeMcpName(input.name)) return null;
  if (input.transport === "stdio") {
    return normalize("manual", { command: input.command, args: input.args, env_vars: input.envVars });
  }
  if (input.transport !== "http" && input.transport !== "sse") return null;
  let url = input.url;
  if (typeof url === "string" && /^http:\/\//i.test(url) && !input.bearerTokenEnvVar && !Object.keys(input.envHttpHeaders ?? {}).length) {
    try {
      const address = new URL(url);
      if (!["localhost", "127.0.0.1", "[::1]"].includes(address.hostname)) url = url.replace(/^http:/i, "https:");
    } catch { return null; }
  }
  return normalize("manual", { type: input.transport, url, env_http_headers: input.envHttpHeaders, bearer_token_env_var: input.bearerTokenEnvVar });
}

function parseSettings(text: string) {
  if (typeof text !== "string" || text.length > 512000) return null;
  let config: unknown;
  try { config = JSON.parse(text); }
  catch {
    try { config = parse(text); } catch { return null; }
  }
  if (!record(config)) return null;
  const items = config.mcpServers ?? config.mcp_servers ?? config.servers ?? config;
  if (!record(items) || !Object.keys(items).length || Object.keys(items).length > 64) return null;
  const result: McpDefinition[] = [];
  for (const [name, raw] of Object.entries(items)) {
    if (!safeMcpName(name) || !record(raw)) return null;
    const server = normalize("manual", raw);
    if (!server || result.some(entry => entry.name.toLowerCase() === name.toLowerCase())) return null;
    result.push(definition(name, server));
  }
  return result;
}

function describe(name: string, raw: unknown, env: NodeJS.ProcessEnv): McpEntry {
  const base = { name, revision: stamp(raw), disabled: record(raw) && raw.disabled === true };
  if (validImportedServer(raw)) {
    const item = definition(name, raw);
    const vars = [...item.envVars ?? [], ...Object.values(item.envHttpHeaders ?? {})];
    if (item.bearerTokenEnvVar) vars.push(item.bearerTokenEnvVar);
    const encoded = encode(item);
    if (encoded && Object.entries(raw).every(([key, value]) =>
      key === "disabled" ? typeof value === "boolean" : Object.hasOwn(encoded, key))) {
      return { ...base, source: raw.importSource ?? "manual", definition: item, missing: [...new Set(vars.filter(key => !env[key]))] };
    }
  }
  return { ...base, source: "legacy", missing: [] };
}

export function createMcpSettings(file: string, approve: Approve, test: (server: TransportMcpServer) => Promise<number>, environment: NodeJS.ProcessEnv | (() => NodeJS.ProcessEnv) = process.env, oauth?: McpOAuth) {
  const getEnv = () => typeof environment === "function" ? environment() : environment;
  async function list() {
    const env = getEnv();
    const { servers } = await registry(file);
    return Promise.all(Object.entries(servers).filter(([name]) => safeMcpName(name)).map(async ([name, raw]) => {
      const entry = describe(name, raw, env);
      if (oauth && entry.definition) entry.oauth = await oauth.status(entry.definition);
      return entry;
    }));
  }
  let pending = false;
  return async function run(input: McpRequest): Promise<McpResult> {
    if (!input || typeof input !== "object") return { ok: false, error: "invalid" };
    if (input.action === "cancelLogin") {
      oauth?.cancel();
      return { ok: true, entries: [] };
    }
    if (pending) return { ok: false, error: "conflict" };
    pending = true;
    try {
      const entries = await list();
      if (input.action === "list") return { ok: true, entries };
      if (input.action === "preview") {
        const server = encode(input.definition);
        if (!server) return { ok: false, error: "invalid" };
        const item = definition(input.definition.name, server);
        const resolved = resolveMcpServer(item.name, server, getEnv());
        if (!resolved) return { ok: false, error: "missing" };
        if (!await approve("test", item)) return { ok: false, error: "denied" };
        try {
          const tools = await test(oauth ? await oauth.attach(resolved, true) : resolved);
          return { ok: true, entries, tools };
        } catch {
          await oauth?.detect(item);
          if (await oauth?.status(item) === "available") return { ok: true, entries, requiresLogin: true };
          return { ok: false, error: "connection" };
        }
      }
      if (input.action === "parse") {
        const definitions = parseSettings(input.text);
        return definitions ? { ok: true, entries, definitions } : { ok: false, error: "unsupported" };
      }
      if (!["save", "enable", "disable", "remove", "test", "login", "logout"].includes(input.action)) return { ok: false, error: "invalid" };
      const name = input.action === "save" ? input.definition?.name : input.name;
      if (typeof name !== "string" || !safeMcpName(name)) return { ok: false, error: "invalid" };
      const previous = entries.find(entry => entry.name.toLowerCase() === name.toLowerCase());
      if (previous?.revision !== input.revision || (previous && previous.name !== name)) return { ok: false, error: "conflict" };
      if (previous && !previous.definition) return { ok: false, error: "unsupported" };
      const item = input.action === "save" ? input.definition : previous?.definition;
      const server = item && encode(item);
      if (!server) return { ok: false, error: "invalid" };
      if (input.action === "logout" && item && oauth) {
        await oauth.logout(item);
        return { ok: true, entries: await list() };
      }
      if (input.action === "logout") return { ok: false, error: "unsupported" };
      if (input.action === "test" || input.action === "enable" || input.action === "save" || input.action === "login") {
        if (input.action === "test" && previous?.missing.length) return { ok: false, error: "missing" };
        if (!await approve(input.action, definition(name, server))) return { ok: false, error: "denied" };
      }
      if (input.action === "test" || input.action === "login") {
        const current = (await registry(file)).servers[name];
        if (!current || stamp(current) !== input.revision) return { ok: false, error: "conflict" };
        const resolved = resolveMcpServer(name, server, getEnv());
        if (!resolved) return { ok: false, error: "missing" };
        if (input.action === "login") {
          if (!oauth || !item || previous?.disabled) return { ok: false, error: "unsupported" };
          try {
            const connected = await oauth.login(item, async () => {
              const latest = (await registry(file)).servers[name];
              return !!latest && stamp(latest) === input.revision;
            });
            if (!connected) return { ok: false, error: "cancelled" };
          } catch { return { ok: false, error: "oauth" }; }
        }
        try {
          const tools = await test(oauth ? await oauth.attach(resolved, true) : resolved);
          return { ok: true, entries: await list(), tools };
        }
        catch {
          if (input.action === "login") return { ok: true, entries: await list() };
          return { ok: false, error: "connection" };
        }
      }
      const saved = await updateRegistry(file, servers => {
        const current = servers[name];
        if (previous ? !current || stamp(current) !== previous.revision :
          Object.keys(servers).length >= 64 || Object.keys(servers).some(key => key.toLowerCase() === name.toLowerCase())) return false;
        if (input.action === "save") servers[name] = { ...server, ...(previous?.disabled ? { disabled: true } : {}) };
        else if (input.action === "remove") delete servers[name];
        else if (record(current)) {
          if (input.action === "enable") delete current.disabled;
          else current.disabled = true;
        } else return false;
        return true;
      });
      if (!saved) return { ok: false, error: "conflict" };
      if (oauth && previous?.definition?.url && (input.action === "remove" ||
          (input.action === "save" && (previous.definition.url !== item?.url || item.transport !== "http" || item.bearerTokenEnvVar || Object.keys(item.envHttpHeaders ?? {}).length)))) {
        await oauth.logout(previous.definition);
      }
      if (input.action === "save") await oauth?.detect(definition(name, server));
      return { ok: true, entries: await list() };
    } catch {
      return { ok: false, error: "unavailable" };
    } finally {
      pending = false;
    }
  };
}
