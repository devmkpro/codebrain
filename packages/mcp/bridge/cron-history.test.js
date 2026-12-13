// @vitest-environment node
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createMemoryStore } from "../../memory/store.js";
import { createCronHandlers } from "./cron-handlers.js";

it("lists routines only in the requested project, including equivalent Windows paths", async () => {
  const store = createMemoryStore(":memory:");
  const cron = createCronHandlers({ memoryStore: store, getCurrentWorkspacePath: () => "D:/other" });
  const create = (workspace) => store.createCronJob({
    name: workspace, schedule: "* * * * *", task_prompt: "Synthetic fixture", workspace,
  }).id;
  try {
    const expected = create("C:\\Projects\\App");
    create("C:\\Projects\\AppCopy");
    create("D:/other");
    const linux = create("/projects/App");
    create("/projects/app");
    expect((await cron.cronList({ workspace: "c:/projects/app/" })).jobs.map((job) => job.id)).toEqual([expected]);
    expect((await cron.cronList({ workspace: "/projects/App" })).jobs.map((job) => job.id)).toEqual([linux]);
  } finally {
    store.close();
  }
});

it("persists opened, failed and skipped runs against their own routines", async () => {
  const directory = mkdtempSync(join(tmpdir(), "codebrain-cron-history-"));
  const database = join(directory, "routines.db");
  let store = createMemoryStore(database);
  const minute = 60_000;
  const dueAt = Date.UTC(2026, 11, 13, 12, 1);
  const spawnPaneFn = vi.fn(async ({ label }) =>
    label === "opened" ? { ok: true, paneId: "fixture-pane" } : { ok: false });
  const cron = createCronHandlers({ memoryStore: store, spawnPaneFn });
  const create = (name) => store.createCronJob({
    name, label: name, schedule: "* * * * *", task_prompt: "Synthetic fixture",
  });
  try {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(dueAt - 8 * minute);
    const skipped = create("skipped");
    vi.setSystemTime(dueAt - minute);
    const opened = create("opened");
    const failed = create("failed");
    expect(opened).toMatchObject({ ok: true, nextFireAt: dueAt });
    expect(failed).toMatchObject({ ok: true, nextFireAt: dueAt });
    vi.setSystemTime(dueAt);
    expect(store.getDueCronJobs()).toHaveLength(3);

    await cron.tick(dueAt);
    expect(spawnPaneFn).toHaveBeenCalledTimes(2);
    expect(store.listRecentCronRuns(opened.id)).toEqual([{ scheduled_for: dueAt, status: "started" }]);
    expect(store.listRecentCronRuns(failed.id)).toEqual([{ scheduled_for: dueAt, status: "failed" }]);
    expect(store.listRecentCronRuns(skipped.id)).toEqual([{ scheduled_for: skipped.nextFireAt, status: "skipped" }]);
    expect(store.getCronJob({ id: skipped.id }).job).toMatchObject({
      last_fired_at: null, next_fire_at: dueAt + minute,
    });

    store.recordCronRun({ id: opened.id, scheduledFor: dueAt, nextFireAt: dueAt + minute, status: "failed" });
    expect(store.listRecentCronRuns(opened.id)).toEqual([{ scheduled_for: dueAt, status: "started" }]);
    store.deleteCronJob({ id: opened.id });
    store.close();
    store = createMemoryStore(database);
    expect(store.listRecentCronRuns(opened.id)).toEqual([]);
    expect(store.listRecentCronRuns(failed.id)).toEqual([{ scheduled_for: dueAt, status: "failed" }]);
    expect(store.listRecentCronRuns(skipped.id)).toEqual([{ scheduled_for: skipped.nextFireAt, status: "skipped" }]);
  } finally {
    vi.useRealTimers();
    store.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});
