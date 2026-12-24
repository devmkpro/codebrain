/**
 * Envia um arquivo deste computador para um host SSH do cofre.
 *
 * O conteúdo vai direto do disco para o SSH: o agente recebe só o caminho, o
 * tamanho e a confirmação de integridade, nunca os bytes.
 *
 * Protocolo: um script Python constante roda no host e lê pelo stdin uma linha
 * JSON com o pedido, os bytes e os 32 bytes do SHA-256 (nada do pedido entra na
 * linha de comando). O arquivo é gravado num temporário na pasta de destino,
 * conferido e só então colocado no lugar. Resposta: `CBUL1 <tamanho> <sha256>\n`.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Transform } from "node:stream";
import { AccessVaultError } from "./access-vault";
import { isWithin, MAX_DOWNLOAD_BYTES, REMOTE_PATH, remotePythonCommand, sshFailure, type FileDownloadPorts } from "./ssh-file-download";

export interface FileUploadRequest { hostId: string; localPath: string; remotePath: string; overwrite?: boolean; sudo?: boolean }
export interface FileUploadResult { ok: true; remotePath: string; bytes: number; verified: true; replaced: boolean; sudo: boolean }
type Connection = Awaited<ReturnType<FileDownloadPorts["connect"]>>;
export interface FileUploadPorts extends FileDownloadPorts {
  /** Concessão do host ao agente deste pane; pergunta ao usuário quando falta. */
  approve(host: Connection["host"]): Promise<boolean>;
}

export const MAX_UPLOAD_BYTES = MAX_DOWNLOAD_BYTES;
const RESPONSE = /^CBUL1 (\d{1,13}) ([0-9a-f]{64}) ([01])\n$/;

export class FileUploadError extends AccessVaultError {}
const fail = (code: string, message: string): never => { throw new FileUploadError(code, message); };

const REMOTE_SCRIPT = String.raw`
import sys, os, json, hashlib, stat, tempfile
def out(code):
    sys.stderr.write("\n" + json.dumps({"error": code}))
    sys.stderr.flush()
    os._exit(3)
r = sys.stdin.buffer
q = json.loads(r.readline().decode("utf-8"))
p = q["path"]
size = q["size"]
d = os.path.dirname(p)
t = None
try:
    if not os.path.isdir(d):
        out("REMOTE_DIR_MISSING")
    try:
        old = os.lstat(p)
    except FileNotFoundError:
        old = None
    if old and not stat.S_ISREG(old.st_mode):
        out("NOT_A_FILE")
    if old and not q["overwrite"]:
        out("REMOTE_EXISTS")
    fd, t = tempfile.mkstemp(prefix=".codebrain-", suffix=".part", dir=d)
    h = hashlib.sha256()
    n = 0
    with os.fdopen(fd, "wb") as f:
        while n < size:
            b = r.read(min(1048576, size - n))
            if not b:
                break
            f.write(b)
            h.update(b)
            n += len(b)
        f.flush()
        os.fsync(f.fileno())
    if n != size or r.read(32) != h.digest():
        os.unlink(t)
        out("INCOMPLETE")
    if old:
        if hasattr(os, "chown"):
            now = os.stat(t)
            if (now.st_uid, now.st_gid) != (old.st_uid, old.st_gid):
                os.chown(t, old.st_uid, old.st_gid)
        os.chmod(t, stat.S_IMODE(old.st_mode))
        os.replace(t, p)
    else:
        m = os.umask(0)
        os.umask(m)
        os.chmod(t, 0o666 & ~m)
        try:
            os.link(t, p)
            os.unlink(t)
        except FileExistsError:
            os.unlink(t)
            out("REMOTE_EXISTS")
        except OSError:
            if os.path.lexists(p):
                os.unlink(t)
                out("REMOTE_EXISTS")
            os.rename(t, p)
except OSError as e:
    if t and os.path.exists(t):
        os.unlink(t)
    import errno
    out({errno.EACCES: "PERMISSION_DENIED", errno.EPERM: "PERMISSION_DENIED", errno.ENOSPC: "REMOTE_DISK_FULL", errno.EROFS: "REMOTE_READ_ONLY"}.get(e.errno, "REMOTE_WRITE_FAILED"))
sys.stdout.buffer.write(("CBUL1 %d %s %d\n" % (n, h.hexdigest(), 1 if old else 0)).encode())
sys.stdout.buffer.flush()
`;

