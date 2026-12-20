/**
 * Leva as skills de ~/.codebrain/skills para as pastas que cada harness lê.
 *
 * Regras:
 *  - uma skill que o harness já enxerga (pelo nome, em qualquer pasta que ele lê)
 *    nunca ganha segunda cópia;
 *  - ~/.agents/skills atende vários harness de uma vez; a pasta própria só é usada
 *    quando a compartilhada não serve ou faria a skill aparecer repetida no Codex;
 *  - só mexemos em cópias com o nosso marcador, e só se ninguém as editou.
 */
import { createHash } from "node:crypto";
import * as fsp from "node:fs/promises";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { accountSkillDirs } from "./accounts";
import { isCatalogDisabled, parseFrontmatter } from "./catalog";
import { bundledRoleSkillNames } from "./role-skills";
import { CLI_REGISTRY, expandHarnessDir } from "./spawn/cli-registry";

export const MIRROR_MARKER = ".codebrain-mirror.json";
const MAX_FILES = 2000;
const MAX_BYTES = 32 * 1024 * 1024;

export interface HarnessSkillHome {
  id: string;
  own: string;
  /** Tudo o que o harness lê, com a própria pasta primeiro. */
  reads: string[];
  /** Uma segunda cópia em outra pasta apareceria repetida para ele. */
  repeats?: boolean;
}
interface Marker { from: string; stamp: string; files: Record<string, string> }
interface SourceSkill { folder: string; name: string; dir: string; files: string[]; stamp: string }
export interface SkillSyncResult { written: number; removed: number; kept: number }

const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();
const digest = (data: string | Buffer) => createHash("sha1").update(data).digest("hex");
const slug = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 64);

/** Harness com pasta de configuração neste computador. */
export function harnessSkillHomes(
  env: Record<string, string | undefined> = process.env,
  home: string = os.homedir(),
  accounts: ReadonlyArray<{ cli: string; dir: string }> = accountSkillDirs(),
): HarnessSkillHome[] {
  const homes: HarnessSkillHome[] = [];
  const add = ({ id, sharedSkillDirs: shared = [], repeatsSkills: repeats }: (typeof CLI_REGISTRY)[number], own: string) => {
    if (homes.some(item => item.own === own) || !fs.existsSync(path.dirname(own))) return;
    const extra = shared.map(dir => expandHarnessDir(dir, env, home)).filter((dir): dir is string => Boolean(dir));
    homes.push({ id, own, reads: [...new Set([own, ...extra])], ...(repeats ? { repeats } : {}) });
  };
  for (const entry of CLI_REGISTRY) {
    for (const account of accounts) if (account.cli === entry.id) add(entry, account.dir);
    const own = entry.skillsDir?.user ? expandHarnessDir(entry.skillsDir.user, env, home) : null;
    if (own) add(entry, own);
  }
  return homes;
}

async function listFiles(root: string): Promise<{ files: string[]; stamp: string } | null> {
  const files: string[] = [];
  const stamps: string[] = [];
  let bytes = 0;
  const walk = async (relative: string): Promise<boolean> => {
    for (const entry of await fsp.readdir(path.join(root, relative), { withFileTypes: true })) {
      // Links e arquivos ocultos não viajam: podem apontar para fora da skill.
      if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
      const next = path.join(relative, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules" && !await walk(next)) return false; continue; }
      if (!entry.isFile()) continue;
      const stat = await fsp.stat(path.join(root, next));
      bytes += stat.size;
      if (files.push(next) > MAX_FILES || bytes > MAX_BYTES) return false;
      stamps.push(`${next}:${stat.size}:${stat.mtimeMs}`);
    }
    return true;
  };
  if (!await walk("")) return null;
  return { files: files.sort(), stamp: digest(stamps.sort().join("\n")) };
}

const readText = (file: string) => fsp.readFile(file, "utf8").catch(() => null);

async function readSources(root: string, skip: (name: string) => boolean): Promise<{ folders: Set<string>; blocked: Set<string>; skills: SourceSkill[] } | null> {
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => null);
  if (!entries) return null;
  const folders = new Set<string>();
  const blocked = new Set<string>();
  const skills = new Map<string, SourceSkill>();
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    folders.add(entry.name);
    const dir = path.join(root, entry.name);
    const text = await readText(path.join(dir, "SKILL.md"));
    if (text === null) continue;
    const name = parseFrontmatter(text).data.name?.trim() || entry.name;
    if (skip(name)) { blocked.add(entry.name); continue; }
    const listed = await listFiles(dir).catch(() => null);
    if (listed && slug(name) && !skills.has(nameKey(name))) skills.set(nameKey(name), { folder: entry.name, name, dir, ...listed });
  }
  return { folders, blocked, skills: [...skills.values()] };
}

