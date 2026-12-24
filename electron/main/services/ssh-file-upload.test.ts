// @vitest-environment node
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { systemSpawnSsh } from "./ssh-file-download";
import { openLocalSource, uploadSshFile, type FileUploadPorts } from "./ssh-file-upload";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-upload-"));
const home = path.join(root, "home");
const temp = path.join(root, "temp");
const remote = path.join(root, "remote");
for (const dir of [path.join(home, "projeto"), path.join(home, ".ssh"), path.join(home, "AppData"), temp, remote]) fs.mkdirSync(dir, { recursive: true });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const python = ["python3", "python"].find(bin => { try { execFileSync(bin, ["--version"], { stdio: "ignore" }); return true; } catch { return false; } });

// "ssh" falso: roda o script remoto nesta máquina. CUT encerra o envio no meio, como uma queda de rede.
const fakeSsh = path.join(root, "fake-ssh.cjs");
fs.writeFileSync(fakeSsh, `
const { spawn } = require("node:child_process");
const encoded = /b64decode\\('([^']+)'\\)/.exec(process.argv[process.argv.length - 1])[1];
const child = spawn(${JSON.stringify(python ?? "python")}, ["-c", Buffer.from(encoded, "base64").toString("utf8")], { stdio: ["pipe", "inherit", "inherit"] });
const cut = process.argv.includes("CUT");
const chunks = [];
child.stdin.on("error", () => {});
process.stdin.on("data", d => chunks.push(d));
process.stdin.on("end", () => {
  const all = Buffer.concat(chunks), line = all.indexOf(10);
  const request = JSON.parse(all.subarray(0, line).toString("utf8"));
  request.path = request.path.replace(/^\\/([A-Za-z]:)/, "$1");
  const body = all.subarray(line + 1);
  child.stdin.write(JSON.stringify(request) + "\\n");
  child.stdin.end(cut ? body.subarray(0, body.length >> 1) : body);
});
child.on("close", code => process.exit(code ?? 1));
`);

const host = { label: "Tom", hostname: "tom.local", username: "user", port: 22 };
function ports(args: string[] = [], approve = async () => true): FileUploadPorts {
  return {
    connect: async () => ({ host, revision: "r1", plan: { hostId: "h", args: [fakeSsh, ...args, "--"] } as never }),
    approve,
    spawnSsh: systemSpawnSsh(process.execPath),
  };
}
const hostId = "7d1f6b0e-3c1a-4b8a-9a55-0d6c1c4d7e21";
const toRemote = (file: string) => (process.platform === "win32" ? `/${file.replace(/\\/g, "/")}` : file);
const options = { home, temp };
const local = path.join(home, "projeto", "pacote ção.zip");
const target = path.join(remote, "destino ção.zip");
const bytes = Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7919) % 256));
fs.writeFileSync(local, bytes);
beforeEach(() => fs.rmSync(target, { force: true }));
const leftovers = () => fs.readdirSync(remote).filter(name => name.endsWith(".part"));

describe.skipIf(!python)("access_ssh_upload", () => {
  it("envia binário byte a byte e só substitui com overwrite", async () => {
    const request = { hostId, localPath: local, remotePath: toRemote(target) };
    expect(await uploadSshFile(request, ports(), options)).toEqual({ ok: true, remotePath: request.remotePath, bytes: bytes.length, replaced: false, verified: true, sudo: false });
    expect(fs.readFileSync(target).equals(bytes)).toBe(true);
    fs.writeFileSync(target, "original");
    await expect(uploadSshFile(request, ports(), options)).rejects.toMatchObject({ code: "REMOTE_EXISTS" });
    expect(fs.readFileSync(target, "utf8")).toBe("original");
    expect(await uploadSshFile({ ...request, overwrite: true }, ports(), options)).toMatchObject({ replaced: true });
    expect(fs.readFileSync(target).equals(bytes)).toBe(true);
    expect(leftovers()).toEqual([]);
  }, 30_000);

  it("envia arquivo vazio", async () => {
    const empty = path.join(temp, "vazio");
    fs.writeFileSync(empty, "");
    expect(await uploadSshFile({ hostId, localPath: empty, remotePath: toRemote(target) }, ports(), options)).toMatchObject({ bytes: 0 });
    expect(fs.statSync(target).size).toBe(0);
  }, 30_000);

  it("mantém o destino quando a conexão cai no meio", async () => {
    fs.writeFileSync(target, "original");
    await expect(uploadSshFile({ hostId, localPath: local, remotePath: toRemote(target), overwrite: true }, ports(["CUT"]), options)).rejects.toMatchObject({ code: "INCOMPLETE" });
    expect(fs.readFileSync(target, "utf8")).toBe("original");
    expect(leftovers()).toEqual([]);
  }, 30_000);

  it("relata pasta inexistente e destino que é pasta", async () => {
    await expect(uploadSshFile({ hostId, localPath: local, remotePath: toRemote(path.join(remote, "nao-tem", "a")) }, ports(), options)).rejects.toMatchObject({ code: "REMOTE_DIR_MISSING" });
    await expect(uploadSshFile({ hostId, localPath: local, remotePath: toRemote(remote), overwrite: true }, ports(), options)).rejects.toMatchObject({ code: "NOT_A_FILE" });
  }, 30_000);
});

describe("limites do envio", () => {
  it("não abre o ssh sem aprovação, com acesso alterado ou com caminho remoto inválido", async () => {
    const request = { hostId, localPath: local, remotePath: "/srv/a" };
    const denied = { ...ports([], async () => false), spawnSsh: vi.fn() };
    await expect(uploadSshFile(request, denied, options)).rejects.toMatchObject({ code: "APPROVAL_DENIED" });
    let revision = 0;
    const changed = { ...ports(), connect: async () => ({ host, revision: String(revision++), plan: {} as never }), spawnSsh: vi.fn() };
    await expect(uploadSshFile(request, changed, options)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    for (const remotePath of ["relativo", "/home/../etc/passwd", "/srv/", "/srv/a\nb"]) {
      await expect(uploadSshFile({ ...request, remotePath }, denied, options)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    }
    expect(denied.spawnSsh).not.toHaveBeenCalled();
    expect(changed.spawnSsh).not.toHaveBeenCalled();
  });

  it("só lê arquivos comuns da home ou da temporária, sem pastas de credenciais", () => {
    for (const file of [path.join(home, ".ssh", "id_ed25519"), path.join(home, "AppData", "cofre"), path.join(root, "fora")]) {
      fs.writeFileSync(file, "x");
      expect(() => openLocalSource(file, home, temp)).toThrow(expect.objectContaining({ code: "LOCAL_PATH_DENIED" }));
    }
    expect(() => openLocalSource(path.join(home, "projeto"), home, temp)).toThrow();
    expect(() => openLocalSource(path.join(home, "nada"), home, temp)).toThrow(expect.objectContaining({ code: "LOCAL_NOT_FOUND" }));
    // Um atalho de pasta não serve de volta para as credenciais.
    fs.symlinkSync(path.join(home, ".ssh"), path.join(home, "projeto", "atalho"), "junction");
    expect(() => openLocalSource(path.join(home, "projeto", "atalho", "id_ed25519"), home, temp)).toThrow(expect.objectContaining({ code: "LOCAL_PATH_DENIED" }));
  });
});
