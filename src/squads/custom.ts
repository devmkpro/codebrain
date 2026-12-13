import type { Squad } from "../stores/squads-store";
import { SQUAD_CATALOG } from "./catalog";
import type { TextApi } from "./i18n";
import { squadAvatarSeed, viewOf } from "./views";
import type { SquadAgentView, SquadAvatarFace, SquadFolderAccess, SquadModelTier, SquadRuntimeRole, SquadView } from "./types";
import type { SquadModelOverride } from "./install";

/* Squads personalizados.

   Ficam no mesmo squads.json de sempre (IPC `squads:*`, que não muda). O
   formato novo leva `format: "codebrain-v2"` e os agentes completos. Os
   registros antigos do SquadModal (orquestrador + workers) continuam
   aparecendo: viram um squad com o Orquestrador como líder. */

export const CUSTOM_FORMAT = "codebrain-v2";

export interface CustomSquadAgent {
  id: string;
  name: string;
  title: string;
  instructions: string;
  runtimeRole: SquadRuntimeRole;
  tier: SquadModelTier;
  lead: boolean;
  avatarSeed: string;
  skills: string[];
  folders: SquadFolderAccess;
  talksTo: string[];
  model?: SquadModelOverride;
}

export interface CustomSquadRecord extends Squad {
  format: typeof CUSTOM_FORMAT;
  members: CustomSquadAgent[];
}

export interface CustomSquadDraft {
  id: string;
  name: string;
  description: string;
  members: CustomSquadAgent[];
  createdAt: number;
}

const FALLBACK_FACE: SquadAvatarFace = { silhouette: "cercle", expression: "neutre", color: "brand" };

export function isCustomRecord(squad: unknown): squad is CustomSquadRecord {
  return Boolean(squad && typeof squad === "object" && (squad as CustomSquadRecord).format === CUSTOM_FORMAT && Array.isArray((squad as CustomSquadRecord).members));
}

export function slug(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "agente"
  );
}

/** Todos falam com todos; é o que um squad pequeno montado à mão espera. */
export function linkEveryone(members: CustomSquadAgent[]): CustomSquadAgent[] {
  return members.map((member) => ({ ...member, talksTo: members.filter((other) => other.id !== member.id).map((other) => other.id) }));
}

export function withSingleLead(members: CustomSquadAgent[], leadId?: string): CustomSquadAgent[] {
  const chosen = leadId ?? members.find((member) => member.lead)?.id ?? members[0]?.id;
  return members.map((member) => ({ ...member, lead: member.id === chosen }));
}

export function draftToRecord(draft: CustomSquadDraft): CustomSquadRecord {
  const members = linkEveryone(withSingleLead(draft.members));
  const lead = members.find((member) => member.lead);
  return {
    id: draft.id,
    name: draft.name.trim(),
    description: draft.description.trim(),
    format: CUSTOM_FORMAT,
    members,
    // Campos do formato antigo, para quem ainda lê squads.json assim.
    orchestrator: { providerId: lead?.model?.providerId, model: lead?.model?.model },
    agents: members
      .filter((member) => !member.lead)
      .map((member) => ({
        id: member.id,
        agentName: member.name,
        category: member.runtimeRole === "ui-tester" ? "tester" : "builder",
        cli: "",
        providerId: member.model?.providerId,
        model: member.model?.model,
        allowedSkills: member.skills,
      })),
    createdAt: draft.createdAt,
    updatedAt: Date.now(),
  };
}

export function recordToDraft(record: Squad): CustomSquadDraft {
  if (isCustomRecord(record)) {
    return { id: record.id, name: record.name, description: record.description ?? "", members: record.members, createdAt: record.createdAt };
  }
  // Formato antigo: orquestrador + workers.
  const lead: CustomSquadAgent = {
    id: "orchestrator",
    name: "Orquestrador",
    title: "",
    instructions: record.orchestratorInstructions ?? "",
    runtimeRole: "orchestrator",
    tier: "plan",
    lead: true,
    avatarSeed: squadAvatarSeed(`codebrain-squad:${record.id}:orchestrator`, FALLBACK_FACE),
    skills: record.orchestratorAllowedSkills ?? [],
    folders: { mode: "workspace" },
    talksTo: [],
    ...(record.orchestrator?.providerId && record.orchestrator.model
      ? { model: { providerId: record.orchestrator.providerId, model: record.orchestrator.model } }
      : {}),
  };
  const workers: CustomSquadAgent[] = (record.agents ?? []).map((agent, index) => ({
    id: agent.id || `agent-${index + 1}`,
    name: agent.agentName || `Agente ${index + 1}`,
    title: "",
    instructions: "",
    runtimeRole: agent.category === "tester" ? "ui-tester" : "worker",
    tier: "build",
    lead: false,
    avatarSeed: `codebrain-squad:${record.id}:${agent.id || index}`,
    skills: agent.allowedSkills ?? [],
    folders: { mode: "workspace" },
    talksTo: [],
    ...(agent.providerId && agent.model ? { model: { providerId: agent.providerId, model: agent.model } } : {}),
  }));
  return { id: record.id, name: record.name, description: record.description ?? "", members: linkEveryone([lead, ...workers]), createdAt: record.createdAt };
}

