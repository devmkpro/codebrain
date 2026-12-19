/** Processo filho do CLI com stdio em JSON-RPC, sem shell. */
import { spawn as spawnChild, type ChildProcessWithoutNullStreams } from "node:child_process";
import { childStreams, type JsonRpcStreams } from "./json-rpc";
import { resolveSpawnTarget } from "./spawn-target";
import { isUpdateInstalling } from "../../../update-state";

const running = new Set<number>();

/** PIDs dos CLIs abertos pelo chat, para a atualização encerrar a árvore de cada um. */
export function chatProcessPids(): number[] { return [...running]; }

export interface SpawnedProcess {
  streams: JsonRpcStreams;
  kill(): void;
  shutdown?(): void;
  pid?: number;
  /** Fim do stderr, para explicar uma falha ao iniciar. */
  stderrTail(): string;
}

export type ProcessSpawner = (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => SpawnedProcess;

/** Fecha a entrada para o CLI sair sozinho e levar os MCPs dele; força o fim se ele demorar. */
export function shutdownChild(child: ChildProcessWithoutNullStreams, graceMs = 3000): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.stdin.on("error", () => {});
  child.stdin.end();
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }, graceMs);
  timer.unref();
  child.once("exit", () => clearTimeout(timer));
}

function spawnResolved(command: string, args: string[], options: Parameters<ProcessSpawner>[2], allowShell: boolean): SpawnedProcess {
  if (isUpdateInstalling()) throw new Error("O Codebrain está sendo atualizado.");
  const target = resolveSpawnTarget(command, args, { env: options.env, allowShell });
  if (!target) throw new Error(`Não encontrei o executável "${command}".`);
  const child = spawnChild(target.command, target.args, {
    cwd: options.cwd,
    env: options.env as NodeJS.ProcessEnv,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    ...(target.verbatim ? { windowsVerbatimArguments: true } : {}),
  });
  const { pid } = child;
  if (pid) {
    running.add(pid);
    child.once("exit", () => running.delete(pid));
  }
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4_000); });
  return {
    streams: childStreams(child),
    shutdown: () => shutdownChild(child),
    kill: () => { try { child.kill(); } catch { /* já terminou */ } },
    pid: child.pid,
    stderrTail: () => stderr.replace(/\x1b\[[0-9;]*m/g, ""),
  };
}

export const spawnProcess: ProcessSpawner = (command, args, options) => spawnResolved(command, args, options, true);
export const spawnProcessWithoutShell: ProcessSpawner = (command, args, options) => spawnResolved(command, args, options, false);