const MESSAGES: Record<string, string> = {
  REMOTE_DIR_MISSING: "A pasta de destino não existe no servidor ou o usuário SSH não pode acessá-la.",
  NOT_A_FILE: "O destino existe no servidor e não é um arquivo comum.",
  REMOTE_EXISTS: "Já existe um arquivo nesse destino. Peça overwrite: true se o usuário quiser substituir.",
  PERMISSION_DENIED: "O usuário SSH não pode gravar nesse destino. Use outra pasta ou, se o usuário autorizar, sudo: true.",
  REMOTE_DISK_FULL: "O disco do servidor está cheio.",
  REMOTE_READ_ONLY: "O destino fica num sistema de arquivos somente leitura.",
  REMOTE_WRITE_FAILED: "O servidor não conseguiu gravar o arquivo.",
  INCOMPLETE: "O envio chegou incompleto. O destino não foi alterado.",
};

export const remoteUploadCommand = (sudo: boolean): string => remotePythonCommand(REMOTE_SCRIPT, sudo);

/**
 * Origem local: arquivo comum na pasta do usuário ou na temporária, sem symlink.
 * Pastas ocultas da raiz da home (.ssh, .aws...) e AppData guardam credenciais.
 */
export function openLocalSource(localPath: string, home = os.homedir(), temp = os.tmpdir()): { fd: number; size: number } {
  if (typeof localPath !== "string" || !path.isAbsolute(localPath) || localPath.includes("\0")) fail("INVALID_REQUEST", "localPath deve ser um caminho absoluto deste computador.");
  let full: string;
  try {
    if (fs.lstatSync(localPath).isSymbolicLink()) fail("LOCAL_PATH_DENIED", "A origem é um atalho simbólico. Informe o arquivo real.");
    full = fs.realpathSync.native(localPath);
  } catch (error) {
    if (error instanceof FileUploadError) throw error;
    return fail("LOCAL_NOT_FOUND", "O arquivo local não existe.");
  }
  if (!isWithin(full, fs.realpathSync.native(temp))) {
    const realHome = fs.realpathSync.native(home);
    if (!isWithin(full, realHome)) fail("LOCAL_PATH_DENIED", "A origem precisa ficar dentro da pasta do usuário ou da pasta temporária.");
    const top = path.relative(realHome, full).split(path.sep)[0];
    if (top.startsWith(".") || /^(?:appdata|library)$/i.test(top)) fail("LOCAL_PATH_DENIED", "Pastas de configuração e credenciais do usuário não podem ser enviadas. Copie o arquivo para a pasta do projeto.");
  }
  let fd: number;
  try { fd = fs.openSync(full, "r"); } catch { return fail("LOCAL_READ_FAILED", "Não foi possível ler o arquivo local."); }
  const info = fs.fstatSync(fd);
  if (!info.isFile() || info.size > MAX_UPLOAD_BYTES) {
    fs.closeSync(fd);
    return info.isFile() ? fail("FILE_TOO_LARGE", "O arquivo passa de 2 GiB.") : fail("LOCAL_PATH_DENIED", "A origem não é um arquivo comum.");
  }
  return { fd, size: info.size };
}

