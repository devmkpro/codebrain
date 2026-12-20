import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n/runtime";
import { useNavStore } from "../stores/nav-store";
import { usePanesStore } from "../stores/panes-store";
import { useProvidersStore } from "../stores/providers-store";
import { registerCoreActions } from "../actions/core-actions";
import { runAction } from "../lib/actions";
import { navigate } from "../lib/router";
import { useAgentsStore } from "../stores/agents-store";
import { FindingsPage } from "./findings/FindingsPage";
import { MemoryPage } from "./memory/MemoryPage";
import { RoutinesPage } from "./routines/RoutinesPage";
import { SkillsPage } from "./skills/SkillsPage";
import { TasksPage } from "./tasks/TasksPage";
import { fromCron, scheduleSummary, toCron } from "./routines/schedule";
import { transitionError } from "./findings/FindingsPage";
import { textApi } from "../squads/i18n";

vi.mock("../components/shell/shell-navigation", () => ({ navigateToPane: vi.fn() }));
vi.mock("../lib/router", async (original) => ({ ...(await original<any>()), navigate: vi.fn() }));

const WS = "C:\\sandbox\\proj";
let app: any;

beforeEach(() => {
  setLocale("pt-BR");
  app = {
    notify: vi.fn(),
    workspaces: { recent: vi.fn(async () => []) },
    memory: {
      list: vi.fn(async () => ({
        ok: true,
        memories: [
          { id: "m1", type: "semantic", key: "auth-decision", content: "Login usa OAuth com PKCE.", tags: ["auth"], agent_id: "Revisor", created_at: 1, updated_at: 1, access_count: 3 },
          { id: "m2", type: "procedural", key: "deploy", content: "Rodar migrações antes do deploy.", tags: [], created_at: 1, updated_at: 1, access_count: 0 },
        ],
      })),
      search: vi.fn(async () => ({ ok: true, memories: [] })),
      delete: vi.fn(async () => ({ ok: true })),
      stats: vi.fn(async () => ({ ok: true, total: 2, database: { sizeBytes: 2048 } })),
      maintain: vi.fn(async () => ({ ok: true, pruned: 1 })),
      listPatterns: vi.fn(async () => ({ ok: true, patterns: [] })),
      deletePattern: vi.fn(async () => ({ ok: true })),
    },
    tasks: {
      list: vi.fn(async () => ({
        ok: true,
        workspace: WS,
        tasks: [
          { id: "t1", label: "Criar rota de login", status: "running", assigned_to: "p1", createdAt: Date.now() },
          { id: "t2", label: "Tela de login", status: "pending", createdAt: Date.now() },
          { id: "t3", label: "Ajustar CSS", status: "done", result: "Feito.", createdAt: Date.now() },
        ],
      })),
      clear: vi.fn(async () => ({ ok: true, deleted: 1 })),
      onUpdated: vi.fn(() => () => {}),
    },
    cron: {
      list: vi.fn(async () => ({ ok: true, jobs: [] })),
      create: vi.fn(async () => ({ ok: true })),
      update: vi.fn(async () => ({ ok: true })),
      delete: vi.fn(async () => ({ ok: true })),
    },
    agentCatalog: {
      scan: vi.fn(async () => ({ ok: true, items: [{ kind: "skill", name: "cb-evidence", description: "Prova antes de afirmar.", installedIn: [{ cli: "claude", path: "x" }] }] })),
      setMeta: vi.fn(async () => ({ ok: true })),
      copyTo: vi.fn(async () => ({ ok: true })),
    },
    cli: { registry: vi.fn(async () => [{ id: "claude", found: true }, { id: "codex", found: true }]) },
    skill: { registryIndex: vi.fn(async () => ({ ok: false })) },
    findings: {
      list: vi.fn(async () => ({
        ok: true,
        findings: [
          { id: "F-2", title: "Botão sem foco", severity: "low", status: "open", steps: "Tab até o botão", reporter: "QA" },
          { id: "F-1", title: "Login quebra no Safari", severity: "high", status: "fixed", fixed_by: "Backend" },
        ],
      })),
      update: vi.fn(async () => ({ ok: true })),
    },
  };
  (window as any).codeBrainApp = app;
  useNavStore.setState({ tabs: [{ id: "t", workspacePath: WS, view: { kind: "workspace" } }], activeTabIndex: 0, onHome: true } as any);
  usePanesStore.setState({ panes: [{ id: "p1", label: "Backend", agent: "codex" }] } as any);
  useProvidersStore.setState({ providers: [{ id: "claude-oauth", host: "claude", models: ["claude-opus-4-8"] }] } as any);
});

afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

describe("Memória", () => {
  it("mostra as memórias por tipo em português e abre o detalhe", async () => {
    render(<MemoryPage />);
    expect(await screen.findByRole("heading", { name: /Fatos/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Como fazer/ })).toBeTruthy();
    expect(screen.queryByText(/memory_write|episodic|semantic/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Login usa OAuth com PKCE\./ }));
    const panel = await screen.findByRole("complementary", { name: "Login usa OAuth com PKCE." });
    expect(within(panel).getByText("Login usa OAuth com PKCE.", { selector: ".ob-detail-text" })).toBeTruthy();
    expect(within(panel).getByText(/Revisor/, { selector: ".ob-detail-meta" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Excluir" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Confirmar exclusão" }));
    await waitFor(() => expect(app.memory.delete).toHaveBeenCalledWith({ id: "m1" }));
  });

  it("evento de sessão sem conteúdo fica atrás de um botão, com rótulo humano", async () => {
    app.memory.list.mockResolvedValue({
      ok: true,
      memories: [
        { id: "e1", type: "episodic", key: "x", content: JSON.stringify({ paneId: "p1", agent: "codex", cwd: "C:\\a\\projeto-teste", model: "gpt-5.6-luna" }), tags: ["hook", "session_started"], created_at: 1, updated_at: 1, access_count: 0 },
        { id: "m3", type: "semantic", key: "k", content: "Usar pnpm neste projeto.", tags: [], created_at: 1, updated_at: 1, access_count: 0 },
      ],
    });
    render(<MemoryPage />);
    expect(await screen.findByRole("button", { name: /Usar pnpm neste projeto\./ })).toBeTruthy();
    expect(screen.queryByText(/agent: codex|model:/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar 1 evento de sessão" }));
    const row = await screen.findByRole("button", { name: /Sessão iniciada/ });
    expect(row.textContent).toMatch(/Backend · projeto-teste/);
  });

  it("estado vazio humano, com ação", async () => {
    app.memory.list.mockResolvedValue({ ok: true, memories: [] });
    render(<MemoryPage />);
    expect(await screen.findByRole("heading", { name: "Nada lembrado ainda" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Conversar com um agente" })).toBeTruthy();
  });

  it("aba Padrões", async () => {
    render(<MemoryPage />);
    fireEvent.click(screen.getByRole("tab", { name: "Padrões" }));
    expect(await screen.findByRole("heading", { name: "Nenhum padrão ainda" })).toBeTruthy();
  });
});

describe("Tarefas", () => {
  it("explica no relatório que o Codebrain fechou antes de a tarefa terminar", async () => {
    app.tasks.list.mockResolvedValue({ ok: true, workspace: WS, tasks: [{
      id: "interrupted", label: "Conferir importação", description: "Confira os registros.",
      status: "error", interruptedByRestart: true, createdAt: Date.now(),
    }] });

    render(<TasksPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Conferir importação/ }));
    expect(await screen.findByText("O Codebrain foi fechado antes de esta tarefa entregar um relatório.")).toBeTruthy();
    expect(screen.getByText("Confira os registros.")).toBeTruthy();
  });

  it("envia o briefing ao agente do projeto e exibe o relatório do mesmo trabalho", async () => {
    useAgentsStore.setState({ loaded: true, agents: [{ id: "saved", name: "QA", cli: "codex", workspacePath: WS }] as any });
    const task = { id: "new-task", label: "Revisar fixture", description: "Confira a saída.", status: "running", createdAt: Date.now() };
    app.tasks.start = vi.fn(async () => {
      app.tasks.list.mockResolvedValue({ ok: true, workspace: WS, tasks: [task] });
      return { ok: true, taskId: task.id, paneId: "task-pane" };
    });
    let changed: () => void = () => {};
    app.tasks.onUpdated.mockImplementation((listener: () => void) => { changed = listener; return () => {}; });

    render(<TasksPage />);
    fireEvent.click(screen.getByRole("button", { name: "Nova tarefa" }));
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: task.label } });
    fireEvent.change(screen.getByLabelText("Instruções da tarefa"), { target: { value: task.description } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar tarefa" }));
    expect(await screen.findByRole("complementary", { name: task.label })).toBeTruthy();
    expect(app.tasks.start).toHaveBeenCalledWith({ workspace: WS, agentId: "saved", title: task.label, brief: task.description });
    app.tasks.list.mockResolvedValue({ ok: true, workspace: WS, tasks: [{ ...task, status: "done", result: "Saída conferida." }] });
    act(() => changed());
    expect(await screen.findByText("Saída conferida.")).toBeTruthy();
    useAgentsStore.setState({ loaded: false, agents: [] });
  });

  it("fecha o detalhe e deixa de exibir tarefas do projeto anterior ao mudar de projeto", async () => {
    render(<TasksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar rota de login, Backend, Trabalhando" }));
    expect(screen.getByRole("complementary", { name: "Criar rota de login" })).toBeTruthy();

    const other = "C:\\sandbox\\outro";
    app.tasks.list.mockImplementation(() => new Promise(() => {}));
    act(() => useNavStore.setState({ tabs: [{ id: "other", workspacePath: other, view: { kind: "workspace" } }], activeTabIndex: 0 } as any));

    expect(app.tasks.list).toHaveBeenLastCalledWith({ workspace: other });
    expect(screen.queryByRole("complementary", { name: "Criar rota de login" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Criar rota de login/ })).toBeNull();
  });

  it("agrupa por estado do projeto ativo e mostra o responsável", async () => {
    render(<TasksPage />);
    expect(await screen.findByRole("heading", { name: /Trabalhando/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Na fila/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Concluídas/ })).toBeTruthy();
    expect(app.tasks.list).toHaveBeenCalledWith({ workspace: WS });
    fireEvent.click(screen.getByRole("button", { name: "Criar rota de login, Backend, Trabalhando" }));
    const panel = await screen.findByRole("complementary", { name: "Criar rota de login" });
    expect(within(panel).getByRole("button", { name: "Abrir conversa do agente" })).toBeTruthy();
  });

  it("sem projeto, pede um", async () => {
    useNavStore.setState({ tabs: [], activeTabIndex: 0 } as any);
    render(<TasksPage />);
    expect(await screen.findByText("Abra um projeto para ver isto.")).toBeTruthy();
  });
});

describe("Rotinas", () => {
  it("consulta o projeto selecionado e fecha o editor ao trocar de projeto", async () => {
    const secondWorkspace = "C:\\sandbox\\outro";
    const job = { id: "first", name: "Rotina do primeiro projeto", schedule: "* * * * *", status: "active", agent: "codex" };
    app.cron.list.mockImplementation(async ({ workspace }: { workspace: string }) => ({
      ok: true, jobs: workspace === WS ? [job] : [{ ...job, id: "second", name: "Rotina do segundo projeto" }],
    }));
    render(<RoutinesPage />);

    const first = await screen.findByRole("article", { name: job.name });
    expect(app.cron.list).toHaveBeenCalledWith({ workspace: WS });
    fireEvent.click(within(first).getByRole("button", { name: "Editar" }));
    expect(screen.getByRole("complementary")).toBeTruthy();

    act(() => useNavStore.setState({ tabs: [{ id: "next", workspacePath: secondWorkspace, view: { kind: "workspace" } }] } as any));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("article", { name: job.name })).toBeNull();
    expect(await screen.findByRole("article", { name: "Rotina do segundo projeto" })).toBeTruthy();
    expect(app.cron.list).toHaveBeenLastCalledWith({ workspace: secondWorkspace });
  });

  it("distingue uma sessão aberta, uma falha e uma execução ignorada", async () => {
    const now = Date.now();
    app.cron.list.mockResolvedValue({ ok: true, jobs: [
      { id: "recorded", name: "Rotina registrada", schedule: "* * * * *", status: "active", agent: "codex", recent_runs: [
        { scheduled_for: now, status: "started" },
        { scheduled_for: now - 60_000, status: "failed" },
        { scheduled_for: now - 120_000, status: "skipped" },
      ] },
      { id: "new", name: "Rotina nova", schedule: "* * * * *", status: "active", agent: "codex" },
    ] });

    render(<RoutinesPage />);
    const recorded = within(await screen.findByRole("article", { name: "Rotina registrada" }));
    expect(recorded.getByText("Histórico de execuções")).toBeTruthy();
    expect(recorded.getByText("Sessão aberta")).toBeTruthy();
    expect(recorded.getByText("Falha ao abrir a sessão")).toBeTruthy();
    expect(recorded.getByText("Ignorada por atraso")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Rotina nova" })).getByText("Nenhuma execução registrada.")).toBeTruthy();
  });

  it("estado vazio cria a primeira rotina com agenda legível", async () => {
    render(<RoutinesPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Nova rotina" }))[0]!);
    const panel = await screen.findByRole("complementary", { name: "Nova rotina" });
    fireEvent.change(within(panel).getByLabelText("Nome"), { target: { value: "Revisão diária" } });
    fireEvent.change(within(panel).getByLabelText("Instrução"), { target: { value: "Revise os PRs abertos." } });
    fireEvent.click(within(panel).getByRole("button", { name: "Dias úteis" }));
    expect(within(panel).getByText(/De segunda a sexta às 09:00/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(app.cron.create).toHaveBeenCalledWith({ name: "Revisão diária", schedule: "0 9 * * 1-5", task_prompt: "Revise os PRs abertos.", agent: "claude", workspace: WS }),
    );
  });

  it("agenda: ida e volta e resumo", () => {
    expect(fromCron("30 7 * * 3")).toMatchObject({ preset: "weekly", time: "07:30", weekday: 3 });
    expect(toCron(fromCron("15 * * * *"))).toBe("15 * * * *");
    expect(fromCron("0 */2 * * *").preset).toBe("custom");
    expect(scheduleSummary(textApi("en"), "0 9 * * *")).toMatch(/Every day at 09:00/);
  });
});

describe("Skills", () => {
  it("lista as instaladas e liga a cópia para outro CLI", async () => {
    render(<SkillsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /cb-evidence/ }));
    const panel = await screen.findByRole("complementary", { name: "cb-evidence" });
    expect(within(panel).getByText("Claude Code")).toBeTruthy();
    await waitFor(() => expect(within(panel).getByRole("button", { name: /Levar para/ })).toBeTruthy());
    fireEvent.click(within(panel).getByRole("button", { name: /Levar para/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Codex" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Copiar" }));
    await waitFor(() => expect(app.agentCatalog.copyTo).toHaveBeenCalledWith({ name: "cb-evidence", kind: "skill", cli: "codex", workspace: WS }));
  });

  it("marketplace fora do ar não quebra a página", async () => {
    render(<SkillsPage initialTab="marketplace" />);
    expect(await screen.findByText(/O marketplace não respondeu agora/)).toBeTruthy();
  });

  it("instala várias skills ao mesmo tempo, mantém o andamento ao trocar de aba e libera só a que falhou", async () => {
    const skill = (name: string) => ({ id: `skills.sh:a/b/${name}`, name, description: "", installed: false });
    const finish = new Map<string, (result: unknown) => void>();
    const installFromRegistry = vi.fn(({ id }: { id: string }) => new Promise((resolve) => finish.set(id, resolve)));
    app.skill = { registryIndex: vi.fn(async () => ({ ok: true, index: { skills: [skill("um"), skill("dois"), skill("tres")] }, installed: [] })), installFromRegistry };
    render(<SkillsPage initialTab="marketplace" />);
    fireEvent.click(await screen.findByRole("button", { name: "Instalar um" }));
    fireEvent.click(screen.getByRole("button", { name: "Instalar dois" }));
    expect(installFromRegistry).toHaveBeenCalledTimes(2);
    expect((screen.getByRole("button", { name: "Instalar tres" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("tab", { name: "Instaladas" }));
    fireEvent.click(screen.getByRole("tab", { name: "Marketplace" }));
    expect(((await screen.findByRole("button", { name: "Instalando um" })) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { finish.get("skills.sh:a/b/um")!({ ok: true }); finish.get("skills.sh:a/b/dois")!({ ok: false, error: "sem rede" }); });
    expect(screen.getByText("Instalada")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Instalar dois" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Findings", () => {
  it("isola a seleção e a evidência quando dois projetos têm um achado com o mesmo ID", async () => {
    const secondWorkspace = "C:\\sandbox\\outro";
    app.findings.list.mockImplementation(async ({ workspace }: { workspace: string }) => ({
      ok: true,
      findings: [{
        id: "F-1",
        title: workspace === WS ? "Achado do primeiro projeto" : "Achado do segundo projeto",
        severity: "high",
        status: "fixed",
      }],
    }));
    render(<FindingsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Achado do primeiro projeto/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar correção" }));
    fireEvent.change(screen.getByLabelText("O que você refez e o que viu"), { target: { value: "Evidência do projeto anterior." } });

    act(() => useNavStore.setState({ tabs: [{ id: "next", workspacePath: secondWorkspace, view: { kind: "workspace" } }] } as any));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("button", { name: /Achado do primeiro projeto/ })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Achado do segundo projeto/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar correção" }));
    const evidence = screen.getByLabelText("O que você refez e o que viu") as HTMLTextAreaElement;
    expect(evidence.value).toBe("");
    expect(app.findings.update).not.toHaveBeenCalled();
    fireEvent.change(evidence, { target: { value: "Evidência do segundo projeto." } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(app.findings.update).toHaveBeenCalledWith(expect.objectContaining({
      id: "F-1", workspace: secondWorkspace, evidence: "Evidência do segundo projeto.",
    })));
  });

  it("separa por estado, alta gravidade primeiro, e só oferece o passo válido", async () => {
    render(<FindingsPage />);
    expect(await screen.findByRole("heading", { name: /Abertos/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Login quebra no Safari, gravidade Alta, Corrigido" }));
    const panel = await screen.findByRole("complementary", { name: "Login quebra no Safari" });
    expect(within(panel).getByRole("button", { name: "Confirmar correção" })).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Marcar como corrigido" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Confirmar correção" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Enviar" }));
    expect(within(panel).getByRole("alert").textContent).toMatch(/Diga o que você refez/);
    fireEvent.change(within(panel).getByLabelText("O que você refez e o que viu"), { target: { value: "Abri no Safari 18, login ok." } });
    fireEvent.click(within(panel).getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(app.findings.update).toHaveBeenCalledWith(expect.objectContaining({ id: "F-1", status: "verified", evidence: "Abri no Safari 18, login ok.", workspace: WS })));
  });

  it("quem corrigiu não confirma a própria correção", () => {
    expect(transitionError({ status: "fixed", fixed_by: "usuario" }, "verified", { evidence: "x", actor: "usuario" })).toBe("findings.error.sameActor");
    expect(transitionError({ status: "open", fixed_by: null }, "verified", { evidence: "x" })).toBe("findings.error.transition");
  });
});

describe("idioma", () => {
  it("troca para inglês sem recarregar", async () => {
    render(<TasksPage />);
    await screen.findByRole("heading", { name: /Trabalhando/ });
    act(() => setLocale("en"));
    expect(await screen.findByRole("heading", { name: /Working/ })).toBeTruthy();
    expect(screen.queryByText("Tarefas")).toBeNull();
    act(() => setLocale("pt-BR"));
  });
});

describe("Ações de navegação", () => {
  it("abre Memória, Tarefas e Rotinas diretamente", async () => {
    const unregister = registerCoreActions();
    try {
      for (const [action, path] of [
        ["panel.memory", "/memoria"],
        ["panel.tasks", "/tarefas"],
        ["panel.cron", "/rotinas"],
      ]) {
        expect(await runAction(action)).toBe(true);
        expect(navigate).toHaveBeenLastCalledWith(path);
      }
    } finally {
      unregister();
    }
  });

  it("remove as ações legadas da paleta", async () => {
    const unregister = registerCoreActions();
    try {
      for (const action of ["workspace.prepare", "workspace.map", "system.onboarding", "panel.recipes", "panel.remote", "squad.libre"]) {
        expect(await runAction(action)).toBe(false);
      }
    } finally {
      unregister();
    }
  });
});