type DirIndex = Map<string, { folder: string; marker: Marker | null }>;

async function readMarker(dir: string): Promise<Marker | null> {
  try {
    const raw = JSON.parse(await fsp.readFile(path.join(dir, MIRROR_MARKER), "utf8"));
    return typeof raw?.from === "string" && typeof raw.stamp === "string" && raw.files && typeof raw.files === "object" ? raw : null;
  } catch { return null; }
}

async function indexDir(root: string): Promise<DirIndex> {
  const index: DirIndex = new Map();
  for (const entry of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith(".")) continue;
    const dir = path.join(root, entry.name);
    const text = await readText(path.join(dir, "SKILL.md"));
    const marker = entry.isDirectory() ? await readMarker(dir) : null;
    const value = { folder: entry.name, marker };
    const name = text === null ? "" : parseFrontmatter(text).data.name ?? "";
    index.set(nameKey(entry.name), value);
    if (name) index.set(nameKey(name), value);
  }
  return index;
}

/** A cópia continua como a gravamos? Edição do usuário vale mais que a nossa atualização. */
async function untouched(dir: string, marker: Marker): Promise<boolean> {
  const listed = await listFiles(dir).catch(() => null);
  const expected = Object.keys(marker.files).sort();
  if (!listed || listed.files.length !== expected.length) return false;
  for (const [position, file] of listed.files.entries()) {
    const portable = file.split(path.sep).join("/");
    if (!Object.hasOwn(marker.files, portable) || position >= expected.length) return false;
    const content = await fsp.readFile(path.join(dir, file)).catch(() => null);
    if (!content || digest(content) !== marker.files[portable]) return false;
  }
  return true;
}

/** Os harness exigem `name` e `description` no cabeçalho; completa o que faltar pelo skill.json. */
async function skillMarkdown(skill: SourceSkill): Promise<Buffer> {
  const raw = await fsp.readFile(path.join(skill.dir, "SKILL.md"));
  const { data, body } = parseFrontmatter(raw.toString("utf8"));
  if (data.name && data.description) return raw;
  const manifest = await readText(path.join(skill.dir, "skill.json")).then(text => { try { return JSON.parse(text ?? "{}"); } catch { return {}; } });
  const description = data.description || (typeof manifest?.description === "string" && manifest.description.trim()) || skill.name;
  return Buffer.from(`---\nname: ${JSON.stringify(slug(skill.name))}\ndescription: ${JSON.stringify(description)}\n---\n\n${body.trim()}\n`);
}

