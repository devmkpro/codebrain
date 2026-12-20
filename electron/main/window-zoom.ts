import type { BrowserWindow } from "electron";

/* O Chromium guarda o zoom por endereço: trocar de tela no app muda o `#` da
   URL e o volta para 100% sem avisar. A tela só mostra isso no próximo
   redesenho, como ao voltar de outro programa. Por isso o valor escolhido mora
   aqui e é reaplicado em cada navegação e em cada volta à janela. */

const windows = new Set<BrowserWindow>();
let factor = 1;

function apply(win: BrowserWindow): void {
  if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.setZoomFactor(factor);
}

export function setAppZoom(value: number): number {
  factor = Number.isFinite(value) ? Math.max(0.5, Math.min(2, value)) : 1;
  windows.forEach(apply);
  return factor;
}

export function keepAppZoom(win: BrowserWindow): void {
  const reapply = () => apply(win);
  windows.add(win);
  win.webContents.on("did-finish-load", reapply);
  win.webContents.on("did-navigate-in-page", reapply);
  win.on("restore", reapply);
  win.on("show", reapply);
  win.on("focus", reapply);
  win.once("closed", () => windows.delete(win));
}
