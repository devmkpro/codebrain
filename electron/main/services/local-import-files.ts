import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { parse as parseToml } from "smol-toml";
import { invalidateCatalogCache, isPortablePath, parseFrontmatter, redactCatalogText } from "./catalog";
import type { LocalImportCandidate, LocalImportRoots } from "./local-import-types";

type Kind = "skill" | "agent";
type Source = "claude" | "codex";
type Entry = { root: string; kind: Kind; source: Source; file: string; bundle?: string };
type Bundle = { name: string; files: Map<string, Buffer>; hash: string; id: string };

const markdown = (kind: Kind) => kind === "skill" ? "SKILL.md" : "AGENT.md";
const key = (name: string) => name.normalize("NFC").toLowerCase();
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const validName = (name: string) => /^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,119}$/u.test(name) &&
  !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) && isPortablePath(name);
const sanitize = (text: string) => redactCatalogText(text).replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w-]{20,}|github_pat_[\w-]{20,}|glpat-[\w-]{16,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,})\b/g, "[redacted]");
const resourceDir = /^(scripts|assets|references|examples|rules|docs|templates|snippets|guides|helpers|library|data)$/i;
const resourceFile = /\.(md|mdx|txt|js|ts|cjs|mjs|py|sh|ps1|html|css|scss|svg|png|jpe?g|gif|webp|csv|json|yaml|yml|toml|xml|sql|php|tsx|jsx)$/i;
const sensitiveFile = /(?:^|[._-])(?:config|settings|mcp|auth|keys?|cookies?|secrets?|tokens?|passwords?|credentials?|sessions?|private|local|accounts?|env|vault|package|lock)(?:[._-]|$)/i;

async function safeDirectory(dir: string, create = false): Promise<boolean> {
  const resolved = path.resolve(dir);
  const root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat = await lstat(current).catch(() => null);
    if (!stat && create) {
      await mkdir(current, { mode: 0o700 }).catch(err => { if (err.code !== "EEXIST") throw err; });
      stat = await lstat(current);
    }
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return false;
  }
  return true;
}

async function readFileBounded(file: string, limit: number): Promise<Buffer> {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > limit || stat.nlink !== 1) throw new Error("Unsupported source");
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) throw new Error("Source changed");
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error("Source changed");
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

async function entries(root: string, source: Source, kind: Kind): Promise<Entry[]> {
  if (!await safeDirectory(root)) return [];
  const result: Entry[] = [];
  for (const dirent of await readdir(root, { withFileTypes: true })) {
    if (dirent.isSymbolicLink() || !validName(dirent.name) || /^readme\.md$/i.test(dirent.name)) continue;
    const file = path.join(root, dirent.name);
    if (dirent.isDirectory()) {
      const names = await readdir(file).catch(() => [] as string[]);
      const md = names.find(n => n === markdown(kind) || n === markdown(kind).toLowerCase());
      if (md) result.push({ root, source, kind, file: path.join(file, md), bundle: file });
    } else if (dirent.isFile() && (/\.md$/i.test(file) || (source === "codex" && kind === "agent" && /\.toml$/i.test(file)))) {
      result.push({ root, source, kind, file });
    }
  }
  return result;
}

async function bundleFor(entry: Entry): Promise<Bundle> {
  if (!await safeDirectory(entry.bundle ?? entry.root)) throw new Error("Invalid source");
  const raw = await readFileBounded(entry.file, 256_000);
  const input = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  const toml = entry.file.toLowerCase().endsWith(".toml") ? parseToml(input) : null;
  const { data, body } = parseFrontmatter(input);
  const fallback = entry.bundle ? path.basename(entry.bundle) : path.parse(entry.file).name;
  const name = (toml ? toml.name : data.name) || fallback;
  const prompt = toml ? toml.developer_instructions : body;
  if (typeof name !== "string" || !validName(name) || typeof prompt !== "string" || !prompt.trim() || prompt.includes("\0")) throw new Error("Unsupported definition");
  const description = toml ? toml.description : data.description;
  const header = ["---", "name: " + JSON.stringify(name)];
  if (typeof description === "string" && description.trim()) header.push("description: " + JSON.stringify(sanitize(description.replace(/\s+/g, " "))));
  if (!toml && entry.kind === "agent" && (data.allowedSkills || data.skills)) {
    const skills = JSON.parse(data.allowedSkills || data.skills);
    if (!Array.isArray(skills) || !skills.every(s => typeof s === "string" && validName(s))) throw new Error("Invalid skills");
    header.push("allowedSkills: " + JSON.stringify(skills));
  }
  const content = Buffer.from([...header, "---", "", sanitize(prompt.trim()), ""].join("\n"));
  if (content.length > 256_000) throw new Error("Too large");
  const files = new Map<string, Buffer>([[markdown(entry.kind), content]]);
  const sourceHash = createHash("sha256").update(entry.source).update(entry.file).update(digest(raw));
  let total = content.length;
  async function collect(dir: string, depth: number): Promise<void> {
    if (depth > 8) throw new Error("Nested resources");
    const listing = await readdir(dir, { withFileTypes: true });
    for (const item of listing.sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.isSymbolicLink() || item.name.startsWith(".") || /[:\\]/.test(item.name) || sensitiveFile.test(item.name)) continue;
      const file = path.join(dir, item.name);
      const relative = path.relative(entry.bundle!, file);
      if (!isPortablePath(relative)) continue;
      if (item.isDirectory() && (depth || resourceDir.test(item.name))) await collect(file, depth + 1);
      if (!item.isFile() || !resourceFile.test(item.name) || file === entry.file || /^(skill|manifest|agent)\.json$/i.test(item.name)) continue;
      const bytes = await readFileBounded(file, 2_000_000);
      total += bytes.length;
      if (total > 8_000_000 || files.size >= 512) throw new Error("Too many resources");
      sourceHash.update(relative).update(digest(bytes));
      if (/\.(png|jpe?g|gif|webp)$/i.test(file)) files.set(relative, bytes);
      else {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (!text.includes("\0")) files.set(relative, Buffer.from(sanitize(text)));
      }
    }
  }
  if (entry.bundle) await collect(entry.bundle, 0);
  const hash = digest(JSON.stringify(Array.from(files, ([relative, bytes]) => [relative, digest(bytes)])));
  return { name, files, hash, id: sourceHash.update(hash).digest("hex") };
}