async function writeMirror(skill: SourceSkill, root: string, folder: string, replace: boolean): Promise<Marker | null> {
  await fsp.mkdir(root, { recursive: true });
  const target = path.join(root, folder);
  if (!replace && fs.existsSync(target)) return null;
  const staging = await fsp.mkdtemp(path.join(root, ".codebrain-sync-"));
  try {
    const files: Record<string, string> = {};
    for (const file of skill.files) {
      const content = file === "SKILL.md" ? await skillMarkdown(skill) : await fsp.readFile(path.join(skill.dir, file));
      await fsp.mkdir(path.dirname(path.join(staging, file)), { recursive: true });
      await fsp.writeFile(path.join(staging, file), content);
      files[file.split(path.sep).join("/")] = digest(content);
    }
    const marker: Marker = { from: skill.folder, stamp: skill.stamp, files };
    await fsp.writeFile(path.join(staging, MIRROR_MARKER), JSON.stringify(marker));
    if (replace) await fsp.rm(target, { recursive: true, force: true });
    await fsp.rename(staging, target);
    return marker;
  } catch (error) {
    await fsp.rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function syncSkills(options: {
  source: string;
  homes: readonly HarnessSkillHome[];
  shared: string;
  skip?: (name: string) => boolean;
}): Promise<SkillSyncResult> {
  const result: SkillSyncResult = { written: 0, removed: 0, kept: 0 };
  const sources = await readSources(options.source, options.skip ?? (() => false));
  // Sem conseguir ler a origem, nada é removido.
  if (!sources) return result;
  const byFolder = new Map(sources.skills.map(skill => [skill.folder, skill]));
  const indexes = new Map<string, DirIndex>();
  for (const home of options.homes) for (const dir of home.reads) if (!indexes.has(dir)) indexes.set(dir, await indexDir(dir));

  for (const [root, index] of indexes) {
    for (const entry of new Set(index.values())) {
      if (!entry.marker) continue;
      const skill = byFolder.get(entry.marker.from);
      const gone = !sources.folders.has(entry.marker.from) || sources.blocked.has(entry.marker.from);
      if (!gone && (!skill || skill.stamp === entry.marker.stamp)) continue;
      const dir = path.join(root, entry.folder);
      try {
        if (!await untouched(dir, entry.marker)) { result.kept += 1; continue; }
        if (skill && !gone) {
          entry.marker = await writeMirror(skill, root, entry.folder, true);
          result.written += 1;
        } else {
          await fsp.rm(dir, { recursive: true, force: true });
          for (const [key, value] of index) if (value === entry) index.delete(key);
          result.removed += 1;
        }
      } catch { result.kept += 1; }
    }
  }

  const sees = (home: HarnessSkillHome, key: string) => home.reads.some(dir => indexes.get(dir)?.has(key));
  const place = async (skill: SourceSkill, root: string) => {
    const folder = slug(skill.name);
    try {
      const marker = await writeMirror(skill, root, folder, false);
      if (!marker) { result.kept += 1; return; }
      const entry = { folder, marker };
      indexes.get(root)?.set(nameKey(folder), entry).set(nameKey(skill.name), entry);
      result.written += 1;
    } catch { result.kept += 1; }
  };
  const sharing = options.homes.filter(home => home.reads.includes(options.shared));
  for (const skill of sources.skills) {
    const key = nameKey(skill.name);
    if (sharing.some(home => !sees(home, key)) && !sharing.some(home => home.repeats && sees(home, key))) await place(skill, options.shared);
    for (const home of options.homes) if (!sees(home, key)) await place(skill, home.own);
  }
  return result;
}

let running: Promise<SkillSyncResult> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

async function runSync(): Promise<SkillSyncResult> {
  const bundled = new Set(bundledRoleSkillNames());
  const home = os.homedir();
  return syncSkills({
    source: path.join(home, ".codebrain", "skills"),
    homes: harnessSkillHomes(),
    shared: path.join(home, ".agents", "skills"),
    // As cb-* já são instaladas em cada harness por installRoleSkills.
    skip: name => bundled.has(name) || isCatalogDisabled("skill", name),
  });
}

/** Pede uma sincronização; pedidos próximos viram um só. */
export function requestSkillSync(delayMs = 1500, onError: (error: unknown) => void = () => {}): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (running) { again = true; return; }
    running = runSync();
    void running.catch(onError).finally(() => {
      running = null;
      if (again) { again = false; requestSkillSync(delayMs, onError); }
    });
  }, delayMs);
  timer.unref?.();
}
