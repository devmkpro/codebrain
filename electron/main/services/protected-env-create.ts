import { BrowserWindow } from "electron";
import type { AppContext } from "../context";
import { safeSend } from "../context";
import { windowTheme } from "../window-theme";
import { secretDialogHtml } from "./protected-env-dialog";

/** The value stays in the app; the requesting MCP client receives no value. */
export async function createGlobalSecret(ctx: AppContext, name: string): Promise<{ created: true }> {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) throw new Error("Invalid variable name");
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || ctx.configStore.getPublic().globalEnvProtected !== true) throw new Error("Protected environment unavailable");
  if (ctx.configStore.getProtectedEnvironmentNames()?.includes(name)) throw new Error("Variable already exists");
  const light = windowTheme() === "light";
  const child = new BrowserWindow({ parent: ctx.mainWindow, modal: true, width: 620, height: 324, useContentSize: true, frame: false, resizable: false, minimizable: false, maximizable: false, backgroundColor: light ? "#ffffff" : "#1b1b1c", show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: false } });
  child.removeMenu();
  child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const html = secretDialogHtml(name, light);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => { if (settled) return; settled = true; if (!child.isDestroyed()) child.close(); error ? reject(error) : resolve({ created: true }); };
    child.on("closed", () => finish(new Error("Cancelled")));
    child.webContents.on("will-navigate", event => event.preventDefault());
    child.webContents.on("page-title-updated", (event, title) => {
      event.preventDefault();
      if (title === "cancel") { finish(new Error("Cancelled")); return; }
      if (title !== "submit" || settled) return;
      void child.webContents.executeJavaScript("(() => { const e = document.getElementById('secret'); const v = e.value; e.value = ''; return v; })()").then(value => {
        if (settled) return;
        try { ctx.configStore.createProtectedEnvironment(name, value); safeSend(ctx, "appConfig:environmentChanged"); finish(); } catch { finish(new Error("Unable to create variable")); }
      }, () => finish(new Error("Unable to create variable")));
    });
    void child.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(() => { if (!child.isDestroyed()) child.show(); }, () => finish(new Error("Unable to open dialog")));
  });
}
