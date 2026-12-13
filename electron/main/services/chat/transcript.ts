/**
 * Leitura da sessão nativa de cada CLI como mensagens de chat (contrato C1).
 * Só lê; o CLI continua dono do arquivo. Funções puras para teste.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ChatAttachment, ChatMessage, ChatStep } from "../../../../src/types/chat";

export const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
const MAX_STEP_OUTPUT = 4_000;
const MAX_SUMMARY = 160;

function time(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function oneLine(value: string, max = MAX_SUMMARY): string {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function truncate(value: string, max = MAX_STEP_OUTPUT): string {
  return value.length > max ? `${value.slice(0, max)}\n…` : value;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item : typeof item?.text === "string" ? item.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/** Resumo de uma linha para a entrada de uma ferramenta: comando, arquivo, padrão ou URL. */
export function summarizeToolInput(name: string, input: unknown): string {
  let value: any = input;
  if (typeof input === "string") {
    try { value = JSON.parse(input); } catch { return oneLine(input); }
  }
  if (!value || typeof value !== "object") return oneLine(String(value ?? name));
  const pick = ["command", "cmd", "file_path", "path", "pattern", "url", "query", "description", "prompt", "skill"];
  for (const key of pick) {
    const field = value[key];
    if (typeof field === "string" && field.trim()) return oneLine(field);
    if (Array.isArray(field) && field.length) return oneLine(field.join(" "));
  }
  return oneLine(JSON.stringify(value));
}

/** Lê as últimas linhas completas de um JSONL, no máximo `maxBytes`. */
export function readJsonlTail(file: string, maxBytes = MAX_TRANSCRIPT_BYTES): unknown[] {
  let fd: number | null = null;
  try {
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - maxBytes);
    fd = fs.openSync(file, "r");
    const buffer = Buffer.alloc(size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    let text = buffer.toString("utf8");
    if (start > 0) text = text.slice(text.indexOf("\n") + 1);
    const entries: unknown[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try { entries.push(JSON.parse(line)); } catch { /* linha parcial em escrita */ }
    }
    return entries;
  } catch {
    return [];
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch {}
  }
}

/** Quantos bytes antes do ponto lido conferem que o arquivo só cresceu. */
const ANCHOR_BYTES = 64;

interface TailState {
  /** Fim da última linha completa já lida. */
  offset: number;
  size: number;
  mtimeMs: number;
  anchor: Buffer;
  /** Bytes guardados em `complete`, para voltar ao limite. */
  kept: number;
  complete: unknown[];
  entries: unknown[];
}

function parseLines(text: string, into: unknown[]): void {
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { into.push(JSON.parse(line)); } catch { /* linha parcial em escrita */ }
  }
}

/**
 * Leitura do JSONL que guarda o que já foi lido: o arquivo só cresce, então
 * cada consulta lê apenas as linhas novas. Sem mudança no arquivo, devolve o
 * mesmo array (quem deriva algo dele pode usar a identidade como chave).
 */
export class TranscriptReader {
  private readonly files = new Map<string, TailState>();

  constructor(private readonly maxBytes = MAX_TRANSCRIPT_BYTES, private readonly maxFiles = 12) {}

  read(file: string): unknown[] {
    let fd: number | null = null;
    try {
      const stat = fs.statSync(file);
      const known = this.files.get(file);
      if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return this.touch(file, known);
      fd = fs.openSync(file, "r");
      const state = this.append(fd, stat, known) ?? this.restart(fd, stat);
      return this.touch(file, state);
    } catch {
      this.files.delete(file);
      return [];
    } finally {
      if (fd !== null) try { fs.closeSync(fd); } catch {}
    }
  }

  private touch(file: string, state: TailState): unknown[] {
    this.files.delete(file);
    this.files.set(file, state);
    while (this.files.size > this.maxFiles) this.files.delete(this.files.keys().next().value as string);
    return state.entries;
  }

  private append(fd: number, stat: fs.Stats, known?: TailState): TailState | null {
    if (!known || stat.size <= known.size || known.kept + stat.size - known.offset > this.maxBytes * 2) return null;
    const start = known.offset - known.anchor.length;
    const buffer = readRange(fd, start, stat.size);
    // Arquivo regravado com outro conteúdo: recomeça.
    if (!buffer.subarray(0, known.anchor.length).equals(known.anchor)) return null;
    return advance(buffer, start, known.anchor.length, stat, known.complete, known.kept);
  }

  private restart(fd: number, stat: fs.Stats): TailState {
    const start = Math.max(0, stat.size - this.maxBytes);
    const buffer = readRange(fd, start, stat.size);
    const skip = start > 0 ? buffer.indexOf(10) + 1 : 0;
    return advance(buffer, start, skip, stat, [], 0);
  }
}

function readRange(fd: number, start: number, end: number): Buffer {
  const buffer = Buffer.alloc(end - start);
  const read = fs.readSync(fd, buffer, 0, buffer.length, start);
  return buffer.subarray(0, read);
}

