import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { AccessDetection, AccessState, AccessTestResult, AccessTool, DetectedAccess } from "../../../src/types/access";

/* Contrato C6: o que já existe de acesso neste computador, só leitura.

   Regras de segurança:
   - nunca abre chave privada: fingerprint só pelo .pub irmão;
   - de ~/.aws/credentials só lê os cabeçalhos [perfil]; nenhum valor sai daqui;
   - comandos com argumentos fixos, sem shell, com timeout e saída truncada;
   - nada é gravado e nada é logado. */

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type Runner = (command: string, args: string[], timeoutMs?: number) => Promise<RunResult>;

export interface DetectOptions {
  home?: string;
  platform?: NodeJS.Platform;
  run?: Runner;
  readFile?: (file: string) => string | null;
  listDir?: (dir: string) => string[];
  exists?: (file: string) => boolean;
}

const MAX_OUTPUT = 64 * 1024;
const TIMEOUT = 8_000;

export const defaultRunner: Runner = (command, args, timeoutMs = TIMEOUT) =>
  new Promise((resolve) => {
    const isCmd = process.platform === "win32" && /\.cmd$/i.test(command);
    const file = isCmd ? "cmd.exe" : command;
    const argv = isCmd ? ["/d", "/c", command, ...args] : args;
    execFile(
      file,
      argv,
      { timeout: timeoutMs, maxBuffer: MAX_OUTPUT, windowsHide: true, env: { ...process.env, NO_COLOR: "1", CLOUDSDK_CORE_DISABLE_PROMPTS: "1", AWS_PAGER: "", GH_PROMPT_DISABLED: "1" } },
      (error, stdout, stderr) => {
        const code = error ? (typeof (error as any).code === "number" ? (error as any).code : 127) : 0;
        resolve({ code, stdout: String(stdout ?? "").slice(0, MAX_OUTPUT), stderr: String(stderr ?? "").slice(0, MAX_OUTPUT) });
      },
    );
  });

function fsDefaults(options: DetectOptions) {
  return {
    home: options.home ?? os.homedir(),
    platform: options.platform ?? process.platform,
    run: options.run ?? defaultRunner,
    readFile:
      options.readFile ??
      ((file: string) => {
        try {
          return fs.readFileSync(file, "utf8");
        } catch {
          return null;
        }
      }),
    listDir:
      options.listDir ??
      ((dir: string) => {
        try {
          return fs.readdirSync(dir);
        } catch {
          return [];
        }
      }),
    exists: options.exists ?? ((file: string) => fs.existsSync(file)),
  };
}

type Env = ReturnType<typeof fsDefaults>;

/* ── SSH ─────────────────────────────────────────────────────────────── */

export interface SshHostEntry {
  alias: string;
  hostname?: string;
  user?: string;
  port?: string;
  proxyJump?: string;
  identityFile?: string;
}

/** Hosts nomeados do ssh_config. Curingas (*, ?, !) ficam de fora. */
export function parseSshConfig(text: string): SshHostEntry[] {
  const hosts: SshHostEntry[] = [];
  let current: SshHostEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const match = /^(\S+)\s*=?\s*(.+)$/.exec(line);
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim().replace(/^"|"$/g, "");
    if (key === "host") {
      current = value
        .split(/\s+/)
        .filter((alias) => alias && !/[*?!]/.test(alias))
        .map((alias) => ({ alias }));
      hosts.push(...current);
      continue;
    }
    if (key === "match") {
      current = [];
      continue;
    }
    for (const host of current) {
      if (key === "hostname") host.hostname ??= value;
      else if (key === "user") host.user ??= value;
      else if (key === "port") host.port ??= value;
      else if (key === "proxyjump") host.proxyJump ??= value;
      else if (key === "identityfile") host.identityFile ??= path.basename(value.replace(/^~[\\/]/, ""));
    }
  }
  const seen = new Set<string>();
  return hosts.filter((host) => (seen.has(host.alias) ? false : (seen.add(host.alias), true)));
}

/** Hosts em texto claro do known_hosts (os com hash |1| não são legíveis). */
export function knownHostNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("|")) continue;
    const field = line.startsWith("@") ? line.split(/\s+/)[1] : line.split(/\s+/)[0];
    for (const name of (field ?? "").split(",")) {
      const bracket = /^\[([^\]]+)\]:(\d+)$/.exec(name);
      names.add((bracket ? `${bracket[1]}:${bracket[2]}` : name).toLowerCase());
    }
  }
  return names;
}

