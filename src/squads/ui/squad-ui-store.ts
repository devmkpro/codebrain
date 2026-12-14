import { create } from "zustand";
import type { SquadView } from "../types";

/* Quem abre os diálogos de squad: a galeria do estado vazio, a página
   Squads, o Ctrl+K e o menu "…" da rail. Um só host desenha os diálogos. */

interface SquadUiState {
  install: SquadView | null;
  openInstall: (squad: SquadView) => void;
  closeInstall: () => void;
  /** Muda a cada instalação, para a galeria reler o registro. */
  installs: number;
  markInstalled: () => void;
}

export const useSquadUi = create<SquadUiState>((set) => ({
  install: null,
  installs: 0,
  markInstalled: () => set((state) => ({ installs: state.installs + 1 })),
  openInstall: (squad) => set({ install: squad }),
  closeInstall: () => set({ install: null }),
}));
