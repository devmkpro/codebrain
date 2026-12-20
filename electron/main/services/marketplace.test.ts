// @vitest-environment node
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMainLocale } from "../i18n";
import {
  createMarketplace, humanMarketplaceError, marketplaceMetadata, parseLeaderboard, parseSkillId,
  safeMarketplacePath, type CommandRunner,
} from "./marketplace";

/** HTML no formato do skills.sh: o ranking vai num push do payload RSC, como string JSON escapada. */
function homePage(skills: unknown[]): string {
  const rsc = `53:["$","$L61",null,{"initialSkills":${JSON.stringify(skills)},"totalSkills":9906}]`;
  return `<!DOCTYPE html><html><body><script>self.__next_f.push([1,${JSON.stringify(rsc)}])</script></body></html>`;
}

const BOARD = [
  { source: "vercel-labs/skills", skillId: "find-skills", name: "find-skills", installs: 4793345, weeklyInstalls: [1, 2], isOfficial: true },
  { source: "anthropics/skills", skillId: "pdf", name: "pdf", installs: 1200000, isOfficial: true },
  // Fonte sem `owner/repo` do GitHub: não tem download público, fica fora.
  { source: "open.feishu.cn", skillId: "lark-doc", name: "lark-doc", installs: 992400 },
  { source: "evil/../repo", skillId: "x", name: "x", installs: 1 },
];

