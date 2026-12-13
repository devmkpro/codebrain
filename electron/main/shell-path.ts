/**
 * Shell PATH Enrichment
 *
 * When Electron is launched from a GUI shortcut on Linux/macOS,
 * process.env.PATH is minimal (e.g. /usr/bin:/bin). This module
 * reads the real PATH from the user's shell profile and merges it
 * into process.env so that PTY children and spawned agents can find
 * binaries like node, openclaude, etc.
 */
import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { unixCliDirectories } from "./unix-cli-path";
import * as fs from "node:fs";
import log from "electron-log/main.js";

const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";

/**
 * Merge two PATH strings, deduplicating entries.
 * Entries from `priority` come first, then unique entries from `fallback`.
 */
function mergePaths(priority: string, fallback: string, sep: string): string {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of [...priority.split(sep), ...fallback.split(sep)]) {
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result.join(sep);
}

export function enrichShellPath(): void {
  if (IS_WIN) return;

  const currentPath = process.env.PATH ?? "";
  const shell = process.env.SHELL || (IS_MAC ? "/bin/zsh" : "/bin/bash");
  let shellPath = "";
  try {
    const output = execFileSync(shell, ["-lc", "/usr/bin/printenv PATH"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    shellPath = (output.trimEnd().split("\n").pop() ?? "").split(":").filter(posix.isAbsolute).join(":");
  } catch {
    log.debug("[shell-path] Could not read the login PATH.");
  }

  const fallback = unixCliDirectories(process.env)
    .filter(dir => fs.existsSync(dir))
    .join(":");
  const enriched = mergePaths(mergePaths(shellPath, currentPath, ":"), fallback, ":");
  if (enriched && enriched !== currentPath) {
    process.env.PATH = enriched;
    log.info("[shell-path] Updated executable search directories.");
  }
}
