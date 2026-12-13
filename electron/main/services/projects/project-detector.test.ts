// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectProjects, matchesProjectQuery, withRecents } from "./project-detector";

let home: string;
const repo = (...parts: string[]) => {
  const dir = path.join(home, ...parts);
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  return dir;
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cb-projects-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("detecção de projetos (AUTO.md)", () => {
  it("acha repositórios git nas pastas usuais, sem entrar neles nem em node_modules", () => {
    const loja = repo("Documents", "Projetos", "loja");
    const site = repo("Desktop", "clientes", "site");
    repo("Documents", "Projetos", "loja", "packages", "interno"); // dentro de outro repo: ignorado
    repo("Documents", "Projetos", "node_modules", "lib"); // node_modules: ignorado
    repo("Documents", "Projetos", ".oculto"); // pasta oculta: ignorada
    repo("Downloads", "fora"); // fora das raízes: ignorado
    const result = detectProjects({ home });
    expect(result.detected.map((item) => item.path).sort()).toEqual([loja, site].sort());
    expect(result.roots).toContain(path.join(home, "Documents", "Projetos"));
    expect(result.detected.every((item) => item.git && item.exists)).toBe(true);
  });

  it("respeita a profundidade e o teto de resultados", () => {
    repo("projects", "a", "b", "c", "fundo");
    for (let i = 0; i < 5; i += 1) repo("source", `r${i}`);
    expect(detectProjects({ home }).detected.some((item) => item.name === "fundo")).toBe(false);
    const limited = detectProjects({ home, limit: 3 });
    expect(limited.detected).toHaveLength(3);
    expect(limited.truncated).toBe(true);
  });

  it("recentes vêm primeiro, sem repetir nos detectados, e os apagados são marcados", () => {
    const loja = repo("Documents", "Projetos", "loja");
    const gone = path.join(home, "apagado");
    const result = detectProjects({ home, recents: [loja, gone, loja] });
    expect(result.recent.map((item) => [item.name, item.exists])).toEqual([["loja", true], ["apagado", false]]);
    expect(result.detected).toHaveLength(0);
    expect(withRecents(detectProjects({ home }), [loja]).detected).toHaveLength(0);
  });

  it("HOME vazio não quebra e devolve listas vazias", () => {
    expect(detectProjects({ home })).toEqual({ recent: [], detected: [], roots: [], truncated: false });
  });

  it("busca sem acento e sem caixa, por nome ou caminho", () => {
    expect(matchesProjectQuery({ name: "Logística", path: "D:/x/Logística" }, "logist")).toBe(true);
    expect(matchesProjectQuery({ name: "api", path: "D:/clientes/acme/api" }, "acme api")).toBe(true);
    expect(matchesProjectQuery({ name: "api", path: "D:/a" }, "loja")).toBe(false);
  });
});
