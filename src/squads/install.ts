import { nanoid } from "nanoid";
import { resolveSpawnTarget } from "../lib/resolve-spawn-target";
import { leadOf, resolveTier, type SquadProvider } from "./views";
import type { SquadAgentView, SquadFolderAccess, SquadView } from "./types";
import type { FolderAccessPolicy } from "../types/folder-access";

/* Instalação de um squad com um clique.

   Caminho único para os squads prontos e os personalizados:
   1. escolhe CLI e modelo de cada agente (escolha do usuário > perfil);
   2. reserva o paneId de todos antes de abrir qualquer um, para que cada
      agente já nasça sabendo o pane dos colegas (com quem conversa e quem
      coordena);
   3. abre os agentes, o líder por último, como o lançador antigo de squads
      fazia: assim o prompt do líder já lista o time vivo;
   4. registra cada agente pelo contrato C2 (`codeBrainApp.agents.create`,
      depois `attachPane`) quando a ponte existir, na seção da sidebar com o
      nome do squad. Sem a ponte, o pane com nome, avatar, instruções e
      skills é o próprio agente (agente rápido), como no fallback do C2.
   Pastas vão pelo C5 (`folderAccess`), que o main aplica em cada CLI.

   As portas (`spawn`, `addPane`, `agents`) são injetáveis: os testes
   rodam sem Electron. */

export interface SquadSpawnConfig {
  paneId: string;
  agent: string;
  cwd: string;
  workspacePath: string;
  providerId?: string;
  model?: string;
  permissionMode?: string;
  role?: string;
  label: string;
  activityId: string;
  sessionContext: string;
  allowedSkills: string[];
  /** Contrato C5: o main traduz em flags de cada CLI. */
  folderAccess: FolderAccessPolicy;
  env?: Record<string, string>;
  squadCallable?: object[];
  orchestratorInstructions?: string;
}

export interface SquadSpawnResult {
  ok?: boolean;
  paneId?: string;
  error?: string;
  adapterWarnings?: string[];
}

/** Entrada de `codeBrainApp.agents.create` (contrato C2, AgentCreateInput). */
export interface SquadAgentCreateInput {
  name: string;
  title: string;
  description: string;
  instructions: string;
  avatar: { style: "plush" | "flat"; seed: string; color: SquadAgentView["avatarColor"] | null };
  cli: string;
  providerId: string | null;
  model: string | null;
  workspacePath: string;
  section: null;
  folderAccess: { mode: SquadFolderAccess["mode"]; folders: { path: string; write: boolean }[] };
  skills: string[];
  templateId: string;
}

/** A parte da ponte C2 que a instalação usa. */
export interface SquadAgentsBridge {
  create: (input: SquadAgentCreateInput) => Promise<{ ok: boolean; agent?: { id: string }; error?: string } | undefined>;
  update: (args: { id: string; patch: { talksTo: string[] } }) => Promise<{ ok: boolean } | undefined>;
  attachPane: (args: { agentId: string; paneId: string }) => Promise<unknown>;
  remove: (args: { id: string }) => Promise<{ ok: boolean; error?: string }>;
}

export interface SquadInstallPorts {
  spawn: (config: SquadSpawnConfig) => Promise<SquadSpawnResult | undefined>;
  addPane: (pane: Record<string, unknown>) => void;
  /** Ponte C2. Sem ela, o pane com nome, avatar, instruções e skills é o agente. */
  agents?: SquadAgentsBridge;
  teams?: { get: () => Promise<unknown>; mutate: (action: { type: "create-with-agents"; name: string; agentIds: string[] }) => Promise<{ ok: boolean; error?: string }> };
  newId?: () => string;
}

/** Pastas do squad (vocabulário C2) → política do C5. */
export function toFolderPolicy(folders: SquadFolderAccess): FolderAccessPolicy {
  if (folders.mode === "all") return { mode: "full", folders: [] };
  if (folders.mode === "workspace+folders") {
    return { mode: "workspace-plus", folders: (folders.extra ?? []).map((grant) => ({ path: grant.path, access: grant.access })) };
  }
  return { mode: "workspace", folders: [] };
}

