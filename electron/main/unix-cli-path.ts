import * as fs from "node:fs";
import * as os from "node:os";
import { posix } from "node:path";

export function isUnixExecutable(file: string): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function versions(dir: string, pattern: RegExp): string[] {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(entry => pattern.test(entry))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  } catch {
    return [];
  }
}

export function unixCliDirectories(env: NodeJS.ProcessEnv, home = env.HOME || os.homedir()): string[] {
  const nvm = posix.join(env.NVM_DIR || posix.join(home, ".nvm"), "versions/node");
  const fnm = env.FNM_DIR || posix.join(env.XDG_DATA_HOME || posix.join(home, ".local/share"), "fnm");
  const nodeLib = "/usr/local/lib";
  const dirs = [
    ...versions(nvm, /^v?\d/).slice(0, 3).map(version => posix.join(nvm, version, "bin")),
    ...versions(posix.join(fnm, "multishells"), /./).slice(0, 3).map(name => posix.join(fnm, "multishells", name)),
    posix.join(fnm, "aliases/default/bin"),
    ...versions(nodeLib, /^node[_-]?v?\d/).map(name => posix.join(nodeLib, name, "bin")),
    posix.join(env.VOLTA_HOME || posix.join(home, ".volta"), "bin"),
    env.PNPM_HOME || posix.join(home, ".local/share/pnpm"),
    ...[".local/bin", ".claude/local", ".kimi-code/bin", ".cursor-agent/bin", ".bun/bin", ".npm-global/bin"]
      .map(dir => posix.join(home, dir)),
    "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/snap/bin",
  ];
  return dirs.filter(dir => posix.isAbsolute(dir));
}

export function unixCliPaths(binary: string, env: NodeJS.ProcessEnv, home?: string): string[] {
  return unixCliDirectories(env, home).map(dir => posix.join(dir, binary));
}
