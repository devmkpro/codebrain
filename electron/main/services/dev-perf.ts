/**
 * Monitor de desempenho do main process, usado apenas em modo dev.
 *
 * Mede o atraso do event loop (histograma do Node), a utilização do loop e
 * bloqueios longos detectados por um timer de 100 ms. Também devolve CPU e
 * memória por processo do Electron. Cada `sample()` zera o histograma, então
 * os números valem para o intervalo desde a leitura anterior.
 */
import { app } from "electron";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

const TICK_MS = 100;
/** Atraso do timer a partir do qual o main process conta como travado. */
export const MAIN_STALL_MS = 100;
const MAX_STALLS = 200;

export interface MainPerfSample {
  /** Atraso do event loop no intervalo, em ms. */
  loop: { mean: number; p50: number; p99: number; max: number };
  /** Fração do tempo em que o event loop ficou ocupado (0..1). */
  utilization: number;
  /** Bloqueios do main process desde a última leitura (epoch ms e duração). */
  stalls: Array<{ at: number; ms: number }>;
  processes: Array<{ pid: number; type: string; name?: string; cpu: number; memMB: number }>;
}

const nsToMs = (ns: number) => (Number.isFinite(ns) ? Math.round((ns / 1e6) * 10) / 10 : 0);

export function createMainPerfMonitor() {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  let lastElu = performance.eventLoopUtilization();
  let stalls: Array<{ at: number; ms: number }> = [];
  let expected = Date.now() + TICK_MS;

  const timer = setInterval(() => {
    const now = Date.now();
    const drift = now - expected;
    if (drift >= MAIN_STALL_MS) {
      stalls.push({ at: now - drift, ms: drift });
      if (stalls.length > MAX_STALLS) stalls.shift();
    }
    expected = now + TICK_MS;
  }, TICK_MS);
  timer.unref?.();

  return {
    sample(): MainPerfSample {
      const elu = performance.eventLoopUtilization(lastElu);
      lastElu = performance.eventLoopUtilization();
      const sample: MainPerfSample = {
        loop: {
          mean: nsToMs(histogram.mean),
          p50: nsToMs(histogram.percentile(50)),
          p99: nsToMs(histogram.percentile(99)),
          max: nsToMs(histogram.max),
        },
        utilization: Math.round(elu.utilization * 1000) / 1000,
        stalls,
        processes: app.getAppMetrics().map(metric => ({
          pid: metric.pid,
          type: metric.type,
          name: metric.name ?? metric.serviceName,
          cpu: Math.round(metric.cpu.percentCPUUsage * 10) / 10,
          memMB: Math.round(metric.memory.workingSetSize / 1024),
        })),
      };
      histogram.reset();
      stalls = [];
      return sample;
    },
    dispose() {
      clearInterval(timer);
      histogram.disable();
    },
  };
}
