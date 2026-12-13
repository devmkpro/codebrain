/**
 * JSON-RPC 2.0 por linhas (JSONL) no stdio de um processo filho. Usado pelo
 * `codex app-server` e pelos agentes ACP: os dois falam um objeto JSON por
 * linha, com pedidos nos dois sentidos.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";

export type JsonRpcId = number | string;

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export class JsonRpcRequestError extends Error {
  constructor(readonly method: string, readonly error: JsonRpcError) {
    super(error.message || `Falha em ${method}`);
    this.name = "JsonRpcRequestError";
  }
  get code(): number {
    return this.error.code;
  }
}

export interface JsonRpcIncomingRequest {
  id: JsonRpcId;
  method: string;
  params: unknown;
}

/** Fluxos mínimos do processo: facilita testar com um par de streams falsos. */
export interface JsonRpcStreams {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
  onClose(listener: (code: number | null) => void): void;
}

export interface JsonRpcPeerOptions {
  onNotification?: (method: string, params: unknown) => void;
  /** Pedido do outro lado. Retorne o `result` ou lance JsonRpcRequestError. */
  onRequest?: (request: JsonRpcIncomingRequest) => Promise<unknown> | unknown;
  /** Linha que não é JSON (log do CLI no stdout). */
  onGarbage?: (line: string) => void;
  /** Tempo máximo de um pedido nosso, em ms. 0 = sem limite. */
  timeoutMs?: number;
  /** Escreve `"jsonrpc": "2.0"` nas mensagens (ACP exige; o app-server aceita sem). */
  jsonrpcField?: boolean;
}

interface Pending {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

const MAX_LINE = 32 * 1024 * 1024;

export class JsonRpcPeer {
  private nextId = 1;
  private pending = new Map<JsonRpcId, Pending>();
  private closed = false;

  constructor(private readonly streams: JsonRpcStreams, private readonly options: JsonRpcPeerOptions = {}) {
    streams.onLine((line) => this.receive(line));
    streams.onClose((code) => this.close(new Error(code === null ? "O processo do agente terminou." : `O processo do agente terminou (código ${code}).`)));
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private envelope(body: Record<string, unknown>): string {
    return JSON.stringify(this.options.jsonrpcField === false ? body : { jsonrpc: "2.0", ...body });
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs = this.options.timeoutMs ?? 0): Promise<T> {
    if (this.closed) return Promise.reject(new Error("O processo do agente já terminou."));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { method, resolve: resolve as (value: unknown) => void, reject };
      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`O agente não respondeu a ${method} em ${Math.round(timeoutMs / 1000)} s.`));
        }, timeoutMs);
      }
      this.pending.set(id, entry);
      try {
        this.streams.write(this.envelope({ id, method, ...(params === undefined ? {} : { params }) }) + "\n");
      } catch (error) {
        this.pending.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return;
    this.streams.write(this.envelope({ method, ...(params === undefined ? {} : { params }) }) + "\n");
  }

  private respond(id: JsonRpcId, body: { result: unknown } | { error: JsonRpcError }): void {
    if (this.closed) return;
    try {
      this.streams.write(this.envelope({ id, ...body }) + "\n");
    } catch {
      /* processo encerrou */
    }
  }

  private receive(line: string): void {
    const text = line.trim();
    if (!text) return;
    if (text.length > MAX_LINE || text[0] !== "{") {
      this.options.onGarbage?.(text.slice(0, 2_000));
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(text);
    } catch {
      this.options.onGarbage?.(text.slice(0, 2_000));
      return;
    }
    const id = message.id as JsonRpcId | undefined;
    const method = typeof message.method === "string" ? message.method : undefined;
    if (method && id !== undefined && id !== null) {
      void this.handleRequest({ id, method, params: message.params });
      return;
    }
    if (method) {
      try {
        this.options.onNotification?.(method, message.params);
      } catch {
        /* ouvinte com erro não derruba a conexão */
      }
      return;
    }
    if (id === undefined || id === null) return;
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    if (message.error && typeof message.error === "object") {
      const error = message.error as JsonRpcError;
      entry.reject(new JsonRpcRequestError(entry.method, { code: Number(error.code) || -32000, message: String(error.message ?? ""), data: error.data }));
    } else {
      entry.resolve(message.result);
    }
  }

  private async handleRequest(request: JsonRpcIncomingRequest): Promise<void> {
    if (!this.options.onRequest) {
      this.respond(request.id, { error: { code: -32601, message: `Método não suportado: ${request.method}` } });
      return;
    }
    try {
      const result = await this.options.onRequest(request);
      this.respond(request.id, { result: result ?? null });
    } catch (error) {
      if (error instanceof JsonRpcRequestError) this.respond(request.id, { error: error.error });
      else this.respond(request.id, { error: { code: -32603, message: error instanceof Error ? error.message : String(error) } });
    }
  }

  close(reason = new Error("Conexão encerrada.")): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(reason);
    }
    this.pending.clear();
  }
}

/** Liga um processo filho (stdin/stdout) ao JsonRpcPeer, separando linhas. */
export function childStreams(child: ChildProcessWithoutNullStreams): JsonRpcStreams {
  const lineListeners: Array<(line: string) => void> = [];
  const closeListeners: Array<(code: number | null) => void> = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      for (const listener of lineListeners) listener(line);
      index = buffer.indexOf("\n");
    }
    if (buffer.length > MAX_LINE) buffer = "";
  });
  let closed = false;
  const finish = (code: number | null) => {
    if (closed) return;
    closed = true;
    if (buffer.trim()) for (const listener of lineListeners) listener(buffer);
    buffer = "";
    for (const listener of closeListeners) listener(code);
  };
  child.on("exit", (code) => finish(code));
  child.on("error", () => finish(null));
  child.stdin.on("error", () => { /* EPIPE ao encerrar */ });
  return {
    write: (line) => {
      if (!child.stdin.writable) throw new Error("O processo do agente não aceita mais entrada.");
      child.stdin.write(line);
    },
    onLine: (listener) => lineListeners.push(listener),
    onClose: (listener) => closeListeners.push(listener),
  };
}
