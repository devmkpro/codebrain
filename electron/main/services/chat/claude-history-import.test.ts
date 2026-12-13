// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ClaudeHistoryImport } from "./claude-history-import";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
it("imports selected synthetic messages independently and retrieves them after restart", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")); dirs.push(root);
  const source = path.join(root, "fixture.jsonl");
  const input = [
    { type: "user", uuid: "u1", timestamp: "2026-01-01T00:00:00Z", message: { content: "Hello" } },
    { type: "assistant", uuid: "a1", timestamp: "2026-01-01T00:00:01Z", message: { content: [{ type: "text", text: "Hi" }] } },
  ].map((row) => JSON.stringify(row)).join("\n");
  fs.writeFileSync(source, input);
  const dir = path.join(root, "imports");
  const service = new ClaudeHistoryImport(dir);
  const first = service.importFile(source, "claude");
  const second = service.importFile(source, "openclaude");
  expect(first.id).not.toBe(second.id);
  expect(new ClaudeHistoryImport(dir).read(first.id)?.messages.map((m) => [m.role, m.text])).toEqual([["user", "Hello"], ["agent", "Hi"]]);
  expect(service.list()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: first.id, provider: "claude", messageCount: 2 }),
    expect.objectContaining({ id: second.id, provider: "openclaude", messageCount: 2 }),
  ]));
  expect(fs.readFileSync(source, "utf8")).toBe(input);
  expect(service.read("../fixture")).toBeNull();
});
it("rejects malformed or unsupported data without writing an import", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")); dirs.push(root);
  const source = path.join(root, "fixture.jsonl"); const dir = path.join(root, "imports");
  fs.writeFileSync(source, "{invalid");
  expect(() => new ClaudeHistoryImport(dir).importFile(source, "claude")).toThrow();
  expect(fs.existsSync(dir)).toBe(false);
});

it("rejects invalid UTF-8 without silently replacing message content", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")); dirs.push(root);
  const source = path.join(root, "invalid.jsonl"); const dir = path.join(root, "imports");
  fs.writeFileSync(source, Buffer.concat([Buffer.from('{"type":"user","message":{"content":"'), Buffer.from([0xff]), Buffer.from('"}}')]));
  expect(() => new ClaudeHistoryImport(dir).importFile(source, "claude")).toThrow(/UTF-8/);
  expect(fs.existsSync(dir)).toBe(false);
});

it("rejects oversized transcripts without creating a destination", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")); dirs.push(root);
  const source = path.join(root, "large.jsonl"); const dir = path.join(root, "imports");
  const fd = fs.openSync(source, "w");
  try { fs.ftruncateSync(fd, 8 * 1024 * 1024 + 1); } finally { fs.closeSync(fd); }
  expect(() => new ClaudeHistoryImport(dir).importFile(source, "claude")).toThrow(/8 MB/);
  expect(fs.existsSync(dir)).toBe(false);
});

it("lists only valid saved imports and ignores malformed files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")); dirs.push(root);
  const service = new ClaudeHistoryImport(path.join(root, "imports"));
  expect(service.list()).toEqual([]);
  const source = path.join(root, "source.jsonl");
  fs.writeFileSync(source, JSON.stringify({ type: "user", uuid: "u", message: { content: "Fixture" } }));
  const saved = service.importFile(source, "claude");
  fs.writeFileSync(path.join(root, "imports", "bad.json"), "invalid");
  expect(service.list()).toEqual([{ id: saved.id, provider: "claude", importedAt: saved.importedAt, messageCount: 1 }]);
  expect(service.read(saved.id)?.messages[0].text).toBe("Fixture");
});

it("imports and retrieves a synthetic Codex rollout independently", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")); dirs.push(root);
  const source = path.join(root, "codex.jsonl");
  fs.writeFileSync(source, [
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Hello" }] } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Hi" }] } },
  ].map((row) => JSON.stringify(row)).join("\n"));
  const service = new ClaudeHistoryImport(path.join(root, "imports"));
  const imported = service.importFile(source, "codex");
  expect(service.read(imported.id)?.messages.map((message) => [message.role, message.text])).toEqual([["user", "Hello"], ["agent", "Hi"]]);
  expect(service.list()).toEqual([expect.objectContaining({ id: imported.id, provider: "codex", messageCount: 2 })]);
});
