import { create } from "zustand";
import { persist } from "zustand/middleware";
import { appStorage } from "./persist-storage";

/* ═══════════════════════════════════════════════════════════════════════════
   STORE DO SHELL V2
   ═══════════════════════════════════════════════════════════════════════════

   Estado de layout do shell terminal-first: o que está recolhido, qual a
   densidade. Persistido, porque é preferência de espaço de trabalho — o
   usuário não deve reconfigurar a cada abertura.
   ═══════════════════════════════════════════════════════════════════════════ */

export type Density = "compact" | "normal" | "comfortable";
export const DENSITIES: readonly Density[] = ["compact", "normal", "comfortable"];

interface ShellState {
  railCollapsed: boolean;
  density: Density;
  hiddenSshAccessIds: string[];
  sshPanelWidth: number | null;
  /** Painel do agente ao lado da conversa, recolhido pelo usuário. */
  sidekickHidden: boolean;

  toggleRail: () => void;
  setRailCollapsed: (value: boolean) => void;
  setDensity: (value: Density) => void;
  setSshAccessHidden: (id: string, hidden: boolean) => void;
  setSshPanelWidth: (width: number) => void;
  setSidekickHidden: (value: boolean) => void;
}

export const useShellStore = create<ShellState>()(
  persist(
    (set) => ({
      railCollapsed: false,
      density: "normal",
      hiddenSshAccessIds: [],
      sshPanelWidth: null,
      sidekickHidden: false,

      toggleRail: () => set((state) => ({ railCollapsed: !state.railCollapsed })),
      setRailCollapsed: (value) => set({ railCollapsed: value }),
      setDensity: (value) => set({ density: value }),
      setSshAccessHidden: (id, hidden) => set((state) => ({
        hiddenSshAccessIds: hidden
          ? [...new Set([...state.hiddenSshAccessIds, id])]
          : state.hiddenSshAccessIds.filter((item) => item !== id),
      })),
      setSshPanelWidth: (sshPanelWidth) => set({ sshPanelWidth }),
      setSidekickHidden: (sidekickHidden) => set({ sidekickHidden }),
    }),
    { name: "codebrain.shell", storage: appStorage },
  ),
);

/**
 * Aplica a densidade no elemento raiz.
 *
 * `data-density` muda `--cb-d` (espaço e altura) e `--cb-f` (letra) em
 * `styles/density.css`; páginas, conversa, menus e controles usam as duas.
 */
export function applyDensity(density: Density): void {
  const root = document.documentElement;
  if (density === "normal") root.removeAttribute("data-density");
  else root.setAttribute("data-density", density);
}
