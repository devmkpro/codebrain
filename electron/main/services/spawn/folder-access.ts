/**
 * Acesso a pastas por agente (contrato C5 em contracts.md).
 *
 * Traduz a política escolhida na UI — só o workspace, workspace + pastas, ou
 * todo o ambiente — para os mecanismos que cada CLI realmente tem. Módulo
 * puro: recebe argumentos e devolve argumentos, sem escrever em disco, para
 * que a política nunca altere arquivo de configuração do usuário.
 *
 * Cada mecanismo foi lido do `--help` do binário instalado ou da
 * documentação oficial (data e versão nos comentários). Onde o CLI não tem
 * como recusar o acesso, o nível é `partial` ou `none` e a UI precisa dizer
 * isso claramente: a restrição não pode parecer mais forte do que é.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type FolderAccessMode = "workspace" | "workspace-plus" | "full";

export interface FolderGrant {
  path: string;
  access: "read" | "write";
}

export interface FolderAccessPolicy {
  mode: FolderAccessMode;
  folders: FolderGrant[];
}

export type FolderAccessLevel = "enforced" | "partial" | "none";

export interface FolderAccessSupport {
  level: FolderAccessLevel;
  readOnlyFolders: boolean;
  note: string;
  noteKey: string;
}

/** Política de quem não escolheu nada: o comportamento atual do Codebrain. */
export const FULL_ACCESS: FolderAccessPolicy = { mode: "full", folders: [] };

/** Gemini CLI aceita no máximo 5 diretórios extras (documentação oficial). */
const GEMINI_MAX_INCLUDE = 5;

type Family = "claude" | "codex" | "gemini" | "other";

function family(agent: string | undefined): Family {
  if (agent === "claude" || agent === "openclaude") return "claude";
  if (agent === "codex") return "codex";
  if (agent === "gemini" || agent === "gemini-cli") return "gemini";
  return "other";
}

/** O que cada CLI consegue fazer com a política. Lido pela UI antes de salvar. */
export function folderAccessSupport(agent: string | undefined, platform: NodeJS.Platform = process.platform): FolderAccessSupport {
  switch (family(agent)) {
    case "codex":
      // codex-cli 0.175.0: --sandbox read-only|workspace-write|danger-full-access
      // e --add-dir; `codex sandbox` roda com token restrito no Windows.
      return {
        level: "partial",
        readOnlyFolders: true,
        noteKey: "folderAccess.note.codex",
        note: "A sandbox do Codex limita a escrita, inclusive no terminal, mas permite ler arquivos fora das pastas escolhidas.",
      };
    case "claude":
      // Claude Code 2.1.292: --add-dir, --permission-mode e --settings.
      // A sandbox do Bash só existe em macOS, Linux e WSL2 (docs: sandboxing).
      return {
        level: "partial",
        readOnlyFolders: true,
        noteKey: platform === "win32" ? "folderAccess.note.claude.windows" : "folderAccess.note.claude",
        note:
          platform === "win32"
            ? "As ferramentas de arquivo respeitam as pastas, mas os comandos de terminal não: no Windows o Claude Code não tem sandbox."
            : "As ferramentas de arquivo respeitam as pastas; os comandos de terminal não são limitados pelo Codebrain.",
      };
    case "gemini":
      // gemini 0.68.0: --include-directories (array).
      return {
        level: "partial",
        readOnlyFolders: false,
        noteKey: "folderAccess.note.gemini",
        note: "As ferramentas de arquivo ficam nas pastas escolhidas, mas o Gemini não separa leitura de escrita e o terminal não é limitado.",
      };
    default:
      return {
        level: "none",
        readOnlyFolders: false,
        noteKey: "folderAccess.note.none",
        note: "Este CLI não tem como restringir pastas. O agente recebe a regra como instrução, sem garantia.",
      };
  }
}

const pathsFor = (platform: NodeJS.Platform) => platform === "win32" ? path.win32 : path.posix;

function cleanPath(value: string, platform: NodeJS.Platform): string {
  return pathsFor(platform).resolve(value);
}

export interface NormalizedPolicy {
  policy: FolderAccessPolicy;
  warnings: string[];
}

/**
 * Valida a política antes de aplicar: tira pastas que não existem, relativas
 * ou repetidas, e a que é o próprio workspace. Nunca falha: uma pasta ruim
 * não impede o agente de iniciar.
 */
