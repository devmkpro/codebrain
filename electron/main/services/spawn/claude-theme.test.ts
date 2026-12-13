import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeGlobalConfigFile, ensureClaudeTheme, withDarkTheme } from "./claude-theme";

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-theme-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe("tema do Claude Code antes do spawn", () => {
  it("acrescenta só a chave theme, sem mudar o resto do texto", () => {
    const original = '{\n  "numStartups": 3,\n  "mcpServers": {\n    "x": { "url": "http://a" }\n  }\n}\n';
    const next = withDarkTheme(original)!;
    expect(next).toBe('{\n  "theme": "dark",\n  "numStartups": 3,\n  "mcpServers": {\n    "x": { "url": "http://a" }\n  }\n}\n');
    expect(JSON.parse(next)).toEqual({ theme: "dark", ...JSON.parse(original) });
    expect(withDarkTheme('{"a":1}')).toBe('{"theme":"dark","a":1}');
    expect(withDarkTheme("{}")).toBe('{"theme":"dark"}');
    expect(withDarkTheme('{"theme":"light"}')).toBe('{"theme":"light"}');
    expect(withDarkTheme("[1]")).toBeNull();
    expect(withDarkTheme("{quebrado")).toBeNull();
  });

  it("grava de forma atômica, respeita o tema existente e nunca mexe num arquivo ilegível", () => {
    const dir = tempDir();
    const file = path.join(dir, ".claude.json");
    expect(ensureClaudeTheme(file)).toBe("absent");
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, '{"theme":"light","userID":"u"}');
    expect(ensureClaudeTheme(file)).toBe("present");
    expect(fs.readFileSync(file, "utf8")).toBe('{"theme":"light","userID":"u"}');
    fs.writeFileSync(file, '{"userID":"u"}');
    expect(ensureClaudeTheme(file)).toBe("added");
    expect(fs.readFileSync(file, "utf8")).toBe('{"theme":"dark","userID":"u"}');
    fs.writeFileSync(file, "{ilegível");
    expect(ensureClaudeTheme(file)).toBe("skipped");
    expect(fs.readFileSync(file, "utf8")).toBe("{ilegível");
    expect(fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("usa CLAUDE_CONFIG_DIR quando definido", () => {
    expect(claudeGlobalConfigFile({ CLAUDE_CONFIG_DIR: "D:\\perfil" }, "C:\\Users\\u")).toBe(path.join("D:\\perfil", ".claude.json"));
    expect(claudeGlobalConfigFile({}, "C:\\Users\\u")).toBe(path.join("C:\\Users\\u", ".claude.json"));
  });
});
