/**
 * Instaladores de CLI e de ferramentas (gh, gcloud, aws) no processo main.
 *
 * Por que existe: no Windows, o Windows recusa criar um processo cuja linha de
 * comando contém `irm https://… | iex` (o Node recebe EPERM, que a interface
 * mostrava como "Acesso negado."). Aqui o script oficial é baixado para um
 * arquivo temporário e roda com `powershell -File`, no escopo do usuário.
 *
 * Admin só com pedido explícito: `elevated: true` roda o mesmo instalador por
 * `Start-Process -Verb RunAs`, que mostra o pedido do UAC. A interface pede a
 * confirmação antes; o main nunca eleva sozinho.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { mainT } from "../i18n";

export type InstallErrorCode =
  | "accessDenied" | "elevationDeclined" | "timeout" | "download" | "failed" | "unsupported" | "wingetMissing";

export interface InstallOutcome {
  ok: boolean;
  /** Presente na falha. */
  code?: InstallErrorCode;
  /** Frase traduzida, pronta para a interface. */
  error?: string;
  /** A instalação por usuário não bastou: a interface pode oferecer o modo administrador. */
  needsAdmin?: boolean;
  /** Rodou elevado. */
  elevated?: boolean;
}

export interface RunResult { code: number | null; output: string; error?: NodeJS.ErrnoException; timedOut?: boolean }
export type InstallRunner = (file: string, args: string[], timeoutMs: number) => Promise<RunResult>;

export interface InstallerDeps {
  run?: InstallRunner;
  fetch?: typeof globalThis.fetch;
  tempDir?: string;
  platform?: NodeJS.Platform;
}

const SCRIPT_TIMEOUT = 10 * 60 * 1000;
const MAX_SCRIPT_BYTES = 2 * 1024 * 1024;
/** Código que o invólucro elevado devolve quando o usuário recusa o UAC (ERROR_CANCELLED). */
export const UAC_DECLINED = 1223;

/** Ferramentas de linha de comando instaladas pelo winget. */
export const WINGET_TOOLS: Record<string, { id: string; label: string }> = {
  gh: { id: "GitHub.cli", label: "GitHub CLI" },
  glab: { id: "GLab.GLab", label: "GitLab CLI" },
  gcloud: { id: "Google.CloudSDK", label: "Google Cloud CLI" },
  aws: { id: "Amazon.AWSCLI", label: "AWS CLI" },
};

/** `irm <url> | iex` ou `iex (irm <url>)` → a URL do script, só https. */
export function scriptUrlFromCommand(command: string): string | null {
  const match = /\birm\s+['"]?(https:\/\/[^\s'")]+)['"]?/i.exec(command);
  if (!match || !/\biex\b/i.test(command)) return null;
  try { return new URL(match[1]).protocol === "https:" ? match[1] : null; } catch { return null; }
}

const ACCESS_DENIED = /\b(EPERM|EACCES)\b|access (to [^\r\n]{0,120} )?(is )?denied|acesso (ao caminho [^\r\n]{0,120} )?(foi )?negado|requires elevation|requer eleva|administrator|administrador|0x80070005/i;

export function defaultRunner(file: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const finish = (result: RunResult) => { if (!settled) { settled = true; resolve(result); } };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      return finish({ code: null, output, error: error as NodeJS.ErrnoException });
    }
    const timer = setTimeout(() => {
      if (process.platform === "win32" && child.pid) spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
      else child.kill("SIGKILL");
      finish({ code: null, output, timedOut: true });
    }, timeoutMs);
    const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-20_000); };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    child.on("error", (error) => { clearTimeout(timer); finish({ code: null, output, error }); });
    child.on("close", (code) => { clearTimeout(timer); finish({ code, output }); });
  });
}

