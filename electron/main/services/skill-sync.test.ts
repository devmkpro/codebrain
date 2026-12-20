// @vitest-environment node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIRROR_MARKER, harnessSkillHomes, syncSkills } from "./skill-sync";
import { userRoleSkillDirs } from "./role-skills";

describe("skills do Codebrain em todos os harness", () => {
  let home: string;
  const at = (...parts: string[]) => path.join(home, ...parts);
  const skill = (dir: string, name: string, body = "corpo") => {
    fs.mkdirSync(path.join(dir, "references"), { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: faz ${name}\n---\n${body}\n`);
    fs.writeFileSync(path.join(dir, "references", "guia.md"), "guia");
  };
  const homes = () => harnessSkillHomes({ LOCALAPPDATA: at("local") }, home, [{ cli: "claude", dir: at(".claude", "skills") }, { cli: "codex", dir: at(".codex", "skills") }]);
  const sync = (skip?: (name: string) => boolean) => syncSkills({ source: at(".codebrain", "skills"), homes: homes(), shared: at(".agents", "skills"), skip });
  const has = (...parts: string[]) => fs.existsSync(at(...parts, "SKILL.md"));

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "cb-sync-"));
    for (const dir of [".claude", ".codex", ".gemini", ".kimi-code", ".kiro", ".config/opencode"]) fs.mkdirSync(at(dir), { recursive: true });
    skill(at(".codebrain", "skills", "dono--repo--revisar"), "revisar");
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("todo harness instalado enxerga a skill uma vez só, e quem não está instalado não ganha pasta", async () => {
    await sync();
    for (const harness of homes()) expect([harness.id, harness.reads.filter(dir => fs.existsSync(path.join(dir, "revisar", "SKILL.md"))).length > 0]).toEqual([harness.id, true]);
    // Codex, Gemini e Kimi leem a pasta compartilhada; Claude Code e Kiro têm a própria.
    expect([has(".agents/skills/revisar"), has(".claude/skills/revisar"), has(".kiro/skills/revisar")]).toEqual([true, true, true]);
    expect([has(".codex/skills/revisar"), has(".gemini/skills/revisar"), has(".kimi-code/skills/revisar"), has(".config/opencode/skills/revisar")]).toEqual([false, false, false, false]);
    expect(fs.readFileSync(at(".kiro/skills/revisar/references/guia.md"), "utf8")).toBe("guia");
    expect(fs.existsSync(at(".cursor"))).toBe(false);
    expect((await sync()).written).toBe(0);
  });

  it("não duplica para quem já tem a skill nem toca na versão do usuário", async () => {
    skill(at(".codex", "skills", "minha-revisao"), "revisar", "versão do usuário");
    await sync();
    expect(has(".agents/skills/revisar")).toBe(false);
    expect(has(".gemini/skills/revisar")).toBe(true);
    expect(fs.readdirSync(at(".codex", "skills"))).toEqual(["minha-revisao"]);
    expect(fs.readFileSync(at(".codex/skills/minha-revisao/SKILL.md"), "utf8")).toContain("versão do usuário");
  });

  it("skill que só o Claude Code tem chega aos demais por uma cópia compartilhada, não por uma em cada pasta", async () => {
    fs.mkdirSync(at(".cursor"));
    skill(at(".claude", "skills", "revisar"), "revisar");
    await sync();
    expect([has(".agents/skills/revisar"), has(".codex/skills/revisar"), has(".gemini/skills/revisar"), has(".kimi-code/skills/revisar")]).toEqual([true, false, false, false]);
  });

  it("acompanha atualização, desligamento e remoção, menos nas cópias editadas à mão", async () => {
    await sync();
    fs.appendFileSync(at(".kiro/skills/revisar/SKILL.md"), "anotação minha");
    skill(at(".codebrain", "skills", "dono--repo--revisar"), "revisar", "versão nova maior");
    await sync();
    expect(fs.readFileSync(at(".claude/skills/revisar/SKILL.md"), "utf8")).toContain("versão nova maior");
    expect(fs.readFileSync(at(".kiro/skills/revisar/SKILL.md"), "utf8")).toContain("anotação minha");

    await sync(name => name === "revisar");
    expect(has(".claude/skills/revisar")).toBe(false);
    await sync();
    expect(has(".claude/skills/revisar")).toBe(true);

    fs.rmSync(at(".codebrain", "skills", "dono--repo--revisar"), { recursive: true });
    await sync();
    expect([has(".claude/skills/revisar"), has(".agents/skills/revisar"), has(".kiro/skills/revisar")]).toEqual([false, false, true]);
  });

  it("sem conseguir ler a origem, não apaga nada", async () => {
    await sync();
    fs.renameSync(at(".codebrain", "skills"), at(".codebrain", "fora"));
    expect(await sync()).toEqual({ written: 0, removed: 0, kept: 0 });
    expect(fs.existsSync(at(".claude/skills/revisar", MIRROR_MARKER))).toBe(true);
  });

  it("completa o cabeçalho que os harness exigem", async () => {
    const dir = at(".codebrain", "skills", "antiga");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "SKILL.md"), "Faça assim.");
    fs.writeFileSync(path.join(dir, "skill.json"), JSON.stringify({ id: "antiga", description: "Skill antiga" }));
    await sync();
    expect(fs.readFileSync(at(".claude/skills/antiga/SKILL.md"), "utf8")).toBe('---\nname: "antiga"\ndescription: "Skill antiga"\n---\n\nFaça assim.\n');
  });

  it("as cb-* vão para a pasta que o Kimi Code lê e não se repetem em quem lê a do Claude Code", () => {
    const dirs = userRoleSkillDirs({ LOCALAPPDATA: at("local") }, home).map(dir => path.relative(home, dir).split(path.sep).join("/"));
    expect(dirs).toContain(".kimi-code/skills");
    expect(dirs).not.toContain(".kimi/skills");
    expect(dirs).not.toContain(".config/opencode/skills");
  });
});
