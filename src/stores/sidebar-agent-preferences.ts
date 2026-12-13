import { create } from "zustand";
import { persist } from "zustand/middleware";
import { appStorage } from "./persist-storage";

type Preferences = {
  pinned: string[];
  unread: string[];
  hidden: string[];
  setFlag: (flag: "pinned" | "unread" | "hidden", id: string, value: boolean) => void;
};

export const useSidebarAgentPreferences = create<Preferences>()(persist((set) => ({
  pinned: [], unread: [], hidden: [],
  setFlag: (flag, id, value) => set((state) => ({ [flag]: value ? [...new Set([...state[flag], id])] : state[flag].filter((item) => item !== id) })),
}), { name: "codebrain.sidebar-agent-preferences", storage: appStorage }));
