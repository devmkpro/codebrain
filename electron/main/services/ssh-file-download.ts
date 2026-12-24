/**
 * Baixa um arquivo de um host SSH do cofre para este computador.
 *
 * O conteúdo vai direto do SSH para o disco local: o agente recebe só o
 * caminho, o tamanho e a confirmação de integridade, nunca os bytes. Serve para
 * qualquer arquivo (inclusive .env), em qualquer host do cofre liberado para
 *
 * Protocolo: um script Python constante roda no host e lê o caminho pelo stdin
 * (nada do pedido entra na linha de comando). Ele responde com
 * `CBDL1 <tamanho>\n`, os bytes e os 32 bytes do SHA-256. Localmente o arquivo
 * é gravado num temporário na mesma pasta, conferido e renomeado no fim.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AccessVaultError, type SshLaunchPlan } from "./access-vault";

export interface FileDownloadRequest { hostId: string; remotePath: string; localPath: string; overwrite?: boolean; sudo?: boolean }
export interface FileDownloadResult { ok: true; localPath: string; bytes: number; verified: true; replaced: boolean; sudo: boolean }
type Connection = { host: { label: string; hostname: string; username: string; port: number }; revision: string; plan: SshLaunchPlan };
export interface FileDownloadPorts {
  connect(hostId: string): Promise<Connection>;
  /** Executa o comando remoto pelo plano SSH; o padrão usa o OpenSSH do sistema. */
  spawnSsh(plan: SshLaunchPlan, command: string): import("node:child_process").ChildProcessWithoutNullStreams | Promise<import("node:child_process").ChildProcessWithoutNullStreams>;
}

export const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const HEADER = /^CBDL1 (\d{1,13})\n/;
export const REMOTE_PATH = /^\/[^\0\r\n]{0,4095}$/;

export class FileDownloadError extends AccessVaultError {}
const fail = (code: string, message: string): never => { throw new FileDownloadError(code, message); };

const REMOTE_SCRIPT = String.raw`
import sys, os, json, hashlib, stat
def out(code, detail=""):
    sys.stderr.write(json.dumps({"error": code, "detail": detail}))
    sys.exit(3)
p = sys.stdin.readline().rstrip("\n")
try:
    st = os.stat(p)
except FileNotFoundError:
    out("REMOTE_NOT_FOUND")
except PermissionError:
    out("PERMISSION_DENIED")
if not stat.S_ISREG(st.st_mode):
    out("NOT_A_FILE")
if st.st_size > ${MAX_DOWNLOAD_BYTES}:
    out("FILE_TOO_LARGE", str(st.st_size))
try:
    f = open(p, "rb")
except PermissionError:
    out("PERMISSION_DENIED")
w = sys.stdout.buffer
w.write(("CBDL1 %d\n" % st.st_size).encode())
h = hashlib.sha256()
n = 0
while True:
    b = f.read(1048576)
    if not b:
        break
    if n + len(b) > st.st_size:
        b = b[: st.st_size - n]
    h.update(b)
    w.write(b)
    n += len(b)
    if n >= st.st_size:
        break
if n != st.st_size:
    out("FILE_CHANGED")
w.write(h.digest())
w.flush()
`;

export const remoteDownloadCommand = (sudo: boolean): string => remotePythonCommand(REMOTE_SCRIPT, sudo);

export function remotePythonCommand(script: string, sudo: boolean): string {
  const encoded = Buffer.from(script, "utf8").toString("base64");
  // Comando constante: o caminho pedido chega só pelo stdin.
  const program = `python3 -c "import base64;exec(base64.b64decode('${encoded}'))"`;
  return sudo ? `sudo -n ${program}` : program;
}

