import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron-log/main.js", () => ({ default: { info: () => {}, warn: () => {} } }));

import { TokenTracker } from "./token-tracker";
import { usageSince } from "../ipc/register-usage";
import Database from "better-sqlite3";

/** better-sqlite3 é compilado para o Electron; no Node do vitest pode não carregar. Aí vale o teste ao vivo. */
const sqlite = (() => { try { new Database(":memory:").close(); return true; } catch { return false; } })();

vi.mock("electron", () => ({ ipcMain: { handle: () => {} } }));

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(!sqlite)("TokenTracker.usageReport", () => {
  it("sums totals, days, agents and projects in the range", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-usage-"));
    dirs.push(dir);
    const tracker = new TokenTracker(path.join(dir, "t.db"));
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now - 40 * 86_400_000);
    tracker.recordTokens("old", 999, 999, 0, 0, 9, "C:/old");
    vi.spyOn(Date, "now").mockReturnValue(now);
    tracker.recordTokens("a", 100, 50, 300, 10, 0.5, "C:/p1");
    tracker.recordTokens("a", 100, 50, 0, 0, 0.25, "C:/p1");
    tracker.recordTokens("b", 10, 5, 0, 0, 0.1, "C:/p2");
    vi.restoreAllMocks();
    const report = tracker.usageReport(now - 86_400_000);
    expect(report.totals).toEqual({ input: 210, output: 105, cacheRead: 300, cacheWrite: 10, costUsd: 0.85 });
    expect(report.daily).toHaveLength(1);
    expect(report.panes.map((row) => row.paneId)).toEqual(["a", "b"]);
    expect(report.workspaces[0]).toMatchObject({ workspacePath: "C:/p1", agents: 1, input: 200 });
    expect(tracker.usageReport(0).totals.input).toBe(1209);
    tracker.close();
  });
});

describe.skipIf(!sqlite)("TokenTracker.heatRows", () => {
  it("grava o agente salvo do pane e conta respostas por dia de idade", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-heat-"));
    dirs.push(dir);
    const tracker = new TokenTracker(path.join(dir, "t.db"));
    tracker.setAgentResolver((paneId) => (paneId === "a" ? "agt_a" : null));
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now - 3 * 86_400_000);
    tracker.recordTokens("a", 1, 1);
    vi.spyOn(Date, "now").mockReturnValue(now);
    tracker.recordTokens("a", 1, 1);
    tracker.recordTokens("a", 1, 1);
    tracker.recordTokens("b", 1, 1, 0, 0, 0, "", { agentId: "agt_b" });
    tracker.recordTokens("c", 1, 1);
    vi.restoreAllMocks();
    const rows = tracker.heatRows(now - 7 * 86_400_000, now);
    const pick = (paneId: string, age: number) => rows.find((row) => row.paneId === paneId && row.age === age);
    expect(pick("a", 0)).toMatchObject({ agentId: "agt_a", turns: 2 });
    expect(pick("a", 3)).toMatchObject({ agentId: "agt_a", turns: 1 });
    expect(pick("b", 0)).toMatchObject({ agentId: "agt_b", turns: 1 });
    expect(pick("c", 0)).toMatchObject({ agentId: "", turns: 1 });
    tracker.close();
  });
});

describe("usageSince", () => {
  it("starts at local midnight N-1 days back, or 0 for all", () => {
    const now = new Date(2026, 11, 13, 15, 30).getTime();
    expect(usageSince(null, now)).toBe(0);
    expect(usageSince(1, now)).toBe(new Date(2026, 11, 13).getTime());
    expect(usageSince(7, now)).toBe(new Date(2026, 11, 13).getTime() - 6 * 86_400_000);
    expect(usageSince(-3, now)).toBe(0);
  });
});