export function toAgentInput(request: SquadInstallRequest, planned: PlannedAgent): SquadAgentCreateInput {
  const { agent } = planned;
  const leader = leadOf(request.squad);
  const contacts = agent.talksTo.map((id) => request.squad.agents.find((item) => item.id === id)?.name).filter(Boolean);
  const relationships = [
    `Team: ${request.squad.name}.`,
    leader ? `Team lead: ${leader.name}.` : "",
    contacts.length ? `Direct teammates: ${contacts.join(", ")}.` : "",
    `Team members: ${request.squad.agents.map((item) => `${item.name} (${item.title})`).join(", ")}.`,
  ].filter(Boolean).join("\n");
  return {
    name: agent.name.slice(0, 60),
    title: agent.title.slice(0, 80),
    description: agent.description.slice(0, 2_000),
    instructions: `${relationships}\n\n${agent.instructions}`.slice(0, 20_000),
    avatar: { style: "plush", seed: agent.avatarSeed, color: agent.avatarColor ?? null },
    cli: planned.cli,
    providerId: planned.providerId ?? null,
    model: planned.model ?? null,
    workspacePath: request.workspace,
    section: null,
    folderAccess: {
      mode: agent.folders.mode,
      folders: agent.folders.mode === "workspace+folders" ? (agent.folders.extra ?? []).map((grant) => ({ path: grant.path, write: grant.access === "write" })) : [],
    },
    skills: agent.skills,
    templateId: `squad:${request.squad.id}:${agent.id}`,
  };
}

export interface SquadModelOverride {
  providerId: string;
  model: string;
}

export interface SquadInstallRequest {
  squad: SquadView;
  workspace: string;
  folderName?: string;
  providers: SquadProvider[];
  overrides?: Record<string, SquadModelOverride>;
  permissionMode?: string;
  preferredAgent?: string;
  providerDefaultModels?: Record<string, string>;
}

export interface PlannedAgent {
  agent: SquadAgentView;
  paneId: string;
  cli: string;
  providerId?: string;
  model?: string;
  env: Record<string, string>;
  fallback: boolean;
}

export interface SquadInstallPlan {
  activityId: string;
  agents: PlannedAgent[];
  lead: PlannedAgent;
}

export interface SquadInstallResult {
  ok: boolean;
  activityId: string;
  created: { agentId: string; paneId: string; name: string }[];
  failed: { agentId: string; name: string; error: string }[];
  leadPaneId?: string;
  saved?: boolean;
}

interface PendingSquad { squadId: string; workspace: string; folderName: string; agentIds: Record<string, string> }
const PENDING_KEY = "codebrain.squads.pending";
let memoryPending: PendingSquad[] = [];
export function pendingSquad(squadId: string, workspace: string): PendingSquad | null {
  try {
    const records: PendingSquad[] = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]");
    return records.find((entry) => entry.squadId === squadId && sameFolder(entry.workspace, workspace)) ?? memoryPending.find((entry) => entry.squadId === squadId && sameFolder(entry.workspace, workspace)) ?? null;
  } catch { return memoryPending.find((entry) => entry.squadId === squadId && sameFolder(entry.workspace, workspace)) ?? null; }
}
function setPendingSquad(squadId: string, workspace: string, value: PendingSquad | null): void {
  memoryPending = memoryPending.filter((entry) => !(entry.squadId === squadId && sameFolder(entry.workspace, workspace)));
  if (value) memoryPending.push(value);
  try {
    const existing = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]") as PendingSquad[];
    const records = existing.filter((entry) => !(entry.squadId === squadId && sameFolder(entry.workspace, workspace)));
    localStorage.setItem(PENDING_KEY, JSON.stringify(value ? [...records, value] : records));
  } catch { /* O resultado continua disponível para a sessão atual. */ }
}

const RUNTIME_ROLE: Record<SquadAgentView["runtimeRole"], string | undefined> = {
  orchestrator: "orchestrator",
  worker: undefined,
  "ui-tester": "ui-tester",
};

export function planSquadInstall(request: SquadInstallRequest, newId: () => string = () => nanoid()): SquadInstallPlan | null {
  const { squad, providers } = request;
  if (squad.agents.length === 0) return null;
  const activityId = newId().slice(0, 8);
  const agents: PlannedAgent[] = [];
  for (const agent of squad.agents) {
    const override = request.overrides?.[agent.id];
    const tier = override ? { ...override, fallback: false } : resolveTier(agent.tier, providers);
    if (!tier) return null;
    const target = resolveSpawnTarget({
      providerId: tier.providerId,
      model: tier.model,
      providers,
      preferredAgent: request.preferredAgent ?? null,
      providerDefaultModels: request.providerDefaultModels,
    });
    agents.push({
      agent,
      paneId: newId(),
      cli: target.agent,
      providerId: target.providerId,
      model: target.model,
      env: target.env,
      fallback: tier.fallback,
    });
  }
  const leadAgent = leadOf(squad);
  const lead = agents.find((planned) => planned.agent.id === leadAgent?.id) ?? agents[0]!;
  return { activityId, agents, lead };
}

