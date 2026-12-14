import { ipcMain } from "electron";
import type { AppContext } from "../context";
import { runBranchAction } from "../services/git-branches";
import { trustedRendererUrl } from "./register-access-vault";
import type { BranchRequest, BranchResult } from "../../../src/types/git-branches";

export function registerGitBranches(ctx: AppContext) {
  ipcMain.handle("git-branches:run", async (event, request: BranchRequest): Promise<BranchResult> => {
    const main = ctx.mainWindow?.webContents;
    if (!main || main.isDestroyed() || main !== event.sender || !event.senderFrame ||
        main.mainFrame !== event.senderFrame || !trustedRendererUrl(event.senderFrame.url) ||
        typeof request?.paneId !== "string") return { ok: false, error: "invalid" };
    const pane = ctx.paneConfigs.get(request.paneId);
    if (!pane?.cwd || "sshHostId" in pane) return { ok: false, error: "missing" };
    return runBranchAction(pane.cwd, request);
  });
}
