import { describe, expect, it, vi } from "vitest";
import { catalogViews } from "./views";
import { textApi } from "./i18n";
import { installSquad, isInstalled, planSquadInstall, recordInstall, rosterContext, toFolderPolicy, type SquadSpawnConfig } from "./install";
import { blankMember, draftToRecord, draftToView, recordToDraft, validateDraft } from "./custom";

const providers = [
  { id: "claude-oauth", host: "claude", type: "oauth", models: ["claude-opus-4-8", "claude-sonnet-4-6"] },
  { id: "codex-oauth", host: "codex", models: ["gpt-5.6-terra"] },
];

const squadOf = (id: string) => catalogViews(textApi("pt-BR")).find((squad) => squad.id === id)!;

function counter() {
  let n = 0;
  return () => `id${++n}`;
}

function bridges() {
  return {
    agents: { create: vi.fn(async (input: { name: string }) => ({ ok: true, agent: { id: `agt_${input.name}` } })), update: vi.fn(async () => ({ ok: true })), attachPane: vi.fn(async () => ({ ok: true })), remove: vi.fn(async () => ({ ok: true })) },
    teams: { get: vi.fn(async () => ({})), mutate: vi.fn(async () => ({ ok: true })) },
  };
}

describe("installSquad", () => {
  it("inicia dois integrantes em paralelo e espera ambos antes do líder", async () => {
    const squad = squadOf("bugfix");
    const release: Array<() => void> = [];
    const spawn = vi.fn((config: SquadSpawnConfig) => new Promise<{ ok: boolean; paneId: string }>((resolve) => {
      release.push(() => resolve({ ok: true, paneId: config.paneId }));
    }));
    const installing = installSquad({ squad, workspace: "/parallel", folderName: "Equipe", providers }, { ...bridges(), spawn, addPane: () => {}, newId: counter() });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
    expect(spawn.mock.calls.map(([config]) => config.label)).not.toContain("Investigador");
    release[0]();
    await Promise.resolve();
    expect(spawn).toHaveBeenCalledTimes(2);
    release[1]();
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(3));
    expect(spawn.mock.calls[2][0].label).toBe("Investigador");
    release[2]();
    expect((await installing).ok).toBe(true);
  });
  it("retoma agentes salvos sem criar outro time quando todas as sessões falham", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
    const bridge = bridges();
    const request = { squad: squadOf("bugfix"), workspace: "/recovery", folderName: "Equipe", providers };
    const spawn = vi.fn(async (config: SquadSpawnConfig) => ({ ok: false, paneId: config.paneId, error: "offline" }));
    const first = await installSquad(request, { ...bridge, spawn, addPane: () => {}, newId: counter() });
    expect(first.saved).toBe(true);
    expect(first.created).toHaveLength(0);
    const ids = bridge.agents.create.mock.results.map((item) => item.value).map(async (item) => (await item).agent.id);
    const resolved = await Promise.all(ids);
    bridge.teams.get.mockResolvedValue({ agentAssignments: Object.fromEntries(resolved.map((id) => [id, "team"])) });
    const retry = await installSquad(request, { ...bridge, spawn: async (config) => ({ ok: true, paneId: config.paneId }), addPane: () => {}, newId: counter() });
    expect(retry.ok).toBe(true);
    expect(retry.created).toHaveLength(3);
    expect(bridge.agents.create).toHaveBeenCalledTimes(3);
    expect(bridge.agents.update).toHaveBeenCalledTimes(3);
    expect(bridge.teams.mutate).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
  it("abre todos os agentes, o líder por último, já sabendo o pane de cada colega", async () => {
    const squad = squadOf("fullstack");
    const spawned: SquadSpawnConfig[] = [];
    const panes: Record<string, unknown>[] = [];
    const result = await installSquad(
      { squad, workspace: "C:\\proj", folderName: "Meu time", providers, permissionMode: "default" },
      {
        ...bridges(),
        newId: counter(),
        spawn: async (config) => {
          spawned.push(config);
          return { ok: true, paneId: config.paneId };
        },
        addPane: (pane) => panes.push(pane),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.created).toHaveLength(5);
    expect(spawned.map((config) => config.label)).toEqual(["Backend", "Frontend", "QA de UI", "Revisor", "Orquestrador"]);
    const lead = spawned.at(-1)!;
    expect(result.leadPaneId).toBe(lead.paneId);
    expect(lead.role).toBe("orchestrator");
    expect(lead.agent).toBe("claude");
    expect(lead.model).toBe("claude-opus-4-8");
    expect(lead.env?.SQUAD_WORKER_IDS?.split(",")).toEqual(spawned.slice(0, 4).map((config) => config.paneId));
    expect(lead.squadCallable).toHaveLength(4);
    // Workers vão para o Codex; o QA de UI ganha o prompt de testador.
    expect(spawned[0]).toMatchObject({ agent: "codex", model: "gpt-5.6-terra", role: undefined, cwd: "C:\\proj", activityId: lead.activityId });
    expect(spawned[2]!.role).toBe("ui-tester");
    // Todos se conhecem pelo paneId.
    for (const config of spawned) {
      for (const other of spawned) if (other !== config) expect(config.sessionContext).toContain(other.paneId);
      expect(config.sessionContext).toContain("## Your instructions");
      expect(config.allowedSkills.length).toBeGreaterThan(0);
      expect(config.folderAccess).toEqual({ mode: "workspace", folders: [] });
    }
    // Panes com nome e avatar do squad, para a sidebar.
    expect(panes[4]).toMatchObject({ label: "Orquestrador", avatarSeed: squad.agents[0]!.avatarSeed, workspacePath: "C:\\proj", squadName: "Desenvolvimento full-stack", squadId: `fullstack:${lead.activityId}` });
  });

  it("reverte os agentes se criar a pasta falhar, sem iniciar sessões", async () => {
    const bridge = bridges();
    bridge.teams.mutate.mockResolvedValue({ ok: false });
    const spawn = vi.fn();
    const result = await installSquad({ squad: squadOf("bugfix"), workspace: "/p", folderName: "Equipe", providers }, { ...bridge, spawn, addPane: () => {} });
    expect(result.ok).toBe(false);
    expect(bridge.agents.remove).toHaveBeenCalledTimes(3);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("reverte todos os agentes se um vínculo não puder ser salvo", async () => {
    const bridge = bridges();
    bridge.agents.update.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
    const spawn = vi.fn();
    const result = await installSquad({ squad: squadOf("bugfix"), workspace: "/links-failure", folderName: "Equipe", providers }, { ...bridge, spawn, addPane: () => {} });

    expect(result.failed).toEqual([{ agentId: "", name: "", error: "team-links" }]);
    expect(bridge.agents.remove).toHaveBeenCalledTimes(3);
    expect(bridge.teams.mutate).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("cria todos, associa em uma pasta e somente então abre as sessões", async () => {
    const create = vi
      .fn()
      .mockImplementation(async (input: { name: string }) => ({ ok: true, agent: { id: `agt_${input.name}` } }));
    const attachPane = vi.fn(async () => ({ ok: true }));
    const bridge = bridges();
    const panes: Record<string, unknown>[] = [];
    const result = await installSquad(
      { squad: squadOf("bugfix"), workspace: "/p", folderName: "Minha equipe", providers },
      { ...bridge, newId: counter(), spawn: async (config) => { expect(bridge.teams.mutate).toHaveBeenCalledOnce(); return { ok: true, paneId: config.paneId }; }, addPane: (pane) => panes.push(pane), agents: { ...bridge.agents, create, attachPane } },
    );
    expect(result.created).toHaveLength(3);
    expect(create).toHaveBeenCalledTimes(3);
    expect(attachPane).toHaveBeenCalledTimes(3);
    const lead = create.mock.calls.find(([input]) => input.name === "Investigador")![0];
    expect(lead).toMatchObject({
      name: "Investigador",
      section: null,
      workspacePath: "/p",
      templateId: "squad:bugfix:investigator",
      folderAccess: { mode: "workspace", folders: [] },
      avatar: { style: "plush", color: null },
    });
    expect(panes.at(-1)).toMatchObject({ agentId: "agt_Investigador" });
    expect(bridge.agents.update).toHaveBeenCalledWith({ id: "agt_Investigador", patch: { talksTo: ["agt_Implementador", "agt_Verificador"] } });
    expect(bridge.agents.update.mock.invocationCallOrder[0]).toBeGreaterThan(create.mock.invocationCallOrder[2]!);
    expect(bridge.agents.update.mock.invocationCallOrder[2]).toBeLessThan(bridge.teams.mutate.mock.invocationCallOrder[0]!);
    expect(bridge.teams.mutate).toHaveBeenCalledWith(expect.objectContaining({ type: "create-with-agents", name: "Minha equipe", agentIds: expect.arrayContaining(["agt_Investigador"]) }));
  });

  it("converte as pastas para a política do C5", () => {
    expect(toFolderPolicy({ mode: "workspace" })).toEqual({ mode: "workspace", folders: [] });
    expect(toFolderPolicy({ mode: "all" })).toEqual({ mode: "full", folders: [] });
    expect(toFolderPolicy({ mode: "workspace+folders", extra: [{ path: "C:\\docs", access: "read" }] })).toEqual({
      mode: "workspace-plus",
      folders: [{ path: "C:\\docs", access: "read" }],
    });
  });

  it("informa quem não abriu e segue com os outros", async () => {
    const result = await installSquad(
      { squad: squadOf("release"), workspace: "/p", folderName: "Equipe", providers },
      {
        ...bridges(),
        newId: counter(),
        spawn: async (config) => (config.label === "Verificador de produção" ? { ok: false, error: "sem login" } : { ok: true, paneId: config.paneId }),
        addPane: () => {},
      },
    );
    expect(result.ok).toBe(false);
    expect(result.failed).toEqual([{ agentId: "prod-verifier", name: "Verificador de produção", error: "sem login" }]);
    expect(result.leadPaneId).toBe(result.created[0]!.paneId);
  });

  it("sem provider com modelo, não abre nada", async () => {
    const spawn = vi.fn();
    const result = await installSquad({ squad: squadOf("design"), workspace: "/p", providers: [] }, { spawn, addPane: () => {} });
    expect(result.ok).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("respeita a escolha de modelo do usuário", () => {
    const plan = planSquadInstall({ squad: squadOf("design"), workspace: "/p", providers, overrides: { designer: { providerId: "codex-oauth", model: "gpt-5.6-terra" } } }, counter())!;
    expect(plan.lead).toMatchObject({ cli: "codex", model: "gpt-5.6-terra", fallback: false });
  });

  it("o prompt diz quem coordena e com quem falar", () => {
    const squad = squadOf("review");
    const plan = planSquadInstall({ squad, workspace: "/p", providers }, counter())!;
    const worker = plan.agents.find((planned) => planned.agent.id === "security")!;
    const text = rosterContext(plan, worker, squad);
    expect(text).toContain("Revisor leads this squad");
    expect(text).toContain("Talk directly with: Revisor, Verificador.");
    expect(rosterContext(plan, plan.lead, squad)).toContain("You lead this squad");
  });
});

describe("registro de instalação", () => {
  it("só mostra instalado no mesmo projeto e com agente vivo", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    });
    recordInstall({ squadId: "bugfix", workspace: "C:\\Proj\\", paneIds: ["a", "b"], at: 1 });
    expect(isInstalled("bugfix", "c:/proj", new Set(["b"]))).toBe(true);
    expect(isInstalled("bugfix", "c:/outro", new Set(["b"]))).toBe(false);
    expect(isInstalled("bugfix", "c:/proj", new Set(["z"]))).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("squad personalizado", () => {
  it("valida nome, membros e nomes repetidos", () => {
    const base = { id: "c1", name: "", description: "", members: [], createdAt: 1 };
    expect(validateDraft(base)?.key).toBe("squads.builder.error.name");
    expect(validateDraft({ ...base, name: "X" })?.key).toBe("squads.builder.error.agents");
    const a = blankMember("Ana", []);
    const b = { ...blankMember("ana", [a.id]) };
    expect(validateDraft({ ...base, name: "X", members: [a, b] })).toEqual({ key: "squads.builder.error.duplicate", name: "ana" });
    expect(validateDraft({ ...base, name: "X", members: [a] })).toBeNull();
  });

  it("ida e volta pelo squads.json, com um só líder e todos ligados", () => {
    const a = blankMember("Ana", []);
    const b = blankMember("Bia", [a.id]);
    const record = draftToRecord({ id: "c1", name: " Time ", description: "", members: [a, b], createdAt: 1 });
    expect(record.name).toBe("Time");
    expect(record.members.filter((member) => member.lead)).toHaveLength(1);
    expect(record.members[0]!.talksTo).toEqual([b.id]);
    const view = draftToView(recordToDraft(record), textApi("pt-BR"));
    expect(view.custom).toBe(true);
    expect(view.agents.map((agent) => agent.name)).toEqual(["Ana", "Bia"]);
  });

  it("lê o formato antigo do SquadModal", () => {
    const draft = recordToDraft({
      id: "old",
      name: "Antigo",
      orchestrator: { providerId: "claude-oauth", model: "claude-opus-4-8" },
      agents: [{ id: "w1", agentName: "Back", category: "builder", cli: "codex", providerId: "codex-oauth", model: "gpt-5.6-terra" }],
      createdAt: 1,
    });
    expect(draft.members.map((member) => [member.name, member.lead, member.runtimeRole])).toEqual([
      ["Orquestrador", true, "orchestrator"],
      ["Back", false, "worker"],
    ]);
    expect(draft.members[1]!.model).toEqual({ providerId: "codex-oauth", model: "gpt-5.6-terra" });
  });
});
