import { createStore } from "zustand";
import type { BranchAction, BranchInfo, BranchResult } from "../types/git-branches";

interface BranchState {
  info?: BranchInfo;
  busy?: BranchAction;
  notice?: string;
  failed?: boolean;
  run(action: BranchAction, ref?: string): Promise<void>;
}

export function createBranchStore(paneId: string) {
  let sequence = 0;
  return createStore<BranchState>((set, get) => ({
    async run(action, ref) {
      const bridge = window.codeBrainApp?.gitBranches;
      const { busy, info } = get();
      if (!bridge || (busy && (busy !== "current" || action !== "list"))) return;
      const request = ++sequence;
      set({ busy: action, notice: undefined, failed: false });
      const result: BranchResult = await bridge.run({ paneId, action, expected: info?.revision, ref })
        .catch(() => ({ ok: false as const, error: "unavailable" as const }));
      if (sequence !== request) return;
      if (result.ok === false) {
        const notice = result.error === "fetch" || result.error === "update" ? result.error + "Failed" : result.error;
        const refresh = action !== "list" && action !== "current"
          ? await bridge.run({ paneId, action: "list" }).catch(() => undefined) : undefined;
        set({ busy: undefined, failed: true, notice, info: refresh?.ok ? refresh.data : result.error === "missing" ? undefined : info });
        return;
      }
      const notice = action === "switch" ? "switched" : action === "fetch" ? "fetched" : action === "update" ? "updated" : undefined;
      set({ info: result.data, busy: undefined, failed: false, notice });
    },
  }));
}
