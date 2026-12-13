import type { AgentFolderAccess } from "../../../src/types/agents";

/** The caller supplies a user-facing, fail-closed approval implementation. */
export async function configureAgentAccess(ports: {
  getAgent: (id: string) => any;
  listHosts: () => Promise<{ hosts: any[] }>;
  approve: (message: string) => Promise<boolean>;
  update: (id: string, patch: any) => any;
}, request: { agentId: string; hostId?: string; folderAccess?: AgentFolderAccess }) {
  const agent = ports.getAgent(request.agentId);
  if (!agent || Boolean(request.hostId) === Boolean(request.folderAccess)) return { ok: false, error: "Invalid access request." };
  let patch: any;
  let summary: string;
  let hostSnapshot = "";
  if (request.hostId) {
    const host = (await ports.listHosts()).hosts.find((item: any) => item.id === request.hostId);
    if (!host) return { ok: false, error: "Host not available to agents. Authorize it and its credential in Access settings first." };
    hostSnapshot = JSON.stringify(host);
    summary = `Agente: ${agent.name}\nServidor: ${host.label}\nDestino: ${host.username}@${host.hostname}:${host.port ?? 22}\n\nO agente poderá usar o acesso SSH salvo.`;
    patch = { accessHostIds: [...new Set([...(agent.accessHostIds ?? []), host.id])] };
  } else {
    const access = request.folderAccess!;
    if (!['workspace', 'workspace+folders', 'all'].includes(access.mode) || !Array.isArray(access.folders) || access.folders.length > 32 || access.folders.some((f) => typeof f.path !== 'string' || !f.path || typeof f.write !== 'boolean')) return { ok: false, error: "Invalid folder access." };
    summary = `Agente: ${agent.name}\nPermissão: ${access.mode}\n${access.folders.map((f) => `${f.write ? 'Leitura e escrita' : 'Somente leitura'}: ${f.path}`).join('\n')}`;
    patch = { folderAccess: access };
  }
  if (!await ports.approve(summary)) return { ok: false, error: "Access was not approved." };
  const current = ports.getAgent(request.agentId);
  if (!current || current.updatedAt !== agent.updatedAt) return { ok: false, error: "Agent changed; request approval again." };
  if (request.hostId && JSON.stringify((await ports.listHosts()).hosts.find((item: any) => item.id === request.hostId)) !== hostSnapshot) return { ok: false, error: "Host changed; request approval again." };
  return ports.update(request.agentId, patch);
}
