// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  applyFolderAccess,
  claudeRulePath,
  folderAccessSupport,
  FULL_ACCESS,
  mergeClaudeSettingsArg,
  normalizeFolderAccess,
} from "./folder-access";

/* O que estes testes provam: sem política nada muda (os panes de hoje
   continuam idênticos); com política, cada CLI recebe exatamente as flags que
   o --help dele documenta; pastas ruins saem sem impedir o início; e flags
   explícitas do chamador nunca são sobrescritas. */

const WIN = "win32" as const;
const CWD = "C:\\proj\\app";
const exists = (dir: string) => !dir.toLowerCase().includes("nao-existe");

describe("normalizeFolderAccess", () => {
  it("sem política é acesso total, como hoje", () => {
    expect(normalizeFolderAccess(undefined, CWD).policy).toEqual(FULL_ACCESS);
    expect(normalizeFolderAccess({ mode: "bogus" as never, folders: [] }, CWD).policy).toEqual(FULL_ACCESS);
  });

  it("limpa a lista: relativa, inexistente, o próprio workspace e repetidas", () => {
    const { policy, warnings } = normalizeFolderAccess(
      {
        mode: "workspace-plus",
        folders: [
          { path: "relativa\\pasta", access: "read" },
          { path: "C:\\nao-existe", access: "write" },
          { path: CWD, access: "write" },
          { path: "C:\\docs\\", access: "read" },
          { path: "c:\\docs", access: "write" },
        ],
      },
      CWD,
      exists,
      WIN,
    );
    expect(policy.folders).toHaveLength(1);
    expect(policy.folders[0]?.access).toBe("write");
    expect(warnings).toEqual(["folderAccess.warning.invalidPath", "folderAccess.warning.missingFolder"]);
  });

  it("fora de workspace-plus a lista é ignorada", () => {
    const { policy } = normalizeFolderAccess({ mode: "workspace", folders: [{ path: "C:\\docs", access: "write" }] }, CWD, exists);
    expect(policy).toEqual({ mode: "workspace", folders: [] });
  });
});

describe("claudeRulePath", () => {
  it("usa o formato das regras do Claude Code", () => {
    expect(claudeRulePath("C:\\Users\\ana\\docs", WIN)).toBe("//c/Users/ana/docs");
    expect(claudeRulePath("D:\\", WIN)).toBe("//d");
    expect(claudeRulePath("/home/ana/docs", "linux")).toBe("//home/ana/docs");
  });
});

describe("folderAccessSupport", () => {
  it("diz o que cada CLI realmente garante", () => {
    expect(folderAccessSupport("codex")).toMatchObject({ level: "partial", readOnlyFolders: true, noteKey: "folderAccess.note.codex" });
    expect(folderAccessSupport("claude", WIN)).toMatchObject({ level: "partial", noteKey: "folderAccess.note.claude.windows" });
    expect(folderAccessSupport("openclaude", "linux").noteKey).toBe("folderAccess.note.claude");
    expect(folderAccessSupport("gemini")).toMatchObject({ level: "partial", readOnlyFolders: false });
    expect(folderAccessSupport("kiro").level).toBe("none");
    expect(folderAccessSupport(undefined).level).toBe("none");
  });
});

