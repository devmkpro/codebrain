import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { isCustomAcpId } from "../custom-acp-store";
import {
  AGENT_LIMITS,
  AGENT_TRASH_MS,
  type Agent,
  type AgentAvatarSpec,
  type AgentCreateInput,
  type AgentFolderAccess,
  type AgentModelChoice,
  type AgentPatch,
  type AgentResult,
  type AgentTrashEntry,
} from "../../../../src/types/agents";

/* Agentes persistentes (contrato C2).

   Arquivo: <CODEBRAIN_DATA_DIR ou ~/.codebrain>/agents.json
     { schemaVersion: 1, agents: [...], trash: [{ ...agent, deletedAt }] }
   - gravado por arquivo temporário + rename, com agents.json.bak da versão anterior;
   - migração só aditiva: campos desconhecidos ficam, ausentes recebem padrão,
     uma lista solta vira { schemaVersion: 1, agents };
   - arquivo ilegível vira agents.json.corrupt-<ms>, nunca é apagado. */

export const AGENTS_SCHEMA_VERSION = 1;

type StoredAgent = Omit<Agent, "status" | "paneIds"> & Record<string, unknown>;
type TrashedAgent = StoredAgent & { deletedAt: number; deletedIndex?: number };
interface AgentsFile {
  schemaVersion: number;
  agents: StoredAgent[];
  trash: TrashedAgent[];
  [extra: string]: unknown;
}

export interface AgentsServiceOptions {
  dataDir?: string;
  now?: () => number;
  newId?: () => string;
  onChanged?: (agents: Agent[]) => void;
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export function newAgentId(): string {
  const bytes = randomBytes(12);
  let id = "agt_";
  for (const byte of bytes) id += ID_ALPHABET[byte % ID_ALPHABET.length];
  return id;
}

export function defaultDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CODEBRAIN_DATA_DIR ? path.resolve(env.CODEBRAIN_DATA_DIR) : path.join(os.homedir(), ".codebrain");
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const isAbsolutePath = (value: string) => path.win32.isAbsolute(value) || path.posix.isAbsolute(value);
const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

function cleanPath(value: unknown, field: string): { value: string | null; error?: string } {
  if (value === null || value === undefined || value === "") return { value: null };
  if (typeof value !== "string") return { value: null, error: `O caminho de ${field} é inválido.` };
  if (CONTROL.test(value)) return { value: null, error: `O caminho de ${field} tem caracteres inválidos.` };
  if (!isAbsolutePath(value)) return { value: null, error: `O caminho de ${field} precisa ser completo (absoluto).` };
  return { value: value.replace(/[\\/]+$/, "") || value };
}

function seedFor(id: string): string {
  return `${id}:face:${Math.floor(Math.random() * 1_000_000)}`;
}

function normalizeAvatar(value: unknown, id: string): AgentAvatarSpec {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<AgentAvatarSpec>;
  return {
    style: raw.style === "flat" ? "flat" : "plush",
    seed: typeof raw.seed === "string" && raw.seed.trim() ? raw.seed : seedFor(id),
    color: typeof raw.color === "string" ? raw.color : null,
  };
}

function normalizeFolderAccess(value: unknown): AgentFolderAccess {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<AgentFolderAccess>;
  const mode = raw.mode === "all" || raw.mode === "workspace+folders" ? raw.mode : "workspace";
  const folders = Array.isArray(raw.folders)
    ? raw.folders.filter((f): f is { path: string; write: boolean } => !!f && typeof f.path === "string").map((f) => ({ path: f.path, write: f.write === true }))
    : [];
  return { mode, folders };
}

function normalizeBackups(value: unknown): AgentModelChoice[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === "object" && typeof (item as AgentModelChoice).model === "string")
    .map((item) => ({ providerId: typeof item.providerId === "string" ? item.providerId : null, model: item.model as string }));
}

function validConversation(item: any): boolean {
  return typeof item?.paneId === "string" && AGENT_ID.test(item.paneId) && Number.isFinite(item.createdAt) &&
    (item.workspacePath === null || (typeof item.workspacePath === "string" && isAbsolutePath(item.workspacePath)));
}

