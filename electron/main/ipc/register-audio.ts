import { ipcMain, app } from "electron";
import * as path from "node:path";
import type { AppContext } from "../context";
import type { AudioConfig } from "../audio-config-store";
import {
  publicAudioConfig,
  resolveLocalWhisperBinary,
  resolveLocalModel,
  transcribeWithLocal,
  detectHardware,
  installWhisper,
  type InstallWhisperArgs,
} from "../services/audio";

function whisperInstallerPath(): string {
  // Cross-platform Node installer (.mjs) — works on Windows/Linux/macOS.
  // dev: <repo>/scripts/install-whisper.mjs ; packaged: resources/scripts/install-whisper.mjs
  if (app.isPackaged) return path.join(process.resourcesPath, "scripts", "install-whisper.mjs");
  return path.join(app.getAppPath(), "scripts", "install-whisper.mjs");
}

export function registerAudioHandlers(ctx: AppContext): void {
  let installation: ReturnType<typeof installWhisper> | undefined;
  const prepareWhisper = (args: InstallWhisperArgs & { existingBinary?: string }, onProgress?: (line: string) => void) => {
    installation ??= installWhisper(args, whisperInstallerPath(), onProgress).finally(() => { installation = undefined; });
    return installation;
  };
  ipcMain.handle("audio:getConfig", () => publicAudioConfig(ctx));

  ipcMain.handle("audio:saveConfig", async (_event, patchInput: Partial<AudioConfig>) => {
    if (!patchInput || typeof patchInput !== "object") return { ok: false, error: "invalid config" };
    const current = ctx.audioConfigStore.read();
    const patch = patchInput as Partial<AudioConfig>;
    const next: AudioConfig = {
      ...current,
      ...(patch.localBinaryPath !== undefined && { localBinaryPath: patch.localBinaryPath.trim() }),
      ...(patch.localModelPath !== undefined && { localModelPath: patch.localModelPath.trim() }),
      ...(patch.localInstallDir !== undefined && { localInstallDir: patch.localInstallDir.trim() }),
      ...(patch.language !== undefined && { language: patch.language.trim() }),
      ...(patch.prompt !== undefined && { prompt: patch.prompt.trim() }),
      ...(patch.chunkMs !== undefined && { chunkMs: patch.chunkMs }),
      ...(patch.outputMode !== undefined && { outputMode: patch.outputMode }),
      ...(patch.captureMode !== undefined && { captureMode: patch.captureMode }),
      ...(patch.interactionMode !== undefined && { interactionMode: patch.interactionMode }),
      ...(patch.targetWpm !== undefined && { targetWpm: patch.targetWpm }),
    };
    ctx.audioConfigStore.write(next);
    return { ok: true, config: publicAudioConfig(ctx) };
  });

  ipcMain.handle("audio:transcribe", async (event, args: { bytes: ArrayBuffer; mimeType?: string; context?: string; preserveLanguage?: boolean }) => {
    if (!ArrayBuffer.isView(args?.bytes) && !(args?.bytes instanceof ArrayBuffer)) {
      return { ok: false, error: "Áudio inválido." };
    }
    if (!args.bytes.byteLength || args.bytes.byteLength > 32 * 1024 * 1024) {
      return { ok: false, error: "O áudio está vazio ou é grande demais." };
    }
    const cfg = ctx.audioConfigStore.read();
    const binary = resolveLocalWhisperBinary(cfg);
    const model = resolveLocalModel(cfg);
    if (!binary || !model) {
      const installed = await prepareWhisper({
        targetDir: cfg.localInstallDir,
        model: "base",
        existingBinary: binary ?? undefined,
      }, (line) => {
        if (!event.sender.isDestroyed()) event.sender.send("audio:installProgress", line);
      });
      if (!installed.ok) return { ok: false, error: installed.error || "Não foi possível preparar o Whisper local." };
      return transcribeWithLocal(args, {
        ...cfg,
        localBinaryPath: binary || installed.binary || cfg.localBinaryPath,
        localModelPath: model || installed.modelPath || cfg.localModelPath,
      });
    }
    return transcribeWithLocal(args, cfg);
  });

  ipcMain.handle("audio:hardwareInfo", () => {
    try {
      return { ok: true, hardware: detectHardware() };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("audio:installWhisper", async (event, args: InstallWhisperArgs) => {
    if (installation) return { ok: false, error: "O Whisper já está sendo preparado." };
    const res = await prepareWhisper(args ?? {}, (line) => {
      try {
        event.sender.send("audio:installProgress", line);
      } catch {
        // renderer may have closed
      }
    });
    if (res.ok) {
      // Persist install dir (custom or default) so detection finds it next time.
      const dir = args?.targetDir?.trim() || res.target;
      if (dir) {
        const current = ctx.audioConfigStore.read();
        ctx.audioConfigStore.write({ ...current, localInstallDir: dir, provider: "local" });
      }
      return {
        ok: true,
        output: res.output,
        warnings: res.warnings,
        config: publicAudioConfig(ctx),
      };
    }
    return res;
  });
}
