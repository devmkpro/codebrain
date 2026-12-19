import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileLinkAction } from "./file-links";

describe("arquivo citado na mensagem", () => {
  let dir = "";
  const file = (name: string) => path.join(dir, name);
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb link "));
    for (const name of ["a b.php", "rel.pdf", "x.exe", "run.bat"]) fs.writeFileSync(file(name), "");
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("abre código no editor, na linha citada", () => {
    const action = fileLinkAction({ path: "a b.php", line: 76 }, [undefined, dir], "vscode");
    expect(action).toMatchObject({ kind: "editor", file: file("a b.php") });
    expect((action as { url: string }).url).toMatch(/^vscode:\/\/file\/.*\/a%20b\.php:76$/);
  });

  it("sem editor, nunca executa: programas e scripts aparecem na pasta", () => {
    expect(["x.exe", "run.bat", "a b.php"].map((name) => fileLinkAction({ path: file(name) }, [], null).kind)).toEqual(["reveal", "reveal", "reveal"]);
    expect(fileLinkAction({ path: file("x.exe") }, [], "vscode").kind).toBe("reveal");
    expect(fileLinkAction({ path: file("rel.pdf") }, [], null).kind).toBe("open");
    expect(fileLinkAction({ path: dir }, [], null).kind).toBe("folder");
  });

  it("recusa o que não existe e caminhos de rede", () => {
    expect(["nada.ts", "\\\\servidor\\c$\\x.txt", "//servidor/x.txt", ""].map((name) => fileLinkAction({ path: name }, [dir], "vscode").kind)).toEqual(["missing", "missing", "missing", "missing"]);
  });
});
