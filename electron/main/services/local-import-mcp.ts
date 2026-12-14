import { createHash, randomUUID } from "node:crypto";
import { lstatSync, promises as fs, readFileSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";
import { isEnvReference, readImportedMcpServers, safeMcpName, validImportedServer, type ImportedMcpServer } from "./external-mcp";
import type { TransportMcpServer } from "./chat/transports/types";
import type { LocalImportRoots, LocalImportCandidate } from "./local-import-types";

type Source = "claude" | "codex";
type Data = Record<string, unknown>;
type Registration = { name: string; source: Source; file: string; server: ImportedMcpServer | null; conflict?: boolean };

function record(value: unknown): value is Data {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function readConfig(file: string): Promise<string | null> {
  const info = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info) return null;
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error("Configuração incompatível.");
  return fs.readFile(file, "utf8");
}

function secretLike(value: string): boolean {
  return /(?:^|[^a-z0-9])(?:token|password|passwd|secret|credential|api[-_]?key|authorization|private[-_]?key|bearer)(?:$|[^a-z0-9])|(?:^|[^\w])(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|eyJ)[\w-]+|[a-zA-Z0-9_-]{36,}|[?#]|\$\{|:\/\/[^/]*@/i.test(value);
}

function normalizeHttp(source: Source | "manual", raw: Data): ImportedMcpServer | null {
  if (typeof raw.url !== "string" || raw.url.length > 2048 || raw.command || raw.oauth ||
      (raw.type && !["http", "streamable-http", "sse"].includes(String(raw.type)))) return null;
  try {
    const url = new URL(raw.url);
    if (secretLike(decodeURIComponent(url.pathname)) || /\s/.test(raw.url)) return null;
  } catch { return null; }
  const headers: Record<string, string> = {};
  let bearer = raw.bearer_token_env_var;
  for (const [key, refs] of [["env_http_headers", true], ["headers", false], ["http_headers", false]] as const) {
    const fields = raw[key];
    if (fields === undefined) continue;
    if (!record(fields)) return null;
    for (const [name, value] of Object.entries(fields)) {
      if (typeof value !== "string" || !/^[a-zA-Z0-9-]{1,100}$/.test(name)) return null;
      if (source === "claude" && !refs && /^user-agent$/i.test(name) && /^[\w.-]+\/[\d.]+$/.test(value)) continue;
      if (/^(host|content-length|transfer-encoding|connection|proxy-authorization|cookie|constructor|prototype)$/i.test(name) || Object.keys(headers).some(k => k.toLowerCase() === name.toLowerCase())) return null;
      if (!refs && /^authorization$/i.test(name) && /^Bearer \$\{[a-zA-Z_][a-zA-Z0-9_]*\}$/i.test(value)) {
        if (bearer !== undefined) return null;
        bearer = value.slice(9, -1);
        continue;
      }
      const env = refs ? value : /^\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}$/.exec(value)?.[1];
      if (!isEnvReference(env)) return null;
      headers[name] = env;
    }
  }
  if (bearer !== undefined && (!isEnvReference(bearer) || Object.keys(headers).some(key => /^authorization$/i.test(key)))) return null;
  const server = { type: raw.type === "sse" ? "sse" : "http", url: raw.url, importSource: source,
    ...(bearer !== undefined ? { bearerTokenEnvVar: bearer } : {}),
    ...(Object.keys(headers).length ? { envHttpHeaders: headers } : {}) };
  return validImportedServer(server) ? server : null;
}

export function normalize(source: Source | "manual", raw: Data): ImportedMcpServer | null {
  if (raw.disabled === true || raw.enabled === false || raw.cwd || raw.tools || raw.enabled_tools || raw.disabled_tools) return null;
  if (raw.url !== undefined) return normalizeHttp(source, raw);
  if ((raw.type && raw.type !== "stdio") || typeof raw.command !== "string") return null;
  const args = raw.args ?? [];
  if (!Array.isArray(args) || args.length > 128 || [raw.command, ...args].some(arg =>
    typeof arg !== "string" || arg.length > 2048 || secretLike(arg) || /codebrain|--mcp-server|--mcp-daemon/i.test(arg))) return null;
  const envVars = raw.env_vars ?? [];
  if (!Array.isArray(envVars) || !envVars.every(isEnvReference)) return null;
  const refs = new Set<string>(envVars);
  if (raw.env !== undefined) {
    if (!record(raw.env)) return null;
    for (const [key, value] of Object.entries(raw.env)) {
      if (!isEnvReference(key) || value !== "${" + key + "}") return null;
      refs.add(key);
    }
  }
  const server = { command: raw.command, args, importSource: source, ...(refs.size ? { envVars: [...refs].sort() } : {}) };
  return validImportedServer(server) ? server : null;
}

async function sourceServers(file: string, source: Source): Promise<Data> {
  try {
    const text = (await readConfig(file))?.replace(/^\uFEFF/, "");
    if (!text) return {};
    const servers = source === "codex" ? parse(text).mcp_servers : JSON.parse(text).mcpServers;
    return record(servers) ? servers : {};
  } catch { return {}; }
}

export async function registry(file: string) {
  const text = await readConfig(file);
  const root = text === null ? {} : JSON.parse(text);
  if (!record(root) || ("mcpServers" in root && !record(root.mcpServers))) throw new Error("Registro MCP inválido.");
  const servers: Data = record(root.mcpServers) ? root.mcpServers : {};
  return { text, root, servers };
}

function destinationStatus(servers: Data, { name, server, conflict }: Registration) {
  if (conflict) return "conflict";
  if (!server) return "unsupported";
  const key = Object.keys(servers).find(k => k.toLowerCase() === name.toLowerCase());
  if (key) {
    const installed = servers[key];
    if (!record(installed)) return "conflict";
    const comparable = installed.importSource === undefined && server.importSource
      ? normalize(server.importSource, installed)
      : installed;
    return isDeepStrictEqual(comparable, server) ? "existing" : "conflict";
  }
  return Object.keys(servers).length >= 64 ? "unsupported" : "available";
}

async function addServer(file: string, entry: Registration): Promise<boolean> {
  const raw = (await sourceServers(entry.file, entry.source))[entry.name];
  if (!record(raw) || !isDeepStrictEqual(entry.server, normalize(entry.source, raw))) return false;
  return updateRegistry(file, servers => {
    if (destinationStatus(servers, entry) !== "available") return false;
    servers[entry.name] = entry.server;
    return true;
  });
}

export async function updateRegistry(file: string, change: (servers: Data) => boolean): Promise<boolean> {
  const directory = path.dirname(file);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(directory)).isDirectory()) return false;
  const lock = file + ".import.lock";
  const handle = await fs.open(lock, "wx", 0o600);
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    const { root, servers, text } = await registry(file);
    if (!change(servers)) return false;
    root.mcpServers = servers;
    const payload = JSON.stringify(root, null, 2) + "\n";
    if (Buffer.byteLength(payload, "utf8") > 8 * 1024 * 1024) throw new Error("Registro MCP muito grande.");
    await fs.writeFile(temp, payload, { mode: 0o600, flag: "wx" });
    if (await readConfig(file) !== text) return false;
    await fs.rename(temp, file);
    return true;
  } finally {
    await handle.close();
    await fs.unlink(temp).catch(() => {});
    await fs.unlink(lock);
  }
}

