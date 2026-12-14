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

export interface ProtectedApiGrants {
  bindings: ApiBinding[];
  agents: AgentApiApproval[];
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
  return { bindings, agents: [...agents, entry] };
}

export function forgetRemovedBindings(grants: ProtectedApiGrants, env: Record<string, string>): ProtectedApiGrants {
  return {
    bindings: grants.bindings.filter(item => Object.hasOwn(env, item.name)),
    agents: grants.agents.filter(item => item.name === undefined || Object.hasOwn(env, item.name)),
  };
}
