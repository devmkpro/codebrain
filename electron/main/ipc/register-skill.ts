import { ipcMain, app, shell } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import type { AppContext } from "../context";
import { setupClaudeIntegration } from "../services/setup-claude";
import { requestSkillSync } from "../services/skill-sync";
import { createMarketplace, humanMarketplaceError } from "../services/marketplace";

const SKILLS_DIR = path.join(os.homedir(), ".codebrain", "skills");
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".codebrain", ".claude");
// ── Skill manifest interface ──

interface SkillManifest {
  id: string;
  name: string;
  type: "prompt" | "squad";
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  entrypoint: string;
  tools?: string[];
}

interface SkillEntry {
  manifest: SkillManifest;
  path: string;
  installedAt?: string;
}

// ── Helpers ──

function ensureSkillsDir(): void {
  if (!fs.existsSync(SKILLS_DIR)) fs.mkdirSync(SKILLS_DIR, { recursive: true });
}

function readManifest(skillDir: string): SkillManifest | null {
  const manifestPath = path.join(skillDir, "skill.json");
  try {
    return JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  } catch {
    return null;
  }
}

function readEntrypoint(skillDir: string, entrypoint: string): string | null {
  try {
    return fs.readFileSync(path.join(skillDir, entrypoint), "utf-8");
  } catch {
    return null;
  }
}

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// ── Registration ──

export function registerSkillHandlers(_ctx: AppContext): void {
  const spread = (delayMs?: number) => requestSkillSync(delayMs, error => console.warn("[skill-sync]", error));
  // Depois da abertura, para não disputar disco com a janela e os agentes.
  spread(20_000);
  const marketplace = createMarketplace({
    homeDir: os.homedir(),
    skillsDir: SKILLS_DIR,
    cachePath: path.join(os.homedir(), ".codebrain", "cache", "marketplace.json"),
  });

  // Keep legacy handlers for backward compat
  ipcMain.handle("skill:status", async () => {
    const skillDir = path.join(os.homedir(), ".claude", "skills", "codebrain-skill");
    return { installed: fs.existsSync(skillDir) };
  });

  ipcMain.handle("skill:openFolder", async () => {
    ensureSkillsDir();
    shell.openPath(SKILLS_DIR);
  });

  ipcMain.handle("skill:installCodebrain", async () => {
    const skillsDir = path.join(os.homedir(), ".claude", "skills");
    const skillDir = path.join(skillsDir, "codebrain-skill");
    try {
      fs.mkdirSync(skillsDir, { recursive: true });
      const isPackaged = app.isPackaged;
      const bundledSkillDir = isPackaged
        ? path.join(process.resourcesPath, "codebrain-skill")
        : path.join(__dirname, "..", "..", "resources", "codebrain-skill");
      if (!fs.existsSync(bundledSkillDir)) {
        return { ok: false, error: `Skill files not found at ${bundledSkillDir}` };
      }
      if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });
      fs.mkdirSync(skillDir, { recursive: true });
      for (const file of fs.readdirSync(bundledSkillDir)) {
        fs.copyFileSync(path.join(bundledSkillDir, file), path.join(skillDir, file));
      }
      return { ok: true, action: "instalado", path: skillDir };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("skill:uninstallCodebrain", async () => {
    const skillDir = path.join(os.homedir(), ".claude", "skills", "codebrain-skill");
    try {
      if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // ── New: Skill Repository handlers ──

  // Legacy alias: SettingsModal calls skill:list
  ipcMain.handle("skill:list", async () => {
    ensureSkillsDir();
    try {
      return fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name);
    } catch {
      return [];
    }
  });

  ipcMain.handle("skill:listInstalled", async (_evt, args?: { type?: string }) => {
    ensureSkillsDir();
    try {
      const entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => {
          const skillDir = path.join(SKILLS_DIR, d.name);
          const manifest = readManifest(skillDir);
          return manifest ? { manifest, path: skillDir } : null;
        })
        .filter((e): e is SkillEntry => e !== null);

      if (args?.type) {
        return entries.filter(e => e.manifest.type === args.type);
      }
      return entries;
    } catch {
      return [];
    }
  });

  ipcMain.handle("skill:get", async (_evt, args: { id: string }) => {
    const skillDir = path.join(SKILLS_DIR, args.id);
    if (!fs.existsSync(skillDir)) return { ok: false, error: `Skill '${args.id}' not found` };
    const manifest = readManifest(skillDir);
    if (!manifest) return { ok: false, error: `Invalid skill: missing skill.json` };

    const content: Record<string, string> = {};
    try {
      const files = fs.readdirSync(skillDir);
      for (const f of files) {
        if (f.endsWith(".md") || f.endsWith(".json")) {
          content[f] = fs.readFileSync(path.join(skillDir, f), "utf-8");
        }
      }
    } catch {}

    return { ok: true, manifest, content };
  });

  // Marketplace (skills.sh). `targets`: codebrain | claude | agents; vazio = todos.
  ipcMain.handle("skill:installFromRegistry", async (_evt, args: { id: string; targets?: string[] }) => {
    try {
      const result = await marketplace.install(args?.id, args?.targets);
      spread();
      return result;
    } catch (err) {
      return { ok: false, error: humanMarketplaceError(err) };
    }
  });
  ipcMain.handle("skill:uninstall", async (_evt, args: { id: string }) => {
    try {
      if (typeof args?.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(args.id)) throw new Error("Identificador de skill inválido");
      const skillDir = path.join(SKILLS_DIR, args.id);
      if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });
      spread();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("skill:sync", async (_evt, args: { direction: "pull" | "push" }) => {
    if (args?.direction !== "pull") return { ok: false, error: "Publicar skills não é suportado." };
    try {
      const result = await marketplace.update();
      spread();
      return result;
    } catch (err) {
      return { ok: false, results: [], error: humanMarketplaceError(err) };
    }
  });
  ipcMain.handle("skill:registryIndex", async (_evt, args?: { query?: string; refresh?: boolean }) => marketplace.registryIndex(args));

  ipcMain.handle("skill:details", async (_evt, args: { id: string }) => {
    try {
      return await marketplace.details(args?.id);
    } catch (err) {
      return { ok: false, error: humanMarketplaceError(err) };
    }
  });

  // ── Claude Config handlers (.claude/ directory) ──

  ipcMain.handle("skill:claudeConfigStatus", async () => {
    return { installed: fs.existsSync(CLAUDE_CONFIG_DIR) };
  });

  ipcMain.handle("skill:installClaudeConfig", async () => {
    try {
      setupClaudeIntegration();
      return { ok: true, path: path.join(os.homedir(), ".claude") };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("skill:uninstallClaudeConfig", async () => {
    try {
      if (fs.existsSync(CLAUDE_CONFIG_DIR)) {
        fs.rmSync(CLAUDE_CONFIG_DIR, { recursive: true, force: true });
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("skill:openClaudeConfigFolder", async () => {
    if (!fs.existsSync(CLAUDE_CONFIG_DIR)) fs.mkdirSync(CLAUDE_CONFIG_DIR, { recursive: true });
    shell.openPath(CLAUDE_CONFIG_DIR);
  });
}
