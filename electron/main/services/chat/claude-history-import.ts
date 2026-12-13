import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import type { ChatMessage } from "../../../../src/types/chat";
import { parseClaudeTranscript, parseCodexTranscript } from "./transcript";

const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
export interface ImportedConversation {
  id: string;
  provider: "claude" | "openclaude" | "codex";
  importedAt: number;
  messages: ChatMessage[];
}
export type ImportedConversationSummary = Pick<ImportedConversation, "id" | "provider" | "importedAt"> & { messageCount: number };

/** Imports only a user-selected file. Each import gets its own independent ID. */
export class ClaudeHistoryImport {
  constructor(private readonly directory: string) {}

  importFile(file: string, provider: ImportedConversation["provider"]): ImportedConversation {
    if (provider !== "claude" && provider !== "openclaude" && provider !== "codex") throw new Error("Unsupported provider.");
    if (!path.isAbsolute(file)) throw new Error("Select a transcript file.");
    const fd = fs.openSync(file, "r");
    let content: string;
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) throw new Error("Transcript must be a file of at most 8 MB.");
      // Bound the read even if the file grows after fstat.
      const buffer = Buffer.alloc(MAX_IMPORT_BYTES + 1);
      let bytes = 0;
      while (bytes < buffer.length) {
        const count = fs.readSync(fd, buffer, bytes, buffer.length - bytes, null);
        if (!count) break;
        bytes += count;
      }
      if (bytes > MAX_IMPORT_BYTES) throw new Error("Transcript must be a file of at most 8 MB.");
      try { content = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytes)); }
      catch { throw new Error("Transcript must be valid UTF-8."); }
    } finally { fs.closeSync(fd); }
    const entries: unknown[] = [];
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { entries.push(JSON.parse(line)); }
      catch { throw new Error("Transcript contains invalid JSONL."); }
    }
    const id = randomUUID();
    const messages = provider === "codex" ? parseCodexTranscript(entries, id) : parseClaudeTranscript(entries, id);
    if (!messages.length) throw new Error("Transcript contains no supported messages.");
    const result: ImportedConversation = { id, provider, importedAt: Date.now(), messages };
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(this.directory, `${id}.json`), JSON.stringify(result), { flag: "wx", mode: 0o600 });
    return result;
  }

  read(id: string): ImportedConversation | null {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return null;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(this.directory, `${id}.json`), "utf8"));
      return data?.id === id && Array.isArray(data.messages) ? data as ImportedConversation : null;
    } catch { return null; }
  }

  list(): ImportedConversationSummary[] {
    let names: string[];
    try { names = fs.readdirSync(this.directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    return names.flatMap((name) => {
      if (!name.endsWith(".json")) return [];
      const record = this.read(name.slice(0, -5));
      if (!record || (record.provider !== "claude" && record.provider !== "openclaude" && record.provider !== "codex") || !Number.isFinite(record.importedAt)) return [];
      return [{ id: record.id, provider: record.provider, importedAt: record.importedAt, messageCount: record.messages.length }];
    }).sort((a, b) => b.importedAt - a.importedAt);
  }
}
