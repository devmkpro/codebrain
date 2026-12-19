// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { NativeSessionStore, sessionScope, type SavedConversationPane } from "./native-session-store";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
const fixture = (id: string, accountId = "one"): SavedConversationPane => ({
  id: "pane", agent: "codex", cwd: "/project", workspacePath: "/project", accountId,
  session: { provider: "codex", id, scopeKey: sessionScope("codex", "/project", accountId), capturedAt: 2, confidence: "high", source: "fixture" },
});
describe("native conversation persistence", () => {
  it("survives a store restart and does not merge parallel panes or accounts", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-resume-")); dirs.push(dir);
    const store = new NativeSessionStore(dir);
    store.save(fixture("session-one")); store.save(fixture("session-two")); store.save(fixture("session-one", "two"));
    const restored = new NativeSessionStore(dir).list("/project");
    expect(restored).toHaveLength(3);
    expect(new Set(restored.map(row => row.id)).size).toBe(3);
    expect(new NativeSessionStore(dir).list("/other")).toEqual([]);
    const saved = store.save({ ...fixture("session-one"), env: { API_KEY: "SECRET" }, args: ["SECRET"], lastLines: ["SECRET"] } as any);
    expect(fs.readFileSync(path.join(dir, `${saved.id}.json`), "utf8")).not.toContain("SECRET");
    store.delete(saved.id, "/other"); expect(store.list()).toHaveLength(3);
    store.delete(saved.id, "/project"); expect(store.list()).toHaveLength(2);
    store.clear("/project"); expect(store.list()).toEqual([]);
  });
  it("scope changes with profile, machine context, cwd and account", () => {
    expect(sessionScope("codex", "/p", "one", { CODEX_HOME: "/a" })).not.toBe(sessionScope("codex", "/p", "one", { CODEX_HOME: "/b" }));
    expect(sessionScope("kiro", "/p")).not.toBe(sessionScope("kiro", "/q"));
  });
  it("looks up the latest session by the original conversation ID after restarting", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-resume-")); dirs.push(dir);
    const store = new NativeSessionStore(dir);
    store.save(fixture("first"));
    const latest = fixture("replacement");
    latest.session.capturedAt = 3;
    store.save(latest);
    store.save({ ...latest, id: "opened-from-history" });
    const reopened = fixture("first");
    reopened.session.capturedAt = 4;
    store.save({ ...reopened, id: "another-pane" });

    const restarted = new NativeSessionStore(dir);
    expect(restarted.forPane("pane")?.session.id).toBe("replacement");
    expect(restarted.forPane("opened-from-history")?.session.id).toBe("replacement");
    expect(restarted.forPane("another-pane")?.session.id).toBe("first");
    expect(restarted.forPane("other")).toBeNull();
  });
  it("reads each saved conversation once, however many times it is looked up", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-resume-")); dirs.push(dir);
    const writer = new NativeSessionStore(dir);
    for (let i = 0; i < 20; i++) writer.save({ ...fixture(`session-${i}`), id: `pane-${i}` });
    const parse = vi.spyOn(JSON, "parse");
    try {
      const store = new NativeSessionStore(dir);
      for (let i = 0; i < 200; i++) expect(store.forPane(`pane-${i % 20}`)?.session.id).toBe(`session-${i % 20}`);
      expect(parse).toHaveBeenCalledTimes(20);
    } finally { parse.mockRestore(); }
  });
  it("sees conversations saved, replaced, deleted or damaged after the first lookup", () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cb-resume-")), "sessions"); dirs.push(path.dirname(dir));
    const store = new NativeSessionStore(dir);
    expect(store.forPane("pane")).toBeNull();
    const first = store.save(fixture("first"));
    expect(store.forPane("pane")?.session.id).toBe("first");
    const other = new NativeSessionStore(dir);
    const newer = fixture("newer"); newer.session.capturedAt = 5;
    const saved = other.save(newer);
    expect(store.forPane("pane")?.session.id).toBe("newer");
    fs.writeFileSync(path.join(dir, "damaged.tmp"), "{");
    fs.renameSync(path.join(dir, "damaged.tmp"), path.join(dir, `${saved.id}.json`));
    expect(store.forPane("pane")?.session.id).toBe("first");
    store.delete(first.id);
    expect(store.forPane("pane")).toBeNull();
    expect(store.list()).toEqual([]);
  });
});
