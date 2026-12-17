// @vitest-environment node
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkLocalDestination, downloadSshFile, systemSpawnSsh, type FileDownloadPorts } from "./ssh-file-download";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-download-"));
const home = path.join(root, "home");
const remote = path.join(root, "remote");
fs.mkdirSync(path.join(home, "Desktop"), { recursive: true });
fs.mkdirSync(remote, { recursive: true });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const python = ["python3", "python"].find(bin => { try { execFileSync(bin, ["--version"], { stdio: "ignore" }); return true; } catch { return false; } });

// "ssh" falso: roda o comando remoto (o script Python constante) nesta máquina.
const fakeSsh = path.join(root, "fake-ssh.cjs");
fs.writeFileSync(fakeSsh, `
const { spawn } = require("node:child_process");
const command = process.argv[process.argv.length - 1];
const encoded = /b64decode\\('([^']+)'\\)/.exec(command)[1];
const child = spawn(${JSON.stringify(python ?? "python")}, ["-c", Buffer.from(encoded, "base64").toString("utf8")], { stdio: ["pipe", "inherit", "inherit"] });
let input = ""; process.stdin.on("data", d => input += d); process.stdin.on("end", () => child.stdin.end(input.replace(/^\\/([A-Za-z]:)/, "$1")));
child.on("close", code => process.exit(code ?? 1));
`);

const host = { label: "Tom", hostname: "tom.local", username: "user", port: 22 };
function ports(): FileDownloadPorts {
  return {
    connect: async () => ({ host, revision: "r1", plan: { hostId: "h", args: [fakeSsh, "--"] } as never }),
    spawnSsh: systemSpawnSsh(process.execPath),
  };
}
const id = "7d1f6b0e-3c1a-4b8a-9a55-0d6c1c4d7e21";
// O pedido exige caminho absoluto POSIX; o "ssh" falso tira a barra antes da letra do drive no Windows.
const toRemote = (file: string) => (process.platform === "win32" ? `/${file}` : file);

describe.skipIf(!python)("access_ssh_download", () => {
  it("copia .env e binários byte a byte, sem aprovação, e não devolve o conteúdo", async () => {
    const env = path.join(remote, ".env");
    fs.writeFileSync(env, "DB_PASSWORD=s3cr3t\nAPP_KEY=base64:abc==\n");
    const bin = path.join(remote, "blob.bin");
    const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7919) % 256));
    fs.writeFileSync(bin, bytes);
    for (const [source, name] of [[env, "app.env"], [bin, "blob.bin"]] as const) {
      const localPath = path.join(home, "Desktop", name);
      // O caminho remoto real é POSIX; no teste o "servidor" é esta máquina.
      const result = await downloadSshFile({ hostId: id, remotePath: toRemote(source), localPath }, ports(), { home });
      expect(result).toMatchObject({ ok: true, bytes: fs.statSync(source).size, verified: true, replaced: false });
      expect(JSON.stringify(result)).not.toContain("s3cr3t");
      expect(fs.readFileSync(localPath).equals(fs.readFileSync(source))).toBe(true);
    }
    expect(fs.readdirSync(path.join(home, "Desktop")).filter(f => f.endsWith(".part"))).toEqual([]);
  }, 30_000);

  it("não substitui arquivo local sem overwrite e recusa destino fora da pasta do usuário", () => {
    const existing = path.join(home, "Desktop", "ja-existe.txt");
    fs.writeFileSync(existing, "x");
    expect(() => checkLocalDestination(existing, false, home)).toThrow(/Já existe/);
    expect(checkLocalDestination(existing, true, home).exists).toBe(true);
    expect(() => checkLocalDestination(path.join(root, "fora.txt"), false, home)).toThrow(/pasta do usuário/);
    expect(() => checkLocalDestination(path.join(home, "nao-existe", "a.txt"), false, home)).toThrow(/não existe/);
  });

  it("relata arquivo remoto inexistente e remove o temporário", async () => {
    const localPath = path.join(home, "Desktop", "sumiu.env");
    await expect(downloadSshFile({ hostId: id, remotePath: toRemote(path.join(remote, "nao-tem.env")), localPath }, ports(), { home }))
      .rejects.toMatchObject({ code: "REMOTE_NOT_FOUND" });
    expect(fs.readdirSync(path.join(home, "Desktop")).filter(f => f.includes("sumiu"))).toEqual([]);
  }, 30_000);

  it("recusa caminho remoto relativo ou com ..", async () => {
    const localPath = path.join(home, "Desktop", "x.env");
    await expect(downloadSshFile({ hostId: id, remotePath: "relativo/.env", localPath }, ports(), { home })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    await expect(downloadSshFile({ hostId: id, remotePath: "/home/../etc/shadow", localPath }, ports(), { home })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });
});
