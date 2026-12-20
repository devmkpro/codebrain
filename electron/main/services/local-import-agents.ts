import { AGENT_LIMITS, type Agent, type AgentCreateInput } from "../../../src/types/agents";
import type { ImportedAgent } from "./local-import-types";
import { mainT } from "../i18n";

/** Agente da barra lateral a partir da definição importada; null quando já existe um com o nome. */
export function agentFromImport(agent: ImportedAgent, existing: ReadonlyArray<Pick<Agent, "name">>): AgentCreateInput | null {
  const name = agent.name.slice(0, AGENT_LIMITS.name).trim();
  const key = (value: string) => value.trim().normalize("NFC").toLowerCase();
  if (!name || existing.some(item => key(item.name) === key(name))) return null;
  return {
    name,
    description: agent.description.slice(0, AGENT_LIMITS.description),
    // Instrução longa demais não é cortada em silêncio: o agente lê o arquivo completo.
    instructions: agent.instructions.length <= AGENT_LIMITS.instructions ? agent.instructions : mainT("imports.agent.longInstructions", { file: agent.file }),
    cli: agent.cli,
    workspacePath: agent.project,
  };
}
