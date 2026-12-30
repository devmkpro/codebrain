import { app, dialog, safeStorage } from "electron";
import { copyProtectedEnv, sendProtectedEnvOverSsh, type SecretCopyRequest } from "./protected-env-copy";
import { copyProtectedFile, type LocalSecretRequest } from "./protected-env-file";
import { copyProtectedLocal } from "./protected-env-local";
import { useProtectedGitLabToken, type GitLabCheck } from "./protected-env-gitlab";
import { checkGithubToken, useProtectedGithubToken } from "./protected-env-github";
import { useProtectedHttp, type ProtectedHttpInput } from "./protected-env-http";
import { allowsProtectedApi, allowsSecretCopy, findGitLabVarGrant, rememberGitLabVar, rememberProtectedApi, rememberSecretCopy, type ApiDestination, type GitLabVarGrant, type GitLabVarScope } from "./protected-env-api-grants";
import { sendGitLabRequest, useProtectedGitLabVariable, type GitLabVarApproval, type GitLabVarInput } from "./protected-gitlab-vars";
import { generateOpenSshEd25519, isSafeKeyComment } from "./ssh-keygen-ed25519";
import { downloadSshFile, systemSpawnSsh, type FileDownloadRequest } from "./ssh-file-download";
import { uploadSshFile, type FileUploadRequest } from "./ssh-file-upload";
import { compareProtectedEnvironment, type ProtectedEnvComparison } from "./protected-env-compare";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { safeSend, type AppContext } from "../context";
import type { AccessHost } from "../../../src/types/access-vault";
import { AccessVaultError, createAccessVault, type AccessVault, type SshLaunchPlan } from "./access-vault";
import { createSsmTunnelManager, type SsmTunnelManager } from "./ssm-tunnel-manager";
import { createAccessApprover, createApprovalQueue, createAuditLog, maskSecrets } from "./access-grants";

const instances = new WeakMap<AppContext, AccessVault>();
const tunnels = new WeakMap<AppContext, SsmTunnelManager>();
const execFileAsync = promisify(execFile);

/* ── C6.1: aprovação por agente e auditoria ──────────────────────────── */

const approvers = new WeakMap<AppContext, ReturnType<typeof createAccessApprover>>();
const queues = new WeakMap<AppContext, ReturnType<typeof createApprovalQueue>>();
const audits = new WeakMap<AppContext, ReturnType<typeof createAuditLog>>();

export function getAccessAudit(ctx: AppContext) {
  let log = audits.get(ctx);
  if (!log) {
    const dir = (ctx as { DATA_DIR?: string }).DATA_DIR ?? path.join(os.homedir(), ".codebrain");
    log = createAuditLog(path.join(dir, "access-audit.jsonl"));
    audits.set(ctx, log);
  }
  return log;
}

export function getAccessApprovalQueue(ctx: AppContext) {
  let queue = queues.get(ctx);
  if (!queue) {
    queue = createApprovalQueue({
      send: (request) => {
        if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return false;
        safeSend(ctx, "access:approval", request);
        return true;
      },
    });
    queues.set(ctx, queue);
  }
  return queue;
}

/** O serviço de agentes (C2) é carregado sob demanda: o cofre funciona mesmo sem ele. */
async function agentsService(ctx: AppContext) {
  try {
    const module = await import("../ipc/register-agents");
    return module.getAgentsService(ctx);
  } catch {
    return null;
  }
}

/** C6.1: mascara segredos do cofre e tokens conhecidos num texto que vai para a tela (chat, prévias). */
export async function maskAccessSecrets(ctx: AppContext, text: string): Promise<string> {
  const secrets = await getAccessVault(ctx).secretsForMasking();
  const environment = ctx.configStore?.getGlobalEnvironment?.() ?? {};
  return maskSecrets(text, [...secrets, ...Object.values(environment)]);
}

/** Agente salvo em modo YOLO dono deste pane (vindo do endpoint MCP do próprio pane), ou null. */
export async function yoloAgentForPane(ctx: AppContext, paneId?: string): Promise<{ id: string; name: string } | null> {
  if (!paneId || !/^[A-Za-z0-9_-]{1,160}$/.test(paneId) || !ctx.ptyManager?.hasPane(paneId)) return null;
  const service = await agentsService(ctx);
  const agentId = service?.agentForPane(paneId);
  const agent = agentId ? service?.get(agentId) : null;
  return agent?.yolo === true ? { id: agent.id, name: agent.name } : null;
}

