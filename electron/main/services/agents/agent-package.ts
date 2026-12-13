import type { Agent, AgentCreateInput, AgentResult } from "../../../../src/types/agents";
import { validateAgentFields } from "./agents-store";

/** Portable agent definitions deliberately exclude machine-local paths and access grants. */
export const AGENT_PACKAGE_KIND = "codebrain.agent";
const MAX_PACKAGE_BYTES = 256 * 1024;

export interface AgentPackage {
  kind: typeof AGENT_PACKAGE_KIND;
  version: 1;
  agent: AgentCreateInput;
}

export function exportAgentPackage(agent: Agent): string {
  const portable: AgentCreateInput = {
    name: agent.name, title: agent.title, description: agent.description,
    instructions: agent.instructions, avatar: agent.avatar, cli: agent.cli,
    providerId: agent.providerId, model: agent.model, backupModels: agent.backupModels,
    effort: agent.effort,
    skills: agent.skills,
  };
  return JSON.stringify({ kind: AGENT_PACKAGE_KIND, version: 1, agent: portable } satisfies AgentPackage, null, 2);
}

export function parseAgentPackage(text: string): AgentCreateInput {
  if (Buffer.byteLength(text, "utf8") > MAX_PACKAGE_BYTES) throw new Error("O pacote de agente é grande demais.");
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error("O pacote de agente não é um JSON válido."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Pacote de agente inválido.");
  const pkg = data as Record<string, unknown>;
  if (pkg.kind !== AGENT_PACKAGE_KIND || pkg.version !== 1 || !pkg.agent || typeof pkg.agent !== "object" || Array.isArray(pkg.agent)) {
    throw new Error("Formato ou versão do pacote de agente não suportado.");
  }
  const raw = pkg.agent as Record<string, unknown>;
  // Whitelist: imported JSON cannot grant folder, host, or project access.
  const input = Object.fromEntries(["name", "title", "description", "instructions", "avatar", "cli", "providerId", "model", "backupModels", "skills", "effort"]
    .filter((key) => Object.prototype.hasOwnProperty.call(raw, key)).map((key) => [key, raw[key]])) as AgentCreateInput;
  const validated = validateAgentFields(input, true);
  if (validated.error) throw new Error(validated.error);
  return validated.patch as AgentCreateInput;
}

export function importAgentPackage(text: string, agents: { create(input: AgentCreateInput): AgentResult }): AgentResult {
  try { return agents.create(parseAgentPackage(text)); }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Pacote de agente inválido." }; }
}