/** Preenche o que falta sem tocar nos campos desconhecidos (migração aditiva). */
export function normalizeStoredAgent(raw: Record<string, unknown>, now: number): StoredAgent {
  const id = typeof raw.id === "string" && raw.id ? raw.id : newAgentId();
  const { status: _status, paneIds: _paneIds, ...rest } = raw;
  return {
    ...rest,
    id,
    name: str(raw.name, "Agente").slice(0, AGENT_LIMITS.name) || "Agente",
    title: str(raw.title),
    description: str(raw.description),
    instructions: str(raw.instructions),
    avatar: normalizeAvatar(raw.avatar, id),
    cli: str(raw.cli, "claude") || "claude",
    providerId: typeof raw.providerId === "string" ? raw.providerId : null,
    model: typeof raw.model === "string" ? raw.model : null,
    backupModels: normalizeBackups(raw.backupModels),
    effort: raw.effort === "low" || raw.effort === "medium" || raw.effort === "high" ? raw.effort : null,
    workspacePath: typeof raw.workspacePath === "string" ? raw.workspacePath : null,
    section: typeof raw.section === "string" ? raw.section : null,
    folderAccess: normalizeFolderAccess(raw.folderAccess),
    talksTo: Array.isArray(raw.talksTo) ? [...new Set(raw.talksTo.filter((id): id is string => typeof id === "string" && AGENT_ID.test(id)))].slice(0, 100) : [],
    skills: Array.isArray(raw.skills) ? raw.skills.filter((s): s is string => typeof s === "string") : [],
    // C6.1 (FAZ TUDO 2): hosts do cofre concedidos ao agente.
    accessHostIds: Array.isArray(raw.accessHostIds) ? [...new Set(raw.accessHostIds.filter((s): s is string => typeof s === "string" && ACCESS_HOST_ID.test(s)))].slice(0, 100) : [],
    notificationsMuted: raw.notificationsMuted === true,
    yolo: raw.yolo === true,
    conversations: Array.isArray(raw.conversations) ? raw.conversations.filter(validConversation).map((item) => ({ ...item })) : [],
    removedConversations: Array.isArray(raw.removedConversations)
      ? raw.removedConversations.filter(validConversation).map((item) => ({ ...item, deletedAt: Number.isFinite(item.deletedAt) ? item.deletedAt : now }))
      : [],
    templateId: typeof raw.templateId === "string" ? raw.templateId : null,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now,
  };
}

