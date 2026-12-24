import { ipcMain } from "electron";
import type { AppContext } from "../context";
import { safeSend } from "../context";
import { defaultDataDir } from "../services/agents/agents-store";
import { exportTeam, importTeam } from "../services/teams/team-package";
import { exportSelectedTeam } from "../services/teams/team-selection";
import { TeamLayoutService } from "../services/teams/team-layout";
import { getAgentsService } from "./register-agents";
import type { TeamAction } from "../../../src/types/teams";

let teamService: TeamLayoutService | null = null;
export function getTeamLayoutService(ctx: AppContext): TeamLayoutService {
  if (!teamService) teamService = new TeamLayoutService(defaultDataDir(), () => getAgentsService(ctx).list(), (layout) => safeSend(ctx, "teams:changed", layout));
  return teamService;
}

export function registerTeamsHandlers(ctx: AppContext): void {
  const service = getTeamLayoutService(ctx);
  ipcMain.handle("teams:get", () => service.get());
  ipcMain.handle("teams:export", (_event, args: { sectionId: string }) => {
    try { return { ok: true, text: exportTeam(service.get(), getAgentsService(ctx).list(), args?.sectionId) }; }
    catch { return { ok: false, error: "Não foi possível exportar o time." }; }
  });
  ipcMain.handle("teams:import", (_event, args: { text: string; workspacePath: string }) => {
    try { return { ok: true, ...importTeam(args?.text, service, getAgentsService(ctx), args?.workspacePath), layout: service.get() }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Não foi possível importar o time." }; }
  });
  ipcMain.handle("teams:copy", (_event, args: { sectionId: string; workspacePath: string; agentIds?: string[] }) => {
    try { const agents = getAgentsService(ctx); const sources = agents.list(); const text = exportSelectedTeam(service.get(), sources, args?.sectionId, args?.agentIds); return { ok: true, ...importTeam(text, service, agents, args?.workspacePath, sources), layout: service.get() }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Não foi possível copiar o time." }; }
  });
  ipcMain.handle("teams:mutate", (_event, action: TeamAction) => {
    try { return { ok: true, layout: service.mutate(action) }; }
    catch (error) { console.error("[teams]", error); return { ok: false, error: "Não foi possível alterar o time." }; }
  });
}
