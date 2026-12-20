import { create } from "zustand";
import type { LocalImportItem } from "../types/local-imports";
import { useAgentsStore } from "./agents-store";

const DISMISSED = "codebrain.localImports.dismissed.v1";

export function importDestination(item: LocalImportItem) {
  return item.kind + ":" + item.name.trim().normalize("NFC").toLowerCase();
}

function fingerprint(item: LocalImportItem) {
  return item.source + ":" + importDestination(item);
}

function dismissed() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DISMISSED) ?? "[]");
    if (Array.isArray(saved)) return new Set(saved.filter((item): item is string => typeof item === "string"));
  } catch {}
  return new Set<string>();
}

interface ImportState {
  items: LocalImportItem[];
  busy: "scan" | "apply" | null;
  failed: "scan" | "apply" | null;
  scanned: boolean;
  notice: number;
  result: { imported: number; skipped: number } | null;
  /** Projeto escolhido na tela para procurar também. */
  folder: string | null;
  scan: (startup?: boolean) => Promise<void>;
  pickFolder: (title: string) => Promise<void>;
  dismiss: (kinds?: ReadonlyArray<LocalImportItem["kind"]>) => void;
  apply: (ids: Set<string>, mcpApproved: boolean) => Promise<void>;
}

export function selectionConflicts(items: LocalImportItem[], selected: Set<string>) {
  const names = new Set<string>();
  const conflicts = new Set<string>();
  for (const item of items) {
    if (!selected.has(item.id)) continue;
    const key = importDestination(item);
    if (names.has(key)) conflicts.add(key);
    names.add(key);
  }
  return new Set(items.filter((item) => selected.has(item.id) && conflicts.has(importDestination(item))).map((item) => item.id));
}

export const useLocalImports = create<ImportState>((set, get) => ({
  items: [],
  busy: null,
  failed: null,
  scanned: false,
  notice: 0,
  result: null,
  folder: null,
  async scan(startup = false) {
    const bridge = window.codeBrainApp?.localImports;
    if (!bridge || get().busy || (startup && get().scanned)) return;
    set({ busy: "scan", failed: null, notice: 0 });
    try {
      const response = await bridge.scan(get().folder);
      if (!response.ok) throw new Error();
      const seen = new Set<string>();
      const items = response.items.filter((item) => {
        const key = fingerprint(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map(({ id, name, source, sourceLabel, kind, status, description, project }) => ({ id, name, source, sourceLabel, kind, status, description, project }));
      const known = dismissed();
      const notice = startup ? items.filter((item) => item.status === "available" && !known.has(fingerprint(item))).length : 0;
      set({ items, scanned: true, notice });
    } catch {
      set({ failed: "scan", items: [], scanned: true });
    } finally {
      set({ busy: null });
    }
  },
  async pickFolder(title) {
    const folder = await window.codeBrainApp?.agents?.pickFolder({ title }).catch(() => null);
    if (!folder || get().busy) return;
    set({ folder, result: null });
    await get().scan();
  },
  dismiss(kinds) {
    const covers = (item: LocalImportItem) => !kinds || kinds.includes(item.kind);
    if (!kinds) set({ notice: 0 });
    try {
      const known = dismissed();
      for (const item of get().items) if (item.status === "available" && covers(item)) known.add(fingerprint(item));
      window.localStorage.setItem(DISMISSED, JSON.stringify([...known]));
      if (kinds && get().notice) set({ notice: get().items.filter((item) => item.status === "available" && !known.has(fingerprint(item))).length });
    } catch {}
  },
  async apply(ids, mcpApproved) {
    const bridge = window.codeBrainApp?.localImports;
    if (!bridge || get().busy || !ids.size) return;
    const selected = get().items.filter((item) => item.status === "available" && ids.has(item.id));
    if (selected.length !== ids.size || selectionConflicts(selected, ids).size) return;
    if (!mcpApproved && selected.some((item) => item.kind === "mcp")) return;
    set({ busy: "apply", failed: null, result: null });
    try {
      const response = await bridge.apply(selected.map((item) => item.id), get().folder);
      if (!response.ok) throw new Error();
      set({ result: { imported: response.imported.length, skipped: response.skipped.length } });
      if (selected.some((item) => item.kind === "skill")) useAgentsStore.setState({ skills: null });
      if (selected.some((item) => item.kind === "agent") && window.codeBrainApp.agents) void useAgentsStore.getState().load();
    } catch {
      set({ failed: "apply" });
    } finally {
      set({ busy: null });
    }
    if (!get().failed) await get().scan();
  },
}));