/** Texto que vai para o prompt de sistema: o agente fala com a IA, não com a UI. */
export function rosterContext(plan: SquadInstallPlan, self: PlannedAgent, squad: SquadView): string {
  const names = new Map(plan.agents.map((planned) => [planned.agent.id, planned]));
  const talks = new Set(self.agent.talksTo);
  const lines = plan.agents
    .filter((planned) => planned !== self)
    .map((planned) => {
      const tags = [
        planned === plan.lead ? "lead" : null,
        talks.has(planned.agent.id) ? "talk directly" : null,
      ].filter(Boolean);
      return `- ${planned.agent.name} (${planned.agent.title}) · paneId \`${planned.paneId}\`${tags.length ? ` · ${tags.join(", ")}` : ""}`;
    });
  const leadLine =
    self === plan.lead
      ? "You lead this squad: the user talks to you first. Split the work, hand each part to the right teammate with `pane_send_message` (or the coordination tools), follow up and report back to the user."
      : `${plan.lead.agent.name} leads this squad. Take work from them, ask them when something is unclear and report your result to them with \`pane_send_message\`.`;
  const direct = self.agent.talksTo
    .map((id) => names.get(id)?.agent.name)
    .filter(Boolean)
    .join(", ");
  return [
    `## Squad: ${squad.name}`,
    `You are **${self.agent.name}** — ${self.agent.title}. Your paneId is \`${self.paneId}\`.`,
    leadLine,
    direct ? `Talk directly with: ${direct}.` : "",
    "",
    "Teammates (all already running in this project):",
    ...lines,
    "",
    "## Your instructions",
    self.agent.instructions.trim(),
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

function spawnConfig(request: SquadInstallRequest, plan: SquadInstallPlan, planned: PlannedAgent): SquadSpawnConfig {
  const { agent } = planned;
  const isOrchestrator = agent.runtimeRole === "orchestrator";
  const others = plan.agents.filter((other) => other !== planned);
  const envKeys = Object.keys(planned.env);
  return {
    paneId: planned.paneId,
    agent: planned.cli,
    cwd: request.workspace,
    workspacePath: request.workspace,
    providerId: planned.providerId,
    model: planned.model,
    permissionMode: request.permissionMode,
    role: RUNTIME_ROLE[agent.runtimeRole],
    label: agent.name,
    activityId: plan.activityId,
    sessionContext: rosterContext(plan, planned, request.squad),
    allowedSkills: agent.skills,
    folderAccess: toFolderPolicy(agent.folders),
    ...(isOrchestrator
      ? {
          env: { ...planned.env, SQUAD_WORKER_IDS: others.map((other) => other.paneId).join(","), SQUAD_ACTIVITY_ID: plan.activityId },
          squadCallable: others.map((other) => ({
            role: other.agent.runtimeRole === "ui-tester" ? "tester" : "builder",
            agentName: other.agent.name,
            paneId: other.paneId,
            cli: other.cli,
            ...(other.providerId ? { providerId: other.providerId } : {}),
            ...(other.model ? { model: other.model } : {}),
            allowedSkills: other.agent.skills,
            leaf: true,
          })),
          orchestratorInstructions: agent.instructions,
        }
      : envKeys.length > 0
        ? { env: planned.env }
        : {}),
  };
}

export async function installSquad(request: SquadInstallRequest, ports: SquadInstallPorts): Promise<SquadInstallResult> {
  const plan = planSquadInstall(request, ports.newId);
  if (!plan) {
    return { ok: false, activityId: "", created: [], failed: [{ agentId: "", name: "", error: "no-provider" }] };
  }
  const folderName = request.folderName?.trim();
  if (!folderName || !ports.agents || !ports.teams) {
    return { ok: false, activityId: plan.activityId, created: [], failed: [{ agentId: "", name: "", error: "team-unavailable" }] };
  }
  const agents = ports.agents;
  const teams = ports.teams;
  const saved = new Map<string, string>();
  const pending = pendingSquad(request.squad.id, request.workspace);
  try {
    const layout = await teams.get() as { agentAssignments?: Record<string, string> };
    if (pending) {
      const ids = plan.agents.map((item) => pending.agentIds[item.agent.id]);
      const section = ids[0] && layout?.agentAssignments?.[ids[0]];
      if (!section || ids.some((id) => !id || layout?.agentAssignments?.[id] !== section)) throw new Error("team-recovery");
      plan.agents.forEach((item, index) => saved.set(item.agent.id, ids[index]!));
    } else {
      for (const planned of plan.agents) {
        const result = await agents.create(toAgentInput(request, planned));
        if (!result?.ok || !result.agent?.id) throw new Error(result?.error || "agent-create");
        saved.set(planned.agent.id, result.agent.id);
      }
      for (const { agent } of plan.agents) {
        const id = saved.get(agent.id)!;
        const talksTo = [...new Set(agent.talksTo)]
          .map((peerId) => saved.get(peerId))
          .filter((peerId): peerId is string => Boolean(peerId) && peerId !== id);
        if (talksTo.length === 0) continue;
        const linked = await agents.update({ id, patch: { talksTo } }).catch(() => undefined);
        if (!linked?.ok) throw new Error("team-links");
      }
      const result = await teams.mutate({ type: "create-with-agents", name: folderName, agentIds: [...saved.values()] });
      if (!result.ok) throw new Error(result.error || "team-create");
      setPendingSquad(request.squad.id, request.workspace, { squadId: request.squad.id, workspace: request.workspace, folderName, agentIds: Object.fromEntries(saved) });
    }
  } catch (error) {
    if (pending) return { ok: false, activityId: plan.activityId, created: [], failed: [{ agentId: "", name: "", error: "team-recovery" }], saved: true };
    const removed = await Promise.allSettled([...saved.values()].map((id) => agents.remove({ id })));
    const cleanupFailed = removed.some((item) => item.status === "rejected" || !item.value?.ok);
    return { ok: false, activityId: plan.activityId, created: [], failed: [{ agentId: "", name: "", error: cleanupFailed ? "team-cleanup" : error instanceof Error ? error.message : "team-create" }] };
  }
  // Líder por último: o prompt dele já enxerga os colegas vivos.
  const order = [...plan.agents.filter((planned) => planned !== plan.lead), plan.lead];
  const created: SquadInstallResult["created"] = [];
  const failed: SquadInstallResult["failed"] = [];
  const startAgent = async (planned: PlannedAgent) => {
    const config = spawnConfig(request, plan, planned);
    // C2: o registro vem antes do pane, para o pane já nascer ligado a ele.
    const agentRecordId = saved.get(planned.agent.id)!;
    let result: SquadSpawnResult | undefined;
    try {
      result = await ports.spawn(config);
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (!result?.ok || !result.paneId) {
      failed.push({ agentId: planned.agent.id, name: planned.agent.name, error: result?.error ?? "spawn" });
      return;
    }
    const paneId = result.paneId;
    created.push({ agentId: planned.agent.id, paneId, name: planned.agent.name });
    ports.addPane({
      id: paneId,
      agent: planned.cli,
      cwd: request.workspace,
      workspacePath: request.workspace,
      activityId: plan.activityId,
      providerId: planned.providerId,
      model: planned.model,
      permissionMode: request.permissionMode,
      label: planned.agent.name,
      avatarSeed: planned.agent.avatarSeed,
      role: config.role,
      externallySpawned: true,
      squadId: `${request.squad.id}:${plan.activityId}`,
      squadName: request.squad.name,
      ...(agentRecordId ? { agentId: agentRecordId } : {}),
    });
    if (ports.agents && agentRecordId) {
      try {
        await ports.agents.attachPane({ agentId: agentRecordId, paneId });
      } catch {
        /* O main solta e religa sozinho; a falha aqui não derruba o pane. */
      }
    }
  };
  // Limita a pressão sobre o computador, mas evita esperar cada CLI em série.
  // O líder continua por último, depois de todos os demais terem terminado.
  const workers = order.slice(0, -1);
  for (let index = 0; index < workers.length; index += 2) {
    await Promise.all(workers.slice(index, index + 2).map(startAgent));
  }
  await startAgent(plan.lead);
  const leadCreated = created.find((entry) => entry.agentId === plan.lead.agent.id);
  if (created.length > 0) setPendingSquad(request.squad.id, request.workspace, null);
  return {
    ok: failed.length === 0,
    activityId: plan.activityId,
    created,
    failed,
    leadPaneId: leadCreated?.paneId ?? created[0]?.paneId,
    saved: true,
  };
}

/* ── Registro local de instalações ─────────────────────────────────────
   Só para a galeria saber dizer "Instalado" neste projeto enquanto os
   agentes estiverem abertos. */

const INSTALLS_KEY = "codebrain.squads.installed";

export interface SquadInstallRecord {
  squadId: string;
  workspace: string;
  paneIds: string[];
  at: number;
}

export function readInstalls(): SquadInstallRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(INSTALLS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry.squadId === "string") : [];
  } catch {
    return [];
  }
}

export function recordInstall(record: SquadInstallRecord): void {
  const next = [...readInstalls().filter((entry) => !(entry.squadId === record.squadId && sameFolder(entry.workspace, record.workspace))), record].slice(-50);
  try {
    localStorage.setItem(INSTALLS_KEY, JSON.stringify(next));
  } catch {
    /* sem storage */
  }
}

export function sameFolder(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const norm = (value: string) => value.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();
  return norm(a) === norm(b);
}

/** Instalado neste projeto e com pelo menos um agente ainda aberto. */
export function isInstalled(squadId: string, workspace: string | null | undefined, livePaneIds: ReadonlySet<string>): boolean {
  if (!workspace) return false;
  return readInstalls().some(
    (entry) => entry.squadId === squadId && sameFolder(entry.workspace, workspace) && entry.paneIds.some((id) => livePaneIds.has(id)),
  );
}