function isKnown(known: Set<string>, host: SshHostEntry): boolean {
  const name = (host.hostname ?? host.alias).toLowerCase();
  return known.has(name) || (host.port && host.port !== "22" ? known.has(`${name}:${host.port}`) : false);
}

function sshDetail(host: SshHostEntry): string {
  const target = `${host.user ? `${host.user}@` : ""}${host.hostname ?? host.alias}${host.port && host.port !== "22" ? `:${host.port}` : ""}`;
  return host.proxyJump ? `${target} · via ${host.proxyJump}` : target;
}

async function detectSsh(env: Env, tools: Record<string, AccessTool>): Promise<DetectedAccess[]> {
  const dir = path.join(env.home, ".ssh");
  const items: DetectedAccess[] = [];
  const config = env.readFile(path.join(dir, "config"));
  const known = knownHostNames(env.readFile(path.join(dir, "known_hosts")) ?? "");
  for (const host of config ? parseSshConfig(config) : []) {
    const knownHost = isKnown(known, host);
    items.push({
      id: `ssh-host:${host.alias}`,
      kind: "ssh-host",
      name: host.alias,
      detail: sshDetail(host),
      state: "unknown",
      source: "~/.ssh/config",
      command: `ssh ${host.alias}`,
      knownHost,
    });
  }
  const files = env.listDir(dir);
  const pubs = files.filter((file) => file.endsWith(".pub") && files.includes(file.slice(0, -4)));
  for (const pub of pubs) {
    const name = pub.slice(0, -4);
    let detail: string | undefined;
    if (tools["ssh-keygen"]?.found) {
      const result = await env.run("ssh-keygen", ["-l", "-f", path.join(dir, pub)]);
      // "256 SHA256:abc comentario (ED25519)"
      const match = /^(\d+)\s+(\S+)\s+.*\((\w+)\)\s*$/.exec(result.stdout.trim());
      if (result.code === 0 && match) detail = `${match[3]!.toLowerCase()} · ${match[2]}`;
    }
    items.push({ id: `ssh-key:${name}`, kind: "ssh-key", name, detail, state: "ready", source: "~/.ssh" });
  }
  return items;
}

/* ── AWS ─────────────────────────────────────────────────────────────── */

/** Nomes de perfil e se é SSO. Só os cabeçalhos e o nome das chaves são olhados. */
export function awsProfiles(configText: string | null, credentialsText: string | null): { name: string; sso: boolean }[] {
  const profiles = new Map<string, boolean>();
  const scan = (text: string | null, isConfig: boolean) => {
    let current: string | null = null;
    for (const raw of (text ?? "").split(/\r?\n/)) {
      const line = raw.trim();
      const header = /^\[(.+)\]$/.exec(line);
      if (header) {
        const label = header[1]!.trim();
        if (isConfig && label.startsWith("sso-session")) {
          current = null;
          continue;
        }
        current = isConfig ? label.replace(/^profile\s+/, "") : label;
        if (!profiles.has(current)) profiles.set(current, false);
        continue;
      }
      if (current && isConfig && /^sso_(start_url|session)\s*=/.test(line)) profiles.set(current, true);
    }
  };
  scan(configText, true);
  scan(credentialsText, false);
  return [...profiles.entries()].map(([name, sso]) => ({ name, sso }));
}

/* ── Ferramentas ─────────────────────────────────────────────────────── */

const WINDOWS_PATHS: Record<string, string[]> = {
  gcloud: ["%LOCALAPPDATA%\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd", "%ProgramFiles(x86)%\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd"],
};

const WINDOWS_GH_PATHS = [
  "%ProgramW6432%\\GitHub CLI\\gh.exe",
  "%ProgramFiles%\\GitHub CLI\\gh.exe",
  "%ProgramFiles(x86)%\\GitHub CLI\\gh.exe",
];

function locateWindowsInstall(env: Env, candidates: string[]): string | null {
  for (const candidate of candidates) {
    const file = candidate.replace(/%([^%]+)%/g, (placeholder, key: string) => process.env[key] || placeholder);
    if (path.win32.isAbsolute(file) && env.exists(file)) return file;
  }
  return null;
}

