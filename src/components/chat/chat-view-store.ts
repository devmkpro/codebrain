import { create } from "zustand";

export type SidePanel = null | "launcher" | "ssh" | "files" | "agent" | "browser";

interface ChatViewState {
  openingAgent: { agentId: string; paneId: string; workspace: string } | null;
  sidePanel: SidePanel;
  sshPaneId: string | null;
  maximized: boolean;
  setSidePanel: (panel: Exclude<SidePanel, "ssh">) => void;
  openSshTerminal: (paneId: string) => void;
  toggleSidePanel: () => void;
  setMaximized: (value: boolean) => void;
}

export const useChatViewStore = create<ChatViewState>((set) => ({
  openingAgent: null,
  sidePanel: null,
  sshPaneId: null,
  maximized: false,
  setSidePanel: (sidePanel) => set({ sidePanel, sshPaneId: null, maximized: false }),
  openSshTerminal: (sshPaneId) => set({ sidePanel: "ssh", sshPaneId, maximized: false }),
  toggleSidePanel: () => set((state) => ({ sidePanel: state.sidePanel ? null : "launcher", sshPaneId: null, maximized: false })),
  setMaximized: (maximized) => set({ maximized }),
}));
