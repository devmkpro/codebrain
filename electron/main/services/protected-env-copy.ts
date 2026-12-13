import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { SshLaunchPlan } from "./access-vault";

export interface SecretCopyRequest { hostId: string; name: string; remotePath: string }
type Connection = { host: { label: string; hostname: string; username: string; port: number }; revision: string; plan: SshLaunchPlan };
export interface SecretCopyPorts {
  connect(hostId: string): Promise<Connection>;
  readSecret(name: string): string | undefined;
  approve(details: { name: string; remotePath: string; target: string; hostLabel: string }): Promise<boolean>;
  transfer(plan: SshLaunchPlan, payload: { name: string; remotePath: string; value: string }): Promise<void>;
}
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const FILE = /^\/(?:[A-Za-z0-9_.-]+\/)*\.env(?:\.[A-Za-z0-9_-]+)?$/;
// Deliberately narrow: unquoted dotenv literals work in both shell and common parsers.
const VALUE = /^[A-Za-z0-9_./:+@%=-]{1,16384}$/;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** Metadata is returned to the agent; secret values never leave this boundary. */
export async function copyProtectedEnv(request: SecretCopyRequest, ports: SecretCopyPorts): Promise<{ ok: true }> {
  if (!request || typeof request.hostId !== "string" || typeof request.name !== "string" || !NAME.test(request.name) || typeof request.remotePath !== "string" || !FILE.test(request.remotePath) || request.remotePath.split("/").includes("..")) throw new Error("Invalid request");
  const first = await ports.connect(request.hostId);
  const value = ports.readSecret(request.name);
  if (typeof value !== "string" || !VALUE.test(value)) throw new Error("Secret unavailable or unsupported format");
  const digest = hash(value);
  const target = `${first.host.username}@${first.host.hostname}:${first.host.port}`;
  if (!(await ports.approve({ name: request.name, remotePath: request.remotePath, target, hostLabel: first.host.label }))) throw new Error("Approval denied");
  const current = await ports.connect(request.hostId);
  const confirmedValue = ports.readSecret(request.name);
  if (first.revision !== current.revision || typeof confirmedValue !== "string" || hash(confirmedValue) !== digest) throw new Error("Access or secret changed during approval");
  await ports.transfer(current.plan, { ...request, value: confirmedValue });
  return { ok: true };
}

// Static program only. Secret and path are passed on stdin, never argv or logs.
export const REMOTE_SCRIPT = `import json,os,pathlib,re,stat,sys,tempfile
x=json.load(sys.stdin); p=pathlib.Path(x['remotePath']); name=x['name']; value=x['value']
assert re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,127}',name)
assert re.fullmatch(r'[A-Za-z0-9_./:+@%=-]{1,16384}',value)
assert re.fullmatch(r'/(?:[A-Za-z0-9_.-]+/)*\\.env(?:\\.[A-Za-z0-9_-]+)?',x['remotePath']) and '..' not in p.parts
for parent in [p.parent,*p.parent.parents]:
 if parent.is_symlink(): raise ValueError('symlink')
if p.is_symlink(): raise ValueError('symlink')
if p.exists():
 if not p.is_file() or p.stat().st_size>1048576: raise ValueError('invalid file')
 text=p.read_text(encoding='utf-8')
else: text=''
lines=text.splitlines(keepends=True); regex=re.compile(r'^\\s*(?:export\\s+)?'+re.escape(name)+r'\\s*='); found=False; out=[]
for line in lines:
 if regex.match(line):
  if not found: out.append(name+'='+value+'\\n'); found=True
 else: out.append(line)
if not found:
 if out and not out[-1].endswith(('\\n','\\r')): out[-1]+='\\n'
 out.append(name+'='+value+'\\n')
fd,tmp=tempfile.mkstemp(prefix='.codebrain-env-',dir=str(p.parent))
try:
 if hasattr(os,"fchmod"): os.fchmod(fd,0o600)
 with os.fdopen(fd,'w',encoding='utf-8',newline='') as f: f.writelines(out); f.flush(); os.fsync(f.fileno())
 os.replace(tmp,p)
finally:
 if os.path.exists(tmp): os.unlink(tmp)
`;
export function sendProtectedEnvOverSsh(binary: string, plan: SshLaunchPlan, payload: { name: string; remotePath: string; value: string }, timeoutMs = 30_000): Promise<void> {
  const encoded = Buffer.from(REMOTE_SCRIPT, "utf8").toString("base64");
  // Remote command is constant and contains no caller-controlled data.
  const command = `python3 -c "import base64;exec(base64.b64decode('${encoded}'))"`;
  return new Promise((resolve, reject) => {
    const args = [...plan.args];
    const end = args.lastIndexOf("--");
    if (end < 0) return reject(new Error("Invalid SSH plan"));
    args.splice(end, 0, "-T", "-o", "RemoteCommand=none");
    const child = spawn(binary, [...args, command], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    let done = false;
    const finish = (ok: boolean) => { if (done) return; done = true; clearTimeout(timer); if (!ok) child.kill(); ok ? resolve() : reject(new Error("Transfer failed")); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.on("error", () => finish(false)); child.on("exit", code => finish(code === 0)); child.stdin.on("error", () => finish(false));
    child.stdin.end(JSON.stringify(payload));
  });
}
