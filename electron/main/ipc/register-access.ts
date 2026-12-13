import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { AppContext } from "../context";
import { detectAccess, testAccess } from "../services/access-detect";
import { getAccessApprovalQueue, getAccessAudit, getAccessVault } from "../services/access-vault-runtime";

/* Contrato C6: detecção e teste de acessos, só leitura. Só a janela
   principal chama (a mesma regra do accessVault:*). Erros nunca devolvem a
   saída crua dos CLIs. */

function fromMainWindow(ctx: AppContext, event: IpcMainInvokeEvent): boolean {
  const main = ctx.mainWindow?.webContents;
  return Boolean(main && !main.isDestroyed() && event.sender === main && event.senderFrame === main.mainFrame);
}

export function registerAccessHandlers(ctx: AppContext): void {
  ipcMain.handle("access:detect", async (event, args?: { fresh?: boolean }) => {
    if (!fromMainWindow(ctx, event)) return { ok: false, error: "Acesso permitido só pela janela principal." };
    try {
      return { ok: true, detection: await detectAccess({ fresh: Boolean(args?.fresh) }) };
    } catch {
      return { ok: false, error: "Não foi possível ler os acessos deste computador." };
    }
  });
  ipcMain.handle("access:test", async (event, args?: { id?: unknown; connect?: unknown }) => {
    if (!fromMainWindow(ctx, event)) return { ok: false, error: "Acesso permitido só pela janela principal." };
    if (typeof args?.id !== "string") return { ok: false, error: "Acesso inválido." };
    try {
      if (args.id.startsWith("vault:")) {
        const inventory = await getAccessVault(ctx).list({ source: "user" });
        const host = inventory.hosts.find((item) => `vault:${item.id}` === args.id);
        if (!host) return { ok: false, error: "Esse host não está no cofre." };
        return await testAccess(args.id, { vaultHost: { hostname: host.hostname, username: host.username, port: host.port, useSshConfig: host.useSshConfig } });
      }
      return await testAccess(args.id, { connect: args.connect === true });
    } catch {
      return { ok: false, error: "O teste não terminou." };
    }
  });
  // C6.1: o cartão de aprovação responde por aqui; só a janela principal decide.
  ipcMain.handle("access:approval-respond", (event, args?: { id?: unknown; decision?: unknown }) => {
    if (!fromMainWindow(ctx, event)) return { ok: false };
    const decision = args?.decision === "once" || args?.decision === "always" ? args.decision : "deny";
    return { ok: typeof args?.id === "string" && getAccessApprovalQueue(ctx).respond(args.id, decision) };
  });
  ipcMain.handle("access:approvals", (event) => (fromMainWindow(ctx, event) ? getAccessApprovalQueue(ctx).pending() : []));
  ipcMain.handle("access:audit", (event, args?: { hostId?: unknown; agentId?: unknown; limit?: unknown }) => {
    if (!fromMainWindow(ctx, event)) return [];
    return getAccessAudit(ctx).list({
      hostId: typeof args?.hostId === "string" ? args.hostId : undefined,
      agentId: typeof args?.agentId === "string" ? args.agentId : undefined,
      limit: typeof args?.limit === "number" ? Math.min(200, Math.max(1, args.limit)) : 50,
    });
  });
}
