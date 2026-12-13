/* Galeria de modelos do "Novo agente" (C2), no padrão AgentTemplateSections
   do OpenBot. Textos nos catálogos de src/components/agents/locales. */

export interface AgentTemplate {
  id: "orchestrator" | "backend" | "frontend" | "qa-ui" | "reviewer" | "researcher";
  /** Prefixo das chaves: agents.template.<key>.name | title | description | instructions */
  key: string;
  avatarSeed: string;
  color: "brand" | "blue" | "green" | "magenta" | "yellow" | "cyan";
}

export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  { id: "orchestrator", key: "orchestrator", avatarSeed: "cb-template:orchestrator", color: "brand" },
  { id: "backend", key: "backend", avatarSeed: "cb-template:backend", color: "blue" },
  { id: "frontend", key: "frontend", avatarSeed: "cb-template:frontend", color: "magenta" },
  { id: "qa-ui", key: "qaUi", avatarSeed: "cb-template:qa-ui", color: "green" },
  { id: "reviewer", key: "reviewer", avatarSeed: "cb-template:reviewer", color: "yellow" },
  { id: "researcher", key: "researcher", avatarSeed: "cb-template:researcher", color: "cyan" },
];

export const templateKey = (template: AgentTemplate, field: "name" | "title" | "description" | "instructions") =>
  `agents.template.${template.key}.${field}`;
