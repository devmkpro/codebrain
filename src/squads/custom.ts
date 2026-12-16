import { nanoid } from "nanoid";
import type { Squad } from "../stores/squads-store";
import type { TextApi } from "./i18n";
import { squadAvatarSeed } from "./views";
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
  avatarColor?: SquadAgentView["avatarColor"];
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

/** Agente em branco, com os campos que já se sabe. */
export function blankMember(id: string, base: Partial<SquadAgentView> = {}): SquadAgentView {
  return {
    id,
    runtimeRole: "worker",
    tier: "build",
    lead: false,
    avatar: FALLBACK_FACE,
    skills: [],
    folders: { mode: "workspace" },
    talksTo: [],
    name: "",
    title: "",
    description: "",
    instructions: "",
    avatarSeed: `squad-member:${id}`,
    ...base,
  };
}

/** Ponto de partida de "Criar squad": um líder pronto para dar nome. */
export function blankSquad(text: TextApi): SquadView {
  const id = `custom-${nanoid(10)}`;
  return {
    id, category: "build", name: "", tagline: "", description: "", custom: true, draft: true,
    agents: [blankMember("lead", {
      lead: true, runtimeRole: "orchestrator", tier: "plan", avatarSeed: `codebrain-squad:${id}:lead`,
      name: text.t("squads.studio.leadName"), title: text.t("squads.studio.leadRole"), instructions: text.t("squads.studio.leadInstructions"),
    })],
  };
}

/** Time da tela → registro do squads.json. Sem id, vira uma cópia nova. */
export function viewToRecord(squad: SquadView, models: Record<string, SquadModelOverride>, id = `custom-${nanoid(10)}`): CustomSquadRecord {
  return {
    id,
    name: squad.name,
    description: squad.custom && squad.description === squad.tagline && squad.draft ? "" : squad.description,
    format: CUSTOM_FORMAT,
    orchestrator: {},
    agents: [],
    createdAt: Date.now(),
    members: squad.agents.map((agent) => ({
      id: agent.id, name: agent.name.trim(), title: agent.title.trim(), instructions: agent.instructions, runtimeRole: agent.runtimeRole, tier: agent.tier,
      lead: Boolean(agent.lead), avatarSeed: agent.avatarSeed, avatarColor: agent.avatarColor ?? null, skills: agent.skills, folders: agent.folders, talksTo: agent.talksTo,
      ...(models[agent.id] ? { model: models[agent.id] } : {}),
    })),
  };
}

export function isCustomRecord(squad: unknown): squad is CustomSquadRecord {
  return Boolean(squad && typeof squad === "object" && (squad as CustomSquadRecord).format === CUSTOM_FORMAT && Array.isArray((squad as CustomSquadRecord).members));
}

export function linkEveryone(members: CustomSquadAgent[]): CustomSquadAgent[] {
  return members.map((member) => ({ ...member, talksTo: members.filter((other) => other.id !== member.id).map((other) => other.id) }));
}

export function withSingleLead(members: CustomSquadAgent[], leadId?: string): CustomSquadAgent[] {
  const chosen = leadId ?? members.find((member) => member.lead)?.id ?? members[0]?.id;
  return members.map((member) => ({ ...member, lead: member.id === chosen }));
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
    tagline: draft.description || text.t("squads.card.savedDescription"),
    description: draft.description || text.t("squads.card.savedDescription"),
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
        avatarColor: member.avatarColor ?? null,
        preferredModel: member.model,
      }),
    ),
  };
}
