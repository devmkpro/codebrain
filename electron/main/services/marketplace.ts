/**
 * Marketplace de skills sobre o skills.sh (diretório do ecossistema aberto).
 *
 * Catálogo, só leitura e sem chave:
 *  - ranking: a página inicial https://skills.sh/ traz o ranking "All Time" no
 *    payload do Next.js (`initialSkills`, ~600 itens). Não existe /api/skills.
 *  - busca: GET https://skills.sh/api/search?q=<2+ caracteres>&limit=100, o mesmo
 *    endpoint de `npx skills find`.
 *  - arquivos: GET https://skills.sh/api/download/<owner>/<repo>/<skill>, o mesmo
 *    que o CLI usa (`{ hash, files: [{ path, contents }] }`).
 *
 * Instalação e atualização nos CLIs passam por `npx skills add/update` (mantém o
 * ~/.agents/.skill-lock.json do ecossistema). Sem npx, ou se ele falhar, os
 * arquivos vêm do endpoint de download. A pasta do Codebrain (~/.codebrain/skills)
 * o CLI não conhece; ela sempre usa o download e ganha o skill.json que o
 * skill_list exige.
 *
 * Tudo é relativo a `homeDir`: no dev isolado ele é o HOME da sandbox.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { mainT } from "../i18n";

export const SKILLS_SH = "https://skills.sh";
/** Versão do CLI fixada na major: muda de comportamento só quando escolhermos. */
export const SKILLS_CLI = "skills@1";
export const SKILLS_SH_SOURCE = { id: "skills.sh", name: "skills.sh", url: SKILLS_SH } as const;

/** Onde cada destino grava. `agents` é ~/.agents/skills, lido pelo Codex e outros. */
export type InstallTarget = "codebrain" | "claude" | "agents";
export const INSTALL_TARGETS: readonly InstallTarget[] = ["codebrain", "claude", "agents"];
const CLI_AGENT: Record<Exclude<InstallTarget, "codebrain">, string> = { claude: "claude-code", agents: "codex" };

export interface MarketplaceSkill {
  id: string;
  name: string;
  description: string;
  type: "prompt";
  version: string;
  entrypoint: string;
  source: string;
  sourceId: string;
  sourceUrl: string;
  installed: boolean;
  /** Só no catálogo: `owner/repo`, nome da skill no repositório, instalações e selo oficial. */
  repo?: string;
  skillId?: string;
  installs?: number;
  official?: boolean;
  /** Destinos onde a skill já está (catálogo) ou o destino deste item (instaladas). */
  installedIn?: InstallTarget[];
  scope?: string;
  localId?: string;
  path?: string;
}

export interface MarketplaceSourceStatus {
  id: string;
  name: string;
  url: string;
  status: "online" | "cached" | "unavailable";
  fetchedAt?: string;
  error?: string;
}

export interface MarketplaceIndex {
  ok: boolean;
  index: { skills: MarketplaceSkill[] };
  installed: MarketplaceSkill[];
  sources: MarketplaceSourceStatus[];
  /** Busca feita no skills.sh, quando houve. */
  query?: string;
  error?: string;
}

export interface InstallResult {
  ok: true;
  id: string;
  targets: Array<{ target: InstallTarget; path: string; via: "cli" | "download" }>;
  manifest?: Record<string, unknown>;
  path?: string;
  warnings: string[];
}

export interface UpdateResult {
  ok: boolean;
  results: Array<{ id: string; action: "updated" | "unchanged" | "failed"; target: InstallTarget | "cli"; error?: string }>;
  error?: string;
}

