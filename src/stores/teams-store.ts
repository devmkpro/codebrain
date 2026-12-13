import { create } from "zustand";
import type { TeamAction, TeamLayout, TeamResult } from "../types/teams";

interface TeamsState {
  layout: TeamLayout | null;
  loaded: boolean;
  load(): Promise<void>;
  mutate(action: TeamAction): Promise<TeamResult>;
}
let unsubscribe: (() => void) | null = null;
export const useTeamsStore = create<TeamsState>((set) => ({
  layout: null, loaded: false,
  async load() {
    const bridge = window.codeBrainApp?.teams;
    if (!bridge) { set({ loaded: true }); return; }
    if (!unsubscribe) unsubscribe = bridge.onChanged((layout) => set({ layout, loaded: true }));
    try { const layout = await bridge.get(); set((state) => ({ layout: state.layout && state.layout.revision > layout.revision ? state.layout : layout, loaded: true })); }
    catch { set({ loaded: true }); }
  },
  async mutate(action) {
    try {
      const result = await window.codeBrainApp.teams.mutate(action);
      if (result.ok && result.layout) set((state) => ({ layout: state.layout && state.layout.revision > result.layout!.revision ? state.layout : result.layout }));
      return result;
    } catch { return { ok: false }; }
  },
}));
