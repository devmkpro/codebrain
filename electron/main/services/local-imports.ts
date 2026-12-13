import { homedir } from "node:os";
import { join } from "node:path";
import type { LocalImportsBridge } from "../../../src/types/local-imports";
import { scanLocalFiles } from "./local-import-files";
import { scanLocalMcp } from "./local-import-mcp";
import type { LocalImportRoots } from "./local-import-types";

export function localRoots(home = homedir()): LocalImportRoots {
  return {
    home,
    claude: process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    codex: process.env.CODEX_HOME || join(home, ".codex"),
    sharedSkills: join(home, ".agents", "skills"),
    codebrain: join(home, ".codebrain"),
  };
}

export function createLocalImports(roots = localRoots()): LocalImportsBridge {
  const discover = async () => (await Promise.all([scanLocalFiles(roots), scanLocalMcp(roots)])).flat();
  let tail = Promise.resolve();
  function serialize<T>(run: () => Promise<T>): Promise<T> {
    const next = tail.then(run);
    tail = next.then(() => {}, () => {});
    return next;
  }
  return {
    scan: () => serialize(async () => {
      const candidates = await discover();
      return { ok: true, items: candidates.map(({ item }) => item) };
    }),
    apply: (ids) => serialize(async () => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 1000 ||
          !ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 160)) {
        return { ok: false, imported: [], skipped: [] };
      }
      const selected = new Set(ids);
      const candidates = (await discover()).filter(({ item }) => selected.has(item.id) && item.status === "available");
      const keys = new Map<string, number>();
      const keyOf = (kind: string, name: string) => kind + ":" + name.trim().normalize("NFC").toLowerCase();
      for (const { item } of candidates) {
        const key = keyOf(item.kind, item.name);
        keys.set(key, (keys.get(key) ?? 0) + 1);
      }
      const imported: string[] = [];
      for (const { item, apply } of candidates) {
        if (keys.get(keyOf(item.kind, item.name)) !== 1) continue;
        if (await apply().catch(() => false)) {
          imported.push(item.id);
          selected.delete(item.id);
        }
      }
      return { ok: true, imported, skipped: [...selected] };
    }),
  };
}
