import path from "node:path";

/* Os CLIs de agente nunca se atualizam sozinhos dentro do Codebrain.

   Incidente (13/12): ao abrir o Codex no app dev, o CLI rodou o próprio
   atualizador ("Updating Codex via powershell ... install.ps1"), falhou com
   "Refusing to retarget junction" e a sessão saiu com código 1. Atualizar é
   decisão do usuário, fora do chat.

   - Variáveis documentadas por cada CLI desligam o autoatualizador.
   - Codex: a feature `in_app_updates`, a checagem de
     versão na abertura e o servidor compartilhado em segundo plano (que se
     atualiza sozinho a cada hora e reaproveita o ambiente do primeiro pane).
   - Com HOME realocado (app dev isolado), LOCALAPPDATA aponta para dentro
     desse HOME, para nenhum instalador escrever em %LOCALAPPDATA%\Programs. */

/** Variáveis que desligam o autoatualizador. Um override explícito do pane vence. */
export const NO_AUTO_UPDATE_ENV: Readonly<Record<string, string>> = {
  DISABLE_AUTOUPDATER: "1", // Claude Code e OpenClaude
  COPILOT_AUTO_UPDATE: "false", // GitHub Copilot CLI
  NO_UPDATE_NOTIFIER: "1", // CLIs npm que usam update-notifier
};

/** Flags do Codex que impedem atualização, checagem de versão e o daemon que se atualiza. */
export function withCodexNoUpdateArgs(args: readonly string[]): string[] {
  const next = [...args];
  const disabled = new Set<string>();
  for (let i = 0; i < next.length; i += 1) {
    if (next[i] === "--disable" && next[i + 1]) disabled.add(next[i + 1]);
    else if (next[i].startsWith("--disable=")) disabled.add(next[i].slice("--disable=".length));
  }
  for (const feature of ["in_app_updates", "daemon_auto_start"]) {
    if (!disabled.has(feature)) next.push("--disable", feature);
  }
  if (!next.some((arg) => arg.includes("check_for_update_on_startup"))) {
    next.push("-c", "check_for_update_on_startup=false");
  }
  if (!next.includes("--no-daemon")) next.push("--no-daemon");
  return next;
}

function isInside(child: string, parent: string, win: boolean): boolean {
  const norm = (value: string) => {
    const resolved = (win ? path.win32 : path.posix).resolve(value).replace(/[\\/]+$/, "");
    return win ? resolved.toLowerCase() : resolved;
  };
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(p + (win ? "\\" : "/"));
}

/**
 * Ambiente sem autoatualizador. No Windows, quando USERPROFILE foi realocado
 * (app dev isolado) e LOCALAPPDATA ficou fora dele, LOCALAPPDATA passa a ser
 * `<USERPROFILE>\AppData\Local`: um instalador de CLI não alcança a pasta real.
 * Numa instalação normal, LOCALAPPDATA já está dentro do perfil e nada muda.
 */
export function applyNoAutoUpdateEnv(env: Record<string, string>, platform: NodeJS.Platform = process.platform): Record<string, string> {
  for (const [key, value] of Object.entries(NO_AUTO_UPDATE_ENV)) {
    if (env[key] === undefined) env[key] = value;
  }
  if (platform === "win32") {
    const profile = env.USERPROFILE;
    const local = env.LOCALAPPDATA;
    if (profile && local && !isInside(local, profile, true)) {
      env.LOCALAPPDATA = path.win32.join(profile, "AppData", "Local");
    }
  }
  return env;
}
