// @vitest-environment node
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createPublicKey, createPrivateKey, sign, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateOpenSshEd25519 } from "./ssh-keygen-ed25519";

function sshKeygen(): string | null {
  const candidates = process.platform === "win32"
    ? [path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh-keygen.exe")]
    : ["/usr/bin/ssh-keygen", "/bin/ssh-keygen", "/usr/local/bin/ssh-keygen"];
  return candidates.find(file => fs.existsSync(file)) ?? null;
}

function readString(buffer: Buffer, offset: number): [Buffer, number] {
  const length = buffer.readUInt32BE(offset);
  return [buffer.subarray(offset + 4, offset + 4 + length), offset + 4 + length];
}

describe("chave ed25519 no formato OpenSSH", () => {
  it("gera PEM OpenSSH com LF, quebra final e par de chaves coerente", () => {
    const key = generateOpenSshEd25519("deploy@homolog");
    expect(key.privateKey.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----\n")).toBe(true);
    expect(key.privateKey.endsWith("\n-----END OPENSSH PRIVATE KEY-----\n")).toBe(true);
    expect(key.privateKey).not.toContain("\r");
    expect(key.publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+=* deploy@homolog$/);
    expect(key.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);

    const body = Buffer.from(key.privateKey.split("\n").slice(1, -2).join(""), "base64");
    expect(body.subarray(0, 15).toString("latin1")).toBe("openssh-key-v1\0");
    let offset = 15;
    let field: Buffer;
    [field, offset] = readString(body, offset); expect(field.toString()).toBe("none");
    [field, offset] = readString(body, offset); expect(field.toString()).toBe("none");
    [field, offset] = readString(body, offset); expect(field.length).toBe(0);
    expect(body.readUInt32BE(offset)).toBe(1); offset += 4;
    let blob: Buffer;
    [blob, offset] = readString(body, offset);
    expect(blob.toString("base64")).toBe(key.publicKey.split(" ")[1]);
    const [section] = readString(body, offset);
    expect(section.length % 8).toBe(0);
    expect(section.readUInt32BE(0)).toBe(section.readUInt32BE(4));
    let inner = 8;
    [field, inner] = readString(section, inner); expect(field.toString()).toBe("ssh-ed25519");
    let pub: Buffer; let priv: Buffer;
    [pub, inner] = readString(section, inner);
    [priv, inner] = readString(section, inner);
    expect(priv.subarray(32).equals(pub)).toBe(true);

    const privateKey = createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", d: priv.subarray(0, 32).toString("base64url"), x: pub.toString("base64url") }, format: "jwk" });
    const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub.toString("base64url") }, format: "jwk" });
    const signature = sign(null, Buffer.from("codebrain"), privateKey);
    expect(verify(null, Buffer.from("codebrain"), publicKey, signature)).toBe(true);
  });

  it("cada chamada gera uma chave nova e recusa comentário com espaço ou quebra", () => {
    expect(generateOpenSshEd25519().publicKey).not.toBe(generateOpenSshEd25519().publicKey);
    expect(() => generateOpenSshEd25519("a b")).toThrow();
    expect(() => generateOpenSshEd25519("a\nb")).toThrow();
  });

  const binary = sshKeygen();
  it.skipIf(!binary)("o ssh-keygen do sistema lê a chave e confirma a pública e a impressão digital", () => {
    const key = generateOpenSshEd25519("codebrain-test");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-keygen-"));
    const file = path.join(dir, "id_ed25519");
    try {
      fs.writeFileSync(file, key.privateKey, { mode: 0o600 });
      if (process.platform === "win32") {
        execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${os.userInfo().username}:F`], { windowsHide: true, stdio: "ignore" });
      }
      const derived = execFileSync(binary!, ["-y", "-f", file], { encoding: "utf8", windowsHide: true }).trim();
      expect(derived.split(" ").slice(0, 2).join(" ")).toBe(key.publicKey.split(" ").slice(0, 2).join(" "));
      fs.writeFileSync(`${file}.pub`, `${key.publicKey}\n`);
      const fingerprint = execFileSync(binary!, ["-l", "-E", "sha256", "-f", `${file}.pub`], { encoding: "utf8", windowsHide: true });
      expect(fingerprint).toContain(key.fingerprint);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