export function draftToView(draft: CustomSquadDraft, text: TextApi): SquadView {
  const members = linkEveryone(withSingleLead(draft.members));
  return {
    id: draft.id,
    category: "build",
    name: draft.name,
    tagline: draft.description || text.t("squads.builder.customDescription"),
    description: draft.description || text.t("squads.builder.customDescription"),
    custom: true,
    agents: members.map(
      (member): SquadAgentView => ({
        id: member.id,
        runtimeRole: member.runtimeRole,
        tier: member.tier,
        lead: member.lead,
        avatar: FALLBACK_FACE,
        skills: member.skills,
        folders: member.folders,
        talksTo: member.talksTo,
        name: member.name,
        title: member.title,
        description: member.title,
        instructions: member.instructions,
        avatarSeed: member.avatarSeed,
      }),
    ),
  };
}

export function draftOverrides(draft: CustomSquadDraft): Record<string, SquadModelOverride> {
  return Object.fromEntries(draft.members.filter((member) => member.model).map((member) => [member.id, member.model!]));
}

/** Papéis prontos para o assistente: todos os agentes dos seis squads. */
export function roleTemplates(text: TextApi): { key: string; squadName: string; agent: SquadAgentView }[] {
  return SQUAD_CATALOG.flatMap((definition) => {
    const view = viewOf(definition, text);
    return view.agents.map((agent) => ({ key: `${definition.id}:${agent.id}`, squadName: view.name, agent }));
  });
}

export function memberFromTemplate(agent: SquadAgentView, existingIds: readonly string[]): CustomSquadAgent {
  let id = slug(agent.name);
  for (let index = 2; existingIds.includes(id); index += 1) id = `${slug(agent.name)}-${index}`;
  return {
    id,
    name: agent.name,
    title: agent.title,
    instructions: agent.instructions,
    runtimeRole: agent.runtimeRole,
    tier: agent.tier,
    lead: false,
    avatarSeed: agent.avatarSeed,
    skills: [...agent.skills],
    folders: { ...agent.folders, extra: agent.folders.extra?.map((grant) => ({ ...grant })) },
    talksTo: [],
  };
}

export function blankMember(name: string, existingIds: readonly string[]): CustomSquadAgent {
  let id = slug(name);
  for (let index = 2; existingIds.includes(id); index += 1) id = `${slug(name)}-${index}`;
  return {
    id,
    name,
    title: "",
    instructions: "",
    runtimeRole: "worker",
    tier: "build",
    lead: false,
    avatarSeed: `codebrain-squad:custom:${id}:${Date.now().toString(36)}`,
    skills: ["cb-worker", "cb-evidence"],
    folders: { mode: "workspace" },
    talksTo: [],
  };
}

export type DraftError =
  | { key: "squads.builder.error.name" }
  | { key: "squads.builder.error.agents" }
  | { key: "squads.builder.error.agentName" }
  | { key: "squads.builder.error.duplicate"; name: string };

export function validateDraft(draft: CustomSquadDraft): DraftError | null {
  if (!draft.name.trim()) return { key: "squads.builder.error.name" };
  if (draft.members.length === 0) return { key: "squads.builder.error.agents" };
  if (draft.members.some((member) => !member.name.trim())) return { key: "squads.builder.error.agentName" };
  const seen = new Set<string>();
  for (const member of draft.members) {
    const key = member.name.trim().toLowerCase();
    if (seen.has(key)) return { key: "squads.builder.error.duplicate", name: member.name.trim() };
    seen.add(key);
  }
  return null;
}