async function installed(root: string, kind: Kind): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!await safeDirectory(root)) return result;
  for (const dirent of await readdir(root, { withFileTypes: true })) {
    const stem = dirent.isDirectory() ? dirent.name : path.parse(dirent.name).name;
    result.set(key(stem), "");
    if (dirent.isSymbolicLink() || !validName(dirent.name)) continue;
    const file = path.join(root, dirent.name);
    const manifest = dirent.isDirectory() ? path.join(file, kind + ".json") : file;
    if (!manifest.endsWith(".json")) continue;
    try {
      const data = JSON.parse((await readFileBounded(manifest, 256_000)).toString());
      if (typeof (data.id || data.name) === "string") result.set(key(data.id || data.name), "");
    } catch {}
  }
  for (const entry of await entries(root, "claude", kind)) {
    const bundle = await bundleFor(entry).catch(() => null);
    if (bundle) result.set(key(bundle.name), bundle.hash);
  }
  return result;
}

async function install(entry: Entry, id: string, root: string): Promise<boolean> {
  try {
    const bundle = await bundleFor(entry);
    if (bundle.id !== id || !await safeDirectory(root, true)) return false;
    const occupied = await readdir(root, { withFileTypes: true });
    if (occupied.some(item => key(item.isDirectory() ? item.name : path.parse(item.name).name) === key(bundle.name))) return false;
    const target = path.join(root, bundle.name);
    await mkdir(target, { mode: 0o700 });
    const write = async (relative: string, bytes: Buffer) => {
      const file = path.join(target, relative);
      if (!await safeDirectory(path.dirname(file), true)) throw new Error("Invalid destination");
      await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
    };
    const main = markdown(entry.kind);
    for (const [relative, bytes] of bundle.files) if (relative !== main) await write(relative, bytes);
    await write(main, bundle.files.get(main)!);
    invalidateCatalogCache();
    return true;
  } catch {
    return false;
  }
}

export async function scanLocalFiles(roots: LocalImportRoots): Promise<LocalImportCandidate[]> {
  const result: LocalImportCandidate[] = [];
  const seen = new Set<string>();
  for (const kind of ["agent", "skill"] as const) {
    const target = path.join(roots.codebrain, kind + "s");
    const existing = await installed(target, kind);
    const dirs: [Source, string][] = [["claude", path.join(roots.claude, kind + "s")], ["codex", path.join(roots.codex, kind + "s")]];
    if (kind === "skill") dirs.push(["codex", roots.sharedSkills]);
    for (const [source, dir] of dirs) {
      const listing = await entries(dir, source, kind);
      for (let offset = 0; offset < listing.length; offset += 6) {
        const batch = listing.slice(offset, offset + 6);
        const bundles = await Promise.all(batch.map(entry => bundleFor(entry).catch(() => null)));
        for (const [index, entry] of batch.entries()) {
          const bundle = bundles[index];
          const name = bundle?.name ?? (entry.bundle ? path.basename(entry.bundle) : path.parse(entry.file).name);
          const id = bundle?.id ?? digest(source + entry.file);
          const identity = kind + ":" + key(name) + ":" + (bundle?.hash ?? id);
          if (seen.has(identity)) continue;
          seen.add(identity);
          const present = existing.get(key(name));
          const status = !bundle ? "unsupported" : present === undefined ? "available" : present === bundle.hash ? "existing" : "conflict";
          result.push({ item: { id, kind, source, name, status }, apply: () => status === "available" ? install(entry, id, target) : Promise.resolve(false) });
        }
      }
    }
  }
  return result;
}
