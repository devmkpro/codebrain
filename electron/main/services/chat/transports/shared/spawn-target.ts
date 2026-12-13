/**
 * Resolve como iniciar um CLI por child_process, sem shell.
 *
 * No Windows, `.exe` roda direto. Um shim do npm (`gemini.cmd`) é lido para
 * achar o script e rodar `node <script>`: assim nenhum argumento passa por
 * cmd.exe. Outro `.cmd`/`.bat` só roda por cmd.exe quando os argumentos não
 * têm metacaracteres.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { isUnixExecutable, unixCliPaths } from "../../../../unix-cli-path";
import { CLI_REGISTRY, harnessSearchPaths } from "../../../spawn/cli-registry";

export interface SpawnTarget {
  command: string;
  args: string[];
  /** Precisa de `windowsVerbatimArguments` (caminho do cmd.exe). */
  verbatim?: boolean;
}

export interface ResolveOptions {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  exists?: (file: string) => boolean;
  readText?: (file: string) => string;
  /** ACP personalizado não pode executar argumentos por shell. */
  allowShell?: boolean;
}

const defaultExists = (file: string) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

function envValue(env: Record<string, string | undefined>, key: string): string | undefined {
  const found = Object.keys(env).find((name) => name.toUpperCase() === key);
  return found ? env[found] : undefined;
}

/** Procura o executável no PATH, com as extensões do Windows. */
export function findExecutable(name: string, options: ResolveOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const win = platform === "win32";
  const exists = options.exists ?? (win ? defaultExists : isUnixExecutable);
  const pathApi = win ? path.win32 : path.posix;
  const extensions = win ? ["", ".exe", ".cmd", ".bat", ".com"] : [""];
  const hasExt = win && /\.(exe|cmd|bat|com)$/i.test(name);
  if (pathApi.isAbsolute(name) || name.includes("/") || (win && name.includes("\\"))) {
    for (const ext of hasExt ? [""] : extensions) if (exists(name + ext)) return name + ext;
    return null;
  }
  const dirs = ((win ? envValue(env, "PATH") : env.PATH) ?? "").split(win ? ";" : ":").filter(Boolean);
  // Sem extensão no Windows, um arquivo sem extensão (script sh do npm) não roda: pule.
  const order = win ? (hasExt ? [""] : [".exe", ".cmd", ".bat", ".com"]) : [""];
  for (const dir of dirs) {
    if (!win && !pathApi.isAbsolute(dir)) continue;
    for (const ext of order) {
      const candidate = pathApi.join(dir.replace(/^"|"$/g, ""), name + ext);
      if (exists(candidate)) return candidate;
    }
  }
  if (!win && options.allowShell !== false && CLI_REGISTRY.some(entry => entry.binaries.includes(name))) {
    const home = env.HOME || os.homedir();
    const paths = [...harnessSearchPaths(name, platform, env, home), ...unixCliPaths(name, env, home)];
    return paths.find(candidate => pathApi.isAbsolute(candidate) && exists(candidate)) ?? null;
  }
  return null;
}

/** Lê o script de um shim do npm (`"%dp0%\node_modules\...\x.js" %*`). */
export function npmShimScript(shimPath: string, text: string): string | null {
  const match = /"%dp0%\\([^"]+?\.(?:js|cjs|mjs))"/i.exec(text) ?? /"%~dp0\\([^"]+?\.(?:js|cjs|mjs))"/i.exec(text);
  if (!match) return null;
  return path.win32.join(path.win32.dirname(shimPath), match[1]);
}

const CMD_META = /[&|<>^%!"\r\n()]/;

export function resolveSpawnTarget(command: string, args: string[], options: ResolveOptions = {}): SpawnTarget | null {
  const platform = options.platform ?? process.platform;
  const exists = options.exists ?? defaultExists;
  const readText = options.readText ?? ((file: string) => fs.readFileSync(file, "utf8"));
  const file = findExecutable(command, options);
  if (!file) return null;
  if (platform !== "win32" || /\.(exe|com)$/i.test(file)) return { command: file, args };
  if (/\.(cmd|bat)$/i.test(file)) {
    try {
      const script = npmShimScript(file, readText(file));
      if (script && exists(script)) {
        const localNode = path.win32.join(path.win32.dirname(file), "node.exe");
        const node = exists(localNode) ? localNode : findExecutable("node", options);
        if (node) return { command: node, args: [script, ...args] };
      }
    } catch {
      /* shim ilegível: tenta cmd.exe abaixo */
    }
    if (options.allowShell === false || [file, ...args].some((arg) => CMD_META.test(arg))) return null;
    const comspec = envValue(options.env ?? process.env, "COMSPEC") || "cmd.exe";
    const quoted = [file, ...args].map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(" ");
    return { command: comspec, args: ["/d", "/s", "/c", `"${quoted}"`], verbatim: true };
  }
  return { command: file, args };
}
