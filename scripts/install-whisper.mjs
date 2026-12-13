#!/usr/bin/env node
/**
 * Cross-platform Whisper local installer for Codebrain BrainVoice.
 * Works on Windows, Linux and macOS — uses only Node built-ins.
 *
 * Installs into  ~/.codebrain-app/whisper/  (or a custom --target dir):
 *   bin/<whisper-cli>          (whisper.cpp official prebuilt, when available)
 *   models/ggml-<model>.bin    (ggml model from HuggingFace)
 *
 * Usage (CLI):
 *   node scripts/install-whisper.mjs --model small [--target <dir>]
 *
 * Usage (programmatic, from Electron main):
 *   import { installWhisper } from "../../scripts/install-whisper.mjs";
 *   await installWhisper({ model: "small", onProgress: (p) => ... });
 */

import { createWriteStream, existsSync, mkdirSync, readdirSync, chmodSync, renameSync, statSync } from "node:fs";
import { rm, mkdtemp } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { copyFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";

const PLATFORM = process.platform; // 'win32' | 'linux' | 'darwin'
const IS_WIN = PLATFORM === "win32";

export function whisperHomeDir() {
  return path.join(os.homedir(), ".codebrain-app", "whisper");
}

const MODEL_DIGESTS = {
  tiny: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
  base: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  small: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
  medium: "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208",
  "large-v3": "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2",
};

const WHISPER_RELEASE = "b5907";
const WHISPER_ASSETS = {
  "win32-x64": ["whisper-bin-x64.zip", "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b"],
  "win32-ia32": ["whisper-bin-Win32.zip", "6758a64559eaf8a83e74b50040a234fb9a690c6e97190c1576216c90bbd8f7ec"],
  "win32-arm64": ["whisper-bin-win-cpu-arm64.zip", "4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd"],
  "linux-x64": ["whisper-bin-ubuntu-x64.tar.gz", "a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd"],
  "linux-arm64": ["whisper-bin-ubuntu-arm64.tar.gz", "da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef"],
};

function log(onProgress, msg) {
  if (onProgress) onProgress(msg);
  else process.stdout.write(msg + "\n");
}

/** Follow redirects and download a URL to a file. */
async function download(url, destPath, digest, onProgress, label) {
  const signal = AbortSignal.timeout(10 * 60_000);
  let current = url;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(current, { headers: { "User-Agent": "codebrain" }, redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location"), current).toString();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`download falhou ${res.status} ${current}`);
    const total = Number(res.headers.get("content-length") || 0);
    let received = 0;
    let lastPct = -1;
    const reader = res.body;
    const partialPath = destPath + "." + randomUUID() + ".part";
    const out = createWriteStream(partialPath, { flags: "wx" });
    const hash = createHash("sha256");
    const ProgressStream = (await import("node:stream")).Transform;
    const tick = new ProgressStream({
      transform(chunk, _enc, cb) {
        received += chunk.length;
        hash.update(chunk);
        if (total && onProgress) {
          const pct = Math.floor((received / total) * 100);
          if (pct !== lastPct && pct % 5 === 0) {
            lastPct = pct;
            log(onProgress, `[${label}] ${pct}% (${(received / 1e6).toFixed(0)}MB)`);
          }
        }
        cb(null, chunk);
      },
    });
    try {
      await pipeline(reader, tick, out, { signal });
      if (hash.digest("hex") !== digest) throw new Error(`Falha na verifica??o do download: ${label}`);
      renameSync(partialPath, destPath);
      return;
    } finally {
      await rm(partialPath, { force: true }).catch(() => {});
    }
  }
  throw new Error(`muitos redirects: ${url}`);
}

function commandExists(name) {
  try {
    const command = IS_WIN && !name.endsWith(".exe") ? `${name}.exe` : name;
    const r = spawnSync(IS_WIN ? "where.exe" : "command", IS_WIN ? [command] : ["-v", command], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
      shell: !IS_WIN,
    });
    if (r.status !== 0) return null;
    return r.stdout?.split(/\r?\n/).map((file) => file.trim()).find(isBinaryFile) ?? null;
  } catch {
    return null;
  }
}

function isBinaryFile(file) {
  if (!file || (IS_WIN && path.extname(file).toLowerCase() !== ".exe")) return false;
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function extractArchive(archivePath, destDir) {
  if (archivePath.endsWith(".zip")) {
    if (IS_WIN) {
      const r = spawnSync("tar.exe", ["-xf", archivePath, "-C", destDir], { encoding: "utf8", timeout: 120000, windowsHide: true });
      if (r.status !== 0) throw new Error("Falha ao extrair Whisper: " + (r.stderr || ""));
    } else {
      const r = spawnSync("unzip", ["-o", archivePath, "-d", destDir], { encoding: "utf8", timeout: 120000 });
      if (r.status !== 0) throw new Error("unzip falhou (instale unzip): " + (r.stderr || ""));
    }
  } else if (archivePath.endsWith(".tar.gz") || archivePath.endsWith(".tgz")) {
    const r = spawnSync("tar", ["-xzf", archivePath, "-C", destDir], { encoding: "utf8", timeout: 120000 });
    if (r.status !== 0) throw new Error("tar falhou: " + (r.stderr || ""));
  } else {
    throw new Error("formato de arquivo não suportado: " + archivePath);
  }
}

function findWhisperBinary(dir) {
  const extension = IS_WIN ? ".exe" : "";
  const preferred = "whisper-whisper-cli" + extension;
  const legacy = "whisper-cli" + extension;
  const stack = [dir];
  let fallback = null;
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.name === preferred) return full;
      else if (e.name === legacy) fallback ??= full;
    }
  }
  return fallback;
}