export interface RunOutput { code: number | null; stdout: string; stderr: string; error?: NodeJS.ErrnoException; timedOut?: boolean }
export type CommandRunner = (args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<RunOutput>;

interface Leaderboard { fetchedAt: string; skills: MarketplaceSkill[] }
interface DownloadPayload { hash: string; files: Array<{ path: string; contents: string }> }

const LEADERBOARD_TTL = 6 * 60 * 60 * 1000;
const SEARCH_TTL = 10 * 60 * 1000;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 2000;
const FETCH_TIMEOUT = 15000;
const CLI_TIMEOUT = 120000;
const MARKER = ".codebrain-source.json";

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^(?!\.+$)[A-Za-z0-9._-]{1,128}$/;

/** Mensagem traduzida que a interface mostra como está. */
export class MarketplaceError extends Error {
  constructor(public readonly code: string, vars?: Record<string, string | number>) {
    super(mainT(`marketplace.error.${code}`, vars));
  }
}

/** Converte erro de rede, HTTP ou processo em uma frase para pessoas, no idioma ativo. */
export function humanMarketplaceError(error: unknown): string {
  if (error instanceof MarketplaceError) return error.message;
  const err = error as { name?: string; code?: string; message?: string; cause?: { code?: string } } | undefined;
  const code = err?.code ?? err?.cause?.code ?? "";
  const message = String(err?.message ?? error ?? "");
  if (err?.name === "AbortError" || err?.name === "TimeoutError" || code === "ETIMEDOUT" || /timed? ?out/i.test(message)) return mainT("marketplace.error.timeout");
  if (["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(code) || /fetch failed|network/i.test(message)) return mainT("marketplace.error.offline");
  const status = /HTTP (\d{3})/.exec(message)?.[1];
  if (status === "404") return mainT("marketplace.error.notFound");
  if (status === "403" || status === "429") return mainT("marketplace.error.rateLimited");
  if (status && status.startsWith("5")) return mainT("marketplace.error.server");
  return mainT("marketplace.error.unknown", { detail: message.split("\n")[0].slice(0, 200) });
}

/** Parse display metadata only. Never evaluate YAML tags or skill instructions. */
export function marketplaceMetadata(text: string): { name?: string; description?: string } {
  const header = text.replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!header) return {};
  const result: Record<string, string> = {};
  let key = "";
  for (const line of header.split(/\r?\n/)) {
    const match = /^(name|description):\s*(.*)$/.exec(line);
    if (match) {
      key = match[1];
      result[key] = /^[>|][-+]?\s*$/.test(match[2]) ? "" : match[2].replace(/^(['"])([\s\S]*)\1$/, "$2");
    } else if (key && /^\s+\S/.test(line)) result[key] += ` ${line.trim()}`;
    else key = "";
  }
  return { name: result.name?.trim().slice(0, 200), description: result.description?.trim().slice(0, 2000) };
}

export function safeMarketplacePath(relative: string): string[] {
  const parts = relative.split("/");
  if (!relative || parts.some(part => !part || part === "." || part === ".." ||
    /[\\:\x00-\x1f<>"|?*]/.test(part) || /[. ]$/.test(part) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new MarketplaceError("unsafePath", { path: relative.slice(0, 120) });
  }
  return parts;
}

/** `skills.sh:owner/repo/skill` → partes validadas. Qualquer outra forma é recusada. */
export function parseSkillId(id: unknown): { owner: string; repo: string; skill: string } {
  const match = typeof id === "string" ? /^skills\.sh:([^/]+)\/([^/]+)\/([^/]+)$/.exec(id) : null;
  if (!match || !OWNER.test(match[1]) || !NAME.test(match[2]) || !NAME.test(match[3])) throw new MarketplaceError("invalidId");
  return { owner: match[1], repo: match[2], skill: match[3] };
}

const skillIdOf = (repo: string, skill: string) => `skills.sh:${repo}/${skill}`;
const localIdOf = (owner: string, repo: string, skill: string) => `${owner}--${repo}--${skill}`.replace(/\./g, "_");

function catalogItem(raw: { source?: unknown; skillId?: unknown; name?: unknown; installs?: unknown; isOfficial?: unknown }): MarketplaceSkill | null {
  const repo = typeof raw.source === "string" ? raw.source : "";
  const skill = typeof raw.skillId === "string" ? raw.skillId : "";
  const [owner, name, extra] = repo.split("/");
  // Fontes que não são `owner/repo` do GitHub (domínios como open.feishu.cn) não têm
  // download público nem caminho de repositório; ficam fora do catálogo do app.
  if (extra !== undefined || !OWNER.test(owner ?? "") || !NAME.test(name ?? "") || !NAME.test(skill)) return null;
  return {
    id: skillIdOf(repo, skill), name: typeof raw.name === "string" && raw.name ? raw.name.slice(0, 200) : skill,
    description: "", type: "prompt", version: "", entrypoint: "SKILL.md",
    source: repo, sourceId: SKILLS_SH_SOURCE.id, sourceUrl: `${SKILLS_SH}/${repo}/${encodeURIComponent(skill)}`,
    installed: false, repo, skillId: skill,
    installs: typeof raw.installs === "number" && Number.isFinite(raw.installs) ? raw.installs : undefined,
    official: raw.isOfficial === true || undefined,
  };
}

/** Lê o ranking embutido no HTML da página inicial (payload RSC do Next.js). */
export function parseLeaderboard(html: string): MarketplaceSkill[] {
  const payload = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
    .map(match => { try { return JSON.parse(`"${match[1]}"`) as string; } catch { return ""; } }).join("");
  const at = payload.indexOf('"initialSkills":');
  if (at < 0) return [];
  const start = payload.indexOf("[", at);
  let depth = 0;
  let inString = false;
  for (let i = start; i < payload.length; i++) {
    const char = payload[i];
    if (inString) { if (char === "\\") i++; else if (char === '"') inString = false; continue; }
    if (char === '"') inString = true;
    else if (char === "[") depth++;
    else if (char === "]" && --depth === 0) {
      try {
        const list = JSON.parse(payload.slice(start, i + 1));
        return Array.isArray(list) ? list.map(catalogItem).filter((item): item is MarketplaceSkill => item !== null) : [];
      } catch { return []; }
    }
  }
  return [];
}

/** Roda `npx` sem shell visível, com tempo limite e encerrando a árvore no Windows. */
export const defaultRunner: CommandRunner = (args, options) => new Promise(resolve => {
  const windows = process.platform === "win32";
  // No Windows o npx é um .cmd e o Node só o executa com shell; os argumentos já
  // chegam validados (sem espaço nem metacaractere).
  const child = spawn(windows ? "npx.cmd" : "npx", args, { cwd: options.cwd, env: options.env, shell: windows, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    if (windows && child.pid) spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
    else child.kill("SIGKILL");
  }, options.timeoutMs);
  child.stdout?.on("data", chunk => { if (stdout.length < 1_000_000) stdout += chunk; });
  child.stderr?.on("data", chunk => { if (stderr.length < 1_000_000) stderr += chunk; });
  child.on("error", error => { clearTimeout(timer); resolve({ code: null, stdout, stderr, error }); });
  child.on("close", code => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
});

export function createMarketplace(options: {
  homeDir: string;
  skillsDir: string;
  cachePath: string;
  fetch?: typeof globalThis.fetch;
  run?: CommandRunner;
  now?: () => number;
}) {
  const request = options.fetch ?? globalThis.fetch;
  const runCli = options.run ?? defaultRunner;
  let cliQueue: Promise<unknown> = Promise.resolve();
  /** Um CLI por vez: todos gravam o mesmo `.skill-lock.json` e um apagaria o registro do outro. */
  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const turn = cliQueue.then(task);
    cliQueue = turn.catch(() => {});
    return turn;
  }
  const now = options.now ?? Date.now;
  const searches = new Map<string, { at: number; skills: MarketplaceSkill[] }>();
  const installing = new Set<string>();
  let leaderboard: Leaderboard | undefined;
  let cacheLoaded = false;
  let pendingBoard: Promise<{ board?: Leaderboard; error?: unknown; fresh: boolean }> | undefined;

  const targetRoot = (target: InstallTarget) => target === "codebrain" ? options.skillsDir : path.join(options.homeDir, `.${target}`, "skills");

  async function readText(url: string, limit: number): Promise<string> {
    const response = await request(url, {
      headers: { "User-Agent": "Codebrain-Marketplace", Accept: "application/json, text/html" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
      redirect: "follow",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (new URL(response.url || url).hostname.replace(/^www\./, "") !== "skills.sh") throw new MarketplaceError("unexpectedHost");
    const text = await response.text();
    if (text.length > limit) throw new MarketplaceError("tooLarge");
    return text;
  }

  async function loadCache() {
    if (cacheLoaded) return;
    cacheLoaded = true;
    try {
      const cache = JSON.parse(await fs.readFile(options.cachePath, "utf8"));
      if (cache?.version === 2 && typeof cache.fetchedAt === "string" && Array.isArray(cache.skills)) {
        const skills = cache.skills.map(catalogItem).filter(Boolean) as MarketplaceSkill[];
        if (skills.length) leaderboard = { fetchedAt: cache.fetchedAt, skills };
      }
    } catch { /* Sem cache na primeira vez. */ }
  }

  async function saveCache(board: Leaderboard) {
    let temporary: string | undefined;
    try {
      await fs.mkdir(path.dirname(options.cachePath), { recursive: true });
      temporary = `${options.cachePath}.${process.pid}.${now()}.tmp`;
      const skills = board.skills.map(item => ({ source: item.repo, skillId: item.skillId, name: item.name, installs: item.installs, isOfficial: item.official }));
      await fs.writeFile(temporary, JSON.stringify({ version: 2, fetchedAt: board.fetchedAt, skills }), { flag: "wx" });
      await fs.rename(temporary, options.cachePath);
    } catch { /* Falha ao gravar o cache não esconde um catálogo bom. */ }
    finally { if (temporary) await fs.rm(temporary, { force: true }).catch(() => {}); }
  }

  /** Ranking com cache de 6 h em disco; na falha devolve o último guardado. */
  function getLeaderboard(force: boolean) {
    if (!pendingBoard) {
      pendingBoard = (async () => {
        await loadCache();
        if (!force && leaderboard && now() - Date.parse(leaderboard.fetchedAt) < LEADERBOARD_TTL) return { board: leaderboard, fresh: true };
        try {
          const skills = parseLeaderboard(await readText(`${SKILLS_SH}/`, MAX_PAGE_BYTES));
          if (!skills.length) throw new MarketplaceError("noCatalog");
          leaderboard = { fetchedAt: new Date(now()).toISOString(), skills };
          await saveCache(leaderboard);
          return { board: leaderboard, fresh: true };
        } catch (error) {
          return { board: leaderboard, error, fresh: false };
        }
      })().finally(() => { pendingBoard = undefined; });
    }
    return pendingBoard;
  }

  async function search(query: string): Promise<MarketplaceSkill[]> {
    const key = query.toLocaleLowerCase();
    const hit = searches.get(key);
    if (hit && now() - hit.at < SEARCH_TTL) return hit.skills;
    const json = JSON.parse(await readText(`${SKILLS_SH}/api/search?${new URLSearchParams({ q: query, limit: "100" })}`, MAX_PAGE_BYTES));
    const skills = (Array.isArray(json?.skills) ? json.skills : []).map(catalogItem).filter(Boolean) as MarketplaceSkill[];
    if (searches.size >= 50) searches.delete(searches.keys().next().value!);
    searches.set(key, { at: now(), skills });
    return skills;
  }

  async function readLock(): Promise<Record<string, { source?: string }>> {
    try {
      const lock = JSON.parse(await fs.readFile(path.join(options.homeDir, ".agents", ".skill-lock.json"), "utf8"));
      return lock && typeof lock.skills === "object" && lock.skills ? lock.skills : {};
    } catch { return {}; }
  }

  async function installedInventory(): Promise<MarketplaceSkill[]> {
    const lock = await readLock();
    const items: MarketplaceSkill[] = [];
    for (const scope of ["codebrain", "claude", "codex", "agents"]) {
      const root = scope === "codebrain" ? options.skillsDir : path.join(options.homeDir, `.${scope}`, "skills");
      const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink() || (!entry.isDirectory() && !entry.name.endsWith(".md"))) continue;
        const location = path.join(root, entry.name);
        let manifest: Record<string, any> = {};
        let marker: Record<string, any> = {};
        if (entry.isDirectory()) {
          try { manifest = JSON.parse(await fs.readFile(path.join(location, "skill.json"), "utf8")); } catch { /* formato SKILL.md */ }
          try { marker = JSON.parse(await fs.readFile(path.join(location, MARKER), "utf8")); } catch { /* sem marca */ }
        }
        const metadata = marketplaceMetadata(await fs.readFile(entry.isDirectory() ? path.join(location, "SKILL.md") : location, "utf8").catch(() => ""));
        const locked = lock[entry.name]?.source;
        const origin = typeof manifest.marketplace?.id === "string" ? manifest.marketplace.id
          : typeof marker.id === "string" ? marker.id
          : typeof locked === "string" && entry.isDirectory() ? skillIdOf(locked, entry.name) : "local";
        items.push({
          id: `local:${scope}:${entry.name}`, localId: entry.name, name: typeof manifest.name === "string" ? manifest.name : metadata.name || entry.name.replace(/\.md$/, ""),
          description: typeof manifest.description === "string" ? manifest.description : metadata.description || "",
          type: "prompt", version: typeof manifest.version === "string" ? manifest.version : "", entrypoint: "SKILL.md",
          source: `.${scope}/skills`, sourceId: origin, sourceUrl: origin.startsWith("skills.sh:") ? `${SKILLS_SH}/${origin.slice(10)}` : "",
          scope, path: location, installed: true,
          installedIn: scope === "codex" ? undefined : [scope as InstallTarget],
        });
      }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }

  async function registryIndex(args?: { query?: string; refresh?: boolean }): Promise<MarketplaceIndex> {
    const query = typeof args?.query === "string" ? args.query.trim().slice(0, 100) : "";
    const installedPromise = installedInventory();
    let skills: MarketplaceSkill[] = [];
    let source: MarketplaceSourceStatus = { ...SKILLS_SH_SOURCE, status: "online" };
    let error: string | undefined;
    if (query.length >= 2) {
      try { skills = await search(query); }
      catch (reason) { error = humanMarketplaceError(reason); source = { ...source, status: "unavailable", error }; }
    } else {
      const { board, error: reason } = await getLeaderboard(args?.refresh === true);
      skills = board?.skills ?? [];
      if (reason !== undefined) {
        const message = humanMarketplaceError(reason);
        source = { ...source, status: board ? "cached" : "unavailable", fetchedAt: board?.fetchedAt, error: message };
        if (!board) error = mainT("marketplace.error.catalogOffline", { reason: message });
      } else source = { ...source, fetchedAt: board?.fetchedAt };
    }
    const installed = await installedPromise;
    const where = new Map<string, Set<InstallTarget>>();
    for (const item of installed) {
      if (!item.sourceId.startsWith("skills.sh:")) continue;
      const set = where.get(item.sourceId) ?? new Set();
      for (const target of item.installedIn ?? []) set.add(target);
      where.set(item.sourceId, set);
    }
    const marked = skills.map(item => {
      const targets = where.get(item.id);
      return targets ? { ...item, installed: true, installedIn: [...targets] } : item;
    });
    return { ok: error === undefined, index: { skills: marked }, installed, sources: [source], ...(query.length >= 2 ? { query } : {}), ...(error ? { error } : {}) };
  }

  /** Descrição e contagem da página da skill, para o painel de detalhe. */
  async function details(id: string): Promise<{ ok: true; id: string; description: string; url: string }> {
    const { owner, repo, skill } = parseSkillId(id);
    const url = `${SKILLS_SH}/${owner}/${repo}/${encodeURIComponent(skill)}`;
    try {
      const html = await readText(url, MAX_PAGE_BYTES);
      const raw = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? "";
      const description = raw.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").slice(0, 2000);
      return { ok: true, id, description, url };
    } catch (error) { throw new MarketplaceError("detailsFailed", { reason: humanMarketplaceError(error) }); }
  }

  async function download(owner: string, repo: string, skill: string): Promise<DownloadPayload> {
    let json: any;
    try { json = JSON.parse(await readText(`${SKILLS_SH}/api/download/${owner}/${repo}/${encodeURIComponent(skill)}`, MAX_DOWNLOAD_BYTES)); }
    catch (error) { throw error instanceof MarketplaceError ? error : new MarketplaceError("downloadFailed", { reason: humanMarketplaceError(error) }); }
    const files = Array.isArray(json?.files) ? json.files : [];
    if (!files.length || files.length > MAX_FILES || !files.every((file: any) => typeof file?.path === "string" && typeof file?.contents === "string")) throw new MarketplaceError("badPackage");
    const seen = new Set<string>();
    for (const file of files) {
      safeMarketplacePath(file.path);
      const lower = file.path.toLowerCase();
      if (seen.has(lower) || lower === "skill.json" || lower === MARKER) throw new MarketplaceError("badPackage");
      seen.add(lower);
    }
    if (!seen.has("skill.md")) throw new MarketplaceError("badPackage");
    return { hash: typeof json.hash === "string" ? json.hash : "", files };
  }

  /** Grava em staging e troca de uma vez; nunca segue nem substitui link simbólico. */
  async function publish(root: string, name: string, payload: DownloadPayload, extra: Record<string, string>) {
    await fs.mkdir(root, { recursive: true });
    const real = await fs.realpath(root);
    const destination = path.join(real, name);
    const existing = await fs.lstat(destination).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (existing && !existing.isDirectory()) throw new MarketplaceError("destinationBusy", { path: destination });
    const staging = await fs.mkdtemp(path.join(real, ".marketplace-"));
    let retired: string | undefined;
    try {
      for (const file of payload.files) {
        const target = path.join(staging, ...safeMarketplacePath(file.path));
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, file.contents, { encoding: "utf8", flag: "wx" });
      }
      for (const [file, contents] of Object.entries(extra)) await fs.writeFile(path.join(staging, file), contents, { flag: "wx" });
      if (existing) { retired = `${staging}-old`; await fs.rename(destination, retired); }
      await fs.rename(staging, destination);
      if (retired) await fs.rm(retired, { recursive: true, force: true });
      return destination;
    } catch (error) {
      if (retired) await fs.rename(retired, destination).catch(() => {});
      await fs.rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  const cliEnv = (): NodeJS.ProcessEnv => ({
    ...process.env, HOME: options.homeDir, USERPROFILE: options.homeDir,
    DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1", CI: "1", npm_config_yes: "true",
  });

  /** JSON do `--json` do CLI: a última lista impressa na saída. */
  function cliJson(stdout: string): Array<{ name?: string; skill?: string; status?: string; error?: string; path?: string }> | null {
    const at = stdout.lastIndexOf("\n[");
    try { const list = JSON.parse(stdout.slice(at < 0 ? stdout.indexOf("[") : at + 1)); return Array.isArray(list) ? list : null; } catch { return null; }
  }

  type CliTarget = Exclude<InstallTarget, "codebrain">;
  const waiting = new Map<string, { skills: Set<string>; result: Promise<(skill: string) => string | null> }>();

  /** Pedidos do mesmo repositório que esperam a vez saem num comando só: o repositório é baixado uma vez. */
  async function installWithCli(owner: string, repo: string, skill: string, targets: CliTarget[]): Promise<string | null> {
    const key = `${owner}/${repo} ${targets.join(",")}`;
    let batch = waiting.get(key);
    if (!batch) {
      const skills = new Set<string>();
      batch = { skills, result: inTurn(() => { waiting.delete(key); return addWithCli(owner, repo, [...skills], targets); }) };
      waiting.set(key, batch);
    }
    batch.skills.add(skill);
    return (await batch.result)(skill);
  }

  async function addWithCli(owner: string, repo: string, skills: string[], targets: CliTarget[]): Promise<(skill: string) => string | null> {
    const result = await runCli(["-y", SKILLS_CLI, "add", `${owner}/${repo}`, "--skill", ...skills, "--global", "--agent", ...targets.map(target => CLI_AGENT[target]), "--yes", "--copy", "--json"],
      { cwd: options.homeDir, env: cliEnv(), timeoutMs: CLI_TIMEOUT });
    if (result.error?.code === "ENOENT") return () => mainT("marketplace.error.npxMissing");
    if (result.timedOut) return () => mainT("marketplace.error.cliTimeout");
    const failures = cliJson(result.stdout)?.filter(item => item.status === "failed") ?? [];
    return skill => {
      const failed = failures.find(item => { const name = item.name ?? item.skill; return !name || name === skill; });
      if (!failed && (result.code === 0 || failures.length)) return null;
      return mainT("marketplace.error.cliFailed", { reason: (failed?.error ?? result.stderr).split("\n").find(line => line.trim())?.trim().slice(0, 200) ?? `exit ${result.code}` });
    };
  }

  async function install(id: string, wanted?: unknown): Promise<InstallResult> {
    const { owner, repo, skill } = parseSkillId(id);
    const targets = Array.isArray(wanted) && wanted.length
      ? INSTALL_TARGETS.filter(target => wanted.includes(target))
      : [...INSTALL_TARGETS];
    if (!targets.length || (Array.isArray(wanted) && wanted.some(target => !INSTALL_TARGETS.includes(target)))) throw new MarketplaceError("invalidTarget");
    if (installing.has(id)) throw new MarketplaceError("busy");
    installing.add(id);
    try {
      const warnings: string[] = [];
      const done: InstallResult["targets"] = [];
      const cliTargets = targets.filter((target): target is Exclude<InstallTarget, "codebrain"> => target !== "codebrain");
      let payload: DownloadPayload | undefined;
      const getPayload = async () => (payload ??= await download(owner, repo, skill));
      if (cliTargets.length) {
        const problem = await installWithCli(owner, repo, skill, cliTargets);
        for (const target of cliTargets) {
          const location = path.join(targetRoot(target), skill);
          const present = !problem && await fs.stat(path.join(location, "SKILL.md")).then(() => true, () => false);
          if (present) { done.push({ target, path: location, via: "cli" }); continue; }
          // Sem npx ou com o CLI falhando: os mesmos arquivos pelo endpoint de download.
          const written = await publish(targetRoot(target), skill, await getPayload(), { [MARKER]: JSON.stringify({ id, hash: payload!.hash }, null, 2) });
          done.push({ target, path: written, via: "download" });
        }
        if (problem) warnings.push(mainT("marketplace.warning.usedDownload", { reason: problem }));
      }
      let manifest: Record<string, unknown> | undefined;
      if (targets.includes("codebrain")) {
        const files = await getPayload();
        const meta = marketplaceMetadata(files.files.find(file => file.path.toLowerCase() === "skill.md")!.contents);
        const localId = localIdOf(owner, repo, skill);
        manifest = {
          id: localId, name: meta.name || skill, description: meta.description || "", version: files.hash.slice(0, 12),
          type: "prompt", entrypoint: "SKILL.md", author: owner,
          marketplace: { id, source: SKILLS_SH_SOURCE.id, repo: `${owner}/${repo}`, skill, hash: files.hash },
        };
        const written = await publish(options.skillsDir, localId, files, { "skill.json": JSON.stringify(manifest, null, 2) });
        done.push({ target: "codebrain", path: written, via: "download" });
      }
      return { ok: true, id, targets: done, manifest, path: done.find(item => item.target === "codebrain")?.path ?? done[0]?.path, warnings };
    } finally {
      installing.delete(id);
    }
  }

  /** `npx skills update` para o que o CLI rastreia, e o download para o resto. */
  async function update(): Promise<UpdateResult> {
    const results: UpdateResult["results"] = [];
    const cli = await inTurn(() => runCli(["-y", SKILLS_CLI, "update", "--global", "--yes"], { cwd: options.homeDir, env: cliEnv(), timeoutMs: CLI_TIMEOUT * 2 }));
    const lockCount = Object.keys(await readLock()).length;
    if (lockCount) {
      if (cli.error?.code === "ENOENT") results.push({ id: SKILLS_CLI, target: "cli", action: "failed", error: mainT("marketplace.error.npxMissing") });
      else if (cli.timedOut) results.push({ id: SKILLS_CLI, target: "cli", action: "failed", error: mainT("marketplace.error.cliTimeout") });
      else if (cli.code !== 0) results.push({ id: SKILLS_CLI, target: "cli", action: "failed", error: mainT("marketplace.error.cliFailed", { reason: cli.stderr.split("\n").find(line => line.trim())?.trim().slice(0, 200) ?? `exit ${cli.code}` }) });
      else results.push({ id: SKILLS_CLI, target: "cli", action: /up to date/i.test(cli.stdout) ? "unchanged" : "updated" });
    }
    for (const target of INSTALL_TARGETS) {
      const root = targetRoot(target);
      for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const location = path.join(root, entry.name);
        const file = target === "codebrain" ? "skill.json" : MARKER;
        let record: any;
        try { record = JSON.parse(await fs.readFile(path.join(location, file), "utf8")); } catch { continue; }
        const origin = target === "codebrain" ? record?.marketplace : record;
        if (typeof origin?.id !== "string" || !origin.id.startsWith("skills.sh:")) continue;
        try {
          const { owner, repo, skill } = parseSkillId(origin.id);
          const payload = await download(owner, repo, skill);
          if (payload.hash && payload.hash === origin.hash) { results.push({ id: origin.id, target, action: "unchanged" }); continue; }
          if (target === "codebrain") {
            const meta = marketplaceMetadata(payload.files.find(item => item.path.toLowerCase() === "skill.md")!.contents);
            const manifest = { ...record, name: meta.name || record.name, description: meta.description || record.description, version: payload.hash.slice(0, 12), marketplace: { ...origin, hash: payload.hash } };
            await publish(root, entry.name, payload, { "skill.json": JSON.stringify(manifest, null, 2) });
          } else {
            await publish(root, entry.name, payload, { [MARKER]: JSON.stringify({ id: origin.id, hash: payload.hash }, null, 2) });
          }
          results.push({ id: origin.id, target, action: "updated" });
        } catch (error) {
          results.push({ id: origin.id, target, action: "failed", error: humanMarketplaceError(error) });
        }
      }
    }
    const failed = results.filter(item => item.action === "failed");
    return { ok: failed.length === 0, results, ...(failed.length ? { error: mainT("marketplace.error.updateFailed", { count: failed.length }) } : {}) };
  }

  return { registryIndex, installedInventory, install, update, details };
}
