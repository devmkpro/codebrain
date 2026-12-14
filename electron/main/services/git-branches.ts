import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, isAbsolute } from "node:path";
import { promisify } from "node:util";
import type { BranchInfo, BranchRequest, BranchResult } from "../../../src/types/git-branches";

const execute = promisify(execFile);
const running = new Set<string>();

async function git(cwd: string, args: string[], network = false) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_OPTIONAL_LOCKS: "0" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) Reflect.deleteProperty(env, key);
  const { stdout } = await execute("git", ["-c", "color.ui=false", ...args], {
    cwd, windowsHide: true, timeout: network ? 90000 : 15000, env, maxBuffer: 4 * 1024 * 1024, encoding: "utf8",
  });
  return stdout.replace(/[\r\n]+$/, "");
}

async function readBranch(root: string, full: boolean): Promise<BranchInfo> {
  const branch = await git(root, ["symbolic-ref", "--quiet", "HEAD"]).catch(() => "");
  const head = branch || await git(root, ["rev-parse", "--verify", "HEAD"]);
  const result: BranchInfo = {
    repository: basename(root),
    name: branch ? branch.replace(/^refs\/heads\//, "") : head.slice(0, 10),
    detached: !branch,
    revision: createHash("sha256").update(root).update("\0").update(head).digest("hex"),
  };
  if (!full) return result;
  const refs = await git(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(symref)%09%(upstream:short)%09%(upstream)", "refs/heads", "refs/remotes"]);
  result.hasRemote = !!await git(root, ["remote"]);
  result.branches = [];
  for (const line of refs.split(/\r?\n/)) {
    const [ref, symref, upstream, upstreamRef] = line.split("\t");
    if (!ref || symref) continue;
    if (ref === branch && upstream) result.upstream = upstream;
    result.branches.push({ name: ref.replace(/^refs\/(heads|remotes)\//, ""), remote: ref.startsWith("refs/remotes/"), upstreamRef });
  }
  return result;
}

export async function runBranchAction(cwd: string, request: BranchRequest): Promise<BranchResult> {
  const { action, expected, ref } = request;
  if (!isAbsolute(cwd) || !["current", "list", "fetch", "update", "switch"].includes(action)) return { ok: false, error: "invalid" };
  const root = await git(cwd, ["rev-parse", "--show-toplevel"]).catch(() => "");
  if (!root) return { ok: false, error: "missing" };
  const key = process.platform === "win32" ? root.toLowerCase() : root;
  const write = action !== "current" && action !== "list";
  if (write && running.has(key)) return { ok: false, error: "busy" };
  if (write) running.add(key);
  try {
    const before = await readBranch(root, action !== "current");
    if (!write) return { ok: true, data: before };
    if (expected !== before.revision) return { ok: false, error: "changed" };
    if (action === "fetch" || action === "update") {
      if (!before.hasRemote || (action === "update" && !before.upstream)) return { ok: false, error: "invalid" };
      try { await git(root, ["fetch", "--all", "--no-recurse-submodules"], true); }
      catch { return { ok: false, error: "fetch" }; }
    }
    if (action === "switch" || action === "update") {
      if (await git(root, ["status", "--porcelain", "--untracked-files=normal"])) return { ok: false, error: "dirty" };
      if ((await readBranch(root, false)).revision !== expected) return { ok: false, error: "changed" };
      if (action === "update") {
        await git(root, ["merge", "--no-overwrite-ignore", "--ff-only", "--no-edit", "@{upstream}"]);
      } else {
        const target = before.branches?.find(item => (item.remote ? "refs/remotes/" : "refs/heads/") + item.name === ref);
        if (!target || target.name.startsWith("-")) return { ok: false, error: "invalid" };
        if (target.remote) {
          const local = target.name.slice(target.name.indexOf("/") + 1);
          const existing = before.branches?.find(item => !item.remote && item.name === local);
          if (!local || local.startsWith("-") || (existing && existing.upstreamRef !== ref)) return { ok: false, error: "switch" };
          if (existing) await git(root, ["switch", "--no-overwrite-ignore", "--no-guess", "--", local]);
          else await git(root, ["switch", "--no-overwrite-ignore", "--track", "-c", local, "--", "refs/remotes/" + target.name]);
        } else {
          await git(root, ["switch", "--no-overwrite-ignore", "--no-guess", "--", target.name]);
        }
      }
    }
    return { ok: true, data: await readBranch(root, true) };
  } catch {
    return { ok: false, error: action === "switch" || action === "update" ? action : "unavailable" };
  } finally {
    if (write) running.delete(key);
  }
}
