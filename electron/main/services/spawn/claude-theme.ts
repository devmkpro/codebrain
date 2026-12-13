/**
 * Tema do Claude Code antes de abrir o CLI (C1.5).
 *
 * Na primeira execução o Claude Code mostra "Choose the text style…". Com
 * `"theme"` no arquivo global dele, a tela não aparece. Esta função só
 * acrescenta `"theme":"dark"` quando a chave falta: o resto do texto fica
 * byte a byte igual, a escrita é atômica (temporário + rename) e nada é
 * gravado se o arquivo for ilegível ou mudar durante a escrita.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Arquivo global do Claude Code: `$CLAUDE_CONFIG_DIR/.claude.json` ou `~/.claude.json`. */
export function claudeGlobalConfigFile(env: Record<string, string | undefined> = process.env, home = os.homedir()): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim();
  return dir ? path.join(dir, ".claude.json") : path.join(home, ".claude.json");
}

export type ClaudeThemeResult = "absent" | "added" | "present" | "skipped";

/** Insere `"theme":"dark"` logo depois do `{` inicial, sem reformatar o resto. */
export function withDarkTheme(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  if ("theme" in (parsed as Record<string, unknown>)) return text;
  const open = text.indexOf("{");
  const rest = text.slice(open + 1);
  const empty = rest.trim().startsWith("}");
  // Mantém o estilo do arquivo: indentação da primeira chave, quando houver.
  const indent = /^\r?\n([ \t]+)/.exec(rest)?.[1];
  const newline = rest.startsWith("\r\n") ? "\r\n" : "\n";
  const entry = indent !== undefined ? `${newline}${indent}"theme": "dark"` : `"theme":"dark"`;
  return `${text.slice(0, open + 1)}${entry}${empty ? "" : ","}${rest}`;
}

export function ensureClaudeTheme(file: string): ClaudeThemeResult {
  try {
    let before: fs.Stats | null = null;
    let text: string | null = null;
    try {
      before = fs.statSync(file);
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      // Sem arquivo: o Claude nunca rodou e cria o dele; a tela de tema fica com o reenvio do chat.
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "skipped";
    }
    if (text === null) return "absent";
    const next = withDarkTheme(text.replace(/^\uFEFF/, ""));
    if (next === null) return "skipped";
    if (text !== null && next === text.replace(/^\uFEFF/, "")) return "present";
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.codebrain-${process.pid}-${Date.now()}.tmp`;
    fs.writeFileSync(temp, (text?.startsWith("\uFEFF") ? "\uFEFF" : "") + next, { encoding: "utf8", flag: "wx", ...(before ? { mode: before.mode } : {}) });
    try {
      // Outro processo (um Claude Code aberto) gravou no meio: desiste, não sobrescreve.
      if (before) {
        const now = fs.statSync(file);
        if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) {
          fs.rmSync(temp, { force: true });
          return "skipped";
        }
      } else if (fs.existsSync(file)) {
        fs.rmSync(temp, { force: true });
        return "skipped";
      }
      fs.renameSync(temp, file);
    } catch {
      fs.rmSync(temp, { force: true });
      return "skipped";
    }
    return "added";
  } catch {
    return "skipped";
  }
}
