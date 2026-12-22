export interface ApiDestination {
  origin: string;
  header: string;
}

interface ApiBinding extends ApiDestination {
  name: string;
}

interface AgentApiApproval {
  agentId: string;
  name?: string;
  destination?: ApiDestination;
}

/** Gravar `name` num .env remoto sem perguntar: num servidor (hostId e destino) ou em qualquer um. */
export interface SecretCopyGrant {
  name: string;
  hostId?: string;
  target?: string;
}

/** "Sempre" de um agente salvo para uma escrita exata numa variável de CI do GitLab. */
export interface GitLabVarGrant {
  agentId: string;
  tokenName: string;
  origin: string;
  projectPath: string;
  projectId: number;
  environment: string;
  op: "get" | "create" | "update";
  key: string;
  sourceName?: string;
}

export type GitLabVarScope = Omit<GitLabVarGrant, "projectId">;

export interface ProtectedApiGrants {
  bindings: ApiBinding[];
  agents: AgentApiApproval[];
  copies?: SecretCopyGrant[];
  gitlab?: GitLabVarGrant[];
}

const sameGitLabScope = (left: GitLabVarScope, right: GitLabVarScope) =>
  left.agentId === right.agentId && left.tokenName === right.tokenName && left.origin === right.origin &&
  left.projectPath.toLowerCase() === right.projectPath.toLowerCase() && left.environment === right.environment &&
  left.op === right.op && left.key === right.key && (left.sourceName ?? "") === (right.sourceName ?? "");

/** A concessão salva para este escopo exato, ou undefined. */
export function findGitLabVarGrant(grants: ProtectedApiGrants, scope: GitLabVarScope): GitLabVarGrant | undefined {
  return (grants.gitlab ?? []).find(item => sameGitLabScope(item, scope));
}

export function rememberGitLabVar(grants: ProtectedApiGrants, grant: GitLabVarGrant): ProtectedApiGrants {
  return { ...grants, gitlab: [...(grants.gitlab ?? []).filter(item => !sameGitLabScope(item, grant)), grant] };
}

export function isGitLabVarGrant(value: unknown): value is GitLabVarGrant {
  const item = value as Partial<GitLabVarGrant> | null;
  return !!item && typeof item.agentId === "string" && typeof item.tokenName === "string" && typeof item.origin === "string" &&
    typeof item.projectPath === "string" && Number.isSafeInteger(item.projectId) && typeof item.environment === "string" &&
    (item.op === "get" || item.op === "create" || item.op === "update") && typeof item.key === "string" &&
    (item.sourceName === undefined || typeof item.sourceName === "string");
}

export type CopyScope = { hostId: string; target: string } | "any";

export function allowsSecretCopy(grants: ProtectedApiGrants, name: string, hostId: string, target: string): boolean {
  return (grants.copies ?? []).some(item => item.name === name && (
    item.hostId === undefined || (item.hostId === hostId && item.target === target)
  ));
}

export function rememberSecretCopy(grants: ProtectedApiGrants, name: string, scope: CopyScope): ProtectedApiGrants {
  const entry: SecretCopyGrant = scope === "any" ? { name } : { name, hostId: scope.hostId, target: scope.target };
  const copies = (grants.copies ?? []).filter(item => item.name !== name || (
    scope !== "any" && item.hostId !== undefined && (item.hostId !== scope.hostId || item.target !== scope.target)
  ));
  return { ...grants, copies: [...copies, entry] };
}

export type ApiApproval = "once" | "variable" | "all";

const sameDestination = (left: ApiDestination, right: ApiDestination) =>
  left.origin === right.origin && left.header === right.header;

export function allowsProtectedApi(
  grants: ProtectedApiGrants, agentId: string, name: string, destination: ApiDestination,
): boolean {
  return grants.bindings.some(binding => binding.name === name && sameDestination(binding, destination)) &&
    grants.agents.some(agent => agent.agentId === agentId && (
      agent.name === undefined || (agent.name === name && agent.destination && sameDestination(agent.destination, destination))
    ));
}

export function rememberProtectedApi(
  grants: ProtectedApiGrants, agentId: string, name: string, destination: ApiDestination, approval: Exclude<ApiApproval, "once">,
): ProtectedApiGrants {
  const binding = { ...destination, name };
  const bindings = grants.bindings.some(item => item.name === name && sameDestination(item, destination))
    ? grants.bindings : [...grants.bindings, binding];
  const entry: AgentApiApproval = approval === "all" ? { agentId } : { agentId, name, destination };
  const agents = grants.agents.filter(item => item.agentId !== agentId || (
    approval !== "all" && (item.name !== name || !item.destination || !sameDestination(item.destination, destination))
  ));
  return { ...grants, bindings, agents: [...agents, entry] };
}

export function forgetRemovedBindings(grants: ProtectedApiGrants, env: Record<string, string>): ProtectedApiGrants {
  return {
    bindings: grants.bindings.filter(item => Object.hasOwn(env, item.name)),
    agents: grants.agents.filter(item => item.name === undefined || Object.hasOwn(env, item.name)),
    copies: (grants.copies ?? []).filter(item => Object.hasOwn(env, item.name)),
    gitlab: (grants.gitlab ?? []).filter(item => Object.hasOwn(env, item.tokenName) && (item.sourceName === undefined || Object.hasOwn(env, item.sourceName))),
  };
}
