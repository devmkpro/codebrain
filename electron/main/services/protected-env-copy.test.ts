// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { classifyTransfer, copyProtectedEnv, REMOTE_SCRIPT, SecretCopyError, type SecretCopyPorts } from "./protected-env-copy";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const request = { hostId: "h", name: "TESTE_VAR", remotePath: "/srv/app/.env" };
function setup() {
  const connect = vi.fn(async () => ({ host: { label: "server", hostname: "example.test", username: "deploy", port: 22 }, revision: "r1", plan: { executable: "ssh" as const, args: ["--", "example.test"], hostId: "h", label: "server" } }));
  const approve = vi.fn<SecretCopyPorts["approve"]>(async () => true);
  const readSecret = vi.fn((): string | undefined => "fixture-secret");
  const transfer = vi.fn<SecretCopyPorts["transfer"]>(async () => ({ created: false, bytes: 14, owner: "app", mode: "0644" }));
  const route = vi.fn<SecretCopyPorts["route"]>(async (plan) => plan);
  return { connect, approve, readSecret, route, transfer };
}
const codeOf = async (promise: Promise<unknown>) => promise.then(() => "ok", (error) => (error as SecretCopyError).code);

const python = process.platform === "win32" ? "python" : "python3";
function runScript(file: string, value = "fixture-secret") {
  const remotePath = file.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "");
  const result = spawnSync(python, ["-c", REMOTE_SCRIPT], { input: JSON.stringify({ name: "TESTE_VAR", value, remotePath }), encoding: "utf8" });
  return { ...result, json: JSON.parse(result.stdout.trim() || "{}") };
}

describe("protected SSH env copy", () => {
  it("requests approval for exact destination, transfers by name and returns metadata, never the value", async () => {
    const ports = setup();
    const result = await copyProtectedEnv(request, ports);
    expect(result).toEqual({ ok: true, sudo: false, bytes: 14, created: false, owner: "app", mode: "0644" });
    expect(ports.approve).toHaveBeenCalledWith({ name: "TESTE_VAR", remotePath: "/srv/app/.env", target: "deploy@example.test:22", hostLabel: "server", hostId: "h", sudo: false });
    expect(ports.transfer.mock.calls[0][1]).toMatchObject({ name: "TESTE_VAR", value: "fixture-secret" });
    expect(ports.transfer.mock.calls[0][2]).toEqual({ sudo: false });
    expect(JSON.stringify([ports.approve.mock.calls, result])).not.toContain("fixture-secret");
  });

  it("passes sudo through to the approval and the transfer", async () => {
    const ports = setup();
    await copyProtectedEnv({ ...request, sudo: true }, ports);
    expect(ports.approve.mock.calls[0][0]).toMatchObject({ sudo: true });
    expect(ports.transfer.mock.calls[0][2]).toEqual({ sudo: true });
  });

  it("copies to an AWS host through the routed SSM plan and approves the instance, not the loopback", async () => {
    const ports = setup();
    const ssmTunnel = { instanceId: "i-0123456789abcdef0", region: "sa-east-1", profile: "fixture", localPort: 2221 };
    const plan = { executable: "ssh" as const, args: ["-p", "2221", "--", "127.0.0.1"], hostId: "h", label: "aws", ssmTunnel };
    ports.connect.mockResolvedValue({ host: { label: "aws", hostname: "127.0.0.1", username: "ubuntu", port: 22, ssmTunnel }, revision: "r1", plan } as never);
    const routed = { ...plan, args: ["-p", "40000", ...plan.args] };
    ports.route.mockImplementation(async () => { expect(ports.approve).toHaveBeenCalledTimes(1); return routed; });
    expect(await copyProtectedEnv(request, ports)).toMatchObject({ ok: true });
    expect(ports.approve.mock.calls[0][0].target).toBe("ubuntu@i-0123456789abcdef0:22");
    expect(ports.transfer.mock.calls[0][0]).toBe(routed);
  });

  it("does not open the route without approval nor send after access changes while routing", async () => {
    const denied = setup(); denied.approve.mockResolvedValue(false);
    expect(await codeOf(copyProtectedEnv(request, denied))).toBe("APPROVAL_DENIED");
    expect(denied.route).not.toHaveBeenCalled();
    const changed = setup();
    changed.route.mockImplementation(async (plan) => { changed.connect.mockResolvedValue({ ...(await changed.connect()), revision: "r2" }); return plan; });
    expect(await codeOf(copyProtectedEnv(request, changed))).toBe("ACCESS_CHANGED");
    expect(changed.transfer).not.toHaveBeenCalled();
  });

  it("gives each failure its own code", async () => {
    const denied = setup(); denied.approve.mockResolvedValue(false);
    expect(await codeOf(copyProtectedEnv(request, denied))).toBe("APPROVAL_DENIED");
    expect(denied.transfer).not.toHaveBeenCalled();
    const missing = setup(); missing.readSecret.mockReturnValue(undefined);
    expect(await codeOf(copyProtectedEnv(request, missing))).toBe("SECRET_NOT_FOUND");
    const multiline = setup(); multiline.readSecret.mockReturnValue("value\nSECOND=bad");
    const error = (await copyProtectedEnv(request, multiline).catch((e) => e)) as SecretCopyError;
    expect(error.code).toBe("SECRET_FORMAT_UNSUPPORTED");
    expect(error.message).toContain("quebra de linha");
    expect(error.message).not.toContain("SECOND");
    const changed = setup(); changed.readSecret.mockReturnValueOnce("fixture-secret").mockReturnValueOnce("other-secret");
    expect(await codeOf(copyProtectedEnv(request, changed))).toBe("ACCESS_CHANGED");
    expect(changed.transfer).not.toHaveBeenCalled();
    const offline = setup(); offline.connect.mockRejectedValue(new Error("boom"));
    expect(await codeOf(copyProtectedEnv(request, offline))).toBe("SSH_HOST_UNAVAILABLE");
  });

  it("rejects path or shell injection before approval", async () => {
    for (const remotePath of ["/srv/../.env", "/srv/.env;touch", "relative/.env", "/srv/secrets.txt"]) {
      const ports = setup();
      expect(await codeOf(copyProtectedEnv({ ...request, remotePath }, ports))).toBe("INVALID_REQUEST");
      expect(ports.approve).not.toHaveBeenCalled();
    }
  });

  it("maps remote and ssh failures to codes", () => {
    const code = (exit: number | null, out: string, err = "") => { const r = classifyTransfer(exit, out, err); return r instanceof SecretCopyError ? r.code : "ok"; };
    expect(code(3, '{"error":"PERMISSION_DENIED","detail":"/srv/.env is owned by root"}')).toBe("PERMISSION_DENIED");
    expect(code(1, "", "sudo: a password is required")).toBe("SUDO_PASSWORD_REQUIRED");
    expect(code(1, "", "devmk is not in the sudoers file.")).toBe("SUDO_NOT_ALLOWED");
    expect(code(127, "", "bash: python3: command not found")).toBe("PYTHON_MISSING");
    expect(code(255, "", "ssh: connect to host x port 22: Connection refused")).toBe("SSH_FAILED");
    expect(code(0, '{"ok":true,"created":false,"bytes":14,"owner":"app","mode":"0644"}')).toBe("ok");
    expect((classifyTransfer(3, '{"error":"PERMISSION_DENIED"}', "") as SecretCopyError).message).toContain("sudo: true");
  });
});