export function systemSpawnSsh(binary: string) {
  return (plan: SshLaunchPlan, command: string) => {
    const args = [...plan.args];
    const end = args.lastIndexOf("--");
    if (end < 0) fail("SSH_FAILED", "Plano SSH inválido.");
    args.splice(end, 0, "-T", "-o", "RemoteCommand=none");
    return spawn(binary, [...args, command], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  };
}

export function isWithin(file: string, root: string): boolean {
  const relative = path.relative(root, file);
  return relative === "" || (!!relative && !relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Destino local: caminho absoluto dentro da pasta do usuário, pasta existente, sem symlink. */
export function checkLocalDestination(localPath: string, overwrite: boolean, home = os.homedir()): { full: string; exists: boolean } {
  if (typeof localPath !== "string" || !path.isAbsolute(localPath) || localPath.includes("\0")) fail("INVALID_REQUEST", "localPath deve ser um caminho absoluto deste computador.");
  const full = path.resolve(localPath);
  const realHome = fs.realpathSync(home);
  const dir = path.dirname(full);
  let realDir: string;
  try { realDir = fs.realpathSync(dir); } catch { return fail("LOCAL_DIR_MISSING", `A pasta ${dir} não existe.`); }
  if (!isWithin(realDir, realHome)) fail("LOCAL_PATH_DENIED", "O destino precisa ficar dentro da pasta do usuário (ex.: Desktop ou Downloads).");
  const target = path.join(realDir, path.basename(full));
  let exists = false;
  try {
    const info = fs.lstatSync(target);
    if (info.isSymbolicLink() || !info.isFile()) fail("LOCAL_PATH_DENIED", "O destino existe e não é um arquivo comum.");
    exists = true;
  } catch (error) {
    if (error instanceof FileDownloadError) throw error;
  }
  if (exists && !overwrite) fail("LOCAL_EXISTS", "Já existe um arquivo nesse destino. Peça overwrite: true se o usuário quiser substituir.");
  return { full: target, exists };
}

const MESSAGES: Record<string, string> = {
  REMOTE_NOT_FOUND: "O arquivo não existe no servidor.",
  PERMISSION_DENIED: "O usuário SSH não pode ler o arquivo. Tente de novo com sudo: true.",
  NOT_A_FILE: "O caminho remoto não é um arquivo comum.",
  FILE_TOO_LARGE: "O arquivo passa de 2 GiB.",
  FILE_CHANGED: "O arquivo mudou durante a cópia. Tente de novo.",
};

/** Traduz a falha do script remoto, do sudo ou do ssh num erro que o agente entende. */
export function sshFailure(stderr: string, code: number | null, messages: Record<string, string>, fallback: string): FileDownloadError {
  const last = stderr.trim().split(/\r?\n/).pop() ?? "";
  try {
    const parsed = JSON.parse(last);
    if (typeof parsed.error === "string" && /^[A-Z_]{3,40}$/.test(parsed.error)) {
      return new FileDownloadError(parsed.error, messages[parsed.error] ?? parsed.error);
    }
  } catch { /* não é o JSON do script */ }
  const err = stderr.toLowerCase();
  if (/a password is required|a terminal is required|no tty present/.test(err)) return new FileDownloadError("SUDO_PASSWORD_REQUIRED", "O sudo pede senha neste servidor.");
  if (/not in the sudoers|not allowed to execute|may not run sudo/.test(err)) return new FileDownloadError("SUDO_NOT_ALLOWED", "O usuário SSH não pode usar sudo.");
  if (code === 127 || /python3: (command )?not found/.test(err)) return new FileDownloadError("PYTHON_MISSING", "O servidor não tem python3.");
  if (code === 255) return new FileDownloadError("SSH_FAILED", "A conexão SSH falhou.");
  return new FileDownloadError(fallback, `Falha na cópia (saída ${code ?? "?"}).`);
}

/** Recebe o fluxo do script remoto, grava em `temp` e devolve o tamanho conferido. */
export function receiveDownload(child: import("node:child_process").ChildProcessWithoutNullStreams, remotePath: string, temp: string, timeoutMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const file = fs.openSync(temp, "wx", 0o600);
    const hash = createHash("sha256");
    let head: Buffer = Buffer.alloc(0);
    let size = -1;
    let written = 0;
    let tail: Buffer = Buffer.alloc(0);
    let stderr = "";
    let done = false;
    const finish = (error?: Error, bytes?: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { fs.closeSync(file); } catch { /* já fechado */ }
      if (error) { child.kill(); reject(error); } else resolve(bytes!);
    };
    const timer = setTimeout(() => finish(new FileDownloadError("TIMEOUT", "A cópia passou do tempo limite.")), timeoutMs);
    const writeBody = (chunk: Buffer) => {
      // Os últimos 32 bytes do fluxo são o SHA-256; o resto é o arquivo.
      const all = tail.length ? Buffer.concat([tail, chunk]) : chunk;
      const room = size - written;
      const body = all.subarray(0, Math.max(0, Math.min(room, all.length)));
      if (body.length) {
        fs.writeSync(file, body);
        hash.update(body);
        written += body.length;
      }
      tail = all.subarray(body.length);
      if (tail.length > 32) finish(new FileDownloadError("PROTOCOL_ERROR", "Resposta do servidor maior que o esperado."));
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (done) return;
      try {
        if (size < 0) {
          head = Buffer.concat([head, chunk]);
          const newline = head.indexOf(10);
          if (newline < 0) { if (head.length > 64) finish(new FileDownloadError("PROTOCOL_ERROR", "Cabeçalho inválido.")); return; }
          const match = HEADER.exec(head.subarray(0, newline + 1).toString("latin1"));
          if (!match) return finish(new FileDownloadError("PROTOCOL_ERROR", "Cabeçalho inválido."));
          size = Number(match[1]);
          if (size > MAX_DOWNLOAD_BYTES) return finish(new FileDownloadError("FILE_TOO_LARGE", "O arquivo passa de 2 GiB."));
          const rest = head.subarray(newline + 1);
          head = Buffer.alloc(0);
          if (rest.length) writeBody(rest);
        } else writeBody(chunk);
      } catch (error) {
        finish(new FileDownloadError("LOCAL_WRITE_FAILED", `Não foi possível gravar o arquivo local: ${(error as Error).message}`));
      }
    });
    child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 8192) stderr += chunk.toString("utf8"); });
    child.on("error", () => finish(new FileDownloadError("SSH_FAILED", "O ssh não iniciou.")));
    child.on("close", code => {
      if (done) return;
      if (size < 0 || code !== 0) return finish(sshFailure(stderr, code, MESSAGES, "DOWNLOAD_FAILED"));
      if (written !== size || tail.length !== 32) return finish(new FileDownloadError("INCOMPLETE", "A cópia chegou incompleta."));
      if (!hash.digest().equals(tail)) return finish(new FileDownloadError("INTEGRITY_FAILED", "O conteúdo recebido não confere com o do servidor."));
      finish(undefined, size);
    });
    child.stdin.on("error", () => { /* o close relata o motivo */ });
    child.stdin.end(remotePath + "\n");
  });
}

