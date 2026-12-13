import { ipcMain } from "electron";
import type { AppContext } from "../context";
import { readRecentWorkspaces } from "../services/workspace";
import { detectProjects, withRecents, type ProjectDetection } from "../services/projects/project-detector";

/* "Abrir projeto" (AUTO.md): projetos recentes do Codebrain mais repositórios
   git encontrados nas pastas usuais do HOME. Só leitura; cache curto para o
   diálogo abrir na hora sem varrer o disco a cada tecla. */

const CACHE_MS = 30_000;
let cache: { at: number; value: ProjectDetection } | null = null;

export function registerProjectHandlers(ctx: AppContext): void {
  ipcMain.handle("projects:detect", (_event, args?: { refresh?: boolean }) => {
    const recents = (() => {
      try {
        return readRecentWorkspaces(ctx);
      } catch {
        return [];
      }
    })();
    if (!args?.refresh && cache && Date.now() - cache.at < CACHE_MS) {
      return withRecents(cache.value, recents);
    }
    try {
      const value = detectProjects();
      cache = { at: Date.now(), value };
      return withRecents(value, recents);
    } catch (error) {
      console.error("[projects:detect]", error);
      return { recent: [], detected: [], roots: [], truncated: false };
    }
  });
}
