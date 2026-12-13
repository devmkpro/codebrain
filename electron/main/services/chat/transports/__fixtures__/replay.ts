/**
 * Reproduz um tráfego JSON-RPC gravado de um CLI real (codex app-server,
 * gemini --acp) como se fosse o processo. Só para testes.
 *
 * Cada linha `{dir:"in"}` é o que o CLI mandou; `{dir:"out"}` é o que o
 * cliente mandou. A reprodução espera o cliente mandar o mesmo método (ou a
 * resposta ao mesmo pedido) antes de seguir, e troca os ids gravados pelos ids
 * do cliente. Pedidos fora do roteiro recebem `fallback[method]` ou ficam em
 * `unexpected`.
 */
import fs from "node:fs";
import path from "node:path";
import type { JsonRpcStreams } from "../shared/json-rpc";
import type { SpawnedProcess } from "../shared/process";

interface Row { dir: "in" | "out"; msg: Record<string, any> }

export function loadFixture(name: string): Row[] {
  const text = fs.readFileSync(path.join(__dirname, name), "utf8");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Row);
}

export interface ReplayOptions {
  /** Resultado para pedidos do cliente que a gravação não tem. */
  fallback?: Record<string, unknown>;
  /** Troca ou descarta (null) uma linha "in" antes de emitir. */
  transform?: (msg: Record<string, any>) => Record<string, any> | null;
}

export class ReplayProcess implements SpawnedProcess {
  readonly sent: Array<Record<string, any>> = [];
  readonly unexpected: Array<Record<string, any>> = [];
  killed = false;
  private lineListeners: Array<(line: string) => void> = [];
  private closeListeners: Array<(code: number | null) => void> = [];
  private index = 0;
  /** id gravado de um pedido do cliente → id real do cliente. */
  private clientIds = new Map<string, number | string>();
  /** id gravado de um pedido do CLI → já respondido pelo cliente. */
  private answered = new Set<string>();
  readonly streams: JsonRpcStreams;

  constructor(private readonly rows: Row[], private readonly options: ReplayOptions = {}) {
    this.streams = {
      write: (line) => this.receive(line),
      onLine: (listener) => this.lineListeners.push(listener),
      onClose: (listener) => this.closeListeners.push(listener),
    };
  }

  stderrTail(): string {
    return "";
  }

  kill(): void {
    this.killed = true;
  }

  /** Simula o processo terminando. */
  exit(code: number | null): void {
    for (const listener of this.closeListeners) listener(code);
  }

  /** Manda uma linha como se viesse do CLI. */
  push(msg: Record<string, any>): void {
    const line = JSON.stringify(msg);
    for (const listener of this.lineListeners) listener(line);
  }

  private receive(line: string): void {
    const msg = JSON.parse(line);
    this.sent.push(msg);
    const expected = this.rows[this.index];
    if (expected?.dir === "out" && this.matches(expected.msg, msg)) {
      if (expected.msg.method && expected.msg.id !== undefined) this.clientIds.set(String(expected.msg.id), msg.id);
      if (!expected.msg.method && expected.msg.id !== undefined) this.answered.add(String(expected.msg.id));
      this.index += 1;
      queueMicrotask(() => this.pump());
      return;
    }
    if (msg.method && msg.id !== undefined && this.options.fallback && msg.method in this.options.fallback) {
      queueMicrotask(() => this.push({ jsonrpc: "2.0", id: msg.id, result: this.options.fallback![msg.method] }));
      return;
    }
    this.unexpected.push(msg);
  }

  private matches(recorded: Record<string, any>, actual: Record<string, any>): boolean {
    if (recorded.method) return recorded.method === actual.method;
    // Resposta a um pedido do CLI: o id é o mesmo que o CLI mandou.
    return !actual.method && String(actual.id) === String(recorded.id);
  }

  /** Emite as linhas "in" até a próxima linha do cliente. */
  pump(): void {
    while (this.index < this.rows.length && this.rows[this.index].dir === "in") {
      let msg = { ...this.rows[this.index].msg };
      this.index += 1;
      // Resposta a um pedido do cliente: usa o id que o cliente mandou.
      if (!msg.method && msg.id !== undefined && this.clientIds.has(String(msg.id))) msg.id = this.clientIds.get(String(msg.id));
      if (this.options.transform) {
        const next = this.options.transform(msg);
        if (!next) continue;
        msg = next;
      }
      this.push(msg);
    }
  }

  get done(): boolean {
    return this.index >= this.rows.length;
  }
}
