import { ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import type { AppContext } from '../context';
import { listEffectiveCustomAcpAgents, getCustomAcpAgent, saveCustomAcpAgent, deleteCustomAcpAgent, isKiroAcpCommand, type CustomAcpDraft } from '../services/custom-acp-store';
import { checkCustomAcp } from '../services/custom-acp-check';
import { AcpTransport } from '../services/chat/transports/acp/acp-transport';
import type { StructuredPane } from '../services/chat/structured-pane';

export function registerCustomAcpHandlers(ctx: AppContext): void {
  const inFlight = new Map<string, Promise<string[]>>();
  const catalogs = new Map<string, { models: string[]; expires: number }>();
  for (const name of ['list', 'models', 'save', 'delete']) ipcMain.removeHandler(`customAcp:${name}`);
  ipcMain.handle('customAcp:list', async () => listEffectiveCustomAcpAgents(ctx.DATA_DIR, (await ctx.cliDetector.getAllAsync()).kiro?.path));
  ipcMain.handle('customAcp:models', async (_event, input: { id?: string; paneId?: string }): Promise<string[]> => {
    if (typeof input?.id !== 'string' || (input.paneId !== undefined && typeof input.paneId !== 'string')) return [];
    const saved = getCustomAcpAgent(ctx.DATA_DIR, input.id, (await ctx.cliDetector.getAllAsync()).kiro?.path);
    if (!saved || !isKiroAcpCommand(saved.command, saved.args)) return [];
    const live = input.paneId ? (ctx.ptyManager.structured?.(input.paneId) as StructuredPane | undefined)?.current : undefined;
    if (live instanceof AcpTransport && live.agent === saved.id && live.listModels().length) return live.listModels();

    const key = JSON.stringify([saved.id, saved.command, saved.args]);
    const cached = catalogs.get(key);
    if (cached && cached.expires > Date.now()) return cached.models;
    const running = inFlight.get(key);
    if (running) return running;
    // Like OpenBot, discover from an ACP session without MCP servers or a project dependency.
    const transport = new AcpTransport({ paneId: `catalog-${randomUUID()}`, agent: saved.id, cwd: ctx.DATA_DIR, customAcp: saved }, { startTimeoutMs: 30_000 });
    const pending = (async () => {
      try {
        await transport.start();
        const models = transport.listModels();
        if (models.length) catalogs.set(key, { models, expires: Date.now() + 5 * 60_000 });
        return models;
      } catch { return []; }
      finally {
        await transport.dispose();
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, pending);
    return pending;
  });
  ipcMain.handle('customAcp:save', async (_event, draft: CustomAcpDraft) => {
    if (!draft || typeof draft.name !== 'string' || !draft.name.trim() || !(await checkCustomAcp(draft.command, draft.args))) return { ok: false, error: 'handshake' };
    try { return { ok: true, agent: saveCustomAcpAgent(ctx.DATA_DIR, draft) }; } catch { return { ok: false, error: 'save' }; }
  });
  ipcMain.handle('customAcp:delete', (_event, id: string) => ({ ok: deleteCustomAcpAgent(ctx.DATA_DIR, id) }));
}