async function readObject(file: string): Promise<Data> {
  try {
    const data = JSON.parse((await readConfig(file))?.replace(/^\uFEFF/, "") || "{}");
    return record(data) ? data : {};
  } catch { return {}; }
}

async function childPath(root: string, relative: string) {
  const file = await fs.realpath(path.resolve(root, relative)).catch(() => "");
  if (!file) return;
  const sub = path.relative(root, file);
  if (sub && !path.isAbsolute(sub) && !sub.startsWith("..")) return file;
}

async function claudePluginFiles(claude: string) {
  const plugins = path.join(claude, "plugins");
  const cache = await fs.realpath(path.join(plugins, "cache")).catch(() => "");
  if (!cache) return [];
  const { enabledPlugins } = await readObject(path.join(claude, "settings.json"));
  const { plugins: installed } = await readObject(path.join(plugins, "installed_plugins.json"));
  if (!record(enabledPlugins) || !record(installed)) return [];
  const files: string[] = [];
  for (const [id, enabled] of Object.entries(enabledPlugins).slice(0, 128)) {
    const versions = installed[id];
    if (enabled !== true || !Array.isArray(versions)) continue;
    const entry = versions.find(item => record(item) && item.scope === "user");
    if (!entry || typeof entry.installPath !== "string") continue;
    const dir = await childPath(cache, entry.installPath);
    if (!dir) continue;
    const manifest = await childPath(dir, ".claude-plugin/plugin.json");
    if (!manifest) continue;
    const config = (await readObject(manifest)).mcpServers ?? ".mcp.json";
    if (typeof config !== "string" || !config.endsWith(".json")) continue;
    const file = await childPath(dir, config);
    if (file) files.push(file);
  }
  return files;
}