/** Envia `fd` pelo stdin do script remoto e confere o SHA-256 devolvido. Fecha `fd`. */
export function sendUpload(child: ChildProcessWithoutNullStreams, source: { fd: number; size: number }, target: { path: string; overwrite: boolean }, timeoutMs: number): Promise<{ bytes: number; replaced: boolean }> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    let digest = "";
    let sent = 0;
    let stdout = "";
    let stderr = "";
    let done = false;
    const reader = fs.createReadStream("", { fd: source.fd, highWaterMark: 1024 * 1024 });
    const finish = (error?: Error, result?: { bytes: number; replaced: boolean }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reader.destroy();
      if (error) { child.kill(); reject(error); } else resolve(result!);
    };
    const changed = () => new FileUploadError("LOCAL_CHANGED", "O arquivo local mudou durante o envio. Tente de novo.");
    const timer = setTimeout(() => finish(new FileUploadError("TIMEOUT", "O envio passou do tempo limite.")), timeoutMs);
    const body = new Transform({
      transform(chunk: Buffer, _encoding, next) {
        sent += chunk.length;
        if (sent > source.size) return next(changed());
        hash.update(chunk);
        next(null, chunk);
      },
      flush(next) {
        if (sent !== source.size) return next(changed());
        const sum = hash.digest();
        digest = sum.toString("hex");
        next(null, sum);
      },
    });
    reader.on("error", () => finish(new FileUploadError("LOCAL_READ_FAILED", "Não foi possível ler o arquivo local.")));
    body.on("error", error => finish(error));
    child.stdin.on("error", () => { /* o close relata o motivo */ });
    child.stdout.on("data", (chunk: Buffer) => { if (stdout.length < 256) stdout += chunk.toString("latin1"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-8192); });
    child.on("error", () => finish(new FileUploadError("SSH_FAILED", "O ssh não iniciou.")));
    child.on("close", code => {
      if (done) return;
      if (code !== 0) return finish(sshFailure(stderr, code, MESSAGES, "UPLOAD_FAILED"));
      const match = RESPONSE.exec(stdout);
      if (!match) return finish(new FileUploadError("PROTOCOL_ERROR", "Resposta inesperada do servidor."));
      if (Number(match[1]) !== source.size || match[2] !== digest) return finish(new FileUploadError("INTEGRITY_FAILED", "O conteúdo gravado não confere com o arquivo local."));
      finish(undefined, { bytes: source.size, replaced: match[3] === "1" });
    });
    child.stdin.write(JSON.stringify({ path: target.path, size: source.size, overwrite: target.overwrite }) + "\n");
    reader.pipe(body).pipe(child.stdin);
  });
}

/** Metadados para o agente; os bytes vão só para o servidor. */
export async function uploadSshFile(request: FileUploadRequest, ports: FileUploadPorts, options: { home?: string; temp?: string; timeoutMs?: number } = {}): Promise<FileUploadResult> {
  if (!request || typeof request.hostId !== "string") fail("INVALID_REQUEST", "Informe hostId, localPath e remotePath.");
  if (typeof request.remotePath !== "string" || !REMOTE_PATH.test(request.remotePath) || request.remotePath.endsWith("/") || request.remotePath.split("/").includes("..")) {
    fail("INVALID_REQUEST", "remotePath deve ser o caminho absoluto do arquivo no servidor, sem .. nem quebras de linha.");
  }
  const overwrite = request.overwrite === true;
  const sudo = request.sudo === true;
  const connect = async () => {
    try { return await ports.connect(request.hostId); }
    catch (error) {
      if (error instanceof AccessVaultError) throw error;
      return fail("SSH_HOST_UNAVAILABLE", "Não foi possível preparar a conexão com este host. Confira com access_host_list se ele existe e se o SSH dele não pede senha.");
    }
  };
  const initial = await connect();
  if (!await ports.approve(initial.host)) fail("APPROVAL_DENIED", "O usuário não autorizou o envio para este host.");
  // A aprovação pode demorar: edição ou revogação nesse meio-tempo vence.
  const current = await connect();
  if (current.revision !== initial.revision) fail("ACCESS_CHANGED", "O acesso foi alterado durante a confirmação. Tente de novo.");
  const source = openLocalSource(request.localPath, options.home, options.temp);
  let child: ChildProcessWithoutNullStreams;
  try { child = await ports.spawnSsh(current.plan, remoteUploadCommand(sudo)); }
  catch (error) { fs.closeSync(source.fd); throw error; }
  const result = await sendUpload(child, source, { path: request.remotePath, overwrite }, options.timeoutMs ?? 10 * 60_000);
  return { ok: true, remotePath: request.remotePath, ...result, verified: true, sudo };
}