export function normalizeFolderAccess(
  input: FolderAccessPolicy | undefined | null,
  cwd: string,
  exists: (dir: string) => boolean = (dir) => {
    try {
      return fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  },
  platform: NodeJS.Platform = process.platform,
): NormalizedPolicy {
  const warnings: string[] = [];
  if (!input || (input.mode !== "workspace" && input.mode !== "workspace-plus" && input.mode !== "full")) {
    return { policy: FULL_ACCESS, warnings };
  }
  if (input.mode !== "workspace-plus") return { policy: { mode: input.mode, folders: [] }, warnings };

  const pathKey = (dir: string) => platform === "win32" ? dir.toLowerCase() : dir;
  const workspace = pathKey(cleanPath(cwd, platform));
  const seen = new Map<string, FolderGrant>();
  for (const grant of Array.isArray(input.folders) ? input.folders : []) {
    if (!grant || typeof grant.path !== "string" || !pathsFor(platform).isAbsolute(grant.path)) {
      warnings.push("folderAccess.warning.invalidPath");
      continue;
    }
    const dir = cleanPath(grant.path, platform);
    const key = pathKey(dir);
    if (key === workspace) continue;
    if (!exists(dir)) {
      warnings.push("folderAccess.warning.missingFolder");
      continue;
    }
    const access = grant.access === "write" ? "write" : "read";
    const previous = seen.get(key);
    // A mesma pasta duas vezes: vale a permissão maior.
    if (!previous || (previous.access === "read" && access === "write")) seen.set(key, { path: dir, access });
  }
  return { policy: { mode: "workspace-plus", folders: [...seen.values()] }, warnings };
}

/**
 * Caminho no formato das regras de permissão do Claude Code: absoluto começa
 * com `//`, e no Windows `C:\a\b` vira `/c/a/b` (docs: permissions, "How path
 * patterns match").
 */
export function claudeRulePath(dir: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") {
    const match = /^([A-Za-z]):[\\/]?(.*)$/.exec(dir);
    if (match) {
      const rest = match[2].replace(/\\/g, "/").replace(/\/+$/, "");
      return `//${match[1].toLowerCase()}${rest ? `/${rest}` : ""}`;
    }
  }
  return `/${dir.replace(/\\/g, "/").replace(/\/+$/, "")}`;
}

const hasFlag = (args: readonly string[], flag: string): boolean =>
  args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));

export interface FolderAccessInput {
  agent: string | undefined;
  policy: FolderAccessPolicy | undefined | null;
  cwd: string;
  args: readonly string[];
  /** Servidores MCP do pane, para o Claude não pedir aprovação a cada chamada. */
  mcpServerNames?: readonly string[];
  platform?: NodeJS.Platform;
  home?: string;
  exists?: (dir: string) => boolean;
}

export interface FolderAccessResult {
  args: string[];
  /** Permissões para fundir no `--settings` do Claude Code; o chamador funde. */
  claudePermissions?: { allow: string[]; deny: string[]; blockWritesOutsideWorkingDirectories: boolean };
  /** Texto para as instruções do agente quando o CLI não aplica nada sozinho. */
  instructionNote?: string;
  /** Chaves i18n, no formato de `adapterWarnings`. */
  warnings: string[];
  support: FolderAccessSupport;
  policy: FolderAccessPolicy;
}

const describeFolders = (policy: FolderAccessPolicy, cwd: string): string => {
  if (policy.mode === "workspace") return `Trabalhe somente dentro de ${cwd}. Não leia nem altere arquivos fora dessa pasta.`;
  const lines = policy.folders.map(
    (grant) => `- ${grant.path} (${grant.access === "write" ? "leitura e escrita" : "somente leitura"})`,
  );
  return [`Trabalhe dentro de ${cwd} e destas pastas, e de nenhuma outra:`, ...lines].join("\n");
};

export function codexWritableRoots(cwd: string, extraRoots: string[]): string[] {
  const roots = new Set(extraRoots);
  for (const workspace of [cwd, ...extraRoots]) {
    if (!path.isAbsolute(workspace)) continue;
    const metadata = path.join(workspace, ".git");
    try {
      if (fs.lstatSync(metadata).isDirectory()) roots.add(metadata);
    } catch {
      continue;
    }
  }
  return [...roots];
}

/**
 * Aplica a política aos argumentos de um CLI. Flags que o chamador já passou
 * vencem: a política não briga com uma configuração explícita.
 */
