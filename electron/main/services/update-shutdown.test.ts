// @vitest-environment node
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron-log/main.js", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { spawnProcess, chatProcessPids } from "./chat/transports/shared/process";
import { runShutdownSteps, stopInstallDirProcesses } from "./update-shutdown";
import { setUpdateInstalling } from "./update-state";

afterEach(() => setUpdateInstalling(false));

it("keeps going when a shutdown step fails or hangs", async () => {
  const last = vi.fn().mockResolvedValue(undefined);
  await runShutdownSteps({
    falha: () => Promise.reject(new Error("x")),
    trava: () => new Promise(() => {}),
    ultimo: last,
  }, 20);
  expect(last).toHaveBeenCalledOnce();
});

it("tracks chat processes and refuses new ones while updating", async () => {
  const options = { cwd: os.tmpdir(), env: process.env };
  const child = spawnProcess(process.execPath, ["-e", "setInterval(()=>{},1000)"], options);
  expect(chatProcessPids()).toContain(child.pid);
  setUpdateInstalling(true);
  expect(() => spawnProcess(process.execPath, ["-e", "0"], options)).toThrow("sendo atualizado");
  child.kill();
  await vi.waitFor(() => expect(chatProcessPids()).not.toContain(child.pid), { timeout: 5_000 });
});

it.runIf(process.platform === "win32")("stops only what runs from the install folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb d'update-"));
  const exe = path.join(dir, "node.exe");
  fs.copyFileSync(process.execPath, exe);
  const idle = ["-e", "setInterval(()=>{},1000)"];
  const kept = spawn(exe, idle, { stdio: "ignore", windowsHide: true });
  const inside = spawn(exe, idle, { stdio: "ignore", windowsHide: true });
  const outside = spawn(process.execPath, idle, { stdio: "ignore", windowsHide: true });
  try {
    expect(await stopInstallDirProcesses(dir, [kept.pid!])).toBe(true);
    await vi.waitFor(() => expect(inside.exitCode ?? inside.signalCode).not.toBeNull(), { timeout: 5_000 });
    expect(outside.exitCode).toBeNull();
    expect(kept.exitCode ?? kept.signalCode).toBeNull();
  } finally {
    kept.kill(); inside.kill(); outside.kill();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}, 30_000);
