import { execFile } from "node:child_process";
import * as path from "node:path";
import log from "electron-log/main.js";

const SWEEP_MS = 8_000;

/**
 * Encerra o que ainda roda de dentro da pasta de instalação: servidores MCP abertos por
 * outros programas e o daemon usam o mesmo executável do app e seguram os arquivos.
 * As janelas e os auxiliares do próprio Electron ficam; eles saem com o app.
 */
const SWEEP_SCRIPT = `
$dir = $env:CODEBRAIN_INSTALL_DIR.TrimEnd('\\') + '\\'
$keep = $env:CODEBRAIN_KEEP_PIDS -split ','
$end = (Get-Date).AddMilliseconds(${SWEEP_MS})
do {
  $left = @(Get-Process | Where-Object {
    $_.Path -and $_.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) -and $keep -notcontains $_.Id
  })
  if (-not $left.Count) { exit 0 }
  $left | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 200
} while ((Get-Date) -lt $end)
exit 1
`;

export function stopInstallDirProcesses(installDir: string, keepPids: readonly number[]): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(true);
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise(resolve => {
    execFile(powershell, ["-NoProfile", "-NonInteractive", "-Command", SWEEP_SCRIPT], {
      windowsHide: true,
      timeout: SWEEP_MS + 4_000,
      env: { ...process.env, CODEBRAIN_INSTALL_DIR: installDir, CODEBRAIN_KEEP_PIDS: [process.pid, ...keepPids].join(",") },
    }, error => {
      if (error) log.warn("[update] ainda há processos na pasta de instalação:", error.message);
      resolve(!error);
    });
  });
}

/** Um passo travado não pode impedir a atualização: o instalador ainda encerra o que sobrar. */
export async function runShutdownSteps(steps: Record<string, () => Promise<unknown>>, timeoutMs = 13_000): Promise<void> {
  for (const [name, step] of Object.entries(steps)) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        step(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("tempo esgotado")), timeoutMs); }),
      ]);
    } catch (error) {
      log.warn(`[update] ${name}:`, error);
    } finally { clearTimeout(timer); }
  }
}
