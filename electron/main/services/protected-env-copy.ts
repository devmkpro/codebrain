import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { AccessVaultError, type SshLaunchPlan } from "./access-vault";

export interface SecretCopyRequest { hostId: string; name: string; remotePath: string; sudo?: boolean }
type Connection = { host: { label: string; hostname: string; username: string; port: number; ssmTunnel?: { instanceId: string } }; revision: string; plan: SshLaunchPlan };
export interface SecretCopyResult { ok: true; bytes: number; created: boolean; owner?: string; mode?: string; sudo: boolean }
export interface TransferReport { created: boolean; bytes: number; owner?: string; mode?: string }
export interface SecretCopyPorts {
  connect(hostId: string): Promise<Connection>;
  readSecret(name: string): string | undefined;
  approve(details: { name: string; remotePath: string; target: string; hostLabel: string; hostId: string; sudo: boolean }): Promise<boolean>;
  /** Prepara a rota depois da aprovação (túnel SSM, com login SSO se preciso) e devolve o plano a usar. */
  route(plan: SshLaunchPlan): Promise<SshLaunchPlan>;
  transfer(plan: SshLaunchPlan, payload: { name: string; remotePath: string; value: string }, options: { sudo: boolean }): Promise<TransferReport | undefined>;
}
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const FILE = /^\/(?:[A-Za-z0-9_.-]+\/)*\.env(?:\.[A-Za-z0-9_-]+)?$/;
// Deliberately narrow: unquoted dotenv literals work in both shell and common parsers.
const VALUE = /^[A-Za-z0-9_./:+@%=-]{1,16384}$/;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** Erro com código próprio: o agente precisa saber o que fazer a seguir. */
export class SecretCopyError extends AccessVaultError {}
const fail = (code: string, message: string): never => { throw new SecretCopyError(code, message); };

function formatProblem(value: string): string {
  if (/[\r\n]/.test(value)) return "tem quebra de linha";
  if (/\s/.test(value)) return "tem espaço ou tabulação";
  if (value.length > 16384) return "passa de 16384 caracteres";
  return "tem caracteres fora de A-Z a-z 0-9 _ . / : + @ % = -";
}

/** Metadata is returned to the agent; secret values never leave this boundary. */
export async function copyProtectedEnv(request: SecretCopyRequest, ports: SecretCopyPorts): Promise<SecretCopyResult> {
  if (!request || typeof request.hostId !== "string") fail("INVALID_REQUEST", "Informe hostId, name e remotePath.");
  if (typeof request.name !== "string" || !NAME.test(request.name)) fail("INVALID_REQUEST", "name deve ser um nome de variável (letras, números e _; não começa com número).");
  if (typeof request.remotePath !== "string" || !FILE.test(request.remotePath) || request.remotePath.split("/").includes("..")) {
    fail("INVALID_REQUEST", "remotePath deve ser um caminho absoluto terminando em .env ou .env.NOME, sem .., espaços ou expansão de shell.");
  }
  const sudo = request.sudo === true;
  const connect = async () => {
    try { return await ports.connect(request.hostId); }
    catch (error) {
      if (error instanceof AccessVaultError) throw error;
      return fail("SSH_HOST_UNAVAILABLE", "Não foi possível preparar a conexão com este host. Confira com access_host_list se ele existe e se o SSH dele não pede senha.");
    }
  };
  const first = await connect();
  const value = ports.readSecret(request.name);
  if (typeof value !== "string") fail("SECRET_NOT_FOUND", `A variável ${request.name} não existe no cofre. Veja os nomes com access_secret_list.`);
  if (!VALUE.test(value!)) fail("SECRET_FORMAT_UNSUPPORTED", `O valor de ${request.name} (${value!.length} caracteres) ${formatProblem(value!)}; a cópia aceita só valores simples, sem aspas.`);
  const digest = hash(value!);
  // Por SSM o hostname é só o loopback: a instância é que identifica o destino, na tela e no "Sempre".
  const target = `${first.host.username}@${first.host.ssmTunnel?.instanceId ?? first.host.hostname}:${first.host.port}`;
  if (!(await ports.approve({ name: request.name, remotePath: request.remotePath, target, hostLabel: first.host.label, hostId: request.hostId, sudo }))) {
    fail("APPROVAL_DENIED", "O usuário recusou a cópia. Não tente outro caminho para gravar este segredo; pergunte ao usuário.");
  }
  const plan = await ports.route(first.plan);
  // Confere depois da rota: o login SSO pode demorar, e uma revogação nesse meio tempo precisa valer.
  const current = await connect();
  const confirmedValue = ports.readSecret(request.name);
  if (first.revision !== current.revision || typeof confirmedValue !== "string" || hash(confirmedValue) !== digest) {
    fail("ACCESS_CHANGED", "O host ou a variável mudou durante a aprovação ou a conexão. Peça a cópia de novo.");
  }
  const report: Partial<TransferReport> = (await ports.transfer(plan, { name: request.name, remotePath: request.remotePath, value: confirmedValue! }, { sudo })) ?? {};
  return { ok: true, sudo, bytes: report.bytes ?? confirmedValue!.length, created: report.created ?? false, ...(report.owner ? { owner: report.owner } : {}), ...(report.mode ? { mode: report.mode } : {}) };
}

