/**
 * Abertura de um pane com transporte estruturado (C1.6). O pane-spawn chama
 * isto no lugar de ptyManager.spawn; null = CLI sem protocolo ou falha ao
 * abrir, e o pane-spawn segue no PTY como antes.
 *
 * Claude Code e OpenClaude: stream-json (este módulo, Backend Worker 2).
 * Codex (`codex app-server`) e ACP (Gemini, Kiro, Copilot...): Backend 3, em
 * transports/index.ts.
 */
import { spawn as spawnChild, execFile } from "node:child_process";
import log from "electron-log/main.js";
import type { FolderAccessPolicy } from "../spawn/folder-access";
import type { ExternalMcpServers } from "../external-mcp";
import { importedTransportServers } from "../local-import-mcp";
import { authenticatedServers } from "../mcp-oauth";
import { sharedCodexServers } from "../shared-mcp-codex";
import type { SpawnConfig } from "../../pty-manager";
import { childStreams } from "./transports/shared/json-rpc";
import { shutdownChild, type ProcessSpawner } from "./transports/shared/process";
import type { ChatTransport, TransportMcpServer, TransportStartOptions } from "./transports/types";
import { createStructuredTransport, structuredSupport, transportKindFor } from "./transports";
import { ClaudeStreamTransport, claudeProtocolArgs, withoutSessionArgs } from "./transports/claude-stream/claude-transport";
import { StructuredPane, type StructuredHandle, type StructuredPaneIo } from "./structured-pane";
import { probeCliLogin } from "./cli-login";

export { withoutSessionArgs };

export type ResolveCommand = (agent: string, args: string[]) => { binary: string; args: string[]; unavailable: boolean };

export interface StructuredSpawnInput {
  config: SpawnConfig & { paneId: string };
  agent: string;
  cwd: string;
  env: Record<string, string>;
  /** Argumentos já montados pelo pane-spawn (Claude usa todos). */
  args: string[];
  model?: string | null;
  effort?: string;
  deferCodexStart?: boolean;
  instructions?: string;
  folderAccess?: FolderAccessPolicy;
  mcpUrl?: string;
  externalMcp?: ExternalMcpServers;
  resumeSessionId?: string;
  /** O usuário pediu o terminal (`transport: "pty"`). */
  forcePty?: boolean;
  /** Modo de permissão do pane ("default" = perguntar; "bypassPermissions" = automático). */
  permissionMode?: string;
  /** Ambiente lido de novo a cada abertura (chave de API salva depois do login). */
  freshEnv?: () => Record<string, string>;
  /** Resolvido pelo processo principal a partir do ID salvo. */
  customAcp?: { command: string; args: string[] };
}

export interface StructuredSpawnDeps {
  attach: (config: SpawnConfig, connect: (io: StructuredPaneIo) => StructuredHandle) => string;
  resolveCommand: ResolveCommand;
  /** Tempo máximo para a sessão abrir antes de cair no PTY. */
  startTimeoutMs?: number;
  /**
   * O CLI tem protocolo, mas ele não abriu: o pane-spawn segue no PTY só para
   * o painel Terminal e o chat mostra o aviso com o motivo (nunca o TUI).
   */
  onFallback?: (failure: { kind: "claude-sdk" | "codex-app-server" | "acp"; reason: string }) => void;
}

/** CODEBRAIN_CHAT_TRANSPORT=pty desliga o modo estruturado (diagnóstico). */
export function structuredEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.CODEBRAIN_CHAT_TRANSPORT ?? "").toLowerCase() !== "pty";
}

/** Processo já resolvido pelo resolveCommand do PTY (shim do npm vira node + script), sem shell. */
function rawSpawner(binary: string): ProcessSpawner {
  return (_command, args, options) => {
    const child = spawnChild(binary, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4_000); });
    return {
      streams: childStreams(child),
      // Os ganchos de fim de sessão do Claude Code podem passar dos 3 s padrão.
      shutdown: () => shutdownChild(child, 10_000),
      kill: () => { try { child.kill(); } catch { /* já terminou */ } },
      pid: child.pid,
      stderrTail: () => stderr.replace(/\x1b\[[0-9;]*m/g, ""),
    };
  };
}

const helpCache = new Map<string, Promise<boolean>>();

