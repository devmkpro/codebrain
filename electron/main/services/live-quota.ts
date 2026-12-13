/**
 * Cotas ao vivo pelos próprios CLIs, sem gastar tokens:
 *  - Antigravity: `agy usage --json` (a partir da 1.5.22).
 *  - Codex: `account/rateLimits/read` do `codex app-server`, o mesmo dado do `/usage`.
 *
 * Nenhum dos dois abre login: sem sessão, o CLI só responde com erro.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import { codexWindow, type UsageWindow } from "./account-usage";
import { JsonRpcPeer } from "./chat/transports/shared/json-rpc";
import { spawnProcess, type ProcessSpawner } from "./chat/transports/shared/process";
import { harnessSearchPaths } from "./spawn/cli-registry";

const TIMEOUT_MS = 25_000;
const MAX_OUTPUT = 512 * 1024;
const ANTIGRAVITY_USAGE_SINCE = [1, 5, 22];

export interface QuotaGroup {
  id: string;
  name: string;
  windows: UsageWindow[];
}

const executable = (binary: string): string =>
  harnessSearchPaths(binary).find((candidate) => fs.existsSync(candidate)) ?? binary;

/** Roda um comando fixo e devolve o stdout; erro ou demora vira exceção. */
function run(command: string, args: string[], spawn: ProcessSpawner): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: os.tmpdir(),
      env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("o CLI não respondeu a tempo"));
    }, TIMEOUT_MS);
    child.streams.onLine((line) => {
      if (output.length < MAX_OUTPUT) output += `${line}\n`;
    });
    child.streams.onClose((code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error("o CLI não informou a cota"));
    });
  });
}

/** Versões antigas não têm o subcomando `usage`. */
export function antigravityHasUsage(version: string): boolean {
  const parts = /(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number);
  if (!parts) return false;
  for (const [index, minimum] of ANTIGRAVITY_USAGE_SINCE.entries()) {
    if (parts[index] !== minimum) return parts[index] > minimum;
  }
  return true;
}

/** Um grupo por família de modelos: cada uma tem limites próprios na mesma conta. */
export function parseAntigravityUsage(output: string): QuotaGroup[] {
  let answer: any;
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    try {
      answer = JSON.parse(line);
    } catch {
      // aviso do CLI antes da resposta
    }
  }
  if (answer?.status !== "SUCCESS" || answer.command?.name !== "usage") return [];
  const groups: unknown = answer.command.data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group: any, index): QuotaGroup[] => {
    const windows = (Array.isArray(group?.buckets) ? group.buckets : []).flatMap((bucket: any): UsageWindow[] => {
      const left = bucket?.remaining_fraction;
      const id = bucket?.window === "5h" ? "5h" : bucket?.window === "weekly" ? "7d" : null;
      if (!id || bucket.disabled || typeof left !== "number" || !Number.isFinite(left)) return [];
      const reset = Date.parse(bucket.reset_time);
      return [{
        id,
        label: id === "5h" ? "5 horas" : "7 dias",
        usedPct: Math.min(100, Math.max(0, (1 - left) * 100)),
        tokens: null,
        resetsAt: Number.isFinite(reset) ? reset : null,
        source: "medido",
      }];
    });
    if (!windows.length) return [];
    windows.sort((a, b) => a.id.localeCompare(b.id));
    return [{ id: String(index), name: String(group.name || "Antigravity").slice(0, 60), windows }];
  });
}

export async function readAntigravityQuota(spawn: ProcessSpawner = spawnProcess): Promise<QuotaGroup[]> {
  const command = executable("agy");
  if (!antigravityHasUsage(await run(command, ["--version"], spawn))) return [];
  return parseAntigravityUsage(await run(command, ["usage", "--json"], spawn));
}

/** Resposta de `account/rateLimits/read`. */
export function parseCodexLiveLimits(result: unknown, now: number): UsageWindow[] {
  const limits = (result as any)?.rateLimits;
  const convert = (raw: any, fallback: UsageWindow["id"]) =>
    raw
      ? codexWindow({ used_percent: raw.usedPercent, window_minutes: raw.windowDurationMins, resets_at: raw.resetsAt }, fallback, now, now)
      : null;
  return [convert(limits?.primary, "5h"), convert(limits?.secondary, "7d")]
    .filter((window): window is UsageWindow => window !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export async function readCodexLiveLimits(home: string, spawn: ProcessSpawner = spawnProcess): Promise<UsageWindow[]> {
  const child = spawn(executable("codex"), ["app-server"], { cwd: os.tmpdir(), env: { ...process.env, CODEX_HOME: home } });
  try {
    const peer = new JsonRpcPeer(child.streams, { jsonrpcField: true, timeoutMs: TIMEOUT_MS });
    await peer.request("initialize", { clientInfo: { name: "codebrain", title: "Codebrain", version: "0.0.0" } });
    peer.notify("initialized");
    return parseCodexLiveLimits(await peer.request("account/rateLimits/read"), Date.now());
  } finally {
    child.kill();
  }
}
