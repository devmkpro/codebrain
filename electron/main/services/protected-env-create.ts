import { BrowserWindow } from "electron";
import type { AppContext } from "../context";
import { safeSend } from "../context";

/** The value stays in the app; the requesting MCP client receives no value. */
export async function createGlobalSecret(ctx: AppContext, name: string): Promise<{ created: true }> {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) throw new Error("Invalid variable name");
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || ctx.configStore.getPublic().globalEnvProtected !== true) throw new Error("Protected environment unavailable");
  if (ctx.configStore.getProtectedEnvironmentNames()?.includes(name)) throw new Error("Variable already exists");
  const child = new BrowserWindow({ parent: ctx.mainWindow, modal: true, width: 500, height: 280, show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: false } });
  child.removeMenu();
  child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>Variável protegida</title><style>body{font:15px sans-serif;margin:24px;color:#eee;background:#202124}input{box-sizing:border-box;width:100%;padding:10px;margin:12px 0;background:#333;color:white;border:1px solid #888}button{padding:9px 16px;margin-right:8px}</style><h2>Criar variável protegida</h2><p>O agente solicitou criar <strong>${name}</strong>. Digite o valor diretamente aqui.</p><form><input id="secret" type="password" autocomplete="off" aria-label="Valor da variável" required><button type="submit">Salvar</button><button type="button" id="cancel">Cancelar</button></form><script>document.querySelector('form').onsubmit=e=>{e.preventDefault();document.title='submit'};document.querySelector('#cancel').onclick=()=>document.title='cancel';</script></html>`;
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
