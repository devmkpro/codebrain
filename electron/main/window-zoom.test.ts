// @vitest-environment node
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { keepAppZoom, setAppZoom } from "./window-zoom";

function fakeWindow() {
  let destroyed = false;
  const webContents = Object.assign(new EventEmitter(), { zoom: 1, isDestroyed: () => destroyed, setZoomFactor: vi.fn((value: number) => { webContents.zoom = value; }) });
  return Object.assign(new EventEmitter(), { webContents, isDestroyed: () => destroyed, destroy() { destroyed = true; this.emit("closed"); } });
}

it("devolve o zoom escolhido depois de trocar de tela e ao voltar para a janela", () => {
  const win = fakeWindow();
  keepAppZoom(win as any);
  expect(setAppZoom(1.2)).toBe(1.2);
  for (const back of [() => win.webContents.emit("did-navigate-in-page"), () => win.webContents.emit("did-finish-load"), () => win.emit("restore"), () => win.emit("show"), () => win.emit("focus")]) {
    win.webContents.zoom = 1;
    back();
    expect(win.webContents.zoom).toBe(1.2);
  }
});

it("limita o valor e esquece a janela fechada", () => {
  const win = fakeWindow();
  keepAppZoom(win as any);
  expect(setAppZoom(9)).toBe(2);
  expect(setAppZoom(Number.NaN)).toBe(1);
  win.destroy();
  win.webContents.setZoomFactor.mockClear();
  setAppZoom(1.1);
  expect(win.webContents.setZoomFactor).not.toHaveBeenCalled();
});
