/**
 * Estado de login de cada CLI (contrato C4). Verifica se a credencial existe —
 * arquivo ou variável de ambiente. Só a do Claude é aberta, para saber se a
 * sessão caiu (ver claude-session.ts); nenhum token sai do main process.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFile } from "node:child_process";
import type { CliLoginStatus } from "../../../../src/types/chat";
import { claudeSessionEnded } from "../claude-session";
import { resolveSpawnTarget } from "./transports/shared/spawn-target";

export interface LoginProbeDeps {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
  exists?: (file: string) => boolean;
  /** O arquivo existe, mas a sessão dentro dele caiu. */
  sessionEnded?: (agent: string, file: string) => boolean;
  /** Provider salvo no Codebrain com chave para este CLI (env do provider). */
  savedKey?: (agent: string) => boolean;
}

const KEY_ENV: Record<string, string[]> = {
  claude: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"],
  openclaude: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY"],
  codex: ["OPENAI_API_KEY", "CODEX_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  copilot: ["GH_TOKEN", "GITHUB_TOKEN", "COPILOT_GITHUB_TOKEN"],
  kimi: ["KIMI_API_KEY", "MOONSHOT_API_KEY"],
  kiro: ["KIRO_API_KEY"],
};

export const ANTIGRAVITY_APP_DATA = "antigravity-acp";

export function codexHome(env: NodeJS.ProcessEnv, home = os.homedir()): string {
  return env.CODEX_HOME || path.join(env.USERPROFILE || env.HOME || home, ".codex");
}

export function antigravityGeminiHome(env: NodeJS.ProcessEnv, home = os.homedir()): string {
  return env.GEMINI_HOME?.trim() || path.join(home, ".gemini");
}

/** Arquivos que só existem depois de um login. */
function credentialFiles(agent: string, env: NodeJS.ProcessEnv, home: string): string[] {
  switch (agent) {
    case "claude":
      return [path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), ".credentials.json")];
    case "codex":
      return [path.join(codexHome(env, home), "auth.json")];
    case "gemini":
      return [path.join(env.GEMINI_CLI_HOME || home, ".gemini", "oauth_creds.json")];
    case "antigravity":
      return [path.join(antigravityGeminiHome(env, home), ANTIGRAVITY_APP_DATA, "antigravity-oauth-token")];
    default:
      return [];
  }
}

/** Observa apenas metadados do arquivo OAuth, sem abrir a credencial. */
export function geminiCredentialVersion(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null {
  try {
    const stat = fs.statSync(credentialFiles("gemini", env, home)[0]);
    return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
  } catch { return null; }
}

/** CLIs que guardam o login no cofre do sistema (ou, no OpenClaude, nos providers do
 *  Codebrain): a ausência de arquivo não prova nada. */
function keychainOnly(agent: string, platform: NodeJS.Platform): boolean {
  if (agent === "copilot" || agent === "kiro" || agent === "cursor") return true;
  return agent === "claude" && platform === "darwin";
}

export function probeCliLogin(agent: string, deps: LoginProbeDeps = {}): CliLoginStatus {
  const env = deps.env ?? process.env;
  const home = deps.home ?? os.homedir();
  const platform = deps.platform ?? process.platform;
  const exists = deps.exists ?? ((file: string) => { try { return fs.existsSync(file); } catch { return false; } });
  const ended = deps.sessionEnded ?? ((cli: string, file: string) => cli === "claude" && claudeSessionEnded(file));
  const id = agent === "gemini-cli" ? "gemini" : agent;
  if ((KEY_ENV[id] ?? []).some((name) => Boolean(env[name]?.trim()))) return { agent: id, state: "signed-in", via: "env" };
  if (deps.savedKey?.(id)) return { agent: id, state: "signed-in", via: "codebrain" };
  if (credentialFiles(id, env, home).some((file) => exists(file) && !ended(id, file))) return { agent: id, state: "signed-in", via: "file" };
  if (keychainOnly(id, platform) || !credentialFiles(id, env, home).length) return { agent: id, state: "unknown" };
  return { agent: id, state: "signed-out" };
}

export function kiroProcessEnv(env: NodeJS.ProcessEnv, platform = process.platform): NodeJS.ProcessEnv {
  const profile = env.CODEBRAIN_KIRO_WINDOWS_PROFILE;
  if (platform !== "win32" || !profile || !path.win32.isAbsolute(profile)) return env;
  const { CODEBRAIN_KIRO_WINDOWS_PROFILE: _profile, ...rest } = env;
  return { ...rest, USERPROFILE: profile };
}

export function probeKiroCliLogin(executable: string, inheritedEnv: NodeJS.ProcessEnv = process.env): Promise<CliLoginStatus> {
  const env = kiroProcessEnv(inheritedEnv);
  const fallback = probeCliLogin("kiro", { env });
  if (fallback.state === "signed-in") return Promise.resolve(fallback);
  const target = resolveSpawnTarget(executable, ["whoami"], { env, allowShell: false });
  if (!target) return Promise.resolve(fallback);
  return new Promise((resolve) => {
    execFile(target.command, target.args, { env, timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout, stderr) => {
      // whoami also prints account details. Return only the recognized login state.
      const status = `${stdout}\n${stderr}`;
      if (!error && /^\s*logged in (?:with|as|using)\b/im.test(stdout)) {
        resolve({ agent: "kiro", state: "signed-in", via: "cli" });
      } else if (/^\s*(?:you are )?not logged in\b/im.test(status)) {
        resolve({ agent: "kiro", state: "signed-out" });
      } else {
        resolve(fallback);
      }
    });
  });
}

/** Provider do Codebrain que guarda a chave de API de cada CLI. */
export const API_KEY_TEMPLATE: Record<string, { templateId: string; envVar: string }> = {
  claude: { templateId: "anthropic", envVar: "ANTHROPIC_API_KEY" },
  openclaude: { templateId: "anthropic", envVar: "ANTHROPIC_API_KEY" },
  codex: { templateId: "codex", envVar: "OPENAI_API_KEY" },
};

/** Só links de login conhecidos podem ser abertos pelo cartão. */
const LOGIN_HOSTS = [/(^|\.)claude\.ai$/, /(^|\.)anthropic\.com$/, /(^|\.)openai\.com$/, /(^|\.)chatgpt\.com$/, /(^|\.)google\.com$/, /(^|\.)github\.com$/, /(^|\.)moonshot\.(cn|ai)$/, /(^|\.)kimi\.com$/, /^localhost$/, /^127\.0\.0\.1$/];

export function isAllowedLoginUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(url.hostname))) return false;
    return LOGIN_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}