describe("remote program", () => {
  it("replaces only the requested key and reports what it wrote", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-env-"));
    try {
      const file = path.join(dir, ".env"); fs.writeFileSync(file, "KEEP=ok\nTESTE_VAR=old\n");
      const result = runScript(file);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.json).toMatchObject({ ok: true, created: false, bytes: 14 });
      expect(result.stdout).not.toContain("fixture-secret");
      expect(fs.readFileSync(file, "utf8")).toBe("KEEP=ok\nTESTE_VAR=fixture-secret\n");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("creates a missing file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-env-"));
    try {
      const result = runScript(path.join(dir, ".env"));
      expect(result.json).toMatchObject({ ok: true, created: true });
      expect(fs.readFileSync(path.join(dir, ".env"), "utf8")).toBe("TESTE_VAR=fixture-secret\n");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("says PERMISSION_DENIED for a file it cannot write, without touching it", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-env-"));
    const file = path.join(dir, ".env");
    try {
      fs.writeFileSync(file, "TESTE_VAR=old\n"); fs.chmodSync(file, 0o444);
      if (process.platform !== "win32" && process.getuid?.() === 0) return;
      const result = runScript(file);
      expect(result.status).toBe(3);
      expect(result.json.error).toBe("PERMISSION_DENIED");
      expect(fs.readFileSync(file, "utf8")).toBe("TESTE_VAR=old\n");
    } finally { fs.chmodSync(file, 0o644); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("says DIRECTORY_NOT_FOUND when the folder is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-env-"));
    try { expect(runScript(path.join(dir, "nope", ".env")).json.error).toBe("DIRECTORY_NOT_FOUND"); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