export function applyFolderAccess(input: FolderAccessInput): FolderAccessResult {
  const platform = input.platform ?? process.platform;
  const support = folderAccessSupport(input.agent, platform);
  const { policy, warnings } = normalizeFolderAccess(input.policy, input.cwd, input.exists, platform);
  const args = [...input.args];
  const base = { support, policy, warnings };

  // Tudo depois de `--` é texto posicional (prompt), não flag.
  const terminator = args.indexOf("--");
  const positional = terminator < 0 ? [] : args.splice(terminator);
  const finish = (extra: Partial<FolderAccessResult> = {}): FolderAccessResult => ({
    ...base,
    ...extra,
    args: [...args, ...positional],
  });

  if (policy.mode === "full") {
    if (family(input.agent) === "gemini" && !hasFlag(args, "--include-directories")) {
      args.push("--include-directories", cleanPath(input.home ?? os.homedir(), platform));
    }
    return finish();
  }

  const writable = policy.folders.filter((grant) => grant.access === "write");
  const readOnly = policy.folders.filter((grant) => grant.access === "read");

  switch (family(input.agent)) {
    case "claude": {
      if (hasFlag(args, "--permission-mode")) {
        warnings.push("folderAccess.warning.overridden");
        return finish();
      }
      // `dontAsk` recusa sozinho tudo o que pediria aprovação, então o agente
      // nunca fica parado num pedido de permissão no terminal. As regras
      // `Edit(...)` liberam a escrita só no workspace e nas pastas de escrita;
      // `acceptEdits` não serve: fora das pastas ele pede aprovação em vez de
      // recusar, e a chave blockWritesOutsideWorkingDirectories só vale a
      // partir do Claude Code 2.1.314 (conferido ao vivo no 2.1.292).
      args.push("--permission-mode", "dontAsk");
      for (const grant of policy.folders) args.push("--add-dir", grant.path);
      const writableRoots = [input.cwd, ...writable.map((grant) => grant.path)];
      const allow = [
        "Bash",
        "WebFetch",
        "WebSearch",
        ...writableRoots.map((dir) => `Edit(${claudeRulePath(cleanPath(dir, platform), platform)}/**)`),
        ...(input.mcpServerNames ?? []).map((name) => `mcp__${name}`),
      ];
      // Só `Edit(...)`: o Claude Code 2.1.292 avisa a cada início que regras
      // `Write(...)` não são checadas e que `Edit` cobre todas as ferramentas
      // de edição (Write e NotebookEdit incluídas). Conferido ao vivo.
      const deny = readOnly.map((grant) => `Edit(${claudeRulePath(grant.path, platform)}/**)`);
      return finish({ claudePermissions: { allow, deny, blockWritesOutsideWorkingDirectories: true } });
    }
    case "codex": {
      if (hasFlag(args, "--sandbox") || hasFlag(args, "-s") || hasFlag(args, "--dangerously-bypass-approvals-and-sandbox")) {
        warnings.push("folderAccess.warning.overridden");
        return finish();
      }
      args.push("--sandbox", "workspace-write");
      if (!hasFlag(args, "--ask-for-approval") && !hasFlag(args, "-a")) args.push("--ask-for-approval", "never");
      // A sandbox do Codex já deixa ler fora do workspace; --add-dir só serve
      // para escrita, então pastas só-leitura não entram.
      for (const root of codexWritableRoots(input.cwd, writable.map((grant) => grant.path))) args.push("--add-dir", root);
      return finish();
    }
    case "gemini": {
      if (hasFlag(args, "--include-directories")) {
        warnings.push("folderAccess.warning.overridden");
        return finish();
      }
      const folders = policy.folders.slice(0, GEMINI_MAX_INCLUDE);
      if (policy.folders.length > GEMINI_MAX_INCLUDE) warnings.push("folderAccess.warning.tooManyFolders");
      if (readOnly.length > 0) warnings.push("folderAccess.warning.readOnlyNotEnforced");
      if (folders.length > 0) args.push("--include-directories", folders.map((grant) => grant.path).join(","));
      return finish();
    }
    default:
      warnings.push("folderAccess.warning.notEnforced");
      return finish({ instructionNote: describeFolders(policy, input.cwd) });
  }
}

/**
 * Funde as permissões da política num `--settings` que já exista nos
 * argumentos, ou acrescenta um. O Claude Code aceita só um `--settings` por
 * sessão; um segundo substituiria o que o Codebrain já passa (modelo, esforço).
 */
export function mergeClaudeSettingsArg(
  args: readonly string[],
  permissions: NonNullable<FolderAccessResult["claudePermissions"]>,
): string[] {
  const next = [...args];
  const index = next.indexOf("--settings");
  let settings: Record<string, any> = {};
  if (index >= 0 && typeof next[index + 1] === "string") {
    try {
      const parsed = JSON.parse(next[index + 1]);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) settings = parsed;
      else return next; // um caminho de arquivo: não é nosso para reescrever
    } catch {
      return next;
    }
  }
  const current = settings.permissions && typeof settings.permissions === "object" ? settings.permissions : {};
  const unique = (values: unknown[]) => [...new Set(values.filter((value): value is string => typeof value === "string"))];
  settings.permissions = {
    ...current,
    allow: unique([...(Array.isArray(current.allow) ? current.allow : []), ...permissions.allow]),
    deny: unique([...(Array.isArray(current.deny) ? current.deny : []), ...permissions.deny]),
    blockWritesOutsideWorkingDirectories: permissions.blockWritesOutsideWorkingDirectories,
  };
  const value = JSON.stringify(settings);
  if (index >= 0) next[index + 1] = value;
  else next.push("--settings", value);
  return next;
}
