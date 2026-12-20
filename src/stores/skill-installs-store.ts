import { create } from "zustand";

/* Instalações do Marketplace em andamento. Fica fora da página para continuar
   valendo quando a pessoa troca de aba ou sai da tela no meio. */

interface SkillInstallsState {
  running: Record<string, true>;
  done: Record<string, true>;
  install: (id: string) => Promise<{ ok: boolean; error?: string }>;
  /** O catálogo recém-lido já traz estas como instaladas (ou removidas). */
  forget: (ids: string[]) => void;
}

const without = (map: Record<string, true>, ids: string[]) =>
  Object.fromEntries(Object.entries(map).filter(([id]) => !ids.includes(id))) as Record<string, true>;

export const useSkillInstalls = create<SkillInstallsState>((set, get) => ({
  running: {},
  done: {},
  install: async (id) => {
    if (get().running[id]) return { ok: true };
    set((state) => ({ running: { ...state.running, [id]: true } }));
    let result: { ok: boolean; error?: string };
    try {
      result = (await window.codeBrainApp?.skill?.installFromRegistry({ id })) ?? { ok: false };
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    set((state) => ({ running: without(state.running, [id]), done: result.ok ? { ...state.done, [id]: true } : state.done }));
    return result;
  },
  forget: (ids) => { if (ids.length) set((state) => ({ done: without(state.done, ids) })); },
}));
