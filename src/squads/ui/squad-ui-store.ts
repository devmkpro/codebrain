import { create } from "zustand";
import type { CustomSquadDraft } from "../custom";
import type { SquadView } from "../types";

/* Quem abre os diálogos de squad: a galeria do estado vazio, a página
   Squads, o Ctrl+K e o menu "…" da rail. Um só host desenha os diálogos. */

interface SquadUiState {
  install: SquadView | null;
  /** Rascunho para o assistente; `null` fechado, `"new"` em branco. */
  builder: CustomSquadDraft | "new" | null;
  openInstall: (squad: SquadView) => void;
  closeInstall: () => void;
  openBuilder: (draft?: CustomSquadDraft) => void;
  closeBuilder: () => void;
  /** Muda a cada instalação, para a galeria reler o registro. */
  installs: number;
  markInstalled: () => void;
}

export const useSquadUi = create<SquadUiState>((set) => ({
  install: null,
  builder: null,
  installs: 0,
  markInstalled: () => set((state) => ({ installs: state.installs + 1 })),
  openInstall: (squad) => set({ install: squad }),
  closeInstall: () => set({ install: null }),
  openBuilder: (draft) => set({ builder: draft ?? "new", install: null }),
  closeBuilder: () => set({ builder: null }),
}));