/** Metadados para o agente; os bytes vão só para o disco. */
export async function downloadSshFile(request: FileDownloadRequest, ports: FileDownloadPorts, options: { home?: string; timeoutMs?: number } = {}): Promise<FileDownloadResult> {
  if (!request || typeof request.hostId !== "string") fail("INVALID_REQUEST", "Informe hostId, remotePath e localPath.");
  if (typeof request.remotePath !== "string" || !REMOTE_PATH.test(request.remotePath) || request.remotePath.split("/").includes("..")) {
    fail("INVALID_REQUEST", "remotePath deve ser um caminho absoluto no servidor, sem .. nem quebras de linha.");
  }
  const overwrite = request.overwrite === true;
  const sudo = request.sudo === true;
  const local = checkLocalDestination(request.localPath, overwrite, options.home);
  const connect = async () => {
    try { return await ports.connect(request.hostId); }
    catch (error) {
      if (error instanceof AccessVaultError) throw error;
      return fail("SSH_HOST_UNAVAILABLE", "Não foi possível preparar a conexão com este host. Confira com access_host_list se ele existe e se o SSH dele é direto e sem senha.");
    }
  };
  // Host liberado para agentes no cofre basta: não há aprovação por cópia.
  const current = await connect();
  const recheck = local;
  const temp = path.join(path.dirname(recheck.full), `.${path.basename(recheck.full)}.${randomBytes(6).toString("hex")}.part`);
  try {
    const bytes = await receiveDownload(await ports.spawnSsh(current.plan, remoteDownloadCommand(sudo)), request.remotePath, temp, options.timeoutMs ?? 10 * 60_000);
    fs.renameSync(temp, recheck.full);
    return { ok: true, localPath: recheck.full, bytes, verified: true, replaced: recheck.exists, sudo };
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}
