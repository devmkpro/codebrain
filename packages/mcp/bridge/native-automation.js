"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const exec = promisify(execFile);

function googleChromePath(platform = process.platform, env = process.env, isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
  const candidates = platform === "win32"
    ? [env.LOCALAPPDATA, env.ProgramFiles ?? "C:\\Program Files", env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)"]
        .filter(Boolean).map(root => path.win32.join(root, "Google", "Chrome", "Application", "chrome.exe"))
    : platform === "darwin"
      ? ["/Applications", path.join(os.homedir(), "Applications")].map(root => path.join(root, "Google Chrome.app", "Contents", "MacOS", "Google Chrome"))
      : ["/opt/google/chrome/chrome", "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome"];
  return candidates.find(isFile);
}

function executable(tool) {
  const { platform, arch } = process;
  const extension = platform === "win32" ? ".exe" : "";
  const abi = platform === "win32" ? "-msvc" : platform === "linux" ? (process.report.getReport().header.glibcVersionRuntime ? "-gnu" : "-musl") : "";
  const pkg = tool === "browser" ? `@agent-browser/cli-${platform}-${arch}${abi}` : "agent-desktop";
  const filename = tool === "browser" ? `agent-browser${extension}` : `agent-desktop-${platform}-${arch}${extension}`;
  const roots = [...(require.resolve.paths(pkg) ?? [])];
  if (process.resourcesPath) roots.unshift(path.join(process.resourcesPath, "app.asar.unpacked", "node_modules"));
  return roots.map(root => path.join(root, pkg, "bin", filename).replace(/app\.asar([\\/])/, "app.asar.unpacked$1")).find(file => fs.existsSync(file));
}

async function runBinary(tool, args) {
  const binary = executable(tool);
  if (!binary) return { ok: false, code: "native_unavailable", error: `agent-${tool} is not bundled for this platform` };
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AGENT_(BROWSER|DESKTOP)_/i.test(key)));
  const result = await exec(binary, args, { cwd: os.tmpdir(), env, windowsHide: true, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }).catch(error => ({ stdout: error.stdout }));
  try {
    const response = JSON.parse(result.stdout);
    return { ...response, ok: response.ok ?? response.success === true };
  } catch {
    return { ok: false, code: "native_command_failed", error: `agent-${tool} did not return a JSON response` };
  }
}

function browserCommand(input) {
  switch (input.action) {
    case "status": return ["session", "info"];
    case "open": {
      const url = input.url && new URL(input.url);
      if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) break;
      return ["open", url.href];
    }
    case "snapshot": return ["snapshot", "-i"];
    case "tabs": return ["tab", "list"];
    case "switch_tab": if (/^t\d+$/.test(input.target)) return ["tab", input.target]; break;
    case "click": if (/^@e\d+$/.test(input.target)) return ["click", input.target]; break;
    case "fill": if (/^@e\d+$/.test(input.target) && typeof input.text === "string" && !input.text.startsWith("--")) return ["fill", input.target, input.text]; break;
    case "press": if (/^[\w+ -]{1,64}$/.test(input.target) && !input.target.startsWith("-")) return ["press", input.target]; break;
    case "close": return ["close"];
  }
  throw new Error("Invalid browser action or arguments");
}

function desktopCommand(input) {
  const ref = /^@[a-z0-9_-]+:e\d+$/i.test(input.target);
  const app = typeof input.target === "string" && /^[\w.][\w. -]{0,149}$/.test(input.target);
  const headed = input.headed === true ? ["--headed"] : [];
  switch (input.action) {
    case "status": return ["status"];
    case "apps": return ["list-apps"];
    case "windows": return ["list-windows"];
    case "launch": if (app) return ["launch", "--app", input.target, "--headed", "--activate"]; break;
    case "snapshot": if (app) return ["snapshot", "--app", input.target, "-i", "--compact", ...headed]; break;
    case "click": if (ref) return ["click", input.target, ...headed]; break;
    case "type": if (ref && typeof input.text === "string") return ["type", input.target, ...headed, "--", input.text]; break;
    case "fill": if (ref && typeof input.text === "string") return ["set-value", input.target, ...headed, "--", input.text]; break;
    case "value": if (ref) return ["get", input.target, "--property", "value"]; break;
  }
  throw new Error("Invalid desktop action or arguments");
}

function createNativeAutomation({ run = runBinary, approveDesktop, findChrome = googleChromePath } = {}) {
  const pendingBrowser = new Map();
  const sessionName = owner => `cb-${owner}`;
  const failure = error => ({ ok: false, error: error.message });
  return {
    async nativeBrowser(input, owner) {
      if (!owner) return { ok: false, error: "Use a Codebrain MCP session to control the browser" };
      // Older sessions used generic Chromium discovery. Leave their windows alone.
      const session = `cb-chrome-${owner}`;
      const runBrowser = (...args) => run("browser", ["--session", session, "--json", ...args]);
      try {
        const previous = pendingBrowser.get(session) ?? Promise.resolve();
        const task = previous.catch(() => {}).then(async () => {
          if (input.action === "status" || input.action === "close") return runBrowser(...browserCommand(input));
          const chrome = findChrome();
          if (!chrome) return { ok: false, code: "google_chrome_not_found", error: "Google Chrome não encontrado nos diretórios padrão de instalação." };
          const runChrome = (...args) => runBrowser("--headed", "--executable-path", chrome, ...args);
          if (input.action === "start") {
            const status = await runBrowser("session", "info");
            if (!status.ok) return status;
            if (status.data?.active) {
              const tabs = await runChrome("tab", "list");
              return { ...tabs, reused: tabs.ok === true };
            }
            return { ...await runChrome("open", "about:blank"), reused: false };
          }
          return runChrome(...browserCommand(input));
        });
        pendingBrowser.set(session, task);
        try { return { ...await task, session }; }
        finally { if (pendingBrowser.get(session) === task) pendingBrowser.delete(session); }
      } catch (error) { return failure(error); }
    },
    async nativeDesktop(input, owner) {
      try {
        const command = desktopCommand(input);
        if (!owner || !approveDesktop || !await approveDesktop(owner)) return { ok: false, code: "APPROVAL_DENIED", error: "Desktop access requires approval in Codebrain" };
        const result = await run("desktop", [...command.slice(0, 1), "--session", sessionName(owner), ...command.slice(1)]);
        if (input.action !== "fill" || !result.ok) return result;
        const value = result.data?.post_state?.value;
        const delivery = result.data?.disposition?.delivery;
        if (value === input.text && (delivery === "delivered_verified" || delivery === "not_delivered")) {
          return { ...result, verified: true };
        }
        return { ...result, ok: false, verified: false, code: "value_not_verified", error: "O aplicativo não confirmou o conteúdo exato do campo. Faça um novo snapshot antes de tentar novamente." };
      } catch (error) { return failure(error); }
    },
  };
}

module.exports = { createNativeAutomation, googleChromePath };
