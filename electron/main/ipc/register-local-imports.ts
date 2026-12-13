import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { AppContext } from "../context";
import { createLocalImports } from "../services/local-imports";
import { trustedRendererUrl } from "./register-access-vault";

export function registerLocalImports(ctx: AppContext): void {
  const imports = createLocalImports();
  function trusted(event: IpcMainInvokeEvent) {
    const main = ctx.mainWindow?.webContents;
    return main && !main.isDestroyed() && event.sender === main && event.senderFrame &&
      event.senderFrame === main.mainFrame && trustedRendererUrl(event.senderFrame.url);
  }
  ipcMain.handle("local-imports:scan", async event => {
    const failed = { ok: false, items: [] };
    return trusted(event) ? imports.scan().catch(() => failed) : failed;
  });
  ipcMain.handle("local-imports:apply", async (event, ids) => {
    const failed = { ok: false, imported: [], skipped: [] };
    return trusted(event) ? imports.apply(ids).catch(() => failed) : failed;
  });
}
