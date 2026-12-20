// @vitest-environment node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentFromImport } from "./local-import-agents";
import type { ImportedAgent } from "./local-import-types";
import { createLocalImports, localRoots, localSources } from "./local-imports";
import { MIRROR_MARKER } from "./skill-sync";

describe("importação local", () => {
  let home: string;
  let agents: ImportedAgent[];
  const write = (file: string, text: string) => { const full = path.join(home, file); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); };
  const md = (name: string, body = "Faça.") => `---\nname: ${name}\ndescription: sobre ${name}\n---\n${body}\n`;
  const make = (folder: string | null = null) => createLocalImports(chosen => ({ ...localRoots(home, chosen ?? folder), onAgent: agent => agents.push(agent) }));
  const summary = async (folder?: string) => (await make().scan(folder)).items.filter(item => item.kind !== "mcp").map(item => `${item.kind}:${item.name}:${item.source}:${item.project ?? "-"}:${item.status}`).sort();

  beforeEach(() => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", ""); vi.stubEnv("CODEX_HOME", ""); vi.stubEnv("XDG_CONFIG_HOME", "");
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cb-import-")));
    vi.stubEnv("LOCALAPPDATA", path.join(home, "local"));
    agents = [];
  });
  afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(home, { recursive: true, force: true }); });

  it("acha skills e agentes de qualquer harness instalado, sem projeto aberto", async () => {
    write(".claude/skills/revisar/SKILL.md", md("revisar"));
    write(".gemini/skills/traduzir/SKILL.md", md("traduzir"));
    write(".gemini/agents/pesquisador.md", md("pesquisador"));
    write(".copilot/agents/testador.agent.md", "---\ndescription: testa\nskills: revisar, traduzir\n---\nTeste.\n");
    write(".agents/skills/comum/SKILL.md", md("comum"));
    expect(await summary()).toEqual([
      "agent:pesquisador:gemini:-:available", "agent:testador:copilot:-:available",
      "skill:comum:agents:-:available", "skill:revisar:claude:-:available", "skill:traduzir:gemini:-:available",
    ]);
  });

  it("num computador sem nenhum harness, responde vazio em vez de falhar", async () => {
    expect(await make().scan()).toEqual({ ok: true, items: [] });
  });

  it("com projeto, soma as pastas dele e o agente fica ligado a esse projeto", async () => {
    write("loja/.claude/agents/caixa.md", md("caixa", "Cuide do caixa."));
    write("loja/.agents/skills/estoque/SKILL.md", md("estoque"));
    const project = path.join(home, "loja");
    expect(await summary(project)).toEqual(["agent:caixa:claude:loja:available", "skill:estoque:agents:loja:available"]);
    const imports = make();
    const { items } = await imports.scan(project);
    expect((await imports.apply(items.map(item => item.id), project)).imported).toHaveLength(2);
    expect(agents).toEqual([expect.objectContaining({ name: "caixa", cli: "claude", project, instructions: "Cuide do caixa." })]);
    expect((await summary(project)).every(item => item.endsWith(":existing"))).toBe(true);
  });

  it("não oferece de volta o que o próprio Codebrain distribuiu", async () => {
    write(".claude/skills/minha/SKILL.md", md("minha"));
    write(`.claude/skills/minha/${MIRROR_MARKER}`, "{}");
    write(".claude/skills/cb-evidence/SKILL.md", md("cb-evidence"));
    expect(await summary()).toEqual([]);
  });

  it("sugere primeiro a versão do Claude Code e depois a do Codex", () => {
    expect(localSources(home).slice(0, 2).map(source => source.id)).toEqual(["claude", "codex"]);
  });

  it("o agente importado não repete nome e instrução longa aponta para o arquivo", () => {
    const agent: ImportedAgent = { name: "Revisor", description: "d", instructions: "x".repeat(20_001), file: "C:/a/AGENT.md", cli: "codex", project: null };
    expect(agentFromImport(agent, [{ name: "revisor" }])).toBeNull();
    expect(agentFromImport(agent, [])).toMatchObject({ name: "Revisor", cli: "codex", workspacePath: null, instructions: expect.stringContaining("C:/a/AGENT.md") });
  });
});
