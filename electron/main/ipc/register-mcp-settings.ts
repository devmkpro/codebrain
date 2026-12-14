import { dialog, ipcMain, safeStorage, shell } from "electron";
import { McpOAuth, useMcpOAuth } from "../services/mcp-oauth";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppContext } from "../context";
import { createMcpSettings } from "../services/mcp-settings";
import { trustedRendererUrl } from "./register-access-vault";

export function registerMcpSettings(ctx: AppContext) {
  const oauth = new McpOAuth(join(homedir(), ".codebrain", "mcp-oauth"), safeStorage, url => shell.openExternal(url));
  useMcpOAuth(oauth);
  const run = createMcpSettings(join(homedir(), ".codebrain", "mcp.json"), async (action, item) => {
    const window = ctx.mainWindow;
    if (!window || window.isDestroyed()) return false;
    const destination = item.transport === "stdio" ? JSON.stringify([item.command, ...item.args ?? []]) : item.url;
    const variables = [...item.envVars ?? [], ...Object.values(item.envHttpHeaders ?? {})];
    if (item.bearerTokenEnvVar) variables.push(item.bearerTokenEnvVar);
    const permission = action === "login" ? "Entrar pelo navegador" : action === "test" ? "Testar conexão" : action === "save" ? "Salvar servidor" : "Ativar servidor";
    const result = await dialog.showMessageBox(window, {
      title: "Servidores MCP", type: "warning", message: permission + " · " + item.name,
      detail: [
        destination,
        action === "login" ? "O Codebrain abrirá a autorização OAuth e consultará a lista de ferramentas após o login." : "",
        action === "save" && item.transport === "http" && !variables.length ? "O Codebrain consultará os metadados públicos de autenticação deste servidor." : "",
        variables.length ? "Variáveis do sistema compartilhadas com o servidor\n" + variables.join(", ") : "",
        action === "test" ? "O teste inicia a conexão e consulta a lista de ferramentas agora." : "Novas sessões compatíveis poderão iniciar a conexão automaticamente.",
        item.transport === "stdio" ? "O comando local poderá executar programas com suas permissões." : "Confira o endereço antes de permitir.",
      ].filter(Boolean).join("\n\n"),
      buttons: ["Cancelar", permission], defaultId: 0, cancelId: 0, noLink: true,
    });
    return result.response === 1 && !window.isDestroyed() && trustedRendererUrl(window.webContents.mainFrame.url);
  }, async server => (await import("../services/mcp-connection-test")).testMcpConnection(server), () => {
    const names = ctx.configStore.getProtectedEnvironmentNames();
    if (!names) return {};
    const key = (name: string) => process.platform === "win32" ? name.toUpperCase() : name;
    const protectedNames = new Set(names.map(key));
    return Object.fromEntries(Object.entries(process.env).filter(([name]) => !protectedNames.has(key(name))));
  }, oauth);
  ipcMain.handle("mcp-settings:run", async (event, input) => {
    const main = ctx.mainWindow?.webContents;
    if (!main || main.isDestroyed() || main !== event.sender || !event.senderFrame ||
        main.mainFrame !== event.senderFrame || !trustedRendererUrl(event.senderFrame.url)) return { ok: false, error: "denied" };
    return run(input);
  });
}