async function locate(env: Env, name: string): Promise<string | null> {
  if (env.platform === "win32") {
    const installed = locateWindowsInstall(env, WINDOWS_PATHS[name] ?? []);
    if (installed) return installed;
    const where = await env.run("where.exe", [name], 4_000);
    const first = where.code === 0 ? where.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) : undefined;
    if (!first) return name === "gh" ? locateWindowsInstall(env, WINDOWS_GH_PATHS) : null;
    // Prefere .cmd/.exe ao .ps1 que o where também devolve.
    const all = where.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return all.find((file) => /\.(exe|cmd)$/i.test(file)) ?? first;
  }
  const which = await env.run("which", [name], 4_000);
  return which.code === 0 ? which.stdout.trim().split(/\n/)[0] || null : null;
}

const TOOLS = ["ssh", "ssh-keygen", "gcloud", "aws", "glab", "gh", "kubectl", "docker", "az"] as const;

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function detectGcloud(env: Env, bin: string): Promise<DetectedAccess[]> {
  const [auth, configs] = await Promise.all([
    env.run(bin, ["auth", "list", "--format=json"]),
    env.run(bin, ["config", "configurations", "list", "--format=json"]),
  ]);
  const accounts = parseJson<{ account: string; status?: string }[]>(auth.stdout) ?? [];
  const configurations = parseJson<{ name: string; is_active?: boolean; properties?: { core?: { account?: string; project?: string } } }[]>(configs.stdout) ?? [];
  const projectOf = (account: string) => configurations.find((config) => config.properties?.core?.account === account)?.properties?.core?.project;
  if (accounts.length === 0) {
    return [{ id: "gcloud:", kind: "gcloud", name: "Google Cloud", state: "signed-out", source: "gcloud", command: "gcloud auth login" }];
  }
  return accounts.map((entry) => ({
    id: `gcloud:${entry.account}`,
    kind: "gcloud" as const,
    name: entry.account,
    detail: projectOf(entry.account) || undefined,
    meta: { active: entry.status === "ACTIVE", ...(projectOf(entry.account) ? { project: projectOf(entry.account)! } : {}) },
    state: "ready" as AccessState,
    source: "gcloud",
    command: `gcloud config set account ${entry.account}`,
  }));
}

function detectAws(env: Env): DetectedAccess[] {
  const dir = path.join(env.home, ".aws");
  const profiles = awsProfiles(env.readFile(path.join(dir, "config")), env.readFile(path.join(dir, "credentials")));
  return profiles.map(({ name, sso }) => ({
    id: `aws:${name}`,
    kind: "aws" as const,
    name,
    detail: sso ? "SSO" : undefined,
    state: "unknown" as AccessState,
    source: "~/.aws",
    command: sso ? `aws sso login --profile ${name}` : `aws sts get-caller-identity --profile ${name}`,
  }));
}

async function detectAuthStatus(env: Env, kind: "glab" | "gh", bin: string): Promise<DetectedAccess[]> {
  const result = await env.run(bin, ["auth", "status"], 20_000);
  const text = `${result.stdout}\n${result.stderr}`;
  const hosts = [...new Set([...text.matchAll(/^\s*([a-z0-9.-]+\.[a-z]{2,})\s*$/gim)].map((match) => match[1]!.toLowerCase()))];
  const account = /Logged in to \S+ (?:as|account)\s+(\S+)/i.exec(text)?.[1];
  // O texto vale mais que o código de saída: com vários hosts, um inválido faz o CLI sair com erro.
  const loggedIn = /Logged in to/i.test(text);
  const state: AccessState = loggedIn || result.code === 0 ? "ready" : /expired|invalid/i.test(text) ? "expired" : result.code === 127 ? "unknown" : "signed-out";
  const host = /Logged in to (\S+)/i.exec(text)?.[1]?.toLowerCase() ?? hosts[0] ?? (kind === "gh" ? "github.com" : "gitlab.com");
  return [
    {
      id: `${kind}:${host}`,
      kind,
      name: kind === "gh" ? "GitHub" : "GitLab",
      detail: [host, account].filter(Boolean).join(" · "),
      state,
      source: kind,
      command: state === "ready" ? `${kind} auth status` : `${kind} auth login`,
    },
  ];
}

async function detectKube(env: Env, bin: string): Promise<DetectedAccess[]> {
  const result = await env.run(bin, ["config", "get-contexts", "-o", "name"]);
  if (result.code !== 0) return [];
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((name) => ({ id: `kubectl:${name}`, kind: "kubectl" as const, name, state: "unknown" as AccessState, source: "kubectl", command: `kubectl config use-context ${name}` }));
}

