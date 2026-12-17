/**
 * Liga os MCPs stdio do Codex ao hub compartilhado (shared-mcp.ts).
 *
 * Lê `mcp_servers` do config.toml do Codex e, para cada servidor stdio
 * compartilhável, devolve um servidor HTTP chamado <nome>-shared. A config do
 * thread desliga a entrada original (enabled = false) só naquela sessão, então
 * o arquivo do usuário não muda.
 *
 * Desligar: `~/.codebrain/mcp-sharing.json` com `{ "enabled": false }`, ou
 * `{ "exclude": ["nome"] }` para manter servidores específicos por agente.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import log from "electron-log/main.js";
import { parse } from "smol-toml";
import type { TransportMcpServer } from "./chat/transports/types";
import { isShareable, sharedMcpHub, type StdioServerSpec } from "./shared-mcp";

type Data = Record<string, unknown>;
const record = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export interface SharingSettings { enabled: boolean; exclude: string[] }

export function readSharingSettings(home = os.homedir()): SharingSettings {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(home, ".codebrain", "mcp-sharing.json"), "utf8"));
    return { enabled: data?.enabled !== false, exclude: strings(data?.exclude).map(s => s.toLowerCase()) };
  } catch {
    return { enabled: true, exclude: [] };
  }
}

/** Servidores stdio do config.toml do Codex que podem ter um processo único. */
export function codexShareableSpecs(configText: string, env: NodeJS.ProcessEnv, settings: SharingSettings): StdioServerSpec[] {
  if (!settings.enabled) return [];
  let config: Data;
  try { config = parse(configText) as Data; } catch { return []; }
  const servers = record(config.mcp_servers) ? config.mcp_servers : {};
  const specs: StdioServerSpec[] = [];
  for (const [name, value] of Object.entries(servers)) {
    if (!record(value) || typeof value.command !== "string" || value.enabled === false || "url" in value) continue;
    if (settings.exclude.includes(name.toLowerCase())) continue;
    const serverEnv: Record<string, string> = {};
    if (record(value.env)) for (const [k, v] of Object.entries(value.env)) if (typeof v === "string") serverEnv[k] = v;
    for (const key of strings(value.env_vars)) if (typeof env[key] === "string") serverEnv[key] = env[key]!;
    const spec: StdioServerSpec = {
      name,
      command: value.command,
      args: strings(value.args),
      ...(Object.keys(serverEnv).length ? { env: serverEnv } : {}),
      ...(typeof value.cwd === "string" ? { cwd: value.cwd } : {}),
    };
    if (isShareable(spec)) specs.push(spec);
  }
  return specs;
}

export async function sharedCodexServers(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): Promise<TransportMcpServer[]> {
  if (env.CODEBRAIN_SHARED_MCP === "0") return [];
  const file = path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml");
  let text: string;
  try { text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""); } catch { return []; }
  const specs = codexShareableSpecs(text, env, readSharingSettings(home));
  const hub = sharedMcpHub();
  const servers: TransportMcpServer[] = [];
  for (const spec of specs) {
    try {
      // O Codex não deixa trocar command por url na mesma entrada: o compartilhado
      // entra com outro nome e o original fica desligado só nesta sessão.
      const shared = await hub.serverFor(spec);
      servers.push({ ...shared, name: `${spec.name}-shared`, replaces: spec.name });
    }
    catch (error) { log.warn(`[shared-mcp] ${spec.name}: ficou com uma cópia por agente:`, error); }
  }
  return servers;
}
