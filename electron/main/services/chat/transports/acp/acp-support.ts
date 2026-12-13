/**
 * Quais CLIs falam ACP (Agent Client Protocol) e com que argumentos.
 *
 * Presets vêm do OpenBot (packages/contracts/src/acp-agent-presets.ts e
 * src/backend/provider-drivers.ts). Quando a forma depende da versão (Gemini:
 * `--acp` nas novas, `--experimental-acp` nas antigas), o `--help` do CLI
 * instalado decide. O resultado fica em cache por executável.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { FolderAccessPolicy } from "../../../spawn/folder-access";
import { resolveSpawnTarget } from "../shared/spawn-target";

export interface AcpPreset {
  /** Nome do executável no PATH. */
  binary: string;
  /** Formas de abrir em ACP, da preferida para a mais antiga. */
  variants: string[][];
  /** Marca no `--help` de cada variante; sem marca, a variante vale sem checar. */
  helpMarkers?: RegExp[];
  /**
   * Argumentos da checagem de cada variante. Padrão `--help`. Subcomando
   * escondido do help principal (o `acp` do kiro-cli não aparece em
   * `kiro-cli --help`): checa `<cli> acp --help`.
   */
  helpArgs?: string[][];
  /** Ajustes do OpenBot (acp-flavor.ts) para este CLI. */
  flavor?: AcpFlavor;
}

/** Ajustes por CLI, portados de OpenBot src/backend/acp-flavor.ts. */
export interface AcpFlavor {
  /** `session/set_config_option` com este configId escolhe o modelo (kiro-cli: "model"). */
  modelConfigId?: string;
  /** Tempo máximo de uma ferramenta MCP chamada pelo agente, em ms. */
  mcpToolCallLimitMs?: number;
  /** Passa o modelo por flag de linha de comando. */
  modelFlag?: string;
}

/** Marca de ajuda de subcomando ACP: `<cli> acp --help` descreve o protocolo. */
const ACP_SUBCOMMAND_HELP = /agent client protocol|\bACP\b/i;

export const ACP_PRESETS: Record<string, AcpPreset> = {
  gemini: { binary: "gemini", variants: [["--acp"], ["--experimental-acp"]], helpMarkers: [/--acp\b/, /--experimental-acp\b/], flavor: { modelFlag: "--model" } },
  // Kiro 3.10's automatic engine selection depends on the ACP client identity.
  // Select the working engine explicitly without presenting Codebrain as another client.
  kiro: { binary: "kiro-cli", variants: [["acp", "--agent-engine", "v2"], ["acp"]], helpArgs: [["acp", "--help"]], helpMarkers: [/--agent-engine[\s\S]*?\bv2\b/i, ACP_SUBCOMMAND_HELP], flavor: { modelConfigId: "model", mcpToolCallLimitMs: 120_000 } },
  antigravity: { binary: "agy", variants: [["acp"]], helpArgs: [["acp", "--help"]], helpMarkers: [ACP_SUBCOMMAND_HELP] },
  copilot: { binary: "copilot", variants: [["--acp", "--no-auto-update"]], helpMarkers: [/--acp\b/] },
  opencode: { binary: "opencode", variants: [["acp"]], helpArgs: [["acp", "--help"]], helpMarkers: [ACP_SUBCOMMAND_HELP] },
  qwen: { binary: "qwen", variants: [["--acp"], ["--experimental-acp"]], helpMarkers: [/--acp\b/, /--experimental-acp\b/] },
  goose: { binary: "goose", variants: [["acp"]] },
  omp: { binary: "omp", variants: [["acp"]], helpArgs: [["acp", "--help"]], helpMarkers: [ACP_SUBCOMMAND_HELP] },
  mistral: { binary: "vibe-acp", variants: [[]] },
  cursor: { binary: "cursor-agent", variants: [["acp"]], helpArgs: [["acp", "--help"]], helpMarkers: [ACP_SUBCOMMAND_HELP] },
  hermes: { binary: "hermes", variants: [["acp"]] },
  kimi: { binary: "kimi", variants: [["acp"]], helpArgs: [["acp", "--help"]], helpMarkers: [ACP_SUBCOMMAND_HELP] },
  cline: { binary: "cline", variants: [["--acp"]], helpMarkers: [/--acp\b/] },
  devin: { binary: "devin", variants: [["acp"]] },
};

const ALIASES: Record<string, string> = { "gemini-cli": "gemini", "kiro-cli": "kiro", "cursor-agent": "cursor", "qwen-code": "qwen", agy: "antigravity", "vibe-acp": "mistral", vibe: "mistral", "oh-my-pi": "omp" };

export function acpFlavor(agent: string | undefined, customCommand?: string): AcpFlavor {
  // OpenBot associa o flavor do ACP personalizado ao nome do executável,
  // e não ao ID opaco do cadastro. Não inferir flags para outros comandos.
  if (agent?.startsWith("custom-acp:")) {
    const binary = path.win32.basename(customCommand ?? "").toLowerCase().replace(/\.(?:exe|cmd|bat)$/i, "");
    return binary === "kiro-cli" ? { modelConfigId: "model", mcpToolCallLimitMs: 120_000 } : {};
  }
  return ACP_PRESETS[acpAgentId(agent)]?.flavor ?? {};
}