// Static program only. Secret and path are passed on stdin, never argv or logs.
// Prints one JSON line: {"ok":true,...} or {"error":CODE,"detail":...}. Never prints the value.
export const REMOTE_SCRIPT = String.raw`import json,os,pathlib,re,sys,tempfile,hashlib
def out(**k):
 sys.stdout.write(json.dumps(k)+'\n'); sys.stdout.flush(); sys.exit(0 if k.get('ok') else 3)
try:
 x=json.load(sys.stdin); p=pathlib.Path(x['remotePath']); name=x['name']; value=x['value']
 assert re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,127}',name)
 assert re.fullmatch(r'[A-Za-z0-9_./:+@%=-]{1,16384}',value)
 assert re.fullmatch(r'/(?:[A-Za-z0-9_.-]+/)*\.env(?:\.[A-Za-z0-9_-]+)?',x['remotePath']) and '..' not in p.parts
except Exception: out(error='INVALID_REQUEST',detail='invalid payload')
def who(uid):
 try:
  import pwd; return pwd.getpwuid(uid).pw_name
 except Exception: return str(uid)
root=hasattr(os,'geteuid') and os.geteuid()==0
for parent in [p.parent,*p.parent.parents]:
 if parent.is_symlink(): out(error='SYMLINK_REFUSED',detail=str(parent))
if p.is_symlink(): out(error='SYMLINK_REFUSED',detail=str(p))
if not p.parent.is_dir(): out(error='DIRECTORY_NOT_FOUND',detail=str(p.parent))
created=not p.exists()
if not created:
 if not p.is_file() or p.stat().st_size>1048576: out(error='INVALID_FILE',detail='not a regular file or larger than 1 MiB')
 st=p.stat()
 if not os.access(str(p),os.R_OK) or not os.access(str(p),os.W_OK): out(error='PERMISSION_DENIED',detail='%s is owned by %s with mode %s' % (p,who(st.st_uid),oct(st.st_mode&0o777)))
 text=p.read_text(encoding='utf-8')
else:
 if not os.access(str(p.parent),os.W_OK): out(error='PERMISSION_DENIED',detail='cannot create files in %s (owner %s)' % (p.parent,who(p.parent.stat().st_uid)))
 text=''
lines=text.splitlines(keepends=True); regex=re.compile(r'^\s*(?:export\s+)?'+re.escape(name)+r'\s*='); found=False; lines_out=[]
for line in lines:
 if regex.match(line):
  if not found: lines_out.append(name+'='+value+'\n'); found=True
 else: lines_out.append(line)
if not found:
 if lines_out and not lines_out[-1].endswith(('\n','\r')): lines_out[-1]+='\n'
 lines_out.append(name+'='+value+'\n')
data=''.join(lines_out)
try:
 if created:
  fd=os.open(str(p),os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
  with os.fdopen(fd,'w',encoding='utf-8',newline='') as f: f.write(data); f.flush(); os.fsync(f.fileno())
  if root:
   ds=p.parent.stat(); os.chown(str(p),ds.st_uid,ds.st_gid)
 elif root or (hasattr(os,'geteuid') and st.st_uid==os.geteuid()):
  fd,tmp=tempfile.mkstemp(prefix='.codebrain-env-',dir=str(p.parent))
  try:
   with os.fdopen(fd,'w',encoding='utf-8',newline='') as f: f.write(data); f.flush(); os.fsync(f.fileno())
   os.chmod(tmp,st.st_mode&0o7777)
   if root: os.chown(tmp,st.st_uid,st.st_gid)
   os.replace(tmp,str(p))
  finally:
   if os.path.exists(tmp): os.unlink(tmp)
 else:
  # Arquivo de outro dono, mas gravável: grava no lugar para não trocar o dono.
  with open(str(p),'r+',encoding='utf-8',newline='') as f: f.seek(0); f.write(data); f.truncate(); f.flush(); os.fsync(f.fileno())
except PermissionError: out(error='PERMISSION_DENIED',detail='write refused for %s' % p)
except OSError as e: out(error='WRITE_FAILED',detail=e.__class__.__name__+' errno '+str(e.errno))
check=p.read_text(encoding='utf-8')
if (name+'='+value+'\n') not in check: out(error='VERIFY_FAILED',detail='value not found after write')
st2=p.stat()
out(ok=True,created=created,bytes=len(value),owner=who(st2.st_uid),mode=oct(st2.st_mode&0o777)[2:].rjust(4,'0'))
`;