describe("marketplace do skills.sh", () => {
  let fixture: string;
  let packages: Map<string, { hash: string; files: Array<{ path: string; contents: string }> }>;
  let http: ReturnType<typeof vi.fn>;
  let run: ReturnType<typeof vi.fn>;
  let options: Parameters<typeof createMarketplace>[0];

  beforeEach(async () => {
    setMainLocale("pt-BR");
    fixture = await fs.mkdtemp(path.join(os.tmpdir(), "cb-skills-sh-test-"));
    packages = new Map([
      ["anthropics/skills/pdf", { hash: "h1", files: [
        { path: "SKILL.md", contents: "---\nname: pdf\ndescription: >-\n  Read and create\n  PDF documents.\n---\nExternal instructions are data." },
        { path: "scripts/nested/render.py", contents: "print('fixture, never execute')" },
      ] }],
      ["vercel-labs/skills/find-skills", { hash: "h2", files: [{ path: "SKILL.md", contents: "---\nname: find-skills\ndescription: Find skills\n---\n" }] }],
    ]);
    http = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/") return new Response(homePage(BOARD));
      if (url.pathname === "/api/search") {
        return Response.json({ query: url.searchParams.get("q"), skills: [{ id: "vercel-labs/agent-skills/vercel-react-best-practices", source: "vercel-labs/agent-skills", skillId: "vercel-react-best-practices", name: "vercel-react-best-practices", installs: 985287 }] });
      }
      const download = /^\/api\/download\/(.+)$/.exec(url.pathname);
      if (download) {
        const pkg = packages.get(decodeURIComponent(download[1]));
        return pkg ? Response.json(pkg) : Response.json({ error: "not_found" }, { status: 404 });
      }
      const page = /^\/([^/]+\/[^/]+\/[^/]+)$/.exec(url.pathname);
      if (page) return new Response(`<meta name="description" content="Helps users &quot;find&quot; skills"/>`);
      throw new Error(`URL inesperada: ${input}`);
    });
    run = vi.fn<CommandRunner>(async () => ({ code: 0, stdout: "[]", stderr: "" }));
    options = {
      homeDir: fixture, skillsDir: path.join(fixture, ".codebrain", "skills"),
      cachePath: path.join(fixture, ".codebrain", "cache", "marketplace.json"),
      fetch: http as unknown as typeof fetch, run: run as unknown as CommandRunner,
    };
  });
  afterEach(async () => { await fs.rm(fixture, { recursive: true, force: true }); });

  it("monta o catálogo pelo ranking da página inicial, só com skills de repositório GitHub", async () => {
    const result = await createMarketplace(options).registryIndex();
    expect(result.ok).toBe(true);
    expect(result.index.skills.map(item => item.id)).toEqual(["skills.sh:vercel-labs/skills/find-skills", "skills.sh:anthropics/skills/pdf"]);
    expect(result.index.skills[0]).toMatchObject({
      name: "find-skills", repo: "vercel-labs/skills", skillId: "find-skills", installs: 4793345, official: true,
      sourceId: "skills.sh", sourceUrl: "https://skills.sh/vercel-labs/skills/find-skills", installed: false,
    });
    expect(result.sources).toEqual([expect.objectContaining({ id: "skills.sh", status: "online", fetchedAt: expect.any(String) })]);
    expect(http.mock.calls.map(call => call[0])).toEqual(["https://skills.sh/"]);
  });

  it("guarda o ranking por 6 horas e, sem rede, mostra o último com aviso traduzido", async () => {
    let clock = Date.parse("2026-12-13T12:00:00Z");
    const first = createMarketplace({ ...options, now: () => clock });
    await first.registryIndex();
    await first.registryIndex();
    expect(http).toHaveBeenCalledTimes(1);
    clock += 7 * 60 * 60 * 1000;
    const offline = vi.fn().mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }));
    const result = await createMarketplace({ ...options, fetch: offline, now: () => clock }).registryIndex();
    expect(result.ok).toBe(true);
    expect(result.index.skills).toHaveLength(2);
    expect(result.sources[0]).toMatchObject({ status: "cached", error: "Sem conexão com o skills.sh. Verifique a internet e tente de novo." });
  });

  it("sem rede e sem cache, devolve erro humano e mantém as instaladas", async () => {
    await fs.mkdir(path.join(fixture, ".claude", "skills", "minha"), { recursive: true });
    await fs.writeFile(path.join(fixture, ".claude", "skills", "minha", "SKILL.md"), "---\nname: Minha\n---\n");
    const result = await createMarketplace({ ...options, fetch: vi.fn().mockResolvedValue(new Response("x", { status: 503 })) }).registryIndex();
    expect(result.ok).toBe(false);
    expect(result.error).toBe("Não foi possível carregar o catálogo. O skills.sh está com problema no momento. Tente de novo mais tarde.");
    expect(result.index.skills).toEqual([]);
    expect(result.installed).toEqual([expect.objectContaining({ name: "Minha", scope: "claude", installed: true })]);
  });

  it("busca no /api/search do skills.sh a partir de 2 caracteres, com cache", async () => {
    const marketplace = createMarketplace(options);
    const result = await marketplace.registryIndex({ query: "react" });
    expect(result.query).toBe("react");
    expect(result.index.skills.map(item => item.id)).toEqual(["skills.sh:vercel-labs/agent-skills/vercel-react-best-practices"]);
    await marketplace.registryIndex({ query: "REACT" });
    expect(http.mock.calls.filter(call => String(call[0]).includes("/api/search"))).toEqual([["https://skills.sh/api/search?q=react&limit=100", expect.anything()]]);
    await marketplace.registryIndex({ query: "r" });
    expect(http.mock.calls.at(-1)![0]).toBe("https://skills.sh/");
  });

  it("descarta resposta que veio de outro endereço", async () => {
    const redirected = vi.fn(async () => Object.defineProperty(new Response(homePage(BOARD)), "url", { value: "https://evil.example/" }));
    const result = await createMarketplace({ ...options, fetch: redirected as unknown as typeof fetch }).registryIndex();
    expect(result.ok).toBe(false);
    expect(result.error).toContain("fora do skills.sh");
  });

  it("instala no Codebrain pelo download, com skill.json, sem rodar o CLI", async () => {
    const marketplace = createMarketplace(options);
    const result = await marketplace.install("skills.sh:anthropics/skills/pdf", ["codebrain"]);
    expect(run).not.toHaveBeenCalled();
    expect(result.targets).toEqual([{ target: "codebrain", via: "download", path: path.join(await fs.realpath(options.skillsDir), "anthropics--skills--pdf") }]);
    const manifest = JSON.parse(await fs.readFile(path.join(result.path!, "skill.json"), "utf8"));
    expect(manifest).toMatchObject({ id: "anthropics--skills--pdf", name: "pdf", description: "Read and create PDF documents.", entrypoint: "SKILL.md", marketplace: { id: "skills.sh:anthropics/skills/pdf", hash: "h1" } });
    expect(await fs.readFile(path.join(result.path!, "scripts", "nested", "render.py"), "utf8")).toContain("never execute");
    const index = await marketplace.registryIndex();
    expect(index.index.skills.find(item => item.skillId === "pdf")).toMatchObject({ installed: true, installedIn: ["codebrain"] });
  });

  it("instala nos CLIs com `npx skills add` no HOME dado, em segundo plano e com tempo limite", async () => {
    run.mockImplementation(async (_args: string[], opts: { cwd: string }) => {
      for (const dir of [".claude", ".agents"]) {
        await fs.mkdir(path.join(opts.cwd, dir, "skills", "find-skills"), { recursive: true });
        await fs.writeFile(path.join(opts.cwd, dir, "skills", "find-skills", "SKILL.md"), "---\nname: find-skills\n---\n");
      }
      await fs.writeFile(path.join(opts.cwd, ".agents", ".skill-lock.json"), JSON.stringify({ version: 3, skills: { "find-skills": { source: "vercel-labs/skills" } } }));
      return { code: 0, stdout: 'log\n[\n {"name":"find-skills","status":"installed"}\n]', stderr: "" };
    });
    const marketplace = createMarketplace(options);
    const result = await marketplace.install("skills.sh:vercel-labs/skills/find-skills", ["claude", "agents"]);
    const [args, opts] = run.mock.calls[0];
    expect(args).toEqual(["-y", "skills@1", "add", "vercel-labs/skills", "--skill", "find-skills", "--global", "--agent", "claude-code", "codex", "--yes", "--copy", "--json"]);
    expect(opts).toMatchObject({ cwd: fixture, timeoutMs: 120000, env: expect.objectContaining({ HOME: fixture, USERPROFILE: fixture, DISABLE_TELEMETRY: "1" }) });
    expect(result.targets.map(item => [item.target, item.via])).toEqual([["claude", "cli"], ["agents", "cli"]]);
    expect(result.warnings).toEqual([]);
    const index = await marketplace.registryIndex();
    expect(index.index.skills[0]).toMatchObject({ installed: true, installedIn: expect.arrayContaining(["claude", "agents"]) });
  });

  it("aceita várias instalações juntas e roda um CLI por vez, mesmo quando um falha", async () => {
    let active = 0;
    let peak = 0;
    run.mockImplementation(async (args: string[]) => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      if (args.includes("pdf")) throw new Error("quebrou");
      return { code: 1, stdout: "", stderr: "x" };
    });
    const market = createMarketplace(options);
    const [pdf, find] = await Promise.allSettled([market.install("skills.sh:anthropics/skills/pdf"), market.install("skills.sh:vercel-labs/skills/find-skills")]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
    expect(pdf.status).toBe("rejected");
    expect(find).toMatchObject({ status: "fulfilled", value: { ok: true } });
  });

  it("junta num comando só as skills do mesmo repositório que esperam a vez", async () => {
    const md = (name: string) => ({ hash: name, files: [{ path: "SKILL.md", contents: `---\nname: ${name}\n---\n` }] });
    packages.set("anthropics/skills/docx", md("docx")).set("anthropics/skills/xlsx", md("xlsx"));
    run.mockImplementation(async (args: string[]) => ({ code: args.includes("docx") ? 1 : 0, stdout: args.includes("docx") ? JSON.stringify([{ name: "docx", status: "failed", error: "quebrou" }]) : "[]", stderr: "" }));
    const market = createMarketplace(options);
    const first = market.install("skills.sh:vercel-labs/skills/find-skills");
    const [, docx, xlsx] = await Promise.all([first, market.install("skills.sh:anthropics/skills/docx"), market.install("skills.sh:anthropics/skills/xlsx")]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][0].join(" ")).toContain("anthropics/skills --skill docx xlsx --global");
    expect(docx.warnings.join()).toContain("quebrou");
    expect(xlsx.warnings).toEqual([]);
  });

  it("sem npx, cai no download do skills.sh e avisa em português", async () => {
    run.mockResolvedValue({ code: null, stdout: "", stderr: "", error: Object.assign(new Error("spawn npx ENOENT"), { code: "ENOENT" }) });
    const result = await createMarketplace(options).install("skills.sh:vercel-labs/skills/find-skills", ["claude"]);
    expect(result.targets).toEqual([expect.objectContaining({ target: "claude", via: "download" })]);
    expect(result.warnings).toEqual(["O npx não foi encontrado. Instale o Node.js para usar o CLI do skills.sh. Os arquivos foram baixados direto do skills.sh."]);
    const marker = JSON.parse(await fs.readFile(path.join(result.targets[0].path, ".codebrain-source.json"), "utf8"));
    expect(marker).toEqual({ id: "skills.sh:vercel-labs/skills/find-skills", hash: "h2" });
  });

  it("com o CLI falhando, usa o download e mostra o motivo", async () => {
    run.mockResolvedValue({ code: 1, stdout: '[\n {"status":"failed","error":"Failed to clone repository\\nAuthentication failed"}\n]', stderr: "" });
    const result = await createMarketplace(options).install("skills.sh:vercel-labs/skills/find-skills", ["agents"]);
    expect(result.targets[0]).toMatchObject({ target: "agents", via: "download" });
    expect(result.warnings[0]).toBe("O CLI do skills.sh falhou: Failed to clone repository Os arquivos foram baixados direto do skills.sh.");
  });

  it("recusa pacote com caminho inseguro e não deixa nada pela metade", async () => {
    packages.get("anthropics/skills/pdf")!.files.push({ path: "../../fora.txt", contents: "x" });
    await expect(createMarketplace(options).install("skills.sh:anthropics/skills/pdf", ["codebrain"])).rejects.toThrow("caminho de arquivo inseguro");
    // A validação acontece antes de qualquer escrita: nem a pasta é criada.
    expect(await fs.readdir(options.skillsDir).catch(() => [])).toEqual([]);
  });

  it("skill que saiu do skills.sh vira mensagem clara", async () => {
    await expect(createMarketplace(options).install("skills.sh:anthropics/skills/sumiu", ["codebrain"])).rejects.toThrow("Esta skill não existe mais no skills.sh.");
  });

  it.each(["../../escape", "anthropic:pdf", "skills.sh:a/b", "skills.sh:../b/c", "skills.sh:a/b/c d", "skills.sh:a/b/c&calc", "https://evil.test/x"])("recusa o identificador %s sem rede nem processo", async id => {
    await expect(createMarketplace(options).install(id)).rejects.toThrow("Identificador de skill inválido.");
    expect(http).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("recusa destino desconhecido", async () => {
    await expect(createMarketplace(options).install("skills.sh:anthropics/skills/pdf", ["/etc"])).rejects.toThrow("Destino de instalação inválido.");
  });

  it("atualiza: `npx skills update` para o lock e o download para o resto, só quando o hash mudou", async () => {
    const marketplace = createMarketplace(options);
    await marketplace.install("skills.sh:anthropics/skills/pdf", ["codebrain"]);
    await marketplace.install("skills.sh:vercel-labs/skills/find-skills", ["codebrain"]);
    await fs.mkdir(path.join(fixture, ".agents"), { recursive: true });
    await fs.writeFile(path.join(fixture, ".agents", ".skill-lock.json"), JSON.stringify({ version: 3, skills: { "find-skills": { source: "vercel-labs/skills" } } }));
    run.mockResolvedValue({ code: 0, stdout: "✓ All global skills are up to date", stderr: "" });
    packages.get("anthropics/skills/pdf")!.hash = "h1-novo";
    packages.get("anthropics/skills/pdf")!.files[0].contents = "---\nname: pdf\ndescription: Nova versão\n---\n";
    const result = await marketplace.update();
    expect(run).toHaveBeenCalledWith(["-y", "skills@1", "update", "--global", "--yes"], expect.objectContaining({ cwd: fixture }));
    expect(result.ok).toBe(true);
    expect(result.results).toEqual(expect.arrayContaining([
      { id: "skills@1", target: "cli", action: "unchanged" },
      { id: "skills.sh:anthropics/skills/pdf", target: "codebrain", action: "updated" },
      { id: "skills.sh:vercel-labs/skills/find-skills", target: "codebrain", action: "unchanged" },
    ]));
    const manifest = JSON.parse(await fs.readFile(path.join(options.skillsDir, "anthropics--skills--pdf", "skill.json"), "utf8"));
    expect(manifest).toMatchObject({ description: "Nova versão", marketplace: { hash: "h1-novo" } });
    expect(await fs.readdir(options.skillsDir)).toEqual(["anthropics--skills--pdf", "vercel-labs--skills--find-skills"]);
  });

  it("falha de atualização é contada no plural certo", async () => {
    const marketplace = createMarketplace(options);
    await marketplace.install("skills.sh:anthropics/skills/pdf", ["codebrain"]);
    packages.delete("anthropics/skills/pdf");
    const result = await marketplace.update();
    expect(result.ok).toBe(false);
    expect(result.error).toBe("1 skill não foi atualizada.");
    expect(result.results).toEqual([expect.objectContaining({ action: "failed", error: "Não foi possível baixar a skill. Esta skill não existe mais no skills.sh." })]);
  });

  it("lê a descrição da página da skill", async () => {
    await expect(createMarketplace(options).details("skills.sh:vercel-labs/skills/find-skills")).resolves.toEqual({
      ok: true, id: "skills.sh:vercel-labs/skills/find-skills", description: 'Helps users "find" skills', url: "https://skills.sh/vercel-labs/skills/find-skills",
    });
  });
});