export async function scanLocalMcp(roots: LocalImportRoots): Promise<LocalImportCandidate[]> {
  const files = new Set([
    path.join(roots.home, ".claude.json"),
    path.join(roots.claude, ".claude.json"),
    path.join(roots.claude, "mcp.json"),
    path.join(roots.claude, ".mcp.json"),
    path.join(roots.home, ".mcp.json"),
    path.join(roots.home, "AppData", "Roaming", "Claude", "claude_desktop_config.json"),
    path.join(roots.home, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    path.join(roots.home, ".config", "Claude", "claude_desktop_config.json"),
    ...await claudePluginFiles(roots.claude),
  ]);
  const sources: [Source, string][] = [...files].map(file => ["claude", file]);
  sources.push(["codex", path.join(roots.codex, "config.toml")]);
  const entries = new Map<string, Registration>();
  const knownUrls = new Set<string>();
  const loaded = await Promise.all(sources.map(([source, file]) => sourceServers(file, source)));
  for (const servers of loaded) {
    for (const [name, server] of Object.entries(servers)) {
      if (/^codebrain$/i.test(name) && record(server) && typeof server.url === "string") knownUrls.add(server.url.replace(/\/+$/, ""));
    }
  }
  for (const [index, servers] of loaded.entries()) {
    const source = sources[index][0];
    for (const [name, raw] of Object.entries(servers).slice(0, 256)) {
      if (!safeMcpName(name) || !record(raw) || raw.disabled === true || raw.enabled === false) continue;
      if (typeof raw.url === "string" && knownUrls.has(raw.url.replace(/\/+$/, ""))) continue;
      const key = source + ":" + name.toLowerCase();
      const server = normalize(source, raw);
      const previous = entries.get(key);
      if (!previous) entries.set(key, { name, source, file: sources[index][1], server });
      else if (!isDeepStrictEqual(previous.server, server)) previous.conflict = true;
    }
  }
  const target = path.join(roots.codebrain, "mcp.json");
  const current = await registry(target).catch(() => null);
  return [...entries.values()].map(entry => {
    const { name, source, server } = entry;
    const status = current ? destinationStatus(current.servers, entry) : "conflict";
    const id = createHash("sha256").update(JSON.stringify(["mcp", source, name, server])).digest("hex");
    return {
      item: { id, name, source, kind: "mcp", status },
      apply: async () => status === "available" && await addServer(target, entry).catch(() => false),
    };
  });
}

function resolveVariables(refs: Record<string, string>, env: NodeJS.ProcessEnv): Record<string, string> | null {
  const resolved: Record<string, string> = {};
  for (const [key, variable] of Object.entries(refs)) {
    const value = env[variable];
    if (typeof value !== "string" || !value || /[\r\n\0]/.test(value)) return null;
    resolved[key] = value;
  }
  return resolved;
}

function nativeMcpNames(provider: string, home: string, env: NodeJS.ProcessEnv, cwd?: string): Set<string> {
  const names = new Set<string>();
  const include = (servers: unknown) => {
    if (record(servers)) for (const key of Object.keys(servers)) names.add(key.toLowerCase());
  };
  const inspect = (file: string, toml = false) => {
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) return;
    if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error("Configuração MCP incompatível.");
    const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (toml) {
      include(parse(text).mcp_servers);
      return;
    }
    const config = JSON.parse(text);
    include(config?.mcpServers);
    if (cwd) {
      include(config?.projects?.[cwd]?.mcpServers);
      include(config?.projects?.[cwd.replace(/\\/g, "/")]?.mcpServers);
    }
  };
  if (provider === "claude" || provider === "claude-oauth") inspect(path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"));
  if (provider === "openclaude") inspect(path.join(env.OPENCLAUDE_CONFIG_DIR || home, ".openclaude.json"));
  if (provider === "codex" || provider === "codex-oauth") {
    inspect(path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml"), true);
    if (cwd) inspect(path.join(cwd, ".codex", "config.toml"), true);
  } else if (cwd) {
    inspect(path.join(cwd, ".mcp.json"));
    if (provider === "antigravity") inspect(path.join(cwd, ".agents", "mcp_config.json"));
    if (provider === "kiro") inspect(path.join(cwd, ".kiro", "settings", "mcp.json"));
    if (provider === "gemini") inspect(path.join(cwd, ".gemini", "settings.json"));
  }
  return names;
}

export function importedTransportServers(provider: string, home = homedir(), env: NodeJS.ProcessEnv = process.env, cwd?: string): Record<string, TransportMcpServer> {
  const result: Record<string, TransportMcpServer> = {};
  const entries = Object.entries(readImportedMcpServers(home));
  if (!entries.length) return result;
  let native: Set<string>;
  try { native = nativeMcpNames(provider, home, env, cwd); }
  catch { return result; }
  for (const [name, server] of entries) {
    if (native.has(name.toLowerCase())) continue;
    const resolved = resolveMcpServer(name, server, env);
    if (resolved) result[name] = resolved;
  }
  return result;
}

export function resolveMcpServer(name: string, server: ImportedMcpServer, env: NodeJS.ProcessEnv): TransportMcpServer | undefined {
  if ("command" in server) {
    const refs = Object.fromEntries((server.envVars ?? []).map(key => [key, key]));
    const values = resolveVariables(refs, env);
    if (values) return { name, command: server.command, args: server.args, ...(Object.keys(values).length ? { env: values } : {}) };
    return undefined;
  }
  const headers = resolveVariables(server.envHttpHeaders ?? {}, env);
  if (!headers) return undefined;
  if (server.bearerTokenEnvVar) {
    const token = env[server.bearerTokenEnvVar];
    if (!token || /[\r\n\0]/.test(token)) return undefined;
    headers.Authorization = "Bearer " + token;
  }
  return { name, url: server.url, ...(server.type === "sse" ? { transport: "sse" } : {}), ...(Object.keys(headers).length ? { headers } : {}) };
}
