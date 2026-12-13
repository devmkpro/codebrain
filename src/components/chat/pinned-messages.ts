import { create } from "zustand";
import type { ChatMessage } from "../../types/chat";

/** Cópia do essencial: a fixada continua legível mesmo fora do trecho carregado. */
export interface PinnedMessage {
  id: string;
  role: ChatMessage["role"];
  text: string;
  createdAt: number;
}

const KEY = "codebrain.chat.pins";
const PER_CHAT = 50;
const BODY_LIMIT = 1_000;

function read(): Record<string, PinnedMessage[]> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

interface PinsState {
  pins: Record<string, PinnedMessage[]>;
  toggle: (chatId: string, message: ChatMessage) => void;
  unpin: (chatId: string, id: string) => void;
}

const NONE: PinnedMessage[] = [];

/** Mensagens fixadas, por conversa (agente salvo ou pane), neste computador. */
export const usePinsStore = create<PinsState>((set, get) => {
  const save = (chatId: string, list: PinnedMessage[]) => {
    const pins = { ...get().pins };
    if (list.length) pins[chatId] = list;
    else delete pins[chatId];
    try { localStorage.setItem(KEY, JSON.stringify(pins)); } catch { /* sem espaço: vale só nesta janela */ }
    set({ pins });
  };
  return {
    pins: read(),
    toggle: (chatId, message) => {
      const current = get().pins[chatId] ?? NONE;
      save(chatId, current.some((pin) => pin.id === message.id)
        ? current.filter((pin) => pin.id !== message.id)
        : [{ id: message.id, role: message.role, text: message.text.slice(0, BODY_LIMIT), createdAt: message.createdAt }, ...current].slice(0, PER_CHAT));
    },
    unpin: (chatId, id) => save(chatId, (get().pins[chatId] ?? NONE).filter((pin) => pin.id !== id)),
  };
});

export function usePins(chatId: string): PinnedMessage[] {
  return usePinsStore((state) => state.pins[chatId] ?? NONE);
}
