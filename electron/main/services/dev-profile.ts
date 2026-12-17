/**
 * Perfil de CPU do main process, somente em modo dev.
 *
 * Com `CODEBRAIN_PROFILE_MAIN="<atraso>,<duração>"` (segundos), grava um
 * .cpuprofile em userData/devperf/main-<hora>.cpuprofile. Abra no DevTools
 * (Performance > Load profile) ou resuma com scripts/dev-stress/analyze-profile.mjs.
 */
import { app, contentTracing } from "electron";
import log from "electron-log/main.js";
import * as fs from "node:fs";
import { Session } from "node:inspector";
import * as path from "node:path";

export function scheduleMainProfile(raw: string | undefined, renderer?: () => Electron.WebContents | null | undefined, window?: () => Electron.BrowserWindow | null | undefined): void {
  if (process.env.CODEBRAIN_DEV_EVAL === "1") startEvalBridge(renderer, window);
  const [delay, duration] = (raw ?? "").split(",").map(Number);
  if (!Number.isFinite(delay) || !Number.isFinite(duration) || duration <= 0) return;
  // Janela coberta não desenha: fica por cima (sem foco) enquanto o renderer é medido.
  const keepVisible = (on: boolean) => {
    const win = window?.();
    if (!win || win.isDestroyed()) return;
    win.setAlwaysOnTop(on, "floating");
    if (on) win.showInactive();
  };
  setTimeout(() => { keepVisible(true); void profileRenderer(renderer?.(), duration); }, Math.max(0, delay) * 1000);
  setTimeout(() => keepVisible(false), (Math.max(0, delay) + duration + 15 + Math.min(20, duration) + 2) * 1000);
  // Trace da timeline (layout, estilo, pintura) logo depois dos perfis de CPU.
  setTimeout(() => void traceTimeline(Math.min(20, duration)), (Math.max(0, delay) + duration + 15) * 1000);
  setTimeout(() => {
    const session = new Session();
    session.connect();
    session.post("Profiler.enable", () => {
      session.post("Profiler.setSamplingInterval", { interval: 1000 }, () => {
        session.post("Profiler.start", () => {
          log.info(`[dev-profile] gravando o perfil do main por ${duration}s`);
          setTimeout(() => {
            session.post("Profiler.stop", (error, result) => {
              session.disconnect();
              if (error || !result?.profile) return log.warn("[dev-profile] falhou:", error);
              const dir = path.join(app.getPath("userData"), "devperf");
              fs.mkdirSync(dir, { recursive: true });
              const file = path.join(dir, `main-${new Date().toISOString().replace(/[:.]/g, "-")}.cpuprofile`);
              fs.writeFileSync(file, JSON.stringify(result.profile));
              log.info(`[dev-profile] perfil salvo em ${file}`);
            });
          }, duration * 1000);
        });
      });
    });
  }, Math.max(0, delay) * 1000);
}

/** Perfil de CPU do renderer pelo protocolo do DevTools (webContents.debugger). */
async function profileRenderer(contents: Electron.WebContents | null | undefined, duration: number): Promise<void> {
  if (!contents || contents.isDestroyed()) return;
  const dbg = contents.debugger;
  try {
    if (!dbg.isAttached()) dbg.attach("1.3");
    await dbg.sendCommand("Profiler.enable");
    await dbg.sendCommand("Profiler.setSamplingInterval", { interval: 1000 });
    await dbg.sendCommand("Profiler.start");
    log.info(`[dev-profile] gravando o perfil do renderer por ${duration}s`);
    await new Promise(resolve => setTimeout(resolve, duration * 1000));
    const { profile } = await dbg.sendCommand("Profiler.stop") as { profile: unknown };
    const dir = path.join(app.getPath("userData"), "devperf");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `renderer-${new Date().toISOString().replace(/[:.]/g, "-")}.cpuprofile`);
    fs.writeFileSync(file, JSON.stringify(profile));
    log.info(`[dev-profile] perfil do renderer salvo em ${file}`);
  } catch (error) {
    log.warn("[dev-profile] perfil do renderer falhou:", error);
  } finally {
    try { dbg.detach(); } catch { /* DevTools aberto pode já ter o debugger */ }
  }
}