async function detectDocker(env: Env, bin: string): Promise<DetectedAccess[]> {
  const result = await env.run(bin, ["context", "ls", "--format", "{{.Name}}\t{{.Current}}\t{{.DockerEndpoint}}"]);
  if (result.code !== 0) return [];
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [name = "", current, endpoint] = line.split("\t");
      return {
        id: `docker:${name}`,
        kind: "docker" as const,
        name,
        detail: endpoint || undefined,
        meta: { context: name, current: current === "true", ...(endpoint ? { endpoint } : {}), desktop: /docker_engine|docker_cli|desktop-linux|dockerDesktop/i.test(endpoint ?? "") || name === "desktop-linux" },
        state: "unknown" as AccessState,
        source: "docker",
        command: `docker context use ${name}`,
      };
    });
}

/* ── Detecção ────────────────────────────────────────────────────────── */

const INSTALL: Record<string, string> = {
  gh: "winget install GitHub.cli",
  glab: "winget install GLab.GLab",
  gcloud: "winget install Google.CloudSDK",
  aws: "winget install Amazon.AWSCLI",
};

let cache: { at: number; detection: AccessDetection } | null = null;
const resolved = new Map<string, string>();

export async function detectAccess(options: DetectOptions & { fresh?: boolean } = {}): Promise<AccessDetection> {
  if (!options.fresh && cache && Date.now() - cache.at < 60_000 && !options.run) return cache.detection;
  const env = fsDefaults(options);
  const tools: Record<string, AccessTool> = {};
  const bins = new Map<string, string>();
  await Promise.all(
    TOOLS.map(async (name) => {
      const bin = await locate(env, name);
      tools[name] = { found: Boolean(bin) };
      if (bin) {
        bins.set(name, bin);
        resolved.set(name, bin);
      }
    }),
  );
  const tasks: Promise<DetectedAccess[]>[] = [
    detectSsh(env, tools),
    Promise.resolve(tools.aws?.found || env.exists(path.join(env.home, ".aws")) ? detectAws(env) : []),
    bins.has("gcloud") ? detectGcloud(env, bins.get("gcloud")!) : Promise.resolve([]),
    bins.has("glab") ? detectAuthStatus(env, "glab", bins.get("glab")!) : Promise.resolve([]),
    bins.has("gh") ? detectAuthStatus(env, "gh", bins.get("gh")!) : Promise.resolve([]),
    bins.has("kubectl") ? detectKube(env, bins.get("kubectl")!) : Promise.resolve([]),
    bins.has("docker") ? detectDocker(env, bins.get("docker")!) : Promise.resolve([]),
  ];
  const settled = await Promise.allSettled(tasks);
  const items = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  // Ferramentas que o usuário costuma querer e não tem: um item com o comando de instalação.
  for (const [tool, command] of Object.entries(INSTALL)) {
    if (tools[tool]?.found) continue;
    const kind = tool as DetectedAccess["kind"];
    if (items.some((item) => item.kind === kind)) continue;
    items.push({ id: `${tool}:missing`, kind, name: tool === "gh" ? "GitHub CLI" : tool === "glab" ? "GitLab CLI" : tool === "gcloud" ? "Google Cloud CLI" : "AWS CLI", state: "missing", source: tool, install: env.platform === "win32" ? command : undefined });
  }
  const detection = { at: Date.now(), items, tools };
  if (!options.run) cache = { at: detection.at, detection };
  return detection;
}

/* ── Teste sob pedido ────────────────────────────────────────────────── */

const SAFE_NAME = /^[A-Za-z0-9._@:+\-]{1,200}$/;

/** Motivo curto e legível de uma falha de SSH, sem eco da saída crua. */
export function reasonOf(stderr: string): string {
  if (stderr === "denied" || /Permission denied/i.test(stderr)) return "chave ou senha recusada";
  if (/Connection timed out|timed out/i.test(stderr)) return "sem resposta (tempo esgotado)";
  if (/Connection refused/i.test(stderr)) return "conexão recusada";
  if (/Could not resolve hostname|Name or service not known|No such host/i.test(stderr)) return "endereço não encontrado";
  if (/Network is unreachable|No route to host/i.test(stderr)) return "rede inalcançável";
  return "não conectou";
}

export interface VaultHostTarget {
  hostname: string;
  username: string;
  port: number;
  useSshConfig?: boolean;
}