export function acpAgentId(agent: string | undefined): string {
  const id = (agent ?? "").toLowerCase();
  return ALIASES[id] ?? id;
}

export interface AcpSupport {
  supported: boolean;
  /** Executável e argumentos para abrir em ACP. */
  command?: string;
  args?: string[];
  /** Por que não: "unknown-agent" | "not-installed" | "no-acp-flag". */
  reason?: "unknown-agent" | "not-installed" | "no-acp-flag";
  /** Texto curto para o log e o aviso do chat. */
  detail?: string;
}

export interface AcpSupportDeps {
  /** Texto do `--help` (stdout + stderr), ou null se não rodou. */
  help?: (command: string, args: string[]) => Promise<string | null>;
  find?: (binary: string) => string | null;
  /** Assinatura do executável para o cache (mtime). */
  stamp?: (file: string) => string;
}

const HELP_TIMEOUT_MS = 20_000;

function defaultHelp(command: string, args: string[]): Promise<string | null> {
  const target = resolveSpawnTarget(command, args);
  if (!target) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(target.command, target.args, { timeout: HELP_TIMEOUT_MS, windowsHide: true, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1", CI: "1" }, ...(target.verbatim ? { windowsVerbatimArguments: true } : {}) }, (error, stdout, stderr) => {
      const text = `${stdout ?? ""}\n${stderr ?? ""}`;
      resolve(text.trim() ? text : error ? null : "");
    });
  });
}

function defaultFind(binary: string): string | null {
  const target = resolveSpawnTarget(binary, []);
  return target ? (target.args[0] && /\.(c|m)?js$/i.test(target.args[0]) ? target.args[0] : target.command) : null;
}

function defaultStamp(file: string): string {
  try {
    return String(fs.statSync(file).mtimeMs);
  } catch {
    return "0";
  }
}

const cache = new Map<string, AcpSupport>();

export function clearAcpSupportCache(): void {
  cache.clear();
}

/** Este CLI abre em ACP? Sem efeito colateral além de `<cli> --help`. */
export async function detectAcpSupport(agent: string, executable?: string, deps: AcpSupportDeps = {}): Promise<AcpSupport> {
  const id = acpAgentId(agent);
  const preset = ACP_PRESETS[id];
  if (!preset) return { supported: false, reason: "unknown-agent" };
  const command = executable || preset.binary;
  const located = executable || (deps.find ?? defaultFind)(preset.binary);
  if (!located) return { supported: false, reason: "not-installed" };
  const key = `${id}|${located}|${(deps.stamp ?? defaultStamp)(located)}`;
  const cached = cache.get(key);
  if (cached) return cached;
  let result: AcpSupport;
  if (!preset.helpMarkers) {
    result = { supported: true, command, args: [...preset.variants[0]] };
  } else {
    const run = deps.help ?? defaultHelp;
    const helps = new Map<string, string | null>();
    const helpFor = async (args: string[]) => {
      const key = args.join(" ");
      if (!helps.has(key)) helps.set(key, await run(command, args));
      return helps.get(key) ?? null;
    };
    result = { supported: false, reason: "no-acp-flag", detail: `${command} ${(preset.helpArgs?.[0] ?? ["--help"]).join(" ")} não menciona ACP` };
    let anyHelp = false;
    for (let index = 0; index < preset.variants.length; index += 1) {
      const help = await helpFor(preset.helpArgs?.[index] ?? preset.helpArgs?.[0] ?? ["--help"]);
      if (help === null) continue;
      anyHelp = true;
      const marker = preset.helpMarkers[index] ?? preset.helpMarkers[0];
      if (marker.test(help)) {
        result = { supported: true, command, args: [...preset.variants[index]] };
        break;
      }
    }
    // --help não rodou: tenta a forma preferida; uma falha real aparece ao iniciar.
    if (!anyHelp) result = { supported: true, command, args: id === "kiro" ? ["acp"] : [...preset.variants[0]] };
  }
  cache.set(key, result);
  return result;
}

/**
 * Argumentos de pasta (C5) que o CLI entende na linha de comando. A aprovação
 * das ferramentas é feita pelo protocolo (`session/request_permission`).
 */
export function acpFolderArgs(agent: string, policy: FolderAccessPolicy | undefined, home: string): string[] {
  const id = acpAgentId(agent);
  if (id !== "gemini" && id !== "qwen") return [];
  if (!policy || policy.mode === "full") return home ? ["--include-directories", home] : [];
  if (policy.mode === "workspace") return [];
  return policy.folders.slice(0, 5).flatMap((folder) => ["--include-directories", folder.path]);
}

/** Nível de restrição de pastas que o transporte ACP aplica para este CLI. */
export function acpFolderRestriction(agent: string): boolean {
  const id = acpAgentId(agent);
  return id === "gemini" || id === "qwen";
}
