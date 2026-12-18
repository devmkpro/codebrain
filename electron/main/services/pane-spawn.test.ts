import * as structuredSpawn from "./chat/structured-spawn";
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ensureClaudeSettings, paneMissionMetadata, paneSpawnBrief, prepareRuntimeChange, spawnPaneInternal } from "./pane-spawn";
import { maskAccessSecrets } from "./access-vault-runtime";
import { ensureClaudeWorkspaceSettings } from "./claude-metadata";
import { nativeResumeArgs } from "./spawn/session-resume";
import { buildSystemPrompt } from "./spawn/prompt-builder";
import { attachCodebrainContext } from "./spawn/codebrain-adapter";
vi.mock("./claude-metadata", () => ({ ensureClaudeWorkspaceSettings: vi.fn() }));
vi.mock("./access-vault-runtime", () => ({ maskAccessSecrets: vi.fn() }));
vi.mock("./custom-acp-store", () => ({ getCustomAcpAgent: (_dir: string, id: string) => id === "custom-acp:present" ? { id, name: "Example", command: "agent", args: ["arg with spaces"] } : undefined }));

vi.mock("../context", () => ({ safeSend: vi.fn() }));
vi.mock("electron-log/main.js", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../pty-manager", () => ({ resolveCommand: (agent: string, args: string[]) => ({ binary: agent === "shell" ? "C:\\Windows\\System32\\cmd.exe" : "kiro-cli.exe", args, fellBackToOpenClaude: false }) }));
vi.mock("./spawn/provider-resolver", () => ({ resolveProvider: (_ctx: unknown, input: any) => ({ agent: input.agent, model: input.model }) }));
vi.mock("./spawn/prompt-builder", () => ({ buildSystemPrompt: vi.fn() }));
vi.mock("./spawn/harness-spawn", () => ({ prepareGenericHarness: (_entry: unknown, input: any) => input.args }));
vi.mock("./accounts", () => ({ getAccount: () => undefined, accountEnv: () => ({}) }));
vi.mock("./catalog", () => ({ installedSkillNames: () => [] }));
vi.mock("./external-mcp", () => ({ readExternalMcpServers: () => ({}), readImportedMcpServers: () => ({}), externalMcpOverrides: () => [], mergeMcpFile: vi.fn() }));
vi.mock("./spawn/codebrain-adapter", () => ({
  prepareCodebrainAdapterAsync: async () => ({ codebrainContext: "PRIVATE_GENERATED_CONTEXT", codebrainCatalogPath: "private-catalog.json", warnings: [] }),
  attachCodebrainContext: vi.fn(), writeSharedCodebrainGuide: vi.fn(),
}));

let ctx: any;
beforeEach(() => {
  vi.clearAllMocks();
  ctx = {
    currentWorkspacePath: process.cwd(), paneConfigs: new Map(), paneRegistry: new Map(), providerHealth: new Map(),
    memoryStore: { createMission: vi.fn(() => ({ ok: true, id: "mission_fixture" })), actorRegister: vi.fn(() => ({ ok: true })) },
    configStore: { get: () => ({}) }, cliDetector: { getAllAsync: vi.fn().mockResolvedValue({}) },
    nativeSessions: { save: vi.fn((pane: any) => pane) },
    hooksManager: { runPreSpawnHooks: vi.fn().mockResolvedValue(undefined), fire: vi.fn() },
    ptyManager: { setSession: vi.fn(), spawn: vi.fn().mockResolvedValue("fixture"), submitWhenReady: vi.fn().mockResolvedValue({ ok: false, promptSubmitted: false, waitedMs: 60_000, error: "Not ready" }) },
  };
});

describe("spawn orchestration offline", () => {
  it("refuses a saved pane with a deleted project directory before configuring the harness", async () => {
    const deleted = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-deleted-workspace-"));
    fs.rmdirSync(deleted);

    for (const config of [{ cwd: deleted }, { cwd: process.cwd(), workspacePath: deleted }]) {
      const result = await spawnPaneInternal(ctx, { agent: "kiro", ...config });
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("workspace") });
    }

    expect(ctx.ptyManager.spawn).not.toHaveBeenCalled();
    expect(fs.existsSync(deleted)).toBe(false);
  });

  it.each([
    { setting: undefined, expected: "full" },
    { setting: true, expected: "full" },
    { setting: false, expected: "workspace" },
  ])("applies $expected access to a saved workspace-restricted agent when system access is $setting", async ({ setting, expected }) => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-system-access-"));
    const promptPath = path.join(workspace, "system.md");
    fs.writeFileSync(promptPath, "Project instructions.");
    vi.mocked(buildSystemPrompt).mockReturnValueOnce(promptPath);
    vi.mocked(attachCodebrainContext).mockImplementationOnce(prompt => prompt);
    ctx.configStore.get = () => ({ agentFullSystemAccess: setting });
    ctx.ptyManager.attachStructured = vi.fn();
    const open = vi.spyOn(structuredSpawn, "openStructuredPane").mockResolvedValueOnce({ paneId: "fixture", pane: { kind: "codex" }, flush: () => {} } as any);
    try {
      const result = await spawnPaneInternal(ctx, {
        paneId: "fixture",
        agent: "codex",
        cwd: workspace,
        folderAccess: { mode: "workspace", folders: [] },
      });
      const policy = { mode: expected, folders: [] };
      expect(result, result.error).toMatchObject({ ok: true, folderAccess: { policy } });
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ folderAccess: policy }), expect.anything());
    } finally {
      open.mockRestore();
      fs.unlinkSync(promptPath);
      fs.rmdirSync(workspace);
    }
  });

  it("uses asynchronous CLI detection and reuses a live pane with an explicit id", async () => {
    ctx.cliDetector.getAll = vi.fn();
    const request = { paneId: "fixture", agent: "kiro", cwd: process.cwd() };
    const first = await spawnPaneInternal(ctx, request);
    expect(first).toMatchObject({ ok: true, paneId: "fixture" });
    ctx.ptyManager.hasPane = (id: string) => id === "fixture";
    expect(await spawnPaneInternal(ctx, request)).toMatchObject({ ok: true, paneId: "fixture" });
    expect(ctx.cliDetector.getAll).not.toHaveBeenCalled();
    expect(ctx.cliDetector.getAllAsync).toHaveBeenCalledTimes(1);
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(1);
    expect(ctx.ptyManager.spawn.mock.calls[0][0].paneId).toBe("fixture");
  });
  it.each([false, true])("sets output guidance in Codex system instructions only when enabled (%s)", async (enabled) => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-output-saver-"));
    const promptPath = path.join(workspace, "system.md");
    fs.writeFileSync(promptPath, "Project instructions.");
    vi.mocked(buildSystemPrompt).mockReturnValueOnce(promptPath);
    vi.mocked(attachCodebrainContext).mockImplementationOnce((prompt) => prompt);
    ctx.configStore.get = () => ({ outputSaver: enabled });
    try {
      const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "codex", cwd: workspace });
      expect(result.ok).toBe(true);
      const saved = fs.readFileSync(promptPath, "utf8");
      expect(saved.includes("Keep replies under 80 words")).toBe(enabled);
      expect(saved).toContain("Project instructions.");
      expect(ctx.ptyManager.submitWhenReady).not.toHaveBeenCalled();
    } finally {
      fs.unlinkSync(promptPath);
      fs.rmdirSync(workspace);
    }
  });
  it("recusa ACP personalizado ausente ou sem transporte sem abrir PTY", async () => {
    for (const agent of ["custom-acp:missing", "custom-acp:present"]) {
      const result = await spawnPaneInternal(ctx, { agent, cwd: process.cwd() });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/ACP personalizado/);
    }
    expect(ctx.ptyManager.spawn).not.toHaveBeenCalled();
  });
  it("sends secret-handling guidance and no protected value to a structured transport", async () => {
    ctx.configStore.get = () => ({ globalEnv: { TESTE_VAR: "fixture-secret" } });
    ctx.ptyManager.attachStructured = vi.fn();
    const spy = vi.spyOn(structuredSpawn, "openStructuredPane").mockResolvedValueOnce({ paneId: "fixture", pane: { kind: "acp" }, flush: () => {} } as any);
    try {
      const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd() });
      expect(result.ok).toBe(true);
      const input = spy.mock.calls[0][0];
      expect(input.instructions).toContain("access_secret_copy_env");
      expect(input.instructions).toContain('tool_invoke({ name: "access_secret_http_get"');
      expect(input.instructions).toContain("scraping_session_start({headless:false})");
      expect(input.instructions).toContain("Never try to read");
      expect(JSON.stringify(input)).not.toContain("fixture-secret");
    } finally { spy.mockRestore(); }
  });
  it("does not deliver protected global values to an agent or its tools", async () => {
    ctx.configStore.get = () => ({ globalEnv: { TESTE_VAR: "fixture-secret" } });
    const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd(), env: { TESTE_VAR: "fixture-secret", SAFE: "allowed" } });
    expect(result.ok).toBe(true);
    const env = ctx.ptyManager.spawn.mock.calls[0][0].env;
    expect(env.TESTE_VAR).toBe("");
    expect(env.SAFE).toBe("allowed");
    expect(JSON.stringify(env)).not.toContain("fixture-secret");
  });
  it("opens Antigravity when a legacy protected vault cannot be read, without inheriting its possible secrets", async () => {
    ctx.configStore.getGlobalEnvironment = vi.fn(() => { throw new Error("Unable to access protected environment variables."); });
    ctx.configStore.getProtectedEnvironmentNames = () => null;
    vi.stubEnv("CODEBRAIN_TEST_UNKNOWN_SECRET", "fixture-inherited");
    try {
      const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "antigravity", cwd: process.cwd(), env: { OPENAI_API_KEY: "fixture-explicit" } });
      expect(result.ok).toBe(true);
      expect(ctx.configStore.getGlobalEnvironment).not.toHaveBeenCalled();
      const env = ctx.ptyManager.spawn.mock.calls[0][0].env;
      expect(env.CODEBRAIN_TEST_UNKNOWN_SECRET).toBe("");
      expect(JSON.stringify(env)).not.toMatch(/fixture-inherited|fixture-explicit/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([false, true])("prepares the exact Antigravity model with masking available=%s", async (available) => {
    ctx.paneConfigs.set("fixture", { cwd: process.cwd(), agent: "codex" });
    ctx.ptyManager.hasPane = (id: string) => id === "fixture";
    const model = "gemini-4-hydrogen-high";
    const text = "fixture-secret e histórico anterior";
    const mask = vi.mocked(maskAccessSecrets);
    if (available) mask.mockResolvedValueOnce("[•••] e histórico anterior");
    else mask.mockRejectedValueOnce(new Error("Unable to access protected environment variables."));
    const factory = vi.spyOn(structuredSpawn, "transportFactory").mockResolvedValueOnce(vi.fn());
    try {
      const result = await prepareRuntimeChange(ctx, "fixture", { agent: "antigravity", providerId: "antigravity-cli", model }, [
        { id: "m", paneId: "fixture", text, createdAt: 1, role: "user", source: "native" },
      ]);
      expect(result.identity).toMatchObject({ agent: "antigravity", model });
      expect(ctx.ptyManager.spawn).not.toHaveBeenCalled();
      expect(ctx.paneConfigs.get("fixture").agent).toBe("codex");
      expect(factory).toHaveBeenCalledWith(expect.objectContaining({ model }), expect.anything(), { requireModel: true });
      const instructions = factory.mock.calls[0][0].instructions ?? "";
      expect(instructions.includes("histórico anterior")).toBe(available);
      expect(instructions).not.toContain("fixture-secret");
    } finally { factory.mockRestore(); }
  });
  it("does not open a PTY if native conversation metadata cannot be persisted", async () => {
    ctx.nativeSessions.save.mockImplementation(() => { throw new Error("disk unavailable"); });
    const result = await spawnPaneInternal(ctx, { agent: "kiro", cwd: process.cwd(), session: { provider: "kiro", id: "native-id", capturedAt: 1, confidence: "high", source: "fixture" } });
    expect(result).toMatchObject({ ok: false, error: "disk unavailable" });
    expect(ctx.ptyManager.spawn).not.toHaveBeenCalled();
  });
  it("coalesces simultaneous resume requests before a PTY can be duplicated", async () => {
    const session = { provider: "kiro", id: "one-session", confidence: "high" as const, capturedAt: 1, source: "fixture" };
    const results = await Promise.all([1, 2, 3].map(() => spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd(), session })));
    expect(results.every(result => result.ok && result.paneId === "fixture")).toBe(true);
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(1);
  });
  it.each(["kiro", "opencode", "grok", "antigravity", "hermes", "muse", "commandcode"])("passes %s's exact resume to command resolution and persists it", async agent => {
    const session = { provider: agent, id: "exact-native-id", confidence: "high" as const, capturedAt: 1, source: "fixture" };
    const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent, cwd: process.cwd(), session });
    expect(result.ok).toBe(true);
    expect(ctx.ptyManager.spawn.mock.calls[0][1].args).toEqual(nativeResumeArgs(agent, [], session.id));
    expect(ctx.paneConfigs.get("fixture").session.id).toBe(session.id);
    expect(ctx.nativeSessions.save).toHaveBeenCalledTimes(1);
    expect(ctx.ptyManager.submitWhenReady).not.toHaveBeenCalled();
    const duplicate = await spawnPaneInternal(ctx, { agent, cwd: process.cwd(), session });
    expect(duplicate.paneId).toBe("fixture");
    expect(ctx.ptyManager.spawn).toHaveBeenCalledTimes(1);
  });
  it("refuses changing harness, account or context when resuming", async () => {
    const session = { provider: "kiro", id: "native-id", confidence: "high" as const, capturedAt: 1, source: "fixture" };
    for (const request of [
      { agent: "muse", session }, { agent: "kiro", accountId: "missing", session },
      { agent: "kiro", initialPrompt: "do again", session },
      { agent: "kiro", session: { ...session, scopeKey: "different-profile" } },
    ]) expect((await spawnPaneInternal(ctx, { ...request, cwd: process.cwd() })).ok).toBe(false);
    expect(ctx.ptyManager.spawn).not.toHaveBeenCalled();
  });
  it("delegates workspace metadata to the shared installed-app resolver", () => {
    ensureClaudeSettings("fixture-workspace");
    expect(ensureClaudeWorkspaceSettings).toHaveBeenCalledWith("fixture-workspace");
  });
  it("retains a failed task submission separately from the generated payload and lightweight list", async () => {
    const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd(), initialPrompt: "Inspect fixtures", env: { PRIVATE_TOKEN: "never-export" } });
    expect(result).toMatchObject({ ok: true, paneId: "fixture", promptSubmitted: false, promptError: "Not ready" });
    expect(ctx.ptyManager.submitWhenReady).toHaveBeenCalledTimes(1);
    expect(ctx.ptyManager.submitWhenReady.mock.calls[0][1]).toBe("PRIVATE_GENERATED_CONTEXT\n\nInspect fixtures");
    const brief = paneSpawnBrief(ctx, "fixture");
    expect(brief).toMatchObject({ prompt: "Inspect fixtures", delivery: { promptSubmitted: false, state: "not_submitted" } });
    expect(JSON.stringify(brief)).not.toMatch(/PRIVATE_GENERATED_CONTEXT|never-export/);
    expect(paneMissionMetadata(ctx, "fixture")).toMatchObject({ hasInitialPrompt: true, initialPromptId: "brief_fixture", promptSubmitted: false });
    expect(paneMissionMetadata(ctx, "fixture")).not.toHaveProperty("spawnBrief");
    expect(paneMissionMetadata(ctx, "fixture")).not.toHaveProperty("initialPrompt");
  });

  it("retains a deferred harness brief without submitting before its contract is installed", async () => {
    const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd(), spawnBrief: "Task saved before harness contract" });
    expect(ctx.ptyManager.submitWhenReady).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, promptSubmitted: false, hasInitialPrompt: true });
    expect(paneSpawnBrief(ctx, "fixture")).toMatchObject({ prompt: "Task saved before harness contract", delivery: { state: "pending", promptSubmitted: false } });
    expect(ctx.ptyManager.spawn.mock.calls[0][0].spawnBrief).toBe(ctx.paneConfigs.get("fixture").spawnBrief);
  });

  it("reports an opened pane truthfully when the initial transport throws", async () => {
    ctx.ptyManager.submitWhenReady.mockRejectedValue(new Error("native pipe failed"));
    const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd(), initialPrompt: "Inspect fixtures" });
    expect(result).toMatchObject({ ok: true, paneId: "fixture", promptSubmitted: false });
    expect(result.promptError).toBeTruthy();
    expect(paneSpawnBrief(ctx, "fixture")).toMatchObject({ delivery: { state: "uncertain", promptSubmitted: false } });
  });

  it("reports the actual cmd shell without changing its selection or exposing args/env", async () => {
    const result = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "shell", cwd: process.cwd(), args: ["/q"] });
    expect(result).toMatchObject({ ok: true, shell: { kind: "cmd", commandSyntax: "cmd", executable: "C:\\Windows\\System32\\cmd.exe" } });
    expect(paneMissionMetadata(ctx, "fixture")).toMatchObject({ shell: { kind: "cmd" } });
    expect(ctx.ptyManager.spawn.mock.calls[0][1]).toMatchObject({ binary: "C:\\Windows\\System32\\cmd.exe", args: ["/q"] });
    expect(paneSpawnBrief(ctx, "fixture")).toBeUndefined();
  });

  it("requires a transport receipt, not just readiness ok, to report promptSubmitted", async () => {
    ctx.ptyManager.submitWhenReady.mockResolvedValueOnce({ ok: true, waitedMs: 800 });
    const unknown = await spawnPaneInternal(ctx, { paneId: "fixture", agent: "kiro", cwd: process.cwd(), initialPrompt: "Inspect fixtures" });
    expect(unknown).toMatchObject({ ok: true, promptSubmitted: false });
    expect(unknown.promptError).toContain("não foi confirmado");
    ctx.ptyManager.submitWhenReady.mockResolvedValueOnce({ ok: true, promptSubmitted: true, deliveryState: "submitted", waitedMs: 950 });
    const confirmed = await spawnPaneInternal(ctx, { paneId: "fixture2", agent: "kiro", cwd: process.cwd(), initialPrompt: "Inspect fixtures" });
    expect(confirmed).toMatchObject({ ok: true, promptSubmitted: true, promptDeliveryState: "submitted" });
    expect(paneSpawnBrief(ctx, "fixture2")).toMatchObject({ delivery: { promptSubmitted: true, state: "submitted" } });
  });
});
