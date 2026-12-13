import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIO_DEFAULTS } from "../audio-config-store";
import { resolveLocalWhisperBinary } from "./audio";

vi.mock("node:child_process", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:child_process")>(),
  spawnSync: vi.fn(),
}));

describe.skipIf(process.platform !== "win32")("Windows Whisper discovery", () => {
  let root: string;
  let controlPanel: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "codebrain-whisper-test-"));
    controlPanel = join(root, "main.cpl");
    writeFileSync(controlPanel, "");
    vi.mocked(spawnSync).mockImplementation((_command, args) => ({
      pid: 0,
      output: [],
      signal: null,
      stderr: "",
      stdout: args?.[0] === "main" ? `${controlPanel}\r\n` : "",
      status: args?.[0] === "main" ? 0 : 1,
    }));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each([false, true])("uses the installed binary when a Control Panel path is present (configured: %s)", (configured) => {
    const binDir = join(root, "bin");
    mkdirSync(binDir);
    const binary = join(binDir, "whisper-cli.exe");
    writeFileSync(binary, "");

    expect(resolveLocalWhisperBinary({
      ...AUDIO_DEFAULTS,
      localBinaryPath: configured ? controlPanel : "",
      localInstallDir: root,
    })).toBe(binary);
  });
});