export async function isYolo(ctx: AppContext, paneId?: string): Promise<boolean> {
  return (await yoloAgentForPane(ctx, paneId)) !== null;
}

/** Aprovação automática do modo YOLO: registra quem, o quê e onde, sem valores. */
export async function approvedByYolo(ctx: AppContext, paneId: string | undefined, operation: string, detail: { target?: string; sourceName?: string; tokenName?: string } = {}): Promise<boolean> {
  const agent = await yoloAgentForPane(ctx, paneId);
  if (!agent) return false;
  getAccessAudit(ctx).append({
    at: Date.now(), hostId: detail.target ?? "vault", hostLabel: detail.target ?? "Cofre", action: "protected_secret",
    result: "allowed", reason: "yolo", agentId: agent.id, agentName: agent.name, paneId, operation, ...detail,
  });
  return true;
}

/** Hosts concedidos ao agente salvo deste pane; null para agente rápido ou sem pane. */
export async function accessGrantsForPane(ctx: AppContext, paneId?: string): Promise<string[] | null> {
  if (!paneId || !/^[A-Za-z0-9_-]{1,160}$/.test(paneId)) return null;
  const service = await agentsService(ctx);
  const agentId = service?.agentForPane(paneId);
  const agent = agentId ? (service?.get(agentId) as { accessHostIds?: string[] } | null) : null;
  return agent ? agent.accessHostIds ?? [] : null;
}

function getAccessApprover(ctx: AppContext) {
  let approver = approvers.get(ctx);
  if (!approver) {
    let agents: Awaited<ReturnType<typeof agentsService>> | undefined;
    const load = async () => (agents === undefined ? (agents = await agentsService(ctx)) : agents);
    void load();
    approver = createAccessApprover({
      agentForPane: async (paneId) => {
        const service = await load();
        const agentId = service?.agentForPane(paneId);
        const agent = agentId ? service?.get(agentId) : null;
        return agent ? { id: agent.id, name: agent.name, accessHostIds: (agent as { accessHostIds?: string[] }).accessHostIds, yolo: agent.yolo === true } : null;
      },
      ask: (request) => getAccessApprovalQueue(ctx).ask(request),
      grantAlways: async (agentId, hostId) => {
        const service = await load();
        const agent = service?.get(agentId) as ({ accessHostIds?: string[] } | null | undefined);
        if (!service || !agent) return;
        const ids = [...new Set([...(agent.accessHostIds ?? []), hostId])];
        service.update(agentId, { accessHostIds: ids } as never);
      },
      audit: (entry) => getAccessAudit(ctx).append(entry),
    });
    approvers.set(ctx, approver);
  }
  return approver;
}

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

/** Approval is specific to the two names; the copy never leaves the encrypted store. */
export async function copyGlobalSecret(ctx: AppContext, input: { source: string; destination: string }, paneId?: string): Promise<{ ok: true }> {
  const yolo = await yoloAgentForPane(ctx, paneId);
  if ((!yolo && (!ctx.mainWindow || ctx.mainWindow.isDestroyed())) || ctx.configStore.getPublic().globalEnvProtected !== true) throw new AccessVaultError("APPROVAL_REQUIRED", "Abra a janela principal e confira as variáveis protegidas.");
  return copyProtectedLocal(input, {
    read: () => ctx.configStore.getGlobalEnvironment(),
    approve: async ({ source, destination }) => {
      if (await approvedByYolo(ctx, paneId, "copy_protected", { sourceName: source, target: destination })) return true;
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return false;
      const decision = await dialog.showMessageBox(ctx.mainWindow, {
    type: "warning", title: "Copiar variável protegida", message: "Criar uma cópia protegida desta variável?",
    detail: `Origem: ${source}\nNovo nome: ${destination}\n\nA cópia ficará disponível nas configurações protegidas.`,
    buttons: ["Cancelar", "Permitir uma vez"], defaultId: 0, cancelId: 0, noLink: true,
      });
      return decision.response === 1;
    },
    copy: (source, destination, expected) => { ctx.configStore.copyProtectedEnvironment(source, destination, expected); safeSend(ctx, "appConfig:environmentChanged"); },
  });
}

