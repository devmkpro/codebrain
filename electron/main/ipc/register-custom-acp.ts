import { ipcMain } from 'electron';
import type { AppContext } from '../context';
import { listEffectiveCustomAcpAgents, getCustomAcpAgent, saveCustomAcpAgent, deleteCustomAcpAgent, isKiroAcpCommand, type CustomAcpDraft } from '../services/custom-acp-store';
import { checkCustomAcp } from '../services/custom-acp-check';
import { AcpTransport } from '../services/chat/transports/acp/acp-transport';
import { probeKiroCliLogin } from '../services/chat/cli-login';

export function registerCustomAcpHandlers(ctx: AppContext): void {
  for (const name of ['list', 'models', 'save', 'delete']) ipcMain.removeHandler(`customAcp:${name}`);
  ipcMain.handle('customAcp:list', async () => listEffectiveCustomAcpAgents(ctx.DATA_DIR, (await ctx.cliDetector.getAllAsync()).kiro?.path));
  ipcMain.handle('customAcp:models', async (_event, input: { id?: string; paneId?: string }): Promise<string[]> => {
    if (typeof input?.id !== 'string' || typeof input?.paneId !== 'string') return [];
    const saved = getCustomAcpAgent(ctx.DATA_DIR, input.id, (await ctx.cliDetector.getAllAsync()).kiro?.path);
    const pane = ctx.paneConfigs.get(input.paneId);
    if (!saved || !pane?.cwd || !isKiroAcpCommand(saved.command, saved.args)) return [];
    if ((await probeKiroCliLogin(saved.command)).state !== 'signed-in') return [];
    const transport = new AcpTransport({ paneId: input.paneId, agent: saved.id, cwd: pane.cwd, customAcp: saved }, { startTimeoutMs: 15_000 });
    try {
      await transport.start();
      return transport.listModels();
    } catch { return []; }
    finally { await transport.dispose(); }
  });
  ipcMain.handle('customAcp:save', async (_event, draft: CustomAcpDraft) => {
    if (!draft || typeof draft.name !== 'string' || !draft.name.trim() || !(await checkCustomAcp(draft.command, draft.args))) return { ok: false, error: 'handshake' };
    try { return { ok: true, agent: saveCustomAcpAgent(ctx.DATA_DIR, draft) }; } catch { return { ok: false, error: 'save' }; }
  });
  ipcMain.handle('customAcp:delete', (_event, id: string) => ({ ok: deleteCustomAcpAgent(ctx.DATA_DIR, id) }));
}