describe("mensagens de erro", () => {
  it("traduz rede, tempo, 404, limite e servidor", () => {
    setMainLocale("pt-BR");
    expect(humanMarketplaceError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }))).toMatch(/^Sem conexão/);
    expect(humanMarketplaceError(Object.assign(new Error("x"), { name: "TimeoutError" }))).toMatch(/demorou demais/);
    expect(humanMarketplaceError(new Error("HTTP 404"))).toBe("Esta skill não existe mais no skills.sh.");
    expect(humanMarketplaceError(new Error("HTTP 429"))).toMatch(/limitou os acessos/);
    setMainLocale("en");
    expect(humanMarketplaceError(new Error("HTTP 503"))).toBe("skills.sh is having problems right now. Try again later.");
    setMainLocale("pt-BR");
  });
});

it("lê o ranking real do formato RSC e ignora lixo", () => {
  expect(parseLeaderboard(homePage(BOARD)).map(item => item.id)).toEqual(["skills.sh:vercel-labs/skills/find-skills", "skills.sh:anthropics/skills/pdf"]);
  expect(parseLeaderboard("<html>sem dados</html>")).toEqual([]);
  expect(parseSkillId("skills.sh:vercel-labs/agent-skills/vercel-react-best-practices")).toEqual({ owner: "vercel-labs", repo: "agent-skills", skill: "vercel-react-best-practices" });
});

it("parses frontmatter as bounded display strings, never as executable YAML", () => {
  expect(marketplaceMetadata("---\r\nname: 'A name'\r\ndescription: !!js/function dangerous\r\n---\r\n")).toEqual({ name: "A name", description: "!!js/function dangerous" });
  expect(marketplaceMetadata("# Body only")).toEqual({});
  expect(safeMarketplacePath("scripts/nested/run.py")).toEqual(["scripts", "nested", "run.py"]);
});
