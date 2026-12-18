// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { registerWorkspaceHandlers } from "./register-workspace";
import type { AppContext } from "../context";
import { writeContextFiles } from "../services/workspace";
import { WorkspaceConfigStore } from "../workspace-config-store";

const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: any[]) => any) => handlers.set(name, handler),
  },
  dialog: {},
}));
vi.mock("../services/mcp-runtime", () => ({}));

let root: string | undefined;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
  handlers.clear();
});

it("does not recreate a deleted workspace when restoring a saved tab", async () => {
  root = mkdtempSync(join(tmpdir(), "codebrain-ipc-workspace-"));
  const missing = join(root, "teste");
  const ctx = {
    currentWorkspacePath: root,
    WORKSPACES_FILE: join(root, "recent-workspaces.json"),
    paneConfigs: new Map(),
  } as AppContext;
  registerWorkspaceHandlers(ctx);

  await handlers.get("workspace:set")!(null, missing);

  expect(ctx.currentWorkspacePath).toBe(root);
  expect(existsSync(missing)).toBe(false);
  expect(existsSync(ctx.WORKSPACES_FILE)).toBe(false);

  await handlers.get("workspace:set")!(null, root);
  expect(readFileSync(join(root, ".claude", "codebrain-context.md"), "utf8")).toContain(root);
  expect(JSON.parse(readFileSync(ctx.WORKSPACES_FILE, "utf8"))).toEqual([root]);
});

it("does not create an absent workspace while writing integration files or settings", async () => {
  root = mkdtempSync(join(tmpdir(), "codebrain-ipc-workspace-"));
  const missing = join(root, "workspace");
  const ctx = { paneConfigs: new Map(), workspaceConfigStore: new WorkspaceConfigStore() } as AppContext;
  registerWorkspaceHandlers(ctx);

  writeContextFiles(ctx, missing);
  handlers.get("workspaceConfig:set")!(null, missing, { accessMode: "read_external" });
  await expect(handlers.get("files:write")!(null, missing, "nested/note.md", "note")).rejects.toThrow("workspace");
  expect(existsSync(missing)).toBe(false);
});

it("workspace:prepare produces a complete native fixture and workspace:preparation-status agrees", async () => {
  root = mkdtempSync(join(tmpdir(), "codebrain-ipc-preparation-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "ipc-fixture",
      dependencies: { react: "*" },
      scripts: { test: "node --test" },
    })
  );
  registerWorkspaceHandlers({} as AppContext);
  const before = await handlers.get("workspace:preparation-status")!(null, root);
  expect(before.initialized).toBe(false);
  const result = await handlers.get("workspace:prepare")!(null, {
    workspace: root,
    createCommit: false,
  });
  expect(result).toMatchObject({ ok: true, initialized: true, missing: [] });
  expect(result.created).toContain(".codebrain/scripts/context.cjs");
  expect(result.files).toContain(".codebrain/skills/project-conventions/skill.json");
  const after = await handlers.get("workspace:preparation-status")!(null, root);
  expect(after).toMatchObject({ ok: true, initialized: true, missing: [] });
  expect(after.files).toEqual(result.files);
});
