import { create } from "zustand";

const STORAGE_KEY = "codebrain-tour-edition";

/**
 * Edição da apresentação. Suba este número quando uma versão trouxer algo que
 * mereça ser mostrado: quem já usa o Codebrain vê as novidades uma vez ao
 * atualizar. Versão só de correção não interrompe ninguém.
 */
export const TOUR_EDITION = 1;

/** "welcome" apresenta o app a quem acabou de instalar; "news", o que mudou. */
export type TourMode = "welcome" | "news";

interface TourStore {
  mode: TourMode | null;
  show: (mode: TourMode) => void;
  /** Concluir e pular valem igual: não aparece de novo nesta edição. */
  finish: () => void;
}

export function seenEdition(): number {
  try {
    return Number(localStorage.getItem(STORAGE_KEY)) || 0;
  } catch {
    return TOUR_EDITION;
  }
}

/** O que abrir sozinho ao iniciar; null quando esta edição já foi vista. */
export function startupTour(hasAgents: boolean): TourMode | null {
  if (seenEdition() >= TOUR_EDITION) return null;
  return hasAgents ? "news" : "welcome";
}

export const useTourStore = create<TourStore>((set) => ({
  mode: null,
  show: (mode) => set({ mode }),
  finish: () => {
    try {
      localStorage.setItem(STORAGE_KEY, String(TOUR_EDITION));
    } catch {
      // Sem armazenamento, só fecha.
    }
    set({ mode: null });
  },
}));