const HINTS: Record<string, string> = {
  PERMISSION_DENIED: "Sem permissão de escrita. Se o usuário do SSH tem sudo sem senha, repita com sudo: true; senão peça ao usuário para ajustar o dono do arquivo.",
  SUDO_PASSWORD_REQUIRED: "O sudo deste usuário pede senha. Peça ao usuário para liberar sudo sem senha ou ajustar o dono do arquivo; a cópia não digita senhas.",
  SUDO_NOT_ALLOWED: "Este usuário não pode usar sudo neste servidor.",
  PYTHON_MISSING: "O servidor não tem python3, que a cópia usa para gravar com segurança.",
  SSH_FAILED: "A conexão SSH falhou (rede, chave ou host). Teste com access_ssh_open.",
  TIMEOUT: "O servidor não respondeu em 30 segundos.",
  DIRECTORY_NOT_FOUND: "A pasta do arquivo não existe no servidor.",
  SYMLINK_REFUSED: "O caminho passa por um link simbólico; use o caminho real.",
  INVALID_FILE: "O destino não é um arquivo comum ou passa de 1 MiB.",
  VERIFY_FAILED: "A gravação não se confirmou ao reler o arquivo.",
  WRITE_FAILED: "O sistema recusou a gravação.",
};
export function transferError(code: string, detail?: string): SecretCopyError {
  const hint = HINTS[code] ?? "A gravação no servidor falhou.";
  return new SecretCopyError(code, detail ? `${hint} (${String(detail).slice(0, 200)})` : hint);
}

/** Lê a resposta do programa remoto e o stderr do ssh/sudo; nenhum dos dois contém o valor. */
export function classifyTransfer(exitCode: number | null, stdout: string, stderr: string): TransferReport | SecretCopyError {
  const line = stdout.trim().split("\n").pop() ?? "";
  try {
    const parsed = JSON.parse(line) as { ok?: boolean; error?: string; detail?: string; created?: boolean; bytes?: number; owner?: string; mode?: string };
    if (parsed.ok && exitCode === 0) return { created: parsed.created === true, bytes: Number(parsed.bytes) || 0, owner: parsed.owner, mode: parsed.mode };
    if (typeof parsed.error === "string" && /^[A-Z_]{3,40}$/.test(parsed.error)) return transferError(parsed.error, parsed.detail);
  } catch { /* sem JSON: o erro veio antes do programa */ }
  const err = stderr.toLowerCase();
  if (/a password is required|a terminal is required|no tty present/.test(err)) return transferError("SUDO_PASSWORD_REQUIRED");
  if (/not in the sudoers|not allowed to execute|may not run sudo/.test(err)) return transferError("SUDO_NOT_ALLOWED");
  if (exitCode === 127 || /python3: (command )?not found|no such file or directory/.test(err)) return transferError("PYTHON_MISSING");
  if (exitCode === 255) return transferError("SSH_FAILED");
  return transferError("WRITE_FAILED", `exit ${exitCode ?? "?"}`);
}

export function sendProtectedEnvOverSsh(binary: string, plan: SshLaunchPlan, payload: { name: string; remotePath: string; value: string }, options: { sudo: boolean } = { sudo: false }, timeoutMs = 30_000): Promise<TransferReport> {
  const encoded = Buffer.from(REMOTE_SCRIPT, "utf8").toString("base64");
  // Remote command is constant and contains no caller-controlled data.
  const program = `python3 -c "import base64;exec(base64.b64decode('${encoded}'))"`;
  const command = options.sudo ? `sudo -n ${program}` : program;
  return new Promise((resolve, reject) => {
    const args = [...plan.args];
    const end = args.lastIndexOf("--");
    if (end < 0) return reject(transferError("SSH_FAILED", "invalid ssh plan"));
    args.splice(end, 0, "-T", "-o", "RemoteCommand=none");
    const child = spawn(binary, [...args, command], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = ""; let stderr = ""; let done = false;
    child.stdout.on("data", chunk => { if (stdout.length < 8192) stdout += chunk; });
    child.stderr.on("data", chunk => { if (stderr.length < 8192) stderr += chunk; });
    const finish = (result: TransferReport | SecretCopyError) => {
      if (done) return; done = true; clearTimeout(timer);
      if (result instanceof SecretCopyError) { child.kill(); reject(result); } else resolve(result);
    };
    const timer = setTimeout(() => finish(transferError("TIMEOUT")), timeoutMs);
    child.on("error", () => finish(transferError("SSH_FAILED", "ssh could not start")));
    child.on("close", code => finish(classifyTransfer(code, stdout, stderr)));
    child.stdin.on("error", () => { /* o close relata o motivo */ });
    child.stdin.end(JSON.stringify(payload));
  });
}
