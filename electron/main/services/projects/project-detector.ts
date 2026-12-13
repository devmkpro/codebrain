import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/* Projetos detectados neste computador para o seletor "Abrir projeto" (AUTO.md).

   - Só leitura: lista pastas e testa a presença de `.git`. Nada é aberto nem gravado.
   - Raízes usuais dentro do HOME: Documents\Projetos, Documents, Desktop,
     ~/source (e ~/source/repos), ~/projects. O HOME vem de os.homedir(), que no
     app dev isolado é o HOME da sandbox, então ali só aparecem pastas de teste.
   - Profundidade limitada (2 níveis abaixo de cada raiz), sem entrar em
     node_modules, pastas ocultas ou dentro de um repositório já achado.
   - Teto de pastas lidas e de resultados, para nunca travar com HOME grande. */

export interface DetectedProject {
  path: string;
  name: string;
  /** "recent": aberto antes no Codebrain; "detected": repositório git encontrado. */
  source: "recent" | "detected";
  git: boolean;
  /** mtime da pasta, em ms; ordena os detectados. */
  modifiedAt: number | null;
  /** O caminho recente ainda existe? Recentes apagados aparecem marcados, não somem calados. */
  exists: boolean;
}

export interface ProjectDetection {
  recent: DetectedProject[];
  detected: DetectedProject[];
  /** Raízes que existiam e foram varridas (para a nota "procurado em ..."). */
  roots: string[];
  truncated: boolean;
}

export interface DetectOptions {
  home?: string;
  recents?: readonly string[];
  maxDepth?: number;
  maxDirs?: number;
  limit?: number;
}

const SKIP = new Set(["node_modules", "vendor", "dist", "build", "out", "target", "venv", ".venv", "__pycache__", "AppData", "Library", "Applications"]);

export function defaultProjectRoots(home: string): string[] {
  return [
    path.join(home, "Documents", "Projetos"),
    path.join(home, "Documents", "Projects"),
    path.join(home, "Documents"),
    path.join(home, "Desktop"),
    path.join(home, "source", "repos"),
    path.join(home, "source"),
    path.join(home, "projects"),
    path.join(home, "Projetos"),
  ];
}

const norm = (value: string) => (process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value));

function isGitRepo(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, ".git"));
  } catch {
    return false;
  }
}

function mtime(dir: string): number | null {
  try {
    return fs.statSync(dir).mtimeMs;
  } catch {
    return null;
  }
}

export function detectProjects(options: DetectOptions = {}): ProjectDetection {
  const home = options.home ?? os.homedir();
  const maxDepth = options.maxDepth ?? 2;
  const maxDirs = options.maxDirs ?? 1500;
  const limit = options.limit ?? 200;
  const seen = new Set<string>();
  const detected: DetectedProject[] = [];
  const roots: string[] = [];
  let reads = 0;
  let truncated = false;

  const visit = (dir: string, depth: number) => {
    if (truncated) return;
    if (reads >= maxDirs || detected.length >= limit) {
      truncated = true;
      return;
    }
    reads += 1;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name.startsWith("$") || SKIP.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      const key = norm(child);
      if (seen.has(key)) continue;
      if (isGitRepo(child)) {
        seen.add(key);
        detected.push({ path: child, name: entry.name, source: "detected", git: true, modifiedAt: mtime(child), exists: true });
        if (detected.length >= limit) {
          truncated = true;
          return;
        }
        continue; // não entra dentro de um repositório
      }
      if (depth < maxDepth) visit(child, depth + 1);
      if (truncated) return;
    }
  };

  for (const root of defaultProjectRoots(home)) {
    const key = norm(root);
    if (seen.has(key)) continue;
    try {
      if (!fs.statSync(root).isDirectory()) continue;
    } catch {
      continue;
    }
    seen.add(key);
    roots.push(root);
    if (isGitRepo(root)) {
      detected.push({ path: root, name: path.basename(root), source: "detected", git: true, modifiedAt: mtime(root), exists: true });
      continue;
    }
    visit(root, 1);
  }

  const recent = describeRecents(options.recents ?? []);
  const recentKeys = new Set(recent.map((item) => norm(item.path)));

  const unique = detected
    .filter((project) => !recentKeys.has(norm(project.path)))
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0) || a.name.localeCompare(b.name));
  return { recent, detected: unique, roots, truncated };
}

/** Recentes do Codebrain, sem repetir, marcando os que não existem mais. */
export function describeRecents(recents: readonly string[]): DetectedProject[] {
  const keys = new Set<string>();
  const out: DetectedProject[] = [];
  for (const item of recents) {
    if (typeof item !== "string" || !path.isAbsolute(item)) continue;
    const key = norm(item);
    if (keys.has(key)) continue;
    keys.add(key);
    let exists = false;
    try {
      exists = fs.statSync(item).isDirectory();
    } catch {
      exists = false;
    }
    out.push({ path: item, name: path.basename(item) || item, source: "recent", git: exists && isGitRepo(item), modifiedAt: null, exists });
  }
  return out;
}

/** Junta recentes atuais com uma varredura anterior (cache), sem repetir. */
export function withRecents(scan: ProjectDetection, recents: readonly string[]): ProjectDetection {
  const recent = describeRecents(recents);
  const keys = new Set(recent.map((item) => norm(item.path)));
  return { ...scan, recent, detected: scan.detected.filter((item) => !keys.has(norm(item.path))) };
}

/** Busca por nome ou caminho, sem acento e sem caixa. */
export function matchesProjectQuery(project: Pick<DetectedProject, "name" | "path">, query: string): boolean {
  const fold = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = `${fold(project.name)} ${fold(project.path)}`;
  return terms.every((term) => haystack.includes(term));
}
