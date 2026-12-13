import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentSkillInfo } from "../../../../src/types/agents";

/* Skills instaladas que um agente pode usar (C2 `agents.skills()`).
   Lê só o frontmatter (name, description) do SKILL.md de cada pasta. */

const ROOTS: Array<{ source: AgentSkillInfo["source"]; dir: (home: string, data: string) => string }> = [
  { source: "codebrain", dir: (_home, data) => path.join(data, "skills") },
  { source: "claude", dir: (home) => path.join(home, ".claude", "skills") },
  { source: "agents", dir: (home) => path.join(home, ".agents", "skills") },
  { source: "codex", dir: (home) => path.join(home, ".codex", "skills") },
];

const MAX_SKILLS = 500;
const HEAD_BYTES = 8 * 1024;

export function parseSkillFrontmatter(text: string): { name?: string; description?: string } {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const out: { name?: string; description?: string } = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const field = /^(name|description):\s*(.*)$/.exec(lines[i]);
    if (!field) continue;
    let value = field[2].trim();
    if (value === ">-" || value === ">" || value === "|" || value === "|-") {
      const parts: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim());
      value = parts.join(" ");
    }
    value = value.replace(/^(["'])(.*)\1$/, "$2");
    out[field[1] as "name" | "description"] = value;
  }
  return out;
}

function readHead(file: string): string {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const read = fs.readSync(fd, buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

export function scanAgentSkills(home: string = os.homedir(), dataDir: string = path.join(os.homedir(), ".codebrain")): AgentSkillInfo[] {
  const found = new Map<string, AgentSkillInfo>();
  for (const root of ROOTS) {
    const dir = root.dir(home, dataDir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (found.size >= MAX_SKILLS) break;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name, "SKILL.md");
      try {
        if (!fs.statSync(file).isFile()) continue;
        const meta = parseSkillFrontmatter(readHead(file));
        const id = entry.name;
        if (found.has(id)) continue;
        found.set(id, { id, name: meta.name || id, description: (meta.description || "").slice(0, 400), source: root.source });
      } catch {
        /* pasta sem SKILL.md legível */
      }
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