/** Valida os campos enviados (criação ou patch). Devolve o patch limpo ou o erro em pt-BR. */
export function validateAgentFields(input: AgentPatch, creating: boolean): { patch: AgentPatch; error?: string } {
  const patch: AgentPatch = {};
  const fail = (error: string) => ({ patch, error });
  if (creating || input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) return fail("Dê um nome ao agente.");
    if (name.length > AGENT_LIMITS.name) return fail(`O nome pode ter até ${AGENT_LIMITS.name} caracteres.`);
    if (CONTROL.test(name)) return fail("O nome tem caracteres inválidos.");
    patch.name = name;
  }
  const texts: Array<["title" | "description" | "instructions", string]> = [
    ["title", "O título"],
    ["description", "A descrição"],
    ["instructions", "As instruções"],
  ];
  for (const [key, label] of texts) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return fail(`${label} é inválido.`);
    if (value.length > AGENT_LIMITS[key]) return fail(`${label} pode ter até ${AGENT_LIMITS[key].toLocaleString("pt-BR")} caracteres.`);
    patch[key] = key === "title" ? value.trim() : value;
  }
  if (input.cli !== undefined) {
    if (typeof input.cli !== "string" || (!/^[a-z0-9][a-z0-9._-]{0,40}$/i.test(input.cli) && !isCustomAcpId(input.cli))) return fail("O CLI escolhido é inválido.");
    patch.cli = input.cli;
  }
  if (input.effort !== undefined) {
    if (input.effort !== null && input.effort !== "low" && input.effort !== "medium" && input.effort !== "high") return fail("Esforço inválido.");
    patch.effort = input.effort;
  }
  for (const key of ["providerId", "model", "section", "templateId"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value !== null && (typeof value !== "string" || CONTROL.test(value) || value.length > 200)) return fail("Um dos campos tem valor inválido.");
    patch[key] = value;
  }
  if (input.workspacePath !== undefined) {
    const cleaned = cleanPath(input.workspacePath, "projeto");
    if (cleaned.error) return fail(cleaned.error);
    patch.workspacePath = cleaned.value;
  }
  if (input.avatar !== undefined) {
    if (!input.avatar || typeof input.avatar.seed !== "string" || !input.avatar.seed.trim()) return fail("O avatar é inválido.");
    patch.avatar = { style: input.avatar.style === "flat" ? "flat" : "plush", seed: input.avatar.seed, color: input.avatar.color ?? null };
  }
  if (input.backupModels !== undefined) {
    if (!Array.isArray(input.backupModels)) return fail("Os modelos reserva são inválidos.");
    if (input.backupModels.length > AGENT_LIMITS.backupModels) return fail(`Escolha até ${AGENT_LIMITS.backupModels} modelos reserva.`);
    patch.backupModels = normalizeBackups(input.backupModels);
  }
  if (input.folderAccess !== undefined) {
    const access = input.folderAccess;
    if (!access || !["workspace", "workspace+folders", "all"].includes(access.mode)) return fail("O modo de acesso a pastas é inválido.");
    const folders = Array.isArray(access.folders) ? access.folders : [];
    if (folders.length > AGENT_LIMITS.folders) return fail(`Escolha até ${AGENT_LIMITS.folders} pastas.`);
    const clean: AgentFolderAccess["folders"] = [];
    for (const folder of folders) {
      const cleaned = cleanPath(folder?.path, "pasta");
      if (cleaned.error || !cleaned.value) return fail(cleaned.error ?? "Uma das pastas é inválida.");
      if (!clean.some((item) => item.path.toLowerCase() === cleaned.value!.toLowerCase())) clean.push({ path: cleaned.value, write: folder.write === true });
    }
    patch.folderAccess = { mode: access.mode, folders: clean };
  }
  if (input.notificationsMuted !== undefined) {
    if (typeof input.notificationsMuted !== "boolean") return fail("A prefer?ncia de notifica??es ? inv?lida.");
    patch.notificationsMuted = input.notificationsMuted;
  }
  if (input.talksTo !== undefined) {
    if (!Array.isArray(input.talksTo) || input.talksTo.length > 100 || input.talksTo.some((id) => typeof id !== "string" || !AGENT_ID.test(id))) return fail("A lista de vínculos é inválida.");
    patch.talksTo = [...new Set(input.talksTo)];
  }
  if (input.skills !== undefined) {
    if (!Array.isArray(input.skills) || input.skills.some((s) => typeof s !== "string")) return fail("A lista de skills é inválida.");
    if (input.skills.length > AGENT_LIMITS.skills) return fail("Há skills demais na lista.");
    patch.skills = [...new Set(input.skills)];
  }
  // C6.1 (FAZ TUDO 2): hosts do cofre concedidos ao agente.
  if (input.accessHostIds !== undefined) {
    const ids = input.accessHostIds;
    if (!Array.isArray(ids) || ids.some((value) => typeof value !== "string" || !ACCESS_HOST_ID.test(value))) return fail("A lista de acessos é inválida.");
    if (ids.length > 100) return fail("Há acessos demais na lista.");
    patch.accessHostIds = [...new Set(ids)];
  }
  return { patch };
}

/** Id de host do cofre (uuid ou id curto). */
const AGENT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const ACCESS_HOST_ID = /^[A-Za-z0-9-]{1,80}$/;

export class AgentsService {
  readonly file: string;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly onChanged?: (agents: Agent[]) => void;
  private data: AgentsFile | null = null;
  /** paneId → agentId, só em memória: panes não sobrevivem ao app. */
  private readonly panes = new Map<string, string>();

  constructor(options: AgentsServiceOptions = {}) {
    this.file = path.join(options.dataDir ?? defaultDataDir(), "agents.json");
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? newAgentId;
    this.onChanged = options.onChanged;
  }