/** Compare two saved values locally after one explicit user decision. */
export async function compareGlobalSecrets(ctx: AppContext, input: ProtectedEnvComparison, paneId?: string) {
  const window = ctx.mainWindow;
  const yolo = await yoloAgentForPane(ctx, paneId);
  if (!yolo && (!window || window.isDestroyed())) throw new AccessVaultError("APPROVAL_REQUIRED", "A janela principal precisa estar aberta.");
  return compareProtectedEnvironment(input, {
    read: () => {
      if (ctx.configStore.getPublic().globalEnvProtected !== true) {
        throw new AccessVaultError("VAULT_UNAVAILABLE", "As variáveis protegidas não estão disponíveis.");
      }
      return ctx.configStore.getGlobalEnvironment();
    },
    approve: async ({ left, right }) => {
      if (await approvedByYolo(ctx, paneId, "compare", { sourceName: `${left},${right}` })) return true;
      if (!window || window.isDestroyed()) return false;
      const decision = await dialog.showMessageBox(window, {
        type: "question",
        title: "Comparar variáveis protegidas",
        message: "Permitir que o agente saiba se os valores são iguais?",
        detail: `${left} ↔ ${right}`,
        buttons: ["Cancelar", "Permitir uma vez"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return decision.response === 1;
    },
  });
}

export async function checkGlobalGitLabToken(ctx: AppContext, input: GitLabCheck, paneId?: string) {
  const window = ctx.mainWindow;
  const yolo = await yoloAgentForPane(ctx, paneId);
  if (!yolo && (!window || window.isDestroyed())) throw new AccessVaultError("APPROVAL_REQUIRED", "Abra a janela principal.");
  const check = await useProtectedGitLabToken(input, {
    read: () => ctx.configStore.getPublic().globalEnvProtected === true ? ctx.configStore.getGlobalEnvironment() : {},
    approve: async endpoint => {
      if (await approvedByYolo(ctx, paneId, "check_gitlab", { tokenName: input.name, target: new URL(endpoint).origin })) return true;
      if (!window || window.isDestroyed()) return false;
      const decision = await dialog.showMessageBox(window, {
        type: "warning", title: "Verificar token do GitLab",
        message: "Permitir que o Codebrain envie " + input.name + " a este endereço?",
        detail: input.urlName + "\n" + endpoint + "\n\nConfira o domínio. O servidor receberá a credencial uma vez. O agente verá apenas o resultado da autenticação.",
        buttons: ["Cancelar", "Permitir uma vez"], defaultId: 0, cancelId: 0, noLink: true,
      });
      return decision.response === 1 && !window.isDestroyed();
    },
  });
  if (check.result === "denied") throw new AccessVaultError("APPROVAL_DENIED", "Verificação não autorizada.");
  if (check.result === "changed") throw new AccessVaultError("CONFIG_CHANGED", "As variáveis mudaram durante a confirmação.");
  if (check.result === "invalid_configuration") throw new AccessVaultError("INVALID_INPUT", "Confira o par de variáveis do GitLab e a URL HTTPS.");
  return check;
}

/** A fixed, read-only GitHub request; the user approves the credential and recipient. */
export async function checkGlobalGithubToken(ctx: AppContext, input: { name: string }, paneId?: string) {
  const yolo = await yoloAgentForPane(ctx, paneId);
  if ((!yolo && (!ctx.mainWindow || ctx.mainWindow.isDestroyed())) || ctx.configStore.getPublic().globalEnvProtected !== true) throw new AccessVaultError("APPROVAL_REQUIRED", "Abra a janela principal e confira as variáveis protegidas.");
  return useProtectedGithubToken(input?.name, {
    read: () => ctx.configStore.getGlobalEnvironment(),
    approve: async (name) => {
      if (await approvedByYolo(ctx, paneId, "check_github", { tokenName: name, target: "https://api.github.com" })) return true;
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return false;
      const decision = await dialog.showMessageBox(ctx.mainWindow, {
        type: "warning", title: "Verificar token do GitHub", message: "Permitir enviar esta variável ao GitHub para verificar o acesso?",
        detail: `Variável: ${name}\nDestino: https://api.github.com/user\n\nO GitHub receberá o valor como credencial. A resposta completa não será mostrada ao agente.`,
        buttons: ["Cancelar", "Permitir uma vez"], defaultId: 0, cancelId: 0, noLink: true,
      });
      return decision.response === 1;
    },
    check: checkGithubToken,
  });
}

export async function requestGlobalProtectedApi(ctx: AppContext, input: ProtectedHttpInput, trustedPaneId?: string) {
  const window = ctx.mainWindow;
  const agents = trustedPaneId ? await agentsService(ctx) : null;
  const getAgentId = () => trustedPaneId && ctx.ptyManager.hasPane(trustedPaneId) ? agents?.agentForPane(trustedPaneId) : null;
  const agentId = getAgentId();
  const agent = agentId ? agents?.get(agentId) : null;
  let save: { destination: ApiDestination; approval: "variable" | "all" } | undefined;
  let reuse: ApiDestination | undefined;
  return useProtectedHttp(input, {
    read: () => ctx.configStore.getPublic().globalEnvProtected === true ? ctx.configStore.getGlobalEnvironment() : {},
    approve: async (endpoint, header) => {
      const destination = { origin: new URL(endpoint).origin, header };
      if (await approvedByYolo(ctx, trustedPaneId, "http_get", { sourceName: input.name, target: destination.origin })) return true;
      if (agentId && allowsProtectedApi(ctx.configStore.getProtectedApiGrants(), agentId, input.name, destination)) {
        reuse = destination;
        return true;
      }
      if (!window || window.isDestroyed()) throw new AccessVaultError("APPROVAL_REQUIRED", "Abra a janela principal.");
      const decision = await dialog.showMessageBox(window, {
        type: "warning", title: "Consultar API com variável protegida",
        message: `Autorizar o uso de ${input.name} para esta consulta?`,
        detail: `GET ${endpoint}\nCabeçalho: ${header}\n${agent ? `Agente: ${agent.name}\n\nA permissão permanente para esta variável cobre o domínio exibido. A opção de todas as variáveis permite a este agente usar também outras variáveis nos respectivos domínios já autorizados.\n` : ""}\nO servidor receberá a credencial. O agente verá a resposta da API.`,
        buttons: agent ? ["Cancelar", "Permitir uma vez", "Sempre permitir esta variável", "Permitir todas para este agente"] : ["Cancelar", "Permitir uma vez"],
        defaultId: 0, cancelId: 0, noLink: true,
      });
      if (window.isDestroyed() || decision.response === 0) return false;
      if (decision.response === 1) return true;
      if (!agentId || !agent || (decision.response !== 2 && decision.response !== 3)) return false;
      save = { destination, approval: decision.response === 2 ? "variable" : "all" };
      return true;
    },
    authorized: () => {
      if (agentId && getAgentId() !== agentId) throw new AccessVaultError("ACCESS_CHANGED", "O agente mudou durante a autorização.");
      if (agentId && reuse && !allowsProtectedApi(ctx.configStore.getProtectedApiGrants(), agentId, input.name, reuse)) {
        throw new AccessVaultError("ACCESS_CHANGED", "A autorização permanente foi revogada.");
      }
      if (agentId && save) {
        const current = ctx.configStore.getProtectedApiGrants();
        ctx.configStore.saveProtectedApiGrants(rememberProtectedApi(current, agentId, input.name, save.destination, save.approval));
      }
    },
    mask: text => maskAccessSecrets(ctx, text),
  });
}

export async function copyGlobalSecretToFile(ctx: AppContext, input: LocalSecretRequest, paneId?: string) {
  return copyProtectedFile(input, {
    workspace: () => {
      const pane = paneId ? ctx.paneConfigs.get(paneId) : undefined;
      return pane?.workspacePath || pane?.cwd;
    },
    read: name => ctx.configStore.getPublic().globalEnvProtected === true
      ? ctx.configStore.getGlobalEnvironment()[name] : undefined,
    approve: async (file, key, exists, external) => {
      if (!external && await approvedByYolo(ctx, paneId, "copy_local", { sourceName: input.name, target: file })) return true;
      const window = ctx.mainWindow;
      if (!window || window.isDestroyed()) throw new AccessVaultError("APPROVAL_REQUIRED", "Abra o Codebrain para aprovar.");
      const action = key ? "Definir a chave " + key : exists ? "SUBSTITUIR todo o arquivo pelo valor" : "Criar arquivo apenas com o valor";
      const result = await dialog.showMessageBox(window, {
        type: "warning", title: "Copiar segredo localmente", message: "Permitir gravar " + input.name + " em texto puro?",
        detail: action + "\n\n" + (external ? "Arquivo fora do projeto: " : "Arquivo local: ") + file + "\n\nProcessos e agentes com acesso ao arquivo poderão ler o segredo. Mantenha o arquivo fora do Git.",
        buttons: ["Cancelar", "Permitir uma vez"], defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1 && !window.isDestroyed();
    },
  });
}

/** Each secret transfer requires a fresh, destination-specific human decision. */
export async function copyGlobalSecretToSsh(ctx: AppContext, request: SecretCopyRequest, paneId?: string) {
  const yolo = await yoloAgentForPane(ctx, paneId);
  if (!yolo && (!ctx.mainWindow || ctx.mainWindow.isDestroyed())) throw new AccessVaultError("APPROVAL_REQUIRED", "A janela principal precisa estar aberta.");
  if (ctx.configStore.getPublic().globalEnvProtected !== true) throw new AccessVaultError("VAULT_UNAVAILABLE", "As variáveis protegidas não estão disponíveis.");
  return copyProtectedEnv(request, {
    connect: (id) => getAccessVault(ctx).fileTransferConnection(id, Boolean(yolo)),
    route: (plan) => routeThroughSsm(ctx, plan),
    readSecret: (name) => ctx.configStore.getGlobalEnvironment()[name],
    approve: async ({ name, remotePath, target, hostLabel, hostId, sudo }) => {
      if (await approvedByYolo(ctx, paneId, "copy_env", { sourceName: name, target: `${target}:${remotePath}` })) return true;
      if (allowsSecretCopy(ctx.configStore.getProtectedApiGrants(), name, hostId, target)) return true;
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) throw new AccessVaultError("APPROVAL_UNAVAILABLE", "A janela do Codebrain está fechada; o usuário não pode aprovar agora.");
      const result = await dialog.showMessageBox(ctx.mainWindow, {
        type: "warning", title: "Copiar segredo", message: "Permitir gravar um segredo neste servidor?",
        detail: `Variável: ${name}\nServidor: ${hostLabel} (${target})\nArquivo: ${remotePath}${sudo ? "\nGravação: com sudo (mantém dono e permissões do arquivo)" : ""}\n\nO arquivo remoto terá o valor em texto puro e a variável existente será substituída.\n\n"Sempre" vale para esta variável em qualquer agente. Revogue em Configurações › Variáveis de ambiente.`,
        buttons: ["Cancelar", "Permitir uma vez", "Sempre neste servidor", "Sempre em qualquer servidor"], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (result.response === 2 || result.response === 3) {
        const scope = result.response === 2 ? { hostId, target } : "any" as const;
        ctx.configStore.saveProtectedApiGrants(rememberSecretCopy(ctx.configStore.getProtectedApiGrants(), name, scope));
      }
      return result.response >= 1 && result.response <= 3;
    },
    transfer: (plan, payload, options) => sendProtectedEnvOverSsh(systemSsh(), plan, payload, options),
  });
}

const GITLAB_OPERATION: Record<GitLabVarApproval["op"], string> = {
  get: "Consultar os metadados", create: "Cadastrar", update: "Rotacionar (substituir o valor)", delete: "REVOGAR (excluir)",
};

function gitLabApprovalDetail(request: GitLabVarApproval, agentName?: string): string {
  const flags = [
    request.type ? `Tipo: ${request.type === "file" ? "Arquivo" : "Variável"}` : "",
    request.protected !== undefined ? `Protected: ${request.protected ? "sim" : "não"}` : "",
    request.masked !== undefined ? `Masked: ${request.masked ? "sim" : "não"}` : "",
    request.raw !== undefined ? `Raw: ${request.raw ? "sim" : "não"}` : "",
  ].filter(Boolean);
  return [
    `Operação: ${GITLAB_OPERATION[request.op]}`,
    `GitLab: ${request.endpoint}`,
    `Projeto: ${request.project}`,
    `Variável de CI: ${request.key}`,
    `Ambiente: ${request.environment}`,
    request.sourceName ? `Valor do cofre: ${request.sourceName}` : "",
    `Token: ${request.tokenName}`,
    ...flags,
    agentName ? `Agente: ${agentName}` : "",
    "",
    request.sourceName ? "O valor vai direto do cofre para o GitLab. O agente recebe só metadados." : "O agente recebe só metadados, nunca o valor.",
    agentName && request.op !== "delete" ? "\"Sempre\" vale só para este agente, operação, projeto, ambiente, variável e valor de origem." : "",
  ].filter((line, index, lines) => line || (index > 0 && lines[index - 1])).join("\n");
}

/** Variáveis de CI do GitLab por nomes do cofre: aprovação por escopo exato, YOLO e auditoria. */
export async function manageGlobalGitLabVariable(ctx: AppContext, input: GitLabVarInput, trustedPaneId?: string) {
  const agents = trustedPaneId ? await agentsService(ctx) : null;
  const getAgentId = () => trustedPaneId && ctx.ptyManager.hasPane(trustedPaneId) ? agents?.agentForPane(trustedPaneId) ?? null : null;
  const agentId = getAgentId();
  const agent = agentId ? agents?.get(agentId) ?? null : null;
  let reused: GitLabVarGrant | undefined;
  let save: GitLabVarScope | undefined;
  let yolo = false;
  return useProtectedGitLabVariable(input, {
    read: () => ctx.configStore.getPublic().globalEnvProtected === true ? ctx.configStore.getGlobalEnvironment() : {},
    approve: async (request) => {
      if (agent?.yolo === true) { yolo = true; return { reason: "yolo" }; }
      const scope: GitLabVarScope | null = agentId && request.op !== "delete" ? {
        agentId, tokenName: request.tokenName, origin: request.origin, projectPath: request.project, environment: request.environment,
        op: request.op, key: request.key, ...(request.sourceName ? { sourceName: request.sourceName } : {}),
      } : null;
      reused = scope ? findGitLabVarGrant(ctx.configStore.getProtectedApiGrants(), scope) : undefined;
      if (reused) return { reason: "granted" };
      const window = ctx.mainWindow;
      if (!window || window.isDestroyed()) throw new AccessVaultError("APPROVAL_REQUIRED", "Abra o Codebrain para aprovar.");
      const decision = await dialog.showMessageBox(window, {
        type: "warning", title: "Variável de CI do GitLab",
        message: `${GITLAB_OPERATION[request.op]} ${request.key} em ${request.project}?`,
        detail: gitLabApprovalDetail(request, agent?.name),
        buttons: scope ? ["Cancelar", "Permitir uma vez", "Sempre para este agente"] : ["Cancelar", "Permitir uma vez"],
        defaultId: 0, cancelId: 0, noLink: true,
      });
      if (window.isDestroyed() || decision.response === 0) return false;
      if (decision.response === 2 && scope) { save = scope; return { reason: "always" }; }
      return decision.response === 1 ? { reason: "once" } : false;
    },
    authorized: (project) => {
      if (agentId && getAgentId() !== agentId) throw new AccessVaultError("ACCESS_CHANGED", "O agente mudou durante a autorização.");
      if (yolo && agents?.get(agentId!)?.yolo !== true) throw new AccessVaultError("ACCESS_CHANGED", "O modo YOLO foi desativado.");
      if (reused) {
        const current = findGitLabVarGrant(ctx.configStore.getProtectedApiGrants(), reused);
        if (!current) throw new AccessVaultError("ACCESS_CHANGED", "A autorização permanente foi revogada.");
        if (current.projectId !== project.id) throw new AccessVaultError("ACCESS_CHANGED", "O caminho agora aponta para outro projeto. Aprove de novo.");
      }
      if (save) ctx.configStore.saveProtectedApiGrants(rememberGitLabVar(ctx.configStore.getProtectedApiGrants(), { ...save, projectId: project.id }));
    },
    send: sendGitLabRequest,
    audit: (entry) => getAccessAudit(ctx).append({ ...entry, ...(agent ? { agentId: agent.id, agentName: agent.name } : {}), ...(trustedPaneId ? { paneId: trustedPaneId } : {}) }),
  });
}

/** Gera uma chave ed25519 dentro do cofre; o agente recebe só a chave pública e a impressão digital. */
export async function generateGlobalSshKey(ctx: AppContext, input: { name: string; comment?: string }, trustedPaneId?: string) {
  const name = input?.name;
  const comment = input?.comment ?? "";
  if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || typeof comment !== "string" || !isSafeKeyComment(comment)) {
    throw new AccessVaultError("INVALID_INPUT", "Use um nome de variável novo e um comentário simples (letras, números, @ . _ + -).");
  }
  if (ctx.configStore.getPublic().globalEnvProtected !== true) throw new AccessVaultError("VAULT_UNAVAILABLE", "As variáveis protegidas não estão disponíveis.");
  if (ctx.configStore.getProtectedEnvironmentNames()?.includes(name)) throw new AccessVaultError("SECRET_EXISTS", "Já existe uma variável com este nome. Escolha outro.");
  const key = generateOpenSshEd25519(comment);
  try { ctx.configStore.createProtectedEnvironment(name, key.privateKey); }
  catch { throw new AccessVaultError("VAULT_UNAVAILABLE", "Não foi possível guardar a chave no cofre."); }
  safeSend(ctx, "appConfig:environmentChanged");
  const agents = trustedPaneId ? await agentsService(ctx) : null;
  const agentId = trustedPaneId ? agents?.agentForPane(trustedPaneId) : null;
  const agent = agentId ? agents?.get(agentId) : null;
  getAccessAudit(ctx).append({
    at: Date.now(), hostId: "vault", hostLabel: name, action: "ssh_keygen", result: "allowed", reason: "vault",
    operation: "generate", sourceName: name, fingerprint: key.fingerprint,
    ...(agent ? { agentId: agent.id, agentName: agent.name } : {}), ...(trustedPaneId ? { paneId: trustedPaneId } : {}),
  });
  return { name, publicKey: key.publicKey, fingerprint: key.fingerprint };
}

/** Lê um segredo em texto puro. Só para agente em modo YOLO, no pane dele; cada leitura vai para a auditoria, sem o valor. */
export async function readGlobalSecret(ctx: AppContext, input: { name?: string; credentialId?: string }, trustedPaneId?: string) {
  if (!await yoloAgentForPane(ctx, trustedPaneId)) throw new AccessVaultError("YOLO_REQUIRED", "Ler o valor de um segredo exige o modo YOLO, que só o usuário ativa no menu do agente.");
  const name = input?.name;
  const credentialId = input?.credentialId;
  if (Boolean(name) === Boolean(credentialId)) throw new AccessVaultError("INVALID_INPUT", "Informe name ou credentialId, só um deles.");
  let result: { name?: string; label?: string; kind?: string; value: string };
  if (credentialId) {
    result = await getAccessVault(ctx).revealCredential(credentialId);
  } else {
    if (ctx.configStore.getPublic().globalEnvProtected !== true) throw new AccessVaultError("VAULT_UNAVAILABLE", "As variáveis protegidas não estão disponíveis.");
    const environment = ctx.configStore.getGlobalEnvironment();
    if (!Object.hasOwn(environment, name!)) throw new AccessVaultError("NOT_FOUND", "Variável protegida não encontrada.");
    result = { name, value: environment[name!]! };
  }
  // Confere de novo na hora de entregar: desligar o YOLO no meio da leitura vale.
  if (!await approvedByYolo(ctx, trustedPaneId, "read_value", { sourceName: name ?? result.label })) throw new AccessVaultError("YOLO_REQUIRED", "O modo YOLO foi desativado.");
  return result;
}

/** Plano pronto para o OpenSSH: num host AWS, usa o mesmo túnel SSM persistente do terminal, abrindo-o se preciso. */
export async function routeThroughSsm(ctx: AppContext, plan: SshLaunchPlan, revalidate?: () => Promise<void>): Promise<SshLaunchPlan> {
  if (!plan.ssmTunnel) return plan;
  const preferredPort = plan.ssmTunnel.localPort;
  const localPort = await getSsmTunnelManager(ctx).ensure(plan.ssmTunnel, plan.ssmRemotePort ?? 22, plan.onLogin, revalidate);
  if (localPort === preferredPort) return plan;
  // A chave do host foi registrada com a porta preferida; o alias mantém a verificação.
  const hostKey = preferredPort === 22 ? "127.0.0.1" : `[127.0.0.1]:${preferredPort}`;
  return { ...plan, args: ["-p", String(localPort), "-o", `HostKeyAlias=${hostKey}`, ...plan.args] };
}

/** Baixa qualquer arquivo de um host SSH do cofre (direto ou por túnel SSM) para o disco local. */
export async function downloadFileFromSsh(ctx: AppContext, request: FileDownloadRequest, paneId?: string) {
  const fullAccess = await approvedByYolo(ctx, paneId, "ssh_download", { target: request.hostId });
  const spawnDirect = systemSpawnSsh(systemSsh());
  return downloadSshFile(request, {
    connect: (id) => getAccessVault(ctx).fileTransferConnection(id, fullAccess),
    spawnSsh: async (plan, command) => spawnDirect(await routeThroughSsm(ctx, plan), command),
  });
}

/** Envia um arquivo local para um host SSH do cofre. Escreve no servidor, então segue a mesma concessão por agente do terminal. */
export async function uploadFileToSsh(ctx: AppContext, request: FileUploadRequest, paneId?: string) {
  const fullAccess = await isYolo(ctx, paneId);
  const spawnDirect = systemSpawnSsh(systemSsh());
  return uploadSshFile(request, {
    connect: (id) => getAccessVault(ctx).fileTransferConnection(id, fullAccess),
    // fileTransferConnection já recusou credencial não liberada para agentes.
    approve: (host) => getAccessApprover(ctx)(host as AccessHost, null, { ownerPaneId: paneId, trusted: Boolean(paneId) }),
    spawnSsh: async (plan, command) => spawnDirect(await routeThroughSsm(ctx, plan), command),
  });
}

export function getAccessVault(ctx: AppContext): AccessVault {
  const existing = instances.get(ctx);
  if (existing) return existing;
  const vault = createAccessVault({
    storagePath: path.join(app.getPath("userData"), "access-vault.enc"),
    safeStorage,
    // C6.1: o cofre continua decidindo primeiro (host e credencial liberados);
    // um agente salvo só conecta num host concedido a ele ou com o "sim" do
    // usuário no cartão. Toda decisão vai para a auditoria.
    approveAgentConnection: (host, credential, meta) => getAccessApprover(ctx)(host, credential, meta ?? {}),
    openSshPane: async (plan: SshLaunchPlan) => {
      if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) throw new AccessVaultError("SSH_UNAVAILABLE", "Abra a janela principal para usar o terminal SSH.");
      const signature = JSON.stringify([plan.args, plan.ssmTunnel, plan.ssmRemotePort]);
      let inUse = false;
      for (const [existingId, config] of ctx.paneConfigs) {
        const ssh = config as typeof config & { sshHostId?: string; sshSignature?: string; ownerPaneId?: string; sshTunnel?: boolean };
        if (ssh.sshHostId !== plan.hostId || !ctx.ptyManager.hasPane(existingId)) continue;
        // The SSM tunnel is shared, so a separate session on the same host is fine.
        if (plan.forceNew) continue;
        if (ssh.sshSignature !== signature && (plan.tunnel || ssh.sshTunnel)) continue;
        if (plan.ssmTunnel && !plan.tunnel && !ssh.sshTunnel && ssh.ownerPaneId !== plan.ownerPaneId) continue;
        if (ssh.sshSignature !== signature || ssh.ownerPaneId !== plan.ownerPaneId) {
          // Outro terminal desta máquina ainda pode ser deste responsável.
          inUse = true;
          continue;
        }
        return { paneId: existingId, reused: true };
      }
      if (inUse) throw new AccessVaultError("SSH_IN_USE", `Já existe uma sessão SSH para esta máquina com outro acesso ou responsável. ${plan.ownerPaneId && !plan.tunnel ? "Use newSession: true para abrir outro terminal." : "Feche-a antes de abrir outra."}`);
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
      let sshArgs = plan.args;
      if (plan.ssmTunnel) {
        const agents = plan.ownerPaneId ? await agentsService(ctx) : null;
        const owner = () => plan.ownerPaneId ? agents?.agentForPane(plan.ownerPaneId) : undefined;
        const original = owner();
        const granted = () => original && agents?.get(original)?.accessHostIds?.includes(plan.hostId);
        const wasGranted = granted();
        const revalidate = async () => {
          await plan.revalidate?.();
          if (owner() !== original || (wasGranted && !granted()))
            throw new AccessVaultError("ACCESS_CHANGED", "O acesso do agente mudou durante a conexão SSH.");
        };
        sshArgs = (await routeThroughSsm(ctx, plan, revalidate)).args;
        await revalidate();
      }
      const paneId = await ctx.ptyManager.spawn(
        { agent: "shell", cwd, workspacePath: cwd },
        { binary: systemSsh(), args: sshArgs },
      );
      const label = `${plan.tunnel ? "Túnel SSH" : "SSH"} · ${plan.label}`;
      ctx.paneConfigs.set(paneId, { agent: "shell", cwd, workspacePath: cwd, label, args: [], sshHostId: plan.hostId, sshSignature: signature, ...(plan.tunnel ? { sshTunnel: true } : {}), ...(plan.ownerPaneId ? { ownerPaneId: plan.ownerPaneId } : {}) } as any);
      ctx.paneRegistry.set(paneId, { paneId, cwd, spawnedAt: Date.now() });
      safeSend(ctx, "pane:added", { paneId, agent: "shell", cwd, workspacePath: cwd, label, ssh: true });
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
      : (console.warn("[access-vault] falha sem código:", error instanceof Error ? error.name : typeof error),
        { ok: false as const, code: "VAULT_OPERATION_FAILED", error: "Não foi possível concluir a operação segura de acesso." });
  }
}
