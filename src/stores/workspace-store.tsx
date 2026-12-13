import { create } from "zustand";
import { persist } from "zustand/middleware";
import { appStorage } from "./persist-storage";

interface WorkspaceState {
  path: string | null;
  config: Record<string, unknown>;
  setPath: (path: string | null) => void;
  setConfig: (config: WorkspaceState["config"]) => void;
  clear: () => void;
}

// useWorkspaceStore
export const useWorkspaceStore = create<WorkspaceState>()(persist(set => ({
  path: null,
  config: {},
  setPath: path => set({
    path
  }),
  setConfig: config => set({
    config
  }),
  clear: () => set({
    path: null,
    config: {}
  })
}), {
  name: "codebrain-app-workspace",
  storage: appStorage
}));
