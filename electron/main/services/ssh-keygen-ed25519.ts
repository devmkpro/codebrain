import { createHash, generateKeyPairSync, randomInt } from "node:crypto";

/* Gera uma chave ed25519 no formato OpenSSH sem chamar ssh-keygen.
   A chave privada fica só com quem chamou (o cofre); a IA recebe a pública e a impressão digital. */

export interface GeneratedSshKey {
  privateKey: string;
  publicKey: string;
  fingerprint: string;
}

const KEY_TYPE = "ssh-ed25519";

function sshString(value: Buffer | string): Buffer {
  const data = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

function uint32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0);
  return out;
}

export function sshFingerprint(publicBlob: Buffer): string {
  return `SHA256:${createHash("sha256").update(publicBlob).digest("base64").replace(/=+$/, "")}`;
}

export function isSafeKeyComment(comment: string): boolean {
  return /^[A-Za-z0-9@._+-]{0,100}$/.test(comment);
}

export function generateOpenSshEd25519(comment = ""): GeneratedSshKey {
  if (!isSafeKeyComment(comment)) throw new Error("Invalid key comment");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const seed = Buffer.from(jwk.d!, "base64url");
  const pub = Buffer.from((publicKey.export({ format: "jwk" }).x)!, "base64url");
  if (seed.length !== 32 || pub.length !== 32) throw new Error("Unexpected ed25519 key size");
  const publicBlob = Buffer.concat([sshString(KEY_TYPE), sshString(pub)]);
  const check = randomInt(0, 0xffffffff);
  let section = Buffer.concat([
    uint32(check), uint32(check),
    sshString(KEY_TYPE), sshString(pub), sshString(Buffer.concat([seed, pub])), sshString(comment),
  ]);
  const padding = (8 - (section.length % 8)) % 8;
  section = Buffer.concat([section, Buffer.from(Array.from({ length: padding }, (_, index) => index + 1))]);
  const body = Buffer.concat([
    Buffer.from("openssh-key-v1\0", "latin1"),
    sshString("none"), sshString("none"), sshString(""),
    uint32(1), sshString(publicBlob), sshString(section),
  ]);
  const lines = body.toString("base64").match(/.{1,70}/g) ?? [];
  seed.fill(0);
  section.fill(0);
  body.fill(0);
  return {
    privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines.join("\n")}\n-----END OPENSSH PRIVATE KEY-----\n`,
    publicKey: `${KEY_TYPE} ${publicBlob.toString("base64")}${comment ? ` ${comment}` : ""}`,
    fingerprint: sshFingerprint(publicBlob),
  };
}