/** O binário aceita `--input-format stream-json`? (OpenClaude antigo não aceita.) */
function supportsStreamJson(binary: string, prefix: string[], env: Record<string, string | undefined>): Promise<boolean> {
  const key = `${binary}\0${prefix.join(" ")}`;
  let cached = helpCache.get(key);
  if (!cached) {
    cached = new Promise((resolve) => {
      execFile(binary, [...prefix, "--help"], { env: env as NodeJS.ProcessEnv, timeout: 15_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (_error, stdout, stderr) => {
        resolve(/--input-format/.test(`${stdout}${stderr}`));
      });
    });
    helpCache.set(key, cached);
  }
  return cached;
}

function importedServers(input: StructuredSpawnInput) {
  return authenticatedServers(Object.values(importedTransportServers(input.agent, undefined, { ...process.env, ...input.env }, input.cwd)).filter(server =>
    server.name !== "codebrain" && !Object.hasOwn(input.externalMcp ?? {}, server.name)));
}

async function mcpServers(input: StructuredSpawnInput): Promise<TransportMcpServer[]> {
  const servers: TransportMcpServer[] = [];
  if (input.mcpUrl) servers.push({ name: "codebrain", url: input.mcpUrl });
  for (const [name, server] of Object.entries(input.externalMcp ?? {})) servers.push({ name, command: server.command, args: server.args, ...(server.env ? { env: server.env } : {}) });
  const all = servers.concat(await importedServers(input));
  // Codex: os MCPs stdio do config.toml rodam uma vez só, no hub, em vez de um por agente.
  if (transportKindFor(input.agent) === "codex-app-server") {
    const taken = new Set(all.map(server => server.name.toLowerCase()));
    const shared = await sharedCodexServers({ ...process.env, ...input.env }).catch(error => {
      log.warn("[shared-mcp] sem compartilhamento:", error);
      return [];
    });
    all.push(...shared.filter(server => !taken.has(server.name.toLowerCase()) && !taken.has((server.replaces ?? "").toLowerCase())));
  }
  return all;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

/** Cria o transporte do CLI, ou null quando ele não tem protocolo instalado. */
function transportPermission(mode: string | undefined): "ask" | "auto" | undefined {
  if (!mode) return undefined;
  return mode === "bypassPermissions" || mode === "dontAsk" || mode === "auto" ? "auto" : "ask";
}

export async function transportFactory(input: StructuredSpawnInput, deps: Pick<StructuredSpawnDeps, "resolveCommand" | "startTimeoutMs">, policy?: { requireModel: boolean }): Promise<((resumeSessionId?: string | null) => ChatTransport) | null> {
  if (input.forcePty || !structuredEnabled() || input.agent === "shell") return null;
  const kind = transportKindFor(input.agent);
  if (kind === "pty") return null;
  const env = { ...process.env, ...input.env };
  if (kind === "claude-sdk") {
    const protocolArgs = claudeProtocolArgs(input.args, { askPermissions: false });
    const command = deps.resolveCommand(input.agent, protocolArgs);
    // cmd.exe como último recurso do PTY não serve para stdio sem shell.
    if (command.unavailable || /(^|[\\/])cmd(\.exe)?$/i.test(command.binary)) throw new Error(`não encontrei o executável do ${input.agent}`);
    // O que o resolveCommand pôs antes dos nossos argumentos (node + script do shim).
    const prefix = command.args.slice(0, Math.max(0, command.args.length - protocolArgs.length));
    if (!(await supportsStreamJson(command.binary, prefix, env))) {
      throw new Error(`esta versão do ${input.agent} não tem --output-format stream-json`);
    }
    const spawner = rawSpawner(command.binary);
    const servers = await mcpServers(input);
    return (resume) => new ClaudeStreamTransport({
      paneId: input.config.paneId,
      agent: input.agent,
      cwd: input.cwd,
      mcpServers: servers,
      deferCodexStart: input.deferCodexStart,
      env: { ...input.env, ...(input.freshEnv?.() ?? {}) },
      // Reabrir: a sessão já existe, então --session-id vira --resume.
      extraArgs: resume ? withoutSessionArgs(input.args) : input.args,
      ...(resume ? { resumeSessionId: resume } : {}),
      executable: command.binary,
    }, {
      spawn: (cmd, args, spawnOptions) => spawner(cmd, [...prefix, ...args], spawnOptions),
      startTimeoutMs: deps.startTimeoutMs,
      checkLogin: (processEnv) => probeCliLogin(input.agent, { env: processEnv }).state,
    });
  }
  if (input.agent.startsWith("custom-acp:") && !input.customAcp) throw new Error("Agente ACP personalizado não encontrado.");
  const support = input.customAcp && input.agent.startsWith("custom-acp:")
    ? { kind: "acp" as const, supported: true, reason: undefined }
    : await structuredSupport(input.agent).catch((error) => ({ kind: "pty" as const, supported: false, reason: String(error) }));
  if (!support.supported) {
    const why = support.reason === "not-installed" ? "o CLI não foi encontrado no PATH" : support.reason === "no-acp-flag" ? "esta versão do CLI não tem modo ACP" : support.reason ?? "o protocolo não está disponível";
    throw new Error(why);
  }
  const options: TransportStartOptions = {
    paneId: input.config.paneId,
    agent: input.agent,
    cwd: input.cwd,
    model: input.model ?? null,
    requireModel: policy?.requireModel,
    deferCodexStart: input.deferCodexStart,
    ...(input.effort === "low" || input.effort === "medium" || input.effort === "high" ? { effort: input.effort } : {}),
    ...(input.instructions ? { instructions: input.instructions } : {}),
    ...(input.folderAccess ? { folderAccess: input.folderAccess } : {}),
    mcpServers: await mcpServers(input),
    ...(input.resumeSessionId ? { resumeSessionId: input.resumeSessionId } : {}),
    ...(transportPermission(input.permissionMode) ? { permissionMode: transportPermission(input.permissionMode) } : {}),
    env: input.env,
    ...(input.customAcp ? { customAcp: input.customAcp } : {}),
  };
  if (transportKindFor(input.agent) === "pty") return null;
  return (resume) => createStructuredTransport({ ...options, env: { ...input.env, ...(input.freshEnv?.() ?? {}) }, ...(resume ? { resumeSessionId: resume } : {}) })!;
}

/**
 * Abre o pane no transporte estruturado. Retorna o paneId, ou null para o
 * pane-spawn usar o PTY (CLI sem protocolo, desligado, ou falha ao abrir).
 */
export async function openStructuredPane(input: StructuredSpawnInput, deps: StructuredSpawnDeps): Promise<{ paneId: string; pane: StructuredPane; flush: () => void } | null> {
  if (input.forcePty || !structuredEnabled() || input.agent === "shell") return null;
  let create: ((resumeSessionId?: string | null) => ChatTransport) | null;
  const kind = transportKindFor(input.agent);
  const fail = (reason: string) => {
    log.warn(`[chat:structured] ${input.agent} não abriu pelo protocolo (${kind}), pane fica só no terminal: ${reason}`);
    if (kind !== "pty") try { deps.onFallback?.({ kind, reason }); } catch { /* sem ouvinte */ }
    return null;
  };
  try {
    create = await transportFactory(input, deps);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  if (!create) return null;
  let pane: StructuredPane | undefined;
  const ioRef: { io?: StructuredPaneIo } = {};
  // Até o PtyManager ouvir, saída e eventos da abertura (sessão, login) ficam guardados.
  const early: Array<(io: StructuredPaneIo) => void> = [];
  const relay = (call: (io: StructuredPaneIo) => void) => (ioRef.io ? call(ioRef.io) : early.push(call));
  // O pane só entra no PtyManager depois de abrir: falha ao abrir = PTY, sem pane fantasma.
  const probe = new StructuredPane(create, {
    output: (data) => relay((io) => io.output(data)),
    idle: () => { if (ioRef.io) ioRef.io.idle(); },
    exit: (code) => relay((io) => io.exit(code)),
    event: (event) => relay((io) => io.event(event)),
  });
  try {
    await withTimeout(probe.start(), deps.startTimeoutMs ?? 60_000, "A sessão não abriu a tempo.");
    pane = probe;
  } catch (error) {
    probe.kill();
    return fail(error instanceof Error ? error.message : String(error));
  }
  let attached: StructuredPaneIo | undefined;
  const paneId = deps.attach(input.config, (io) => {
    attached = io;
    return pane!;
  });
  log.info(`[chat:structured] pane ${paneId} aberto por ${pane.kind}`);
  const flush = () => {
    if (!attached || ioRef.io) return;
    ioRef.io = attached;
    for (const call of early.splice(0)) call(attached);
    // O ocioso da abertura saiu antes de o chat conhecer o pane: repete para a fila andar.
    attached.idle();
  };
  return { paneId, pane, flush };
}