  // ── Persistência ──────────────────────────────────────────────────────────

  private load(): AgentsFile {
    if (this.data) return this.data;
    let raw: unknown = undefined;
    if (fs.existsSync(this.file)) {
      const contents = fs.readFileSync(this.file, "utf8");
      try {
        raw = JSON.parse(contents);
      } catch {
        fs.renameSync(this.file, `${this.file}.corrupt-${this.now()}`);
        raw = undefined;
      }
    }
    this.data = this.migrate(raw);
    this.purgeTrash();
    return this.data;
  }

  private migrate(raw: unknown): AgentsFile {
    const now = this.now();
    if (Array.isArray(raw)) raw = { schemaVersion: AGENTS_SCHEMA_VERSION, agents: raw };
    const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const agents = Array.isArray(obj.agents) ? obj.agents.filter((a) => a && typeof a === "object") : [];
    const trash = Array.isArray(obj.trash) ? obj.trash.filter((a) => a && typeof a === "object") : [];
    return {
      ...obj,
      schemaVersion: typeof obj.schemaVersion === "number" ? Math.max(obj.schemaVersion, AGENTS_SCHEMA_VERSION) : AGENTS_SCHEMA_VERSION,
      agents: agents.map((a) => normalizeStoredAgent(a as Record<string, unknown>, now)),
      trash: trash.map((a) => ({
        ...normalizeStoredAgent(a as Record<string, unknown>, now),
        deletedAt: typeof (a as { deletedAt?: unknown }).deletedAt === "number" ? (a as { deletedAt: number }).deletedAt : now,
      })),
    };
  }

  private purgeTrash(): boolean {
    const data = this.data!;
    const cutoff = this.now() - AGENT_TRASH_MS;
    let expired = false;
    for (const agent of data.agents) {
      const alive = (agent.removedConversations ?? []).filter((item) => item.deletedAt > cutoff);
      if (alive.length !== (agent.removedConversations ?? []).length) { agent.removedConversations = alive; expired = true; }
    }
    const kept = data.trash.filter((item) => item.deletedAt > cutoff);
    if (kept.length === data.trash.length) return expired;
    data.trash = kept;
    return true;
  }

