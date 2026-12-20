import os from "node:os";
import path from "node:path";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { AppContext } from "../context";
import { createLocalImports, localRoots } from "../services/local-imports";
import { agentFromImport } from "../services/local-import-agents";
import { requestSkillSync } from "../services/skill-sync";
import { trustedRendererUrl } from "./register-access-vault";
import { getAgentsService } from "./register-agents";

export function registerLocalImports(ctx: AppContext): void {
  // Sem projeto aberto, o caminho atual é a própria casa do usuário: só as pastas globais valem.
  const project = (folder: string | null) => {
    const chosen = folder ?? ctx.currentWorkspacePath ?? null;
    return chosen && path.resolve(chosen) !== path.resolve(os.homedir()) ? chosen : null;
  };
  const imports = createLocalImports(folder => ({
    ...localRoots(os.homedir(), project(folder)),
    onAgent: agent => {
      const agents = getAgentsService(ctx);
      const input = agentFromImport(agent, agents.list());
      const result = input ? agents.create(input) : null;
      if (result && !result.ok) console.warn("[local-imports] agente só no catálogo:", agent.name, result.error);
    },
  }));
  function trusted(event: IpcMainInvokeEvent) {
    const main = ctx.mainWindow?.webContents;
    return main && !main.isDestroyed() && event.sender === main && event.senderFrame &&
      event.senderFrame === main.mainFrame && trustedRendererUrl(event.senderFrame.url);
  }
  ipcMain.handle("local-imports:scan", async (event, folder) => {
    const failed = { ok: false, items: [] };
    return trusted(event) ? imports.scan(folder).catch(() => failed) : failed;
  });
  ipcMain.handle("local-imports:apply", async (event, ids, folder) => {
    const failed = { ok: false, imported: [], skipped: [] };
    if (!trusted(event)) return failed;
    const result = await imports.apply(ids, folder).catch(() => failed);
    if (result.imported.length) requestSkillSync();
    return result;
  });
}
