import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeProjectDir, claudeTranscriptFile, parseClaudeTranscript, parseCodexTranscript, readJsonlTail, summarizeToolInput, TranscriptReader } from "./transcript";

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("parseClaudeTranscript", () => {
  it("turns user and assistant entries into messages with closed tool steps", () => {
    const entries = [
      { type: "user", uuid: "u1", timestamp: "2026-12-12T10:00:00Z", message: { role: "user", content: "Liste os arquivos" } },
      { type: "assistant", uuid: "a1", timestamp: "2026-12-12T10:00:01Z", message: { role: "assistant", content: [{ type: "thinking", thinking: "Vou usar ls." }] } },
      { type: "assistant", uuid: "a2", timestamp: "2026-12-12T10:00:02Z", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls -la" } }] } },
      { type: "user", uuid: "u2", timestamp: "2026-12-12T10:00:03Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a.txt\nb.txt" }] } },
      { type: "assistant", uuid: "a3", timestamp: "2026-12-12T10:00:04Z", message: { role: "assistant", content: [{ type: "text", text: "Há **dois** arquivos." }] } },
      { type: "user", uuid: "meta", isMeta: true, timestamp: "2026-12-12T10:00:05Z", message: { role: "user", content: "<command-name>/clear</command-name>" } },
      { type: "user", uuid: "notice", timestamp: "2026-12-12T10:00:05Z", message: { role: "user", content: "<task-notification>\n<task-id>x</task-id>\n</task-notification>" } },
      { type: "assistant", uuid: "side", isSidechain: true, timestamp: "2026-12-12T10:00:06Z", message: { role: "assistant", content: [{ type: "text", text: "subagente" }] } },
      { type: "assistant", uuid: "a3", timestamp: "2026-12-12T10:00:04Z", message: { role: "assistant", content: [{ type: "text", text: "duplicada" }] } },
    ];
    const messages = parseClaudeTranscript(entries, "pane-1");
    expect(messages.map((message) => [message.role, message.thinking ?? false, message.text])).toEqual([
      ["user", false, "Liste os arquivos"],
      ["agent", true, "Vou usar ls."],
      ["agent", false, "Há **dois** arquivos."],
    ]);
    expect(messages[2].steps).toEqual([{ id: "t1", name: "Bash", summary: "ls -la", status: "done", output: "a.txt\nb.txt" }]);
    expect(messages.every((message) => message.paneId === "pane-1" && message.source === "native")).toBe(true);
    expect(messages[0].createdAt).toBe(Date.parse("2026-12-12T10:00:00Z"));
  });

  it("marks failed tool results and keeps image attachments", () => {
    const messages = parseClaudeTranscript([
      { type: "user", uuid: "u1", timestamp: 1, message: { content: [{ type: "text", text: "Veja" }, { type: "image", source: { media_type: "image/png" } }] } },
      { type: "assistant", uuid: "a1", timestamp: 2, message: { content: [{ type: "tool_use", id: "t", name: "Read", input: { file_path: "/x" } }] } },
      { type: "user", uuid: "u2", timestamp: 3, message: { content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: [{ type: "text", text: "não existe" }] }] } },
    ], "p");
    expect(messages[0].attachments).toEqual([{ kind: "image", name: "imagem-1", mediaType: "image/png" }]);
    expect(messages[1].steps?.[0]).toMatchObject({ status: "error", output: "não existe", summary: "/x" });
  });
});

describe("TranscriptReader", () => {
  const file = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-reader-"));
    temp.push(dir);
    return path.join(dir, "s.jsonl");
  };

  it("keeps the same array while the file is unchanged and reads only what was appended", () => {
    const target = file();
    fs.writeFileSync(target, '{"n":1}\n{"n":2}\n');
    const reader = new TranscriptReader();
    const first = reader.read(target);
    expect(first).toEqual([{ n: 1 }, { n: 2 }]);
    expect(reader.read(target)).toBe(first);
    fs.appendFileSync(target, '{"n":3}\n');
    const second = reader.read(target);
    expect(second).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    expect(second[0]).toBe(first[0]);
  });

  it("completes a line that was cut in the middle of a write, accents included", () => {
    const target = file();
    const line = Buffer.from('{"t":"ação"}\n');
    fs.writeFileSync(target, Buffer.concat([Buffer.from('{"n":1}\n'), line.subarray(0, 8)]));
    const reader = new TranscriptReader();
    expect(reader.read(target)).toEqual([{ n: 1 }]);
    fs.appendFileSync(target, line.subarray(8));
    expect(reader.read(target)).toEqual([{ n: 1 }, { t: "ação" }]);
  });

  it("starts over when the file was rewritten or removed", () => {
    const target = file();
    fs.writeFileSync(target, '{"n":1}\n');
    const reader = new TranscriptReader();
    reader.read(target);
    fs.writeFileSync(target, '{"n":7}\n{"n":8}\n');
    expect(reader.read(target)).toEqual([{ n: 7 }, { n: 8 }]);
    fs.rmSync(target);
    expect(reader.read(target)).toEqual([]);
  });
});

