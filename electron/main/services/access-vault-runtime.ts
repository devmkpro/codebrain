import { app, safeStorage } from "electron";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { safeSend, type AppContext } from "../context";
import { AccessVaultError, createAccessVault, type AccessVault, type SshLaunchPlan } from "./access-vault";
import { createSsmTunnelManager, type SsmTunnelManager } from "./ssm-tunnel-manager";

const instances = new WeakMap<AppContext, AccessVault>();
const tunnels = new WeakMap<AppContext, SsmTunnelManager>();
const execFileAsync = promisify(execFile);

/** Reject forwards inherited from SSH config before starting a requested tunnel. */
export function validateForwardConfiguration(args: string[], output: string): void {
  const index = args.findIndex(arg => arg === "-L" || arg === "-R");
  const flag = args[index];
  const match = args[index + 1]?.match(/^127\.0\.0\.1:(\d+):127\.0\.0\.1:(\d+)$/);
  const forwards = output.split(/\r?\n/).filter(line => /^(?:localforward|remoteforward|dynamicforward)\s/i.test(line));
  const expected = match && `${flag === "-L" ? "localforward" : "remoteforward"} 127.0.0.1:${match[1]} 127.0.0.1:${match[2]}`;
  const normalized = forwards[0]?.replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim();
  if (!match || forwards.length !== 1 || normalized !== expected)
    throw new AccessVaultError("SSH_UNSAFE_FORWARD", "O SSH configurou encaminhamentos adicionais ou diferentes dos solicitados. Revise a configuração SSH.");
}

/** One app-owned SSM tunnel per host, shared by its SSH panes and healed in the background. */
export function getSsmTunnelManager(ctx: AppContext): SsmTunnelManager {
  let manager = tunnels.get(ctx);
  if (!manager) {
    const created = createSsmTunnelManager();
    app.once("before-quit", () => created.stopAll());
    tunnels.set(ctx, created);
    manager = created;
  }
  return manager;
}

function systemSsh(): string {
  const candidates = process.platform === "win32"
    ? [path.join(process.env.SystemRoot || process.env.SYSTEMROOT || "C:\\Windows", "System32", "OpenSSH", "ssh.exe")]
    : ["/usr/bin/ssh", "/bin/ssh"];
  const binary = candidates.find((candidate) => {
    try { return fs.statSync(candidate).isFile(); } catch { return false; }
  });
  if (!binary) throw new AccessVaultError("SSH_UNAVAILABLE", "Instale o cliente OpenSSH do sistema para abrir uma conexão.");
  return binary;
}

export function getAccessVault(ctx: AppContext): AccessVault {
  const existing = instances.get(ctx);
  if (existing) return existing;
  const vault = createAccessVault({
    storagePath: path.join(app.getPath("userData"), "access-vault.enc"),
    safeStorage,
    // The user's host/credential permission is persistent (bypass). Vault
    // access checks and revision revalidation still run on every connection.
    approveAgentConnection: async (host, credential) =>
      host.allowAgentAccess && (!credential || credential.allowAgentAccess),
    openSshPane: async (plan: SshLaunchPlan) => {
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) throw new AccessVaultError("SSH_UNAVAILABLE", "Abra a janela principal para usar o terminal SSH.");
      const signature = JSON.stringify([plan.args, plan.ssmTunnel, plan.ssmRemotePort]);
      for (const [existingId, config] of ctx.paneConfigs) {
        const ssh = config as typeof config & { sshHostId?: string; sshSignature?: string; ownerPaneId?: string; sshTunnel?: boolean };
        if (ssh.sshHostId !== plan.hostId || !ctx.ptyManager.hasPane(existingId)) continue;
        // The SSM tunnel is shared, so a separate session on the same host is fine.
        if (plan.forceNew) continue;
        if (ssh.sshSignature !== signature && (plan.tunnel || ssh.sshTunnel)) continue;
        if (ssh.sshSignature !== signature || ssh.ownerPaneId !== plan.ownerPaneId) {
          throw new AccessVaultError("SSH_IN_USE", "Já existe uma sessão SSH para esta máquina com outro acesso ou responsável. Feche-a antes de abrir outra.");
        }
        return { paneId: existingId, reused: true };
      }
      const cwd = ctx.currentWorkspacePath || os.homedir();
      if (plan.tunnel) {
        try {
          const { stdout } = await execFileAsync(systemSsh(), ["-G", ...plan.args], { timeout: 10_000, maxBuffer: 1_000_000, windowsHide: true });
          validateForwardConfiguration(plan.args, stdout);
        } catch (error) {
          if (error instanceof AccessVaultError) throw error;
          throw new AccessVaultError("SSH_CONFIG_CHECK_FAILED", "Não foi possível verificar os encaminhamentos configurados no SSH.");
        }
      }
      // The tunnel outlives the pane: closing or losing a terminal keeps it warm for the next connect.
      if (plan.ssmTunnel) await getSsmTunnelManager(ctx).ensure(plan.ssmTunnel, plan.ssmRemotePort ?? 22);
      const paneId = await ctx.ptyManager.spawn(
        { agent: "shell", cwd, workspacePath: cwd },
        { binary: systemSsh(), args: plan.args },
      );
      const label = `${plan.tunnel ? "Túnel SSH" : "SSH"} · ${plan.label}`;
      ctx.paneConfigs.set(paneId, { agent: "shell", cwd, workspacePath: cwd, label, args: [], sshHostId: plan.hostId, sshSignature: signature, ...(plan.tunnel ? { sshTunnel: true } : {}), ...(plan.ownerPaneId ? { ownerPaneId: plan.ownerPaneId } : {}) } as any);
      ctx.paneRegistry.set(paneId, { paneId, cwd, spawnedAt: Date.now() });
      safeSend(ctx, "pane:added", { paneId, agent: "shell", cwd, workspacePath: cwd, label });
      return { paneId };
    },
  });
  instances.set(ctx, vault);
  return vault;
}

/** No native error, payload or stack may escape the trusted process. */
export async function accessVaultResult<T extends object>(run: () => Promise<T>) {
  try { return { ok: true as const, ...await run() }; }
  catch (error) {
    return error instanceof AccessVaultError
      ? { ok: false as const, code: error.code, error: error.message }
      : { ok: false as const, code: "VAULT_OPERATION_FAILED", error: "Não foi possível concluir a operação segura de acesso." };
  }
}