/**
 * Main installer. Returns { ok, binary, model, ffmpeg, warnings }.
 * onProgress(msg) is called with human-readable progress lines.
 */
export async function installWhisper(opts = {}) {
  const model = Object.hasOwn(MODEL_DIGESTS, opts.model) ? opts.model : "small";
  const root = (opts.target && opts.target.trim()) || whisperHomeDir();
  const onProgress = opts.onProgress;
  const warnings = [];

  const binDir = path.join(root, "bin");
  const modelDir = path.join(root, "models");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(modelDir, { recursive: true });

  log(onProgress, `==> Codebrain Whisper installer (${PLATFORM}/${process.arch})`);
  log(onProgress, `    Destino: ${root}`);

  // ---- 1) whisper.cpp binary ----
  const exeName = IS_WIN ? "whisper-cli.exe" : "whisper-cli";
  const installedBinary = path.join(binDir, exeName);
  let binary = isBinaryFile(opts.binary) ? opts.binary : null;
  binary ??= isBinaryFile(installedBinary) ? installedBinary : commandExists(exeName);
  if (!binary) {
    const asset = WHISPER_ASSETS[`${PLATFORM}-${process.arch}`];
    if (!asset) throw new Error("Whisper CLI n?o est? dispon?vel automaticamente nesta plataforma.");
    const [name, digest] = asset;
    const temp = await mkdtemp(path.join(binDir, "download-"));
    try {
      const archivePath = path.join(temp, name);
      log(onProgress, "[whisper.cpp] baixando…");
      await download(`https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_RELEASE}/${name}`, archivePath, digest, onProgress, "whisper.cpp");
      extractArchive(archivePath, temp);
      const found = findWhisperBinary(temp);
      if (!found) throw new Error("O pacote Whisper n?o cont?m whisper-cli.");
      const srcDir = path.dirname(found);
      for (const file of readdirSync(srcDir)) {
        if (file !== path.basename(found) && /\.(?:dll|so(?:\..*)?|dylib)$/i.test(file)) {
          copyFileSync(path.join(srcDir, file), path.join(binDir, file));
        }
      }
      binary = installedBinary;
      renameSync(found, binary);
      if (!IS_WIN) chmodSync(binary, 0o755);
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  // ---- 2) ggml model ----
  const modelFile = path.join(modelDir, `ggml-${model}.bin`);
  if (existsSync(modelFile)) {
    log(onProgress, `[modelo] ggml-${model}.bin já existe`);
  } else {
    log(onProgress, `[modelo] baixando ggml-${model}.bin (pode demorar)...`);
    const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${model}.bin`;
    await download(url, modelFile, MODEL_DIGESTS[model], onProgress, "modelo");
    log(onProgress, `[modelo] OK -> ${modelFile}`);
  }

  const ffmpeg = commandExists("ffmpeg");

  log(onProgress, `==> Concluído.`);
  return { ok: true, binary, model: modelFile, ffmpeg: ffmpeg || null, target: root, warnings };
}

// CLI entrypoint
const isMain = (() => {
  try {
    return path.resolve(process.argv[1] || "") === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  } catch {
    return false;
  }
})();

if (isMain) {
  const args = process.argv.slice(2);
  const get = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  installWhisper({ model: get("--model"), target: get("--target") })
    .then((r) => {
      if (r.warnings.length) {
        process.stdout.write("\nAVISOS:\n- " + r.warnings.join("\n- ") + "\n");
      }
      process.exit(0);
    })
    .catch((err) => {
      process.stderr.write("ERRO: " + (err?.message || String(err)) + "\n");
      process.exit(1);
    });
}
