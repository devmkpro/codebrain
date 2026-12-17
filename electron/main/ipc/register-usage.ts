/** Contrato C7: página Uso. Lê o token-tracker (~/.codebrain/token-tracker.db). */
import { app, ipcMain } from "electron";
import type { AppContext } from "../context";
import { getTokenTracker } from "../services/token-tracker";
import { buildProviderRows, type ProviderCatalog } from "../services/usage-providers";
import { buildRegistryView } from "../services/spawn/cli-registry";
import { transportKindFor } from "../services/chat/transports";
import type { UsageReport } from "../../../src/types/usage";
import { buildHeatReport, HEAT_WINDOW_DAYS, heatAgentResolver } from "../services/agent-heat";

const MAX_DAYS = 3650;

export function usageSince(days: unknown, now = Date.now()): number {
  if (days === null || days === undefined) return 0;
  const value = Math.floor(Number(days));
  if (!Number.isFinite(value) || value <= 0) return 0;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start.getTime() - (Math.min(value, MAX_DAYS) - 1) * 86_400_000;
}

export function agentName(ctx: Pick<AppContext, "paneConfigs"> & { memoryStore?: any }, paneId: string): { name: string; agent?: string } {
  const cfg: any = ctx.paneConfigs.get(paneId);
  if (cfg) return { name: cfg.agentName || cfg.label || cfg.agent || paneId, agent: cfg.agent };
  try {
    const actor = ctx.memoryStore?.actorGet?.({ paneId })?.actor;
    if (actor) return { name: actor.name || actor.label || actor.agent || paneId, agent: actor.agent };
  } catch { /* registro indisponível */ }
  return { name: paneId.slice(0, 8) };
}

async function providerCatalog(ctx: AppContext): Promise<ProviderCatalog> {
  const detected = await Promise.resolve(ctx.cliDetector?.getAllAsync?.()).catch(() => undefined);
  let saved: ProviderCatalog["providers"] = [];
  try {
    // Sem vari?veis pr?prias, o provedor ? s? o login do CLI: fica na linha do CLI.
    saved = (ctx.providerStore?.listFull?.() ?? []).filter((entry: any) => Object.keys(entry.env ?? {}).length > 0).map((entry: any) => ({ id: String(entry.id), label: String(entry.label || entry.name || entry.id), host: String(entry.host ?? "") }));
  } catch { /* cofre de provedores indisponível */ }
  return {
    clis: buildRegistryView((detected ?? {}) as Parameters<typeof buildRegistryView>[0]).map((entry) => ({
      id: entry.id,
      label: entry.label,
      installed: entry.found,
      method: transportKindFor(entry.id) === "pty" ? "terminal" : "protocol",
    })),
    providers: saved,
    cliOfPane: (paneId) => agentName(ctx as any, paneId).agent,
  };
}

/** Import tardio: register-agents puxa o contexto do Electron, e este módulo é usado em testes. */
type AgentsServiceLike = { agentForPane(paneId: string): string | null; list(): Array<{ id: string; cli: string; workspacePath: string | null }> };
async function agentsService(ctx: AppContext): Promise<AgentsServiceLike | null> {
  try {
    const module = await import("./register-agents");
    return module.getAgentsService(ctx);
  } catch {
    return null;
  }
}

export function registerUsageHandlers(ctx: AppContext): void {
  // Cada registro de uso guarda o agente salvo do pane, para o calor do avatar.
  void agentsService(ctx).then((service) => {
    if (service) getTokenTracker().setAgentResolver((paneId) => service.agentForPane(paneId));
  });

  ipcMain.handle("usage:heat", async () => {
    try {
      const now = Date.now();
      const service = await agentsService(ctx);
      const agentOfPane = (paneId: string) => service?.agentForPane(paneId) ?? null;
      const rows = getTokenTracker().heatRows(now - HEAT_WINDOW_DAYS * 86_400_000, now);
      const resolver = heatAgentResolver(agentOfPane, service?.list() ?? [], (paneId) => {
        const result = (ctx as any).memoryStore?.actorGet?.({ paneId });
        return result?.actor ?? null;
      });
      return { ok: true, data: stressHeat(ctx, buildHeatReport(rows, resolver, now)) };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });

  ipcMain.handle("usage:report", async (_event, args: { days?: number | null }) => {
    try {
      const since = usageSince(args?.days);
      const raw = getTokenTracker().usageReport(since);
      const providers = buildProviderRows(getTokenTracker().usageSources(since), await providerCatalog(ctx));
      const data: UsageReport = {
        totals: raw.totals,
        providers,
        daily: raw.daily,
        agents: raw.panes.map((row) => ({ ...row, ...agentName(ctx as any, row.paneId) })),
        workspaces: raw.workspaces,
        firstSeen: raw.firstSeen,
        lastSeen: raw.lastSeen,
      };
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });
}

/** Teste de carga (só dev, CODEBRAIN_STRESS_HEAT=1): todo pane com fogo, em rodízio 2/3/4. */
function stressHeat<T extends { panes: Record<string, number> }>(ctx: AppContext, report: T): T {
  if (app.isPackaged || process.env.CODEBRAIN_STRESS_HEAT !== "1") return report;
  const panes = { ...report.panes };
  [...ctx.paneConfigs.keys()].forEach((paneId, index) => { panes[paneId] = 2 + (index % 3); });
  return { ...report, panes };
}