/** Trace do Chromium com as categorias da timeline do DevTools. */
async function traceTimeline(seconds: number, invalidations = false): Promise<void> {
  try {
    await contentTracing.startRecording({
      // blink.animations traz o motivo de cada animação que não foi para a GPU (compositeFailed).
      included_categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8.execute", "blink.animations", ...(invalidations ? ["disabled-by-default-devtools.timeline.invalidationTracking"] : [])],
      // Buffer circular grande: com "até encher", o trace parava no primeiro segundo.
      recording_mode: "record-continuously",
      trace_buffer_size_in_kb: 400_000,
    });
    log.info(`[dev-profile] gravando trace da timeline por ${seconds}s`);
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    const dir = path.join(app.getPath("userData"), "devperf");
    fs.mkdirSync(dir, { recursive: true });
    const file = await contentTracing.stopRecording(path.join(dir, `trace-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
    log.info(`[dev-profile] trace salvo em ${file}`);
  } catch (error) {
    log.warn("[dev-profile] trace falhou:", error);
  }
}

/**
 * Console remoto do renderer para experimentos de desempenho (só dev, com
 * CODEBRAIN_DEV_EVAL=1): um script salvo em userData/devperf/eval.js é
 * executado no renderer e o resultado vai para eval-result.json.
 */
function startEvalBridge(renderer?: () => Electron.WebContents | null | undefined, window?: () => Electron.BrowserWindow | null | undefined): void {
  const dir = path.join(app.getPath("userData"), "devperf");
  fs.mkdirSync(dir, { recursive: true });
  const input = path.join(dir, "eval.js");
  let busy = false;
  let tracing = false;
  const timer = setInterval(() => {
    const profileRequest = path.join(dir, "profile.request");
    if (!busy && fs.existsSync(profileRequest)) {
      const seconds = Math.min(60, Math.max(3, Number(fs.readFileSync(profileRequest, "utf8")) || 10));
      fs.rmSync(profileRequest, { force: true });
      busy = true;
      void profileRenderer(renderer?.(), seconds).finally(() => { busy = false; });
      return;
    }    const traceRequest = path.join(dir, "trace.request");
    // O trace corre em paralelo com o eval, para medir enquanto um experimento roda.
    if (!tracing && fs.existsSync(traceRequest)) {
      const [secondsText, mode] = fs.readFileSync(traceRequest, "utf8").trim().split(/\s+/);
      const seconds = Math.min(60, Math.max(2, Number(secondsText) || 10));
      fs.rmSync(traceRequest, { force: true });
      tracing = true;
      void traceTimeline(seconds, mode === "inv").finally(() => { tracing = false; });
      return;
    }
    if (busy || !fs.existsSync(input)) return;
    const contents = renderer?.();
    if (!contents || contents.isDestroyed()) return;
    busy = true;
    // A janela precisa estar à vista para desenhar frames durante a medição.
    const win = window?.();
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.setAlwaysOnTop(true, "floating"); win.showInactive(); }
    const code = fs.readFileSync(input, "utf8");
    fs.rmSync(input, { force: true });
    void contents.executeJavaScript(`(async () => { ${code} })()`, true)
      .then(result => ({ ok: true, result }), error => ({ ok: false, error: String(error?.stack ?? error) }))
      .then(out => fs.writeFileSync(path.join(dir, "eval-result.json"), JSON.stringify(out, null, 2)))
      // Fica restaurada: minimizar e restaurar a cada medição refazia todas as camadas e distorcia os números.
      .finally(() => { busy = false; if (win && !win.isDestroyed()) win.setAlwaysOnTop(false); });
  }, 500);
  timer.unref?.();
  log.info(`[dev-profile] ponte de eval ativa em ${input}`);
}
