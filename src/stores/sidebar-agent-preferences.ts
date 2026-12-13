import { create } from "zustand";
import { persist } from "zustand/middleware";
import { appStorage } from "./persist-storage";

type Preferences = {
  pinned: string[];
  unread: string[];
  lastReplies: Record<string, number>;
  trackReply: (paneId: string, id: string, timestamp: number, visible: boolean) => void;
  hidden: string[];
  expandedHelpers: string[];
  clearUnread: (ids: string[]) => void;
  toggleHelpers: (id: string) => void;
  setFlag: (flag: "pinned" | "unread" | "hidden", id: string, value: boolean) => void;
};

export const useSidebarAgentPreferences = create<Preferences>()(persist((set) => ({
  pinned: [], unread: [], hidden: [], expandedHelpers: [], lastReplies: {},
  trackReply: (paneId, id, timestamp, visible) => set(state => ({
    lastReplies: { ...state.lastReplies, [paneId]: timestamp },
    unread: visible || state.unread.includes(id) ? state.unread : [...state.unread, id],
  })),
  clearUnread: (ids) => set((state) => ({ unread: state.unread.filter(id => !ids.includes(id)) })),
  toggleHelpers: (id) => set(({ expandedHelpers }) => ({ expandedHelpers: expandedHelpers.includes(id) ? expandedHelpers.filter(item => item !== id) : [...expandedHelpers, id] })),
  setFlag: (flag, id, value) => set((state) => ({ [flag]: value ? [...new Set([...state[flag], id])] : state[flag].filter((item) => item !== id) })),
}), { name: "codebrain.sidebar-agent-preferences", storage: appStorage }));