describe("parseCodexTranscript", () => {
  it("skips context, keeps the dialogue and pairs function calls with output", () => {
    const messages = parseCodexTranscript([
      { type: "session_meta", payload: { id: "s" } },
      { type: "response_item", timestamp: "2026-12-12T10:00:00Z", payload: { type: "message", role: "user", id: "c", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } },
      { type: "response_item", timestamp: "2026-12-12T10:00:01Z", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "regras" }] } },
      { type: "response_item", timestamp: "2026-12-12T10:00:02Z", payload: { type: "message", role: "user", id: "u", content: [{ type: "input_text", text: "Rode os testes" }] } },
      { type: "response_item", timestamp: "2026-12-12T10:00:03Z", payload: { type: "function_call", id: "f", name: "shell", arguments: JSON.stringify({ command: ["npm", "test"] }), call_id: "call1" } },
      { type: "response_item", timestamp: "2026-12-12T10:00:04Z", payload: { type: "function_call_output", call_id: "call1", output: JSON.stringify({ output: "1 failed", metadata: { exit_code: 1 } }) } },
      { type: "response_item", timestamp: "2026-12-12T10:00:05Z", payload: { type: "message", role: "assistant", id: "r", content: [{ type: "output_text", text: "Um teste falhou." }] } },
    ], "pane");
    expect(messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "Rode os testes"],
      ["agent", "Um teste falhou."],
    ]);
    expect(messages[1].steps?.[0]).toMatchObject({ id: "call1", name: "shell", summary: "npm test", status: "error" });
  });
});

describe("transcript files", () => {
  it.skipIf(process.platform === "win32")("resumes a Claude transcript saved under the physical directory of a linked project", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-linked-"));
    temp.push(root);
    const project = path.join(root, "physical");
    const cwd = path.join(root, "linked");
    fs.mkdirSync(project);
    fs.symlinkSync(project, cwd, "dir");
    const dir = claudeProjectDir(fs.realpathSync.native(project), root);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "session.jsonl");
    fs.writeFileSync(file, "{}\n");
    expect(claudeTranscriptFile({ agent: "claude", cwd, sessionId: "session", env: { CLAUDE_CONFIG_DIR: root } })).toBe(file);
  });

  it("finds the Claude Code project file and reads only complete JSONL lines", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-chat-"));
    temp.push(root);
    const cwd = path.join(root, "meu projeto");
    const dir = claudeProjectDir(cwd, root);
    expect(path.basename(dir)).toMatch(/^[A-Za-z0-9-]+$/);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "abc-123.jsonl");
    fs.writeFileSync(file, `${JSON.stringify({ a: 1 })}\n{"parcial":`);
    expect(claudeTranscriptFile({ agent: "claude", cwd, sessionId: "abc-123", env: { CLAUDE_CONFIG_DIR: root } })).toBe(file);
    expect(claudeTranscriptFile({ agent: "claude", cwd, sessionId: "../fora", env: { CLAUDE_CONFIG_DIR: root } })).toBeUndefined();
    expect(readJsonlTail(file)).toEqual([{ a: 1 }]);
    expect(readJsonlTail(path.join(root, "nao-existe.jsonl"))).toEqual([]);
  });

  it("summarizes tool input in one line", () => {
    expect(summarizeToolInput("Grep", { pattern: "foo\nbar" })).toBe("foo bar");
    expect(summarizeToolInput("x", "texto livre")).toBe("texto livre");
    expect(summarizeToolInput("x", { other: 1 })).toBe('{"other":1}');
  });
});
