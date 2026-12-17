/**
 * Liga o monitor de desempenho e monta o overlay numa raiz React própria,
 * separada do App. Importado dinamicamente por main.tsx só em modo dev.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { DevPerfOverlay } from "./DevPerfOverlay";
import { devPerfMonitor, measurePerfTask, perfTask } from "./monitor";

declare global {
  interface Window {
    /** Acesso pelo console do DevTools: `__codebrainPerf.export()`. */
    __codebrainPerf?: {
      export: () => ReturnType<typeof devPerfMonitor.exportSession>;
      reset: () => void;
      perfTask: typeof perfTask;
      measurePerfTask: typeof measurePerfTask;
    };
  }
}

export function mountDevPerf(): void {
  devPerfMonitor.start();
  window.__codebrainPerf = {
    export: () => devPerfMonitor.exportSession(),
    reset: () => devPerfMonitor.reset(),
    perfTask,
    measurePerfTask,
  };
  // Relatório em disco para análise sem abrir o overlay (userData/devperf).
  window.setInterval(() => {
    void window.codeBrainApp?.devPerf?.save(JSON.stringify(devPerfMonitor.exportSession())).catch(() => {});
  }, 30_000);
  const host = document.createElement("div");
  host.id = "codebrain-dev-perf";
  document.body.appendChild(host);
  createRoot(host).render(<DevPerfOverlay />);
}
