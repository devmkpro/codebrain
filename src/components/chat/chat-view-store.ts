import { create } from "zustand";

export type SidePanel = null | "launcher" | "ssh" | "files" | "agent" | "browser";

interface ChatViewState {
  openingAgent: { agentId: string; paneId: string; workspace: string } | null;
  sidePanel: SidePanel;
  sshPaneId: string | null;
  sshPaneIds: string[];
  maximized: boolean;
  setSidePanel: (panel: Exclude<SidePanel, "ssh">) => void;
  openSshTerminal: (paneId: string) => void;
  removeSshTerminal: (paneId: string) => void;
  toggleSidePanel: () => void;
  setMaximized: (value: boolean) => void;
}

export const useChatViewStore = create<ChatViewState>((set) => ({
  openingAgent: null,
  sidePanel: null,
  sshPaneId: null,
  sshPaneIds: [],
  maximized: false,
  setSidePanel: (sidePanel) => set({ sidePanel, maximized: false }),
  openSshTerminal: (sshPaneId) => set((state) => ({
    sidePanel: "ssh",
    sshPaneId,
    sshPaneIds: state.sshPaneIds.includes(sshPaneId) ? state.sshPaneIds : [...state.sshPaneIds, sshPaneId],
    maximized: state.sidePanel === "ssh" && state.maximized,
  })),
  removeSshTerminal: (paneId) => set((state) => {
    if (!state.sshPaneIds.includes(paneId)) return state;
    const sshPaneIds = state.sshPaneIds.filter((id) => id !== paneId);
    const sshPaneId = state.sshPaneId === paneId ? sshPaneIds.at(-1) ?? null : state.sshPaneId;
    return state.sidePanel === "ssh" && sshPaneIds.length === 0
      ? { sshPaneIds, sshPaneId, sidePanel: null, maximized: false }
      : { sshPaneIds, sshPaneId };
  }),
  toggleSidePanel: () => set((state) => ({ sidePanel: state.sidePanel ? null : "launcher", maximized: false })),
  setMaximized: (maximized) => set({ maximized }),
}));
