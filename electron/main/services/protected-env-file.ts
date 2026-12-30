import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { AccessVaultError } from "./access-vault";

export interface LocalSecretRequest {
  name: string;
  localPath: string;
  destination?: string;
  format?: "env" | "raw";
}
interface Ports {
  workspace(): string | undefined;
  read(name: string): string | undefined;
  approve(file: string, key: string | undefined, exists: boolean, external: boolean): Promise<boolean>;
}
function fail(code: string, message: string): never { throw new AccessVaultError(code, message); }
const invalid = () => fail("INVALID_REQUEST", "Confira o nome, o formato e o caminho local. Fora do projeto, informe o caminho absoluto.");
const changed = () => fail("ACCESS_CHANGED", "O projeto, o arquivo ou a variável mudou. Solicite a cópia novamente.");

function target(root: string | undefined, localPath: string) {
  const absolute = path.isAbsolute(localPath);
  const localRoot = path.parse(localPath).root;
  const workspace = root && path.isAbsolute(root) ? root : undefined;
  if (!localPath || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(localPath) || /^[\\/]{2}/.test(localPath) ||
      (path.sep === "\\" && localRoot && !/^[a-z]:[\\/]$/i.test(localRoot)) ||
      localPath.slice(localRoot.length).includes(":") || (!absolute && !workspace)) return invalid();
  const resolved = absolute ? path.resolve(localPath) : path.resolve(workspace!, localPath);
  const relative = workspace ? path.relative(workspace, resolved) : undefined;
  if (relative === "") return invalid();
  const external = relative === undefined || path.isAbsolute(relative) || relative.split(path.sep)[0] === "..";
  if (external && !absolute) return invalid();
  const parts = localPath.slice(localRoot.length).split(path.sep === "\\" ? /[\\/]/ : /\//);
  if (!parts.at(-1) || parts.some(part =>
    (part === ".." && external) || (part !== "." && part !== ".." && /[. ]$/.test(part)) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) return invalid();
  const file = external ? resolved : path.join(fs.realpathSync(workspace!), relative!);
  const parent = path.dirname(file);
  if (path.relative(parent, fs.realpathSync(parent)) !== "") return invalid();
  const parentInfo = fs.statSync(parent);
  if (!parentInfo.isDirectory()) return invalid();
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1 || info.size > 4 * 1024 * 1024)) return invalid();
  return { file, external, parentId: `${parentInfo.dev}:${parentInfo.ino}`, revision: info && [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs].join(":") };
}

function updateEnv(original: Buffer, key: string, value: string) {
  const text = original.toString("utf8");
  if (!Buffer.from(text).equals(original) || text.includes("\0") || /\r(?!\n)/.test(text)) return invalid();
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let found = false;
  const assignment = new RegExp("^([ \\t]*(?:export[ \\t]+)?" + key + "[ \\t]*=[ \\t]*)");
  const updated = text.replace(/^[^\r\n]+/gm, line => {
    const prefix = line.startsWith("\uFEFF") ? "\uFEFF" : "";
    const body = line.slice(prefix.length);
    // Refuse multiline quoted assignments rather than modifying their contents.
    if (/^\s*(?:export\s+)?[\w.-]+\s*=\s*["'`]/.test(body) &&
        !/^\s*(?:export\s+)?[\w.-]+\s*=\s*(["'`]).*\1\s*(?:#.*)?$/.test(body)) return invalid();
    const match = assignment.exec(body);
    if (!match) return line;
    found = true;
    const tail = body.slice(match[0].length);
    const comment = /^(?:"(?:\\.|[^"\\])*"|'[^']*'|`[^`]*`|[^#]*?)([ \t]*#.*)?$/.exec(tail)?.[1];
    return prefix + match[0] + value + (comment ? " " + comment.trimStart() : "");
  });
  return found ? updated : text + (text && !text.endsWith("\n") ? eol : "") + key + "=" + value + eol;
}

export async function copyProtectedFile(input: LocalSecretRequest, ports: Ports) {
  const valid = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  const { name, localPath, format = "env", destination = name } = input;
  if (!valid.test(name) || !valid.test(destination) || !["raw", "env"].includes(format) ||
      (format === "raw" && (input.destination !== undefined || /^\.env(?:\.|$)/i.test(path.basename(localPath))))) return invalid();
  const first = target(ports.workspace(), localPath);
  const value = ports.read(name);
  if (!value) return fail("SECRET_NOT_FOUND", "Variável protegida indisponível.");
  if (format === "env" && !/^[A-Za-z0-9_./:+@%=-]{1,16384}$/.test(value))
    return fail("SECRET_FORMAT_UNSUPPORTED", "O formato env requer um valor simples de uma linha.");
  const exists = !!first.revision;
  if (!await ports.approve(first.file, format === "env" ? destination : undefined, exists, first.external))
    return fail("APPROVAL_DENIED", "Cópia local recusada. Não tente outro caminho.");
  function verify() {
    const current = target(ports.workspace(), localPath);
    if (current.file !== first.file || current.external !== first.external || current.parentId !== first.parentId || current.revision !== first.revision || ports.read(name) !== value) changed();
  }
  verify();
  const data = format === "raw" ? value : updateEnv(exists ? fs.readFileSync(first.file) : Buffer.alloc(0), destination, value);
  const temp = path.join(path.dirname(first.file), ".cb-" + randomUUID());
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
    verify();
    fs.renameSync(temp, first.file);
  } finally { fs.rmSync(temp, { force: true }); }
  return { created: !exists, format };
}