function advance(buffer: Buffer, start: number, from: number, stat: fs.Stats, previous: unknown[], kept: number): TailState {
  const end = Math.max(from, buffer.lastIndexOf(10) + 1);
  const complete = [...previous];
  parseLines(buffer.toString("utf8", from, end), complete);
  const entries = [...complete];
  parseLines(buffer.toString("utf8", end), entries);
  return {
    offset: start + end,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    anchor: Buffer.from(buffer.subarray(Math.max(0, end - ANCHOR_BYTES), end)),
    kept: kept + end - from,
    complete,
    entries,
  };
}

/** Pasta do projeto do Claude Code: cada caractere fora de [A-Za-z0-9] vira "-". */
export function claudeProjectDir(cwd: string, configDir?: string): string {
  const root = configDir || path.join(os.homedir(), ".claude");
  return path.join(root, "projects", path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-"));
}

export function claudeTranscriptFile(args: { agent: string; cwd: string; sessionId?: string; env?: NodeJS.ProcessEnv }): string | undefined {
  if (!args.sessionId || !/^[A-Za-z0-9_-]+$/.test(args.sessionId)) return undefined;
  const env = args.env ?? process.env;
  const roots = args.agent === "openclaude"
    ? [env.OPENCLAUDE_CONFIG_DIR, path.join(os.homedir(), ".openclaude"), env.CLAUDE_CONFIG_DIR, path.join(os.homedir(), ".claude")]
    : [env.CLAUDE_CONFIG_DIR, path.join(os.homedir(), ".claude")];
  const projects = new Set([path.resolve(args.cwd)]);
  if (process.platform !== "win32") {
    try {
      projects.add(fs.realpathSync.native(args.cwd));
    } catch {}
  }
  for (const root of roots) {
    if (!root) continue;
    for (const project of projects) {
      const file = path.join(claudeProjectDir(project, root), `${args.sessionId}.jsonl`);
      if (fs.existsSync(file)) return file;
    }
  }
  return undefined;
}

const CONTEXT_PREFIXES = ["<environment_context", "<user_instructions", "<permissions instructions", "# AGENTS.md", "<INSTRUCTIONS>", "<command-name>", "<local-command-", "<system-reminder>", "Caveat:"];

function isContextText(text: string): boolean {
  const head = text.trimStart();
  if (CONTEXT_PREFIXES.some((prefix) => head.startsWith(prefix))) return true;
  // Blocos injetados pelo CLI ou pelo app (<task-notification>, <system_reminder>…).
  // Tags de HTML colado pelo usuário (<div>, <p>) não têm hífen nem sublinhado.
  return /^<[a-z][a-z0-9]*[-_][a-z0-9_-]*[\s>]/i.test(head);
}

class TurnBuilder {
  readonly messages: ChatMessage[] = [];
  private steps = new Map<string, ChatStep>();
  private agent: ChatMessage | null = null;

  constructor(private readonly paneId: string) {}

  user(id: string, text: string, createdAt: number, attachments?: ChatAttachment[]): void {
    this.agent = null;
    const clean = text.trim();
    if (!clean && !attachments?.length) return;
    this.messages.push({ id, paneId: this.paneId, role: "user", text: clean, createdAt, source: "native", ...(attachments?.length ? { attachments } : {}) });
  }

  private current(id: string, createdAt: number): ChatMessage {
    if (!this.agent) {
      this.agent = { id, paneId: this.paneId, role: "agent", text: "", createdAt, source: "native" };
      this.messages.push(this.agent);
    }
    return this.agent;
  }

  text(id: string, text: string, createdAt: number): void {
    const clean = text.trim();
    if (!clean) return;
    const message = this.current(id, createdAt);
    message.text = message.text ? `${message.text}\n\n${clean}` : clean;
  }

  thinking(id: string, text: string, createdAt: number): void {
    const clean = text.trim();
    // Raciocínio só abre o turno; no meio dele, os passos já contam a história.
    if (!clean || this.agent) return;
    this.messages.push({ id, paneId: this.paneId, role: "agent", text: clean, createdAt, source: "native", thinking: true });
  }

  step(messageId: string, step: ChatStep, createdAt: number): void {
    const message = this.current(messageId, createdAt);
    message.steps = [...(message.steps ?? []), step];
    this.steps.set(step.id, step);
  }

  result(stepId: string, output: string, failed: boolean): void {
    const step = this.steps.get(stepId);
    if (!step) return;
    step.status = failed ? "error" : "done";
    if (output.trim()) step.output = truncate(output.trim());
  }

  finish(): ChatMessage[] {
    // Uma mensagem só de passos, sem texto, continua visível como AgentSteps.
    return this.messages.filter((message) => message.text || message.steps?.length || message.attachments?.length);
  }
}

/** Claude Code / OpenClaude: entradas `user` e `assistant` com `message.content`. */
export function parseClaudeTranscript(entries: unknown[], paneId: string): ChatMessage[] {
  const turns = new TurnBuilder(paneId);
  const seen = new Set<string>();
  for (const raw of entries) {
    const entry = raw as any;
    if (entry?.type === "attachment" && entry.attachment?.type === "queued_command" && !entry.isSidechain) {
      // Mensagem lida no meio do turno: o Claude Code a grava como anexo, não como `user`.
      const steered = textOf(entry.attachment.prompt);
      const id = typeof entry.uuid === "string" ? entry.uuid : undefined;
      if (!id || seen.has(id) || entry.attachment.commandMode !== "prompt" || isContextText(steered)) continue;
      seen.add(id);
      turns.user(id, steered, time(entry.timestamp));
      continue;
    }
    if (!entry || (entry.type !== "user" && entry.type !== "assistant")) continue;
    if (entry.isMeta || entry.isSidechain) continue;
    const uuid = typeof entry.uuid === "string" ? entry.uuid : undefined;
    if (!uuid || seen.has(uuid)) continue;
    seen.add(uuid);
    const createdAt = time(entry.timestamp);
    const content = entry.message?.content;
    if (entry.type === "user") {
      if (typeof content === "string") {
        if (!isContextText(content)) turns.user(uuid, content, createdAt);
        continue;
      }
      if (!Array.isArray(content)) continue;
      const results = content.filter((item: any) => item?.type === "tool_result");
      for (const item of results) turns.result(String(item.tool_use_id), textOf(item.content), Boolean(item.is_error));
      if (results.length) continue;
      const text = content.filter((item: any) => item?.type === "text").map((item: any) => item.text ?? "").join("\n");
      const attachments: ChatAttachment[] = content
        .filter((item: any) => item?.type === "image")
        .map((item: any, index: number) => ({ kind: "image" as const, name: `imagem-${index + 1}`, mediaType: item.source?.media_type }));
      if (isContextText(text) && !attachments.length) continue;
      turns.user(uuid, text, createdAt, attachments);
      continue;
    }
    if (!Array.isArray(content)) {
      if (typeof content === "string") turns.text(uuid, content, createdAt);
      continue;
    }
    for (const item of content) {
      if (item?.type === "text") turns.text(uuid, String(item.text ?? ""), createdAt);
      else if (item?.type === "thinking") turns.thinking(`${uuid}:thinking`, String(item.thinking ?? ""), createdAt);
      else if (item?.type === "tool_use") {
        turns.step(uuid, { id: String(item.id ?? `${uuid}:tool`), name: String(item.name ?? "ferramenta"), summary: summarizeToolInput(String(item.name ?? ""), item.input), status: "running" }, createdAt);
      }
    }
  }
  return turns.finish();
}

/** Codex: `response_item` com mensagens, chamadas de função e saídas. */
export function parseCodexTranscript(entries: unknown[], paneId: string): ChatMessage[] {
  const turns = new TurnBuilder(paneId);
  let index = 0;
  for (const raw of entries) {
    index += 1;
    const entry = raw as any;
    if (entry?.type !== "response_item") continue;
    const payload = entry.payload ?? {};
    const createdAt = time(entry.timestamp);
    const id = typeof payload.id === "string" && payload.id ? payload.id : `codex-${index}`;
    if (payload.type === "message") {
      const text = (Array.isArray(payload.content) ? payload.content : [])
        .filter((item: any) => item?.type === "input_text" || item?.type === "output_text")
        .map((item: any) => item.text ?? "")
        .filter((value: string) => !isContextText(value))
        .join("\n");
      if (payload.role === "user") turns.user(id, text, createdAt);
      else if (payload.role === "assistant") turns.text(id, text, createdAt);
    } else if (payload.type === "function_call" || payload.type === "custom_tool_call") {
      const callId = String(payload.call_id ?? id);
      const input = payload.type === "function_call" ? payload.arguments : payload.input;
      turns.step(id, { id: callId, name: String(payload.name ?? "ferramenta"), summary: summarizeToolInput(String(payload.name ?? ""), input), status: "running" }, createdAt);
    } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
      const output = typeof payload.output === "string" ? payload.output : textOf(payload.output?.content ?? payload.output);
      let failed = false;
      try {
        const parsed = JSON.parse(output);
        failed = typeof parsed?.metadata?.exit_code === "number" && parsed.metadata.exit_code !== 0;
      } catch { /* saída livre */ }
      turns.result(String(payload.call_id ?? ""), output, failed);
    }
  }
  return turns.finish();
}

export function parseTranscript(agent: string, entries: unknown[], paneId: string): ChatMessage[] {
  if (agent === "codex") return parseCodexTranscript(entries, paneId);
  if (agent === "claude" || agent === "openclaude") return parseClaudeTranscript(entries, paneId);
  return [];
}