  private save(): void {
    const data = this.data!;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${this.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    if (fs.existsSync(this.file)) {
      try { fs.copyFileSync(this.file, `${this.file}.bak`); } catch { /* sem .bak, ainda grava */ }
    }
    fs.renameSync(tmp, this.file);
  }

  private commit(detach: string[] = []): void {
    try {
      this.save();
    } catch (error) {
      this.data = null;
      throw error;
    }
    for (const paneId of detach) this.panes.delete(paneId);
    this.emit();
  }

  emit(): void {
    this.onChanged?.(this.list());
  }

  // ── Leitura ───────────────────────────────────────────────────────────────

  private view(stored: StoredAgent): Agent {
    const paneIds = [...this.panes].filter(([, agentId]) => agentId === stored.id).map(([paneId]) => paneId);
    return { ...(stored as Omit<Agent, "status" | "paneIds">), status: paneIds.length ? "ready" : "offline", paneIds };
  }

  list(): Agent[] {
    return this.load().agents.map((agent) => this.view(agent));
  }

  listTrash(): AgentTrashEntry[] {
    const { agents, trash } = this.load();
    const now = this.now();
    const removed: AgentTrashEntry[] = trash.map(({ id, name, title, avatar, workspacePath, conversations, deletedAt }) => ({
      id, name, title, avatar, workspacePath, conversationCount: conversations?.length ?? 0, expiresAt: deletedAt + AGENT_TRASH_MS,
    }));
    for (const agent of agents) for (const chat of agent.removedConversations ?? []) removed.push({
      id: chat.paneId, name: chat.title ?? "", avatar: agent.avatar, workspacePath: chat.workspacePath,
      conversationOf: { agentId: agent.id, agentName: agent.name }, expiresAt: chat.deletedAt + AGENT_TRASH_MS,
    });
    return removed.filter((item) => item.expiresAt > now).sort((a, b) => b.expiresAt - a.expiresAt);
  }

  get(id: string): Agent | null {
    const found = this.load().agents.find((agent) => agent.id === id);
    return found ? this.view(found) : null;
  }

  // ── Escrita ───────────────────────────────────────────────────────────────

  create(input: AgentCreateInput): AgentResult {
    const { patch, error } = validateAgentFields((input ?? {}) as AgentPatch, true);
    if (error) return { ok: false, error };
    const data = this.load();
    const now = this.now();
    const id = this.newId();
    const stored = normalizeStoredAgent({ ...patch, id, createdAt: now, updatedAt: now }, now);
    if (!patch.folderAccess) stored.folderAccess = { mode: "workspace", folders: [] };
    data.agents.push(stored);
    this.commit();
    return { ok: true, agent: this.view(stored) };
  }

  update(id: string, input: AgentPatch): AgentResult {
    const data = this.load();
    const index = data.agents.findIndex((agent) => agent.id === id);
    if (index < 0) return { ok: false, error: "Este agente não existe mais." };
    const { patch, error } = validateAgentFields((input ?? {}) as AgentPatch, false);
    if (error) return { ok: false, error };
    data.agents[index] = { ...data.agents[index], ...patch, id, updatedAt: this.now() };
    this.commit();
    return { ok: true, agent: this.view(data.agents[index]) };
  }

  /** Modo YOLO: só o usuário liga, por IPC próprio com confirmação; nunca por update. */
  setYolo(id: string, enabled: boolean): AgentResult {
    const data = this.load();
    const index = data.agents.findIndex((agent) => agent.id === id);
    if (index < 0) return { ok: false, error: "Este agente não existe mais." };
    data.agents[index] = { ...data.agents[index], yolo: enabled === true, id, updatedAt: this.now() };
    this.commit();
    return { ok: true, agent: this.view(data.agents[index]) };
  }

  /** O agente salvo dono do pane está em modo YOLO. */
  isYoloPane(paneId: string): boolean {
    const agentId = this.agentForPane(paneId);
    return agentId ? this.get(agentId)?.yolo === true : false;
  }

  duplicate(id: string): AgentResult {
    const data = this.load();
    const source = data.agents.find((agent) => agent.id === id);
    if (!source) return { ok: false, error: "Este agente não existe mais." };
    const now = this.now();
    const copyId = this.newId();
    const suffix = " (cópia)";
    const copy: StoredAgent = {
      ...structuredClone(source),
      id: copyId,
      yolo: false,
      conversations: [],
      removedConversations: [],
      name: `${source.name.slice(0, AGENT_LIMITS.name - suffix.length)}${suffix}`,
      avatar: { ...source.avatar },
      createdAt: now,
      updatedAt: now,
    };
    data.agents.push(copy);
    this.commit();
    return { ok: true, agent: this.view(copy) };
  }

  /** Reversível: vai para a lixeira por 7 dias. O pane vivo continua, como agente rápido. */
  remove(id: string): AgentResult {
    const data = this.load();
    const index = data.agents.findIndex((agent) => agent.id === id);
    if (index < 0) return { ok: false, error: "Este agente não existe mais." };
    const [removed] = data.agents.splice(index, 1);
    const view = this.view(removed);
    data.trash = [...data.trash.filter((item) => item.id !== id), { ...removed, deletedAt: this.now(), deletedIndex: index }];
    this.purgeTrash();
    this.commit(view.paneIds);
    return { ok: true, agent: { ...view, status: "offline", paneIds: [] } };
  }

  restore(id: string): AgentResult {
    const data = this.load();
    this.purgeTrash();
    const index = data.trash.findIndex((item) => item.id === id);
    if (index < 0) return { ok: false, error: "Este agente não pode mais ser restaurado." };
    const { deletedAt: _deletedAt, deletedIndex, ...stored } = data.trash[index];
    if (data.agents.some((agent) => agent.id === stored.id)) return { ok: false, error: "Este agente já está na lista." };
    data.trash.splice(index, 1);
    // Volta ao lugar de antes, para o desfazer não reordenar a lista.
    const at = typeof deletedIndex === "number" ? Math.min(Math.max(0, deletedIndex), data.agents.length) : data.agents.length;
    data.agents.splice(at, 0, { ...stored, updatedAt: this.now() });
    this.commit();
    return { ok: true, agent: this.view(stored) };
  }

  /** Apaga de vez itens que já estão na lixeira (agentes por id, conversas por paneId). */
  purge(ids?: string[]): { ok: boolean } {
    const data = this.load();
    const gone = (id: string) => !ids || ids.includes(id);
    data.trash = data.trash.filter((item) => !gone(item.id));
    for (const agent of data.agents) agent.removedConversations = (agent.removedConversations ?? []).filter((chat) => !gone(chat.paneId));
    this.commit();
    return { ok: true };
  }

  renameConversation(agentId: string, paneId: string, title: string): AgentResult {
    const agent = this.load().agents.find((item) => item.id === agentId);
    const chat = agent?.conversations?.find((item) => item.paneId === paneId);
    if (!agent || !chat) return { ok: false, error: "Esta conversa não existe mais." };
    const clean = title.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, AGENT_LIMITS.conversationTitle);
    if (clean) chat.title = clean;
    else delete chat.title;
    this.commit();
    return { ok: true, agent: this.view(agent) };
  }