describe("applyFolderAccess", () => {
  it("acesso total não toca nos argumentos de Claude e Codex", () => {
    for (const agent of ["claude", "openclaude", "codex", "kimi"]) {
      const result = applyFolderAccess({ agent, policy: undefined, cwd: CWD, args: ["--model", "x"], platform: WIN });
      expect(result.args).toEqual(["--model", "x"]);
      expect(result.claudePermissions).toBeUndefined();
      expect(result.warnings).toEqual([]);
    }
  });

  it("acesso total no Gemini inclui a pasta pessoal", () => {
    const result = applyFolderAccess({ agent: "gemini", policy: FULL_ACCESS, cwd: CWD, args: [], platform: WIN, home: "C:\\Users\\ana" });
    expect(result.args).toEqual(["--include-directories", "C:\\Users\\ana"]);
  });

  it("Claude: edita só no workspace e nas pastas de escrita, sem pedir aprovação, e trava as só-leitura", () => {
    const result = applyFolderAccess({
      agent: "claude",
      policy: {
        mode: "workspace-plus",
        folders: [
          { path: "C:\\docs", access: "read" },
          { path: "C:\\saida", access: "write" },
        ],
      },
      cwd: CWD,
      args: [],
      mcpServerNames: ["codebrain", "github"],
      platform: WIN,
      exists,
    });
    expect(result.args).toEqual(["--permission-mode", "dontAsk", "--add-dir", "C:\\docs", "--add-dir", "C:\\saida"]);
    expect(result.claudePermissions).toEqual({
      allow: ["Bash", "WebFetch", "WebSearch", "Edit(//c/proj/app/**)", "Edit(//c/saida/**)", "mcp__codebrain", "mcp__github"],
      deny: ["Edit(//c/docs/**)"],
      blockWritesOutsideWorkingDirectories: true,
    });
  });

  it("Claude: só o workspace, sem pastas extras", () => {
    const result = applyFolderAccess({ agent: "openclaude", policy: { mode: "workspace", folders: [] }, cwd: CWD, args: [], platform: WIN });
    expect(result.args).toEqual(["--permission-mode", "dontAsk"]);
    expect(result.claudePermissions?.deny).toEqual([]);
    expect(result.claudePermissions?.allow).toContain("Edit(//c/proj/app/**)");
  });

  it("Codex: sandbox de escrita no workspace e --add-dir só para pastas de escrita", () => {
    const result = applyFolderAccess({
      agent: "codex",
      policy: {
        mode: "workspace-plus",
        folders: [
          { path: "C:\\docs", access: "read" },
          { path: "C:\\saida", access: "write" },
        ],
      },
      cwd: CWD,
      args: ["--no-alt-screen"],
      platform: WIN,
      exists,
    });
    expect(result.args).toEqual(["--no-alt-screen", "--sandbox", "workspace-write", "--ask-for-approval", "never", "--add-dir", "C:\\saida"]);
  });

  it("Gemini: inclui as pastas, avisa que não separa leitura e corta em 5", () => {
    const folders = Array.from({ length: 7 }, (_, index) => ({ path: `C:\\p${index}`, access: "read" as const }));
    const result = applyFolderAccess({ agent: "gemini", policy: { mode: "workspace-plus", folders }, cwd: CWD, args: [], platform: WIN, exists });
    expect(result.args).toEqual(["--include-directories", "C:\\p0,C:\\p1,C:\\p2,C:\\p3,C:\\p4"]);
    expect(result.warnings).toEqual(["folderAccess.warning.tooManyFolders", "folderAccess.warning.readOnlyNotEnforced"]);
  });

  it("CLI sem mecanismo: avisa e passa a regra como instrução", () => {
    const result = applyFolderAccess({ agent: "kiro", policy: { mode: "workspace", folders: [] }, cwd: CWD, args: ["chat"], platform: WIN });
    expect(result.args).toEqual(["chat"]);
    expect(result.warnings).toEqual(["folderAccess.warning.notEnforced"]);
    expect(result.instructionNote).toContain(CWD);
  });

  it("flag explícita do chamador vence a política", () => {
    const claude = applyFolderAccess({ agent: "claude", policy: { mode: "workspace", folders: [] }, cwd: CWD, args: ["--permission-mode", "plan"], platform: WIN });
    expect(claude.args).toEqual(["--permission-mode", "plan"]);
    expect(claude.claudePermissions).toBeUndefined();
    expect(claude.warnings).toEqual(["folderAccess.warning.overridden"]);
    const codex = applyFolderAccess({ agent: "codex", policy: { mode: "workspace", folders: [] }, cwd: CWD, args: ["-s", "read-only"], platform: WIN });
    expect(codex.args).toEqual(["-s", "read-only"]);
  });

  it("não mexe no que vem depois de --", () => {
    const result = applyFolderAccess({ agent: "codex", policy: { mode: "workspace", folders: [] }, cwd: CWD, args: ["--", "--sandbox é texto"], platform: WIN });
    expect(result.args).toEqual(["--sandbox", "workspace-write", "--ask-for-approval", "never", "--", "--sandbox é texto"]);
  });
});

describe("mergeClaudeSettingsArg", () => {
  const permissions = { allow: ["Bash"], deny: ["Edit(//c/docs/**)"], blockWritesOutsideWorkingDirectories: true };

  it("funde no --settings que já existe, mantendo modelo e regras", () => {
    const args = ["--settings", JSON.stringify({ model: "opus", permissions: { allow: ["Read"], deny: ["Bash"] } })];
    const merged = mergeClaudeSettingsArg(args, permissions);
    expect(merged).toHaveLength(2);
    expect(JSON.parse(merged[1]!)).toEqual({
      model: "opus",
      permissions: { allow: ["Read", "Bash"], deny: ["Bash", "Edit(//c/docs/**)"], blockWritesOutsideWorkingDirectories: true },
    });
  });

  it("acrescenta --settings quando não há", () => {
    const merged = mergeClaudeSettingsArg(["--model", "x"], permissions);
    expect(merged.slice(0, 3)).toEqual(["--model", "x", "--settings"]);
    expect(JSON.parse(merged[3]!).permissions.blockWritesOutsideWorkingDirectories).toBe(true);
  });

  it("não reescreve um --settings que aponta para arquivo", () => {
    expect(mergeClaudeSettingsArg(["--settings", "C:\\meu.json"], permissions)).toEqual(["--settings", "C:\\meu.json"]);
  });
});
