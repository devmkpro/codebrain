import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AgentsService } from "./agents-store";
import { exportAgentPackage, importAgentPackage, parseAgentPackage } from "./agent-package";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-agent-package-"));
  dirs.push(dir);
  return new AgentsService({ dataDir: dir });
}

describe("portable agent package", () => {
  it("round trips an agent without transferring local grants or identity", () => {
    const source = store();
    const created = source.create({ name: "Revisor", instructions: "Revise o código", cli: "codex", skills: ["review"], folderAccess: { mode: "all", folders: [] }, accessHostIds: ["host-1"] });
    expect(created.ok).toBe(true);
    const text = exportAgentPackage(created.agent!);
    expect(text).not.toContain("host-1");
    expect(JSON.parse(text).agent).not.toHaveProperty("id");
    const target = store();
    const imported = importAgentPackage(text, target);
    expect(imported.ok).toBe(true);
    expect(imported.agent).toMatchObject({ name: "Revisor", instructions: "Revise o código", skills: ["review"], folderAccess: { mode: "workspace", folders: [] }, accessHostIds: [] });
    expect(imported.agent!.id).not.toBe(created.agent!.id);
    expect(target.list()).toHaveLength(1);
  });

  it("ignores injected grants and paths", () => {
    const input = parseAgentPackage(JSON.stringify({ kind: "codebrain.agent", version: 1, agent: { name: "A", workspacePath: "C:\\secret", folderAccess: { mode: "all" }, accessHostIds: ["host-1"] } }));
    expect(input).not.toHaveProperty("workspacePath");
    expect(input).not.toHaveProperty("folderAccess");
    expect(input).not.toHaveProperty("accessHostIds");
  });

  it.each(["{", "[]", JSON.stringify({ kind: "codebrain.agent", version: 2, agent: { name: "A" } }), JSON.stringify({ kind: "codebrain.agent", version: 1, agent: { name: "" } }), " ".repeat(256 * 1024 + 1)])("rejects invalid packages without writing", (text) => {
    const target = store();
    expect(importAgentPackage(text, target).ok).toBe(false);
    expect(target.list()).toHaveLength(0);
  });
});
