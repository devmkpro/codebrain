import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { build } from "esbuild";

const temp = mkdtempSync(join(realpathSync(tmpdir()), "cb-git-"));
const source = join(temp, "upstream");
const remote = join(temp, "origin.git");
const repo = join(temp, "projeto local");
const subdir = join(repo, "app");
const paneId = "fixture";
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(temp, "gitconfig"),
  GIT_CEILING_DIRECTORIES: temp,
  GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
});
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
const commit = (cwd, text, file = "app/test.txt") => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", "--", file);
  git(cwd, "commit", "-qm", text);
  return git(cwd, "rev-parse", "HEAD");
};

try {
  const output = join(temp, "branches.cjs");
  await build({ entryPoints: ["electron/main/services/git-branches.ts"], bundle: true, format: "cjs", platform: "node", outfile: output });
  const { runBranchAction } = createRequire(import.meta.url)(output);
  const run = (action, expected, ref, cwd = subdir) => runBranchAction(cwd, { paneId, action, expected, ref });
  const success = async (...args) => {
    const result = await run(...args);
    assert.equal(result.ok, true, args[0] + " failed: " + result.error);
    return result.data;
  };
  const failure = async (error, ...args) => assert.deepEqual(await run(...args), { ok: false, error });
  mkdirSync(join(source, "app"), { recursive: true });
  await failure("missing", "current", undefined, undefined, source);
  git(source, "init", "-q", "-b", "main");
  const unborn = await success("list", undefined, undefined, source);
  assert.equal(unborn.name, "main");
  assert.deepEqual(unborn.branches, []);
  assert.equal(unborn.hasRemote, false);
  await failure("invalid", "fetch", unborn.revision, undefined, source);
  const initial = commit(source, "initial");
  git(temp, "clone", "-q", "--bare", source, remote);
  git(temp, "clone", "-q", remote, repo);
  git(source, "remote", "add", "origin", remote);
  git(repo, "branch", "local");
  const first = await success("list");
  assert.equal(first.name, "main");
  assert.equal(first.repository, basename(repo));
  assert.equal(first.upstream, "origin/main");
  assert.equal(first.hasRemote, true);
  assert.deepEqual(first.branches.map(item => item.name).sort(), ["local", "main", "origin/main"]);
  await failure("invalid", "switch", first.revision, "--discard-changes");
  await failure("invalid", "switch", first.revision, "refs/heads/missing");
  const local = await success("switch", first.revision, "refs/heads/local");
  assert.equal(local.name, "local");
  assert.equal(git(repo, "branch", "--show-current"), "local");
  await failure("changed", "switch", first.revision, "refs/heads/main");
  await failure("invalid", "update", local.revision);
  git(repo, "branch", "--unset-upstream", "main");
  await failure("switch", "switch", local.revision, "refs/remotes/origin/main");
  git(repo, "branch", "--set-upstream-to=origin/main", "main");
  assert.equal((await success("switch", local.revision, "refs/remotes/origin/main")).name, "main");

  git(source, "switch", "-qc", "topic/checkout");
  writeFileSync(join(source, "cache.local"), "tracked on topic");
  git(source, "add", "--", "cache.local");
  const topic = commit(source, "topic");
  git(source, "push", "-q", "origin", "HEAD");
  git(source, "switch", "-q", "main");
  writeFileSync(join(source, "cache.local"), "tracked on main");
  git(source, "add", "--", "cache.local");
  const next = commit(source, "upstream update");
  git(source, "push", "-q", "origin", "HEAD");
  writeFileSync(join(repo, "new.txt"), "untracked");
  const fetched = await success("fetch", first.revision);
  assert.ok(fetched.branches.some(item => item.remote && item.name === "origin/topic/checkout"));
  assert.equal(git(repo, "rev-parse", "HEAD"), initial);
  await failure("dirty", "switch", first.revision, "refs/heads/local");
  assert.equal(readFileSync(join(repo, "new.txt"), "utf8"), "untracked");
  rmSync(join(repo, "new.txt"));
  writeFileSync(join(subdir, "test.txt"), "unsaved");
  await failure("dirty", "update", first.revision);
  assert.equal(readFileSync(join(subdir, "test.txt"), "utf8"), "unsaved");
  writeFileSync(join(subdir, "test.txt"), "initial");
  writeFileSync(join(repo, ".git", "info", "exclude"), "cache.local\n");
  writeFileSync(join(repo, "cache.local"), "ignored local data");
  assert.equal(git(repo, "status", "--porcelain"), "");
  await failure("switch", "switch", first.revision, "refs/remotes/origin/topic/checkout");
  await failure("update", "update", first.revision);
  assert.equal(readFileSync(join(repo, "cache.local"), "utf8"), "ignored local data");
  assert.equal(git(repo, "rev-parse", "HEAD"), initial);
  rmSync(join(repo, "cache.local"));
  const tracked = await success("switch", first.revision, "refs/remotes/origin/topic/checkout");
  assert.equal(tracked.name, "topic/checkout");
  assert.equal(tracked.upstream, "origin/topic/checkout");
  assert.equal(git(repo, "rev-parse", "HEAD"), topic);
  await success("switch", tracked.revision, "refs/heads/main");
  const updated = await success("update", first.revision);
  assert.equal(updated.name, "main");
  assert.equal(git(repo, "rev-parse", "HEAD"), next);
  assert.equal(readFileSync(join(subdir, "test.txt"), "utf8"), "upstream update");

  git(repo, "switch", "-q", "--detach", initial);
  const detached = await success("current");
  assert.equal(detached.detached, true);
  assert.equal(detached.name, initial.slice(0, 10));
  await success("switch", detached.revision, "refs/heads/main");
  const diverged = commit(repo, "local commit", "app/local.txt");
  commit(source, "remote commit", "app/remote.txt");
  git(source, "push", "-q", "origin", "HEAD");
  await failure("update", "update", (await success("current")).revision);
  assert.equal(git(repo, "rev-parse", "HEAD"), diverged);
  assert.equal(git(repo, "status", "--porcelain"), "");
  const report = { branch: updated.name, upstream: tracked.upstream, fetchOnly: true, fastForward: true, detached: true, dirtyProtected: true, ignoredProtected: true, divergenceProtected: true };
  mkdirSync("local", { recursive: true });
  writeFileSync("local/git-branches-smoke.json", JSON.stringify(report, null, 2));
  console.log("PASS git branches", report);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
