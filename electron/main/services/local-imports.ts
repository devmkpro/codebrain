import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { LocalImportsBridge } from "../../../src/types/local-imports";
import { scanLocalFiles } from "./local-import-files";
import { scanLocalMcp } from "./local-import-mcp";
import type { LocalImportRoots, LocalImportSource } from "./local-import-types";
import { CLI_REGISTRY, expandHarnessDir } from "./spawn/cli-registry";

/** Pastas de agentes em Markdown ou TOML de cada harness; `~` é a casa do usuário ou o projeto. */
const AGENT_DIRS: Record<string, { user: string; project?: string }> = {
  openclaude: { user: "~/.openclaude/agents" },
  claude: { user: "~/.claude/agents", project: ".claude/agents" },
  codex: { user: "~/.codex/agents", project: ".codex/agents" },
  gemini: { user: "~/.gemini/agents", project: ".gemini/agents" },
  cursor: { user: "~/.cursor/agents", project: ".cursor/agents" },
  copilot: { user: "~/.copilot/agents", project: ".github/agents" },
  opencode: { user: "$XDG_CONFIG_HOME/opencode/agents", project: ".opencode/agents" },
};
/** Pastas que o harness já usou ou lê no projeto, além da declarada no registro. */
const EXTRA_SKILLS: Record<string, { user?: string[]; project?: string[] }> = {
  codex: { project: [".codex/skills"] },
  kimi: { user: ["~/.kimi/skills"], project: [".kimi/skills"] },
  cursor: { project: [".cursor/skills"] },
  copilot: { project: [".github/skills"] },
  opencode: { project: [".opencode/skills"] },
};

/** Claude Code e Codex vêm primeiro: em empate de nome, a versão deles é a sugerida. */
const ORDER = ["claude", "codex"];

export function localSources(home = homedir(), workspace: string | null = null, env: NodeJS.ProcessEnv = process.env): LocalImportSource[] {
  const base: Record<string, string | undefined> = { claude: env.CLAUDE_CONFIG_DIR, codex: env.CODEX_HOME };
  const expand = (dir?: string) => { const full = dir ? expandHarnessDir(dir, env, home) : null; return full ? [full] : []; };
  const entries = [...CLI_REGISTRY].sort((a, b) => (ORDER.indexOf(a.id) + 1 || 9) - (ORDER.indexOf(b.id) + 1 || 9));
  const user = entries.map((entry): LocalImportSource => {
    const root = base[entry.id];
    return {
      id: entry.id,
      label: entry.label,
      skills: root ? [join(root, "skills")] : [...expand(entry.skillsDir?.user), ...(EXTRA_SKILLS[entry.id]?.user ?? []).flatMap(expand)],
      agents: root ? [join(root, "agents")] : expand(AGENT_DIRS[entry.id]?.user),
    };
  });
  // A pasta compartilhada aparece como Codex para quem o usa; senão, com nome próprio.
  const shared = join(home, ".agents", "skills");
  const codex = user.find(source => source.id === "codex");
  if (codex && existsSync(base.codex ?? join(home, ".codex"))) codex.skills.push(shared);
  else user.push({ id: "agents", label: ".agents", skills: [shared], agents: [] });
  if (!workspace) return user;
  const inProject = (dir: string) => join(workspace, dir);
  const project = entries.map((entry): LocalImportSource => ({
    id: entry.id,
    label: entry.label,
    project: workspace,
    skills: [...(entry.skillsDir?.project ? [entry.skillsDir.project] : []), ...(EXTRA_SKILLS[entry.id]?.project ?? [])]
      .filter(dir => !dir.startsWith(".agents")).map(inProject),
    agents: AGENT_DIRS[entry.id]?.project ? [inProject(AGENT_DIRS[entry.id].project!)] : [],
  }));
  return [...user, ...project, { id: "agents", label: ".agents", project: workspace, skills: [inProject(".agents/skills")], agents: [] }];
}

export function localRoots(home = homedir(), workspace: string | null = null): LocalImportRoots {
  return {
    home,
    claude: process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    codex: process.env.CODEX_HOME || join(home, ".codex"),
    codebrain: join(home, ".codebrain"),
    sources: localSources(home, workspace),
  };
}

/** @param rootsFor recebe a pasta escolhida na tela; sem ela, vale o projeto aberto, se houver. */
export function createLocalImports(rootsFor: (folder: string | null) => LocalImportRoots = folder => localRoots(homedir(), folder)): LocalImportsBridge {
  const discover = async (folder: unknown) => {
    const roots = rootsFor(typeof folder === "string" && folder.length < 1000 && isAbsolute(folder) ? folder : null);
    return (await Promise.all([scanLocalFiles(roots), scanLocalMcp(roots)])).flat();
  };
  let tail = Promise.resolve();
  function serialize<T>(run: () => Promise<T>): Promise<T> {
    const next = tail.then(run);
    tail = next.then(() => {}, () => {});
    return next;
  }
  return {
    scan: (folder) => serialize(async () => {
      const candidates = await discover(folder);
      return { ok: true, items: candidates.map(({ item }) => item) };
    }),
    apply: (ids, folder) => serialize(async () => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 1000 ||
          !ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 160)) {
        return { ok: false, imported: [], skipped: [] };
      }
      const selected = new Set(ids);
      const candidates = (await discover(folder)).filter(({ item }) => selected.has(item.id) && item.status === "available");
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
