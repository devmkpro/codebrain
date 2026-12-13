// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { copyProtectedEnv, REMOTE_SCRIPT, type SecretCopyPorts } from "./protected-env-copy";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const request = { hostId: "h", name: "TESTE_VAR", remotePath: "/srv/app/.env" };
function setup() {
  const connect = vi.fn(async () => ({ host: { label: "server", hostname: "example.test", username: "deploy", port: 22 }, revision: "r1", plan: { executable: "ssh" as const, args: ["--", "example.test"], hostId: "h", label: "server" } }));
  const approve = vi.fn(async () => true);
  const readSecret = vi.fn(() => "fixture-secret");
  const transfer = vi.fn<SecretCopyPorts["transfer"]>(async () => {});
  return { connect, approve, readSecret, transfer };
}
describe("protected SSH env copy", () => {
  it("requests approval for exact destination, transfers by name and returns no value", async () => {
    const ports = setup();
    expect(await copyProtectedEnv(request, ports)).toEqual({ ok: true });
    expect(ports.approve).toHaveBeenCalledWith({ name: "TESTE_VAR", remotePath: "/srv/app/.env", target: "deploy@example.test:22", hostLabel: "server" });
    expect(ports.transfer.mock.calls[0][1]).toMatchObject({ name: "TESTE_VAR", value: "fixture-secret" });
    expect(JSON.stringify(ports.approve.mock.calls)).not.toContain("fixture-secret");
  });
  it("writes only the requested key in a temporary dotenv using the remote program", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-env-"));
    try {
      const file = path.join(dir, ".env"); fs.writeFileSync(file, "KEEP=ok\nTESTE_VAR=old\n");
      const remotePath = file.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "");
      const python = process.platform === "win32" ? "python" : "python3";
      const processResult = spawnSync(python, ["-c", REMOTE_SCRIPT], { input: JSON.stringify({ name: "TESTE_VAR", value: "fixture-secret", remotePath }), encoding: "utf8" });
      expect(processResult.error).toBeUndefined();
      expect(processResult.stderr).toBe("");
      expect(processResult.status).toBe(0);
      expect(processResult.stdout).toBe("");
      expect(fs.readFileSync(file, "utf8")).toBe("KEEP=ok\nTESTE_VAR=fixture-secret\n");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it("never transfers after denial or changed secret/host", async () => {
    const denied = setup(); denied.approve.mockResolvedValue(false);
    await expect(copyProtectedEnv(request, denied)).rejects.toThrow(); expect(denied.transfer).not.toHaveBeenCalled();
    const changed = setup(); changed.readSecret.mockReturnValueOnce("fixture-secret").mockReturnValueOnce("other-secret");
    await expect(copyProtectedEnv(request, changed)).rejects.toThrow(); expect(changed.transfer).not.toHaveBeenCalled();
  });
  it("rejects path or shell injection and unsupported value before approval", async () => {
    for (const remotePath of ["/srv/../.env", "/srv/.env;touch", "relative/.env", "/srv/secrets.txt"]) {
      const ports = setup(); await expect(copyProtectedEnv({ ...request, remotePath }, ports)).rejects.toThrow(); expect(ports.approve).not.toHaveBeenCalled();
    }
    const ports = setup(); ports.readSecret.mockReturnValue("value\nSECOND=bad");
    await expect(copyProtectedEnv(request, ports)).rejects.toThrow(); expect(ports.transfer).not.toHaveBeenCalled();
  });
});