  /** Reversível: a conversa vai para a lixeira por 7 dias. */
  removeConversation(agentId: string, paneId: string): AgentResult {
    const agent = this.load().agents.find((item) => item.id === agentId);
    const chat = agent?.conversations?.find((item) => item.paneId === paneId);
    if (!agent || !chat) return { ok: false, error: "Esta conversa não existe mais." };
    agent.conversations = agent.conversations!.filter((item) => item !== chat);
    agent.removedConversations = [{ ...chat, deletedAt: this.now() }, ...(agent.removedConversations ?? [])];
    this.purgeTrash();
    this.commit([paneId]);
    return { ok: true, agent: this.view(agent) };
  }

  restoreConversation(agentId: string, paneId: string): AgentResult {
    const agent = this.load().agents.find((item) => item.id === agentId);
    this.purgeTrash();
    const chat = agent?.removedConversations?.find((item) => item.paneId === paneId);
    if (!agent || !chat) return { ok: false, error: "Esta conversa não pode mais ser restaurada." };
    const { deletedAt: _deletedAt, ...restored } = chat;
    agent.removedConversations = agent.removedConversations!.filter((item) => item !== chat);
    // A lista é da mais nova para a mais antiga: volta ao lugar de antes.
    agent.conversations = [...(agent.conversations ?? []), restored].sort((a, b) => b.createdAt - a.createdAt);
    this.commit();
    return { ok: true, agent: this.view(agent) };
  }

  attachPane(agentId: string, paneId: string, workspacePath?: string): { ok: boolean; error?: string } {
    if (typeof paneId !== "string" || !AGENT_ID.test(paneId)) return { ok: false, error: "Sessão inválida." };
    const { agents, trash } = this.load();
    const agent = agents.find((item) => item.id === agentId);
    if (!agent) return { ok: false, error: "Este agente não existe mais." };
    // Uma abertura que terminou depois de a conversa ser apagada não a traz de volta.
    if (agent.removedConversations?.some((chat) => chat.paneId === paneId)) return { ok: false, error: "Esta conversa foi apagada." };
    const assigned = [...agents, ...trash].find((item) => item.conversations?.some((chat) => chat.paneId === paneId));
    if (assigned && assigned.id !== agentId) return { ok: false, error: "Esta conversa já pertence a outro agente." };
    if (!assigned) {
      const previous = agent.conversations;
      agent.conversations = [{ paneId, workspacePath: workspacePath ?? agent.workspacePath, createdAt: this.now() }, ...(previous ?? [])];
      try { this.save(); } catch (error) { agent.conversations = previous; throw error; }
    }
    this.panes.set(paneId, agentId);
    this.emit();
    return { ok: true };
  }

  detachPane(paneId: string): { ok: boolean } {
    const had = this.panes.delete(paneId);
    if (had) this.emit();
    return { ok: true };
  }

  agentForPane(paneId: string): string | null {
    return this.panes.get(paneId) ?? null;
  }
}