export async function testAccess(id: string, options: DetectOptions & { connect?: boolean; vaultHost?: VaultHostTarget } = {}): Promise<AccessTestResult> {
  const env = fsDefaults(options);
  const [kind, ...rest] = id.split(":");
  const name = rest.join(":");
  if (!kind || !name || !SAFE_NAME.test(name)) return { ok: false, error: "Acesso inválido." };
  const bin = (tool: string) => resolved.get(tool) ?? tool;

  if (kind === "vault") {
    const host = options.vaultHost;
    if (!host) return { ok: false, error: "Esse host não está no cofre." };
    const safeHost = /^[A-Za-z0-9._:-]{1,253}$/.test(host.hostname) && /^[A-Za-z0-9._-]{1,64}$/.test(host.username) && Number.isInteger(host.port) && host.port > 0 && host.port < 65536;
    if (!safeHost) return { ok: false, error: "Acesso inválido." };
    const summary = `${host.username}@${host.hostname}${host.port !== 22 ? `:${host.port}` : ""}`;
    // Mesmo teste do ssh-host: sem senha, sem aceitar chave nova, sem comando além de `true`.
    const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes", "-p", String(host.port), "-l", host.username];
    if (!host.useSshConfig) args.push("-F", "none");
    const probe = await env.run(bin("ssh"), [...args, host.hostname, "true"], 12_000);
    const err = probe.stderr;
    if (probe.code === 0) return { ok: true, state: "ready", summary, hostKey: "known" };
    if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(err)) return { ok: false, state: "unknown", summary, hostKey: "changed" };
    if (/Host key verification failed|No .* host key is known/i.test(err)) return { ok: false, state: "unknown", summary, hostKey: "unknown" };
    if (/Permission denied/i.test(err)) return { ok: false, state: "unknown", summary: `${summary} · ${reasonOf("denied")}` };
    return { ok: false, state: "unknown", summary: `${summary} · ${reasonOf(err)}` };
  }
  if (kind === "ssh-host") {
    const config = parseSshConfig(env.readFile(path.join(env.home, ".ssh", "config")) ?? "");
    if (!config.some((host) => host.alias === name)) return { ok: false, error: "Esse host não está no ~/.ssh/config." };
    const resolvedConfig = await env.run(bin("ssh"), ["-G", name], 6_000);
    const field = (key: string) => new RegExp(`^${key}\\s+(.+)$`, "mi").exec(resolvedConfig.stdout)?.[1]?.trim();
    const target = `${field("user") ?? ""}@${field("hostname") ?? name}:${field("port") ?? "22"}`;
    if (!options.connect) return { ok: resolvedConfig.code === 0, state: "unknown", summary: target };
    const probe = await env.run(bin("ssh"), ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes", name, "true"], 12_000);
    const err = probe.stderr;
    if (probe.code === 0) return { ok: true, state: "ready", summary: target, hostKey: "known" };
    if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(err)) return { ok: false, state: "unknown", summary: target, hostKey: "changed" };
    if (/Host key verification failed|No .* host key is known/i.test(err)) return { ok: false, state: "unknown", summary: target, hostKey: "unknown" };
    if (/Permission denied/i.test(err)) return { ok: false, state: "unknown", summary: `${target} · ${reasonOf("denied")}` };
    return { ok: false, state: "unknown", summary: `${target} · ${reasonOf(err)}` };
  }
  if (kind === "aws") {
    const result = await env.run(bin("aws"), ["sts", "get-caller-identity", "--profile", name, "--output", "json"], 15_000);
    const identity = parseJson<{ Account?: string; Arn?: string }>(result.stdout);
    if (result.code === 0 && identity?.Account) {
      const role = identity.Arn?.split("/").slice(-2, -1)[0] ?? identity.Arn?.split(":").pop();
      return { ok: true, state: "ready", summary: [identity.Account, role].filter(Boolean).join(" · ") };
    }
    const expired = /expired|Token has expired|sso/i.test(result.stderr);
    return { ok: false, state: expired ? "expired" : "signed-out", summary: expired ? "Sessão expirada" : "Sem credencial válida" };
  }
  if (kind === "glab" || kind === "gh") {
    const [item] = await detectAuthStatus(env, kind, bin(kind));
    return { ok: item!.state === "ready", state: item!.state, summary: item!.detail };
  }
  if (kind === "gcloud") {
    const items = await detectGcloud(env, bin("gcloud"));
    const item = items.find((entry) => entry.id === id) ?? items[0];
    return { ok: item?.state === "ready", state: item?.state ?? "unknown", summary: item?.detail };
  }
  return { ok: false, error: "Esse acesso não tem teste." };
}

/** Só para testes. */
export function __resetAccessCache(): void {
  cache = null;
  resolved.clear();
}