const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`;
/** PowerShell -EncodedCommand: UTF-16LE em base64, sem problema de aspas. */
const encoded = (script: string) => Buffer.from(script, "utf16le").toString("base64");

/** Último trecho útil da saída, sem códigos de cor. */
function tail(output: string): string {
  return output.replace(/\x1B\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-2).join(" ").slice(0, 240);
}

function failure(code: InstallErrorCode, vars: Record<string, string | number> = {}, extra: Partial<InstallOutcome> = {}): InstallOutcome {
  return { ok: false, code, error: mainT(`installer.error.${code}`, vars), ...extra };
}

/** Converte o resultado de um processo de instalação em resultado para a interface. */
export function classify(result: RunResult, name: string, elevated: boolean): InstallOutcome {
  if (result.code === 0 && !result.error && !result.timedOut) return { ok: true, ...(elevated ? { elevated } : {}) };
  if (result.timedOut) return failure("timeout", { name });
  if (elevated && result.code === UAC_DECLINED) return failure("elevationDeclined", { name });
  const denied = result.error?.code === "EPERM" || result.error?.code === "EACCES" || ACCESS_DENIED.test(result.output);
  if (denied) return failure("accessDenied", { name }, elevated ? {} : { needsAdmin: true });
  return failure("failed", { name, detail: tail(result.output) || result.error?.message || `exit ${result.code}` }, elevated ? { elevated } : {});
}

export function createInstaller(deps: InstallerDeps = {}) {
  const run = deps.run ?? defaultRunner;
  const request = deps.fetch ?? globalThis.fetch;
  const platform = deps.platform ?? process.platform;

  /** Roda um arquivo .ps1 como o usuário ou, com `elevated`, pelo UAC. */
  function runPowerShellFile(file: string, elevated: boolean): Promise<RunResult> {
    const base = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];
    if (!elevated) return run("powershell.exe", [...base, "-File", file], SCRIPT_TIMEOUT);
    const inner = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `"${file}"`].map(psQuote).join(",");
    const wrapper = [
      "try {",
      `  $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @(${inner})`,
      "  exit $p.ExitCode",
      "} catch {",
      `  if ($_.Exception.NativeErrorCode -eq ${UAC_DECLINED} -or $_.Exception.InnerException.NativeErrorCode -eq ${UAC_DECLINED}) { exit ${UAC_DECLINED} }`,
      "  Write-Error $_; exit 1",
      "}",
    ].join("\n");
    return run("powershell.exe", [...base, "-EncodedCommand", encoded(wrapper)], SCRIPT_TIMEOUT);
  }

  /** Script oficial do fornecedor (`irm <url> | iex`), baixado e executado como arquivo. */
  async function installFromScript(name: string, command: string, options: { elevated?: boolean } = {}): Promise<InstallOutcome> {
    const elevated = options.elevated === true;
    const url = platform === "win32" ? scriptUrlFromCommand(command) : null;
    if (!url) {
      // Fora do Windows, o comando do fornecedor (curl … | bash) roda como antes.
      if (platform === "win32") return failure("unsupported", { name });
      return classify(await run("/bin/sh", ["-c", command], SCRIPT_TIMEOUT), name, false);
    }
    const dir = await fs.mkdtemp(path.join(deps.tempDir ?? os.tmpdir(), "codebrain-install-"));
    try {
      let text: string;
      try {
        const response = await request(url, { signal: AbortSignal.timeout(30_000), redirect: "follow" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        text = await response.text();
        if (!text.trim() || text.length > MAX_SCRIPT_BYTES) throw new Error("tamanho inesperado");
      } catch (error) {
        return failure("download", { name, detail: error instanceof Error ? error.message : String(error) });
      }
      const file = path.join(dir, "install.ps1");
      // BOM UTF-8: o PowerShell 5.1 lê o arquivo como ANSI sem ele.
      await fs.writeFile(file, `\uFEFF${text}`, "utf8");
      return classify(await runPowerShellFile(file, elevated), name, elevated);
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** gh, glab, gcloud, aws pelo winget: primeiro no escopo do usuário; elevado sem escopo. */
  async function installTool(tool: string, options: { elevated?: boolean } = {}): Promise<InstallOutcome> {
    const spec = Object.hasOwn(WINGET_TOOLS, tool) ? WINGET_TOOLS[tool] : undefined;
    if (!spec) return failure("unsupported", { name: tool });
    if (platform !== "win32") return failure("unsupported", { name: spec.label });
    const elevated = options.elevated === true;
    const args = ["install", "--id", spec.id, "--exact", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity", ...(elevated ? [] : ["--scope", "user"])];
    if (!elevated) {
      const result = await run("winget.exe", args, SCRIPT_TIMEOUT);
      if (result.error?.code === "ENOENT") return failure("wingetMissing");
      // 0x8A15002B: já instalado e atualizado.
      if (result.code === -1978335189) return { ok: true };
      // 0x8A150010: o pacote não tem instalador por usuário; só o de máquina, que pede admin.
      if (result.code === -1978335216) return failure("accessDenied", { name: spec.label }, { needsAdmin: true });
      return classify(result, spec.label, false);
    }
    const wrapper = [
      "try {",
      `  $p = Start-Process -FilePath 'winget.exe' -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @(${args.map(psQuote).join(",")})`,
      "  exit $p.ExitCode",
      "} catch {",
      `  if ($_.Exception.NativeErrorCode -eq ${UAC_DECLINED} -or $_.Exception.InnerException.NativeErrorCode -eq ${UAC_DECLINED}) { exit ${UAC_DECLINED} }`,
      "  Write-Error $_; exit 1",
      "}",
    ].join("\n");
    const result = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(wrapper)], SCRIPT_TIMEOUT);
    if (result.code === -1978335189) return { ok: true, elevated: true };
    return classify(result, spec.label, true);
  }

  return { installFromScript, installTool };
}
