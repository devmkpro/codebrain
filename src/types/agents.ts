/**
 * Agentes persistentes (contrato C2 em contracts.md).
 *
 * Um agente é um registro salvo (nome, avatar, instruções, CLI e modelo,
 * projeto, acesso a pastas, skills). Um pane é uma sessão viva dele. O
 * processo main importa estes tipos também: mude só aqui.
 */

import type { FolderAccessPolicy } from "./folder-access";
import type { NativeResumePane } from "./native-session";

/** Cores do avatar. Mesma lista de AvatarColorId em src/components/ui/ob/agent-avatar.ts
 *  (repetida aqui porque o processo main não compila o renderer). */
export type AvatarColorId = "brand" | "magenta" | "cyan" | "green" | "yellow" | "blue" | "red" | "violet" | "sand" | "grey";

export type AgentFolderMode = "workspace" | "workspace+folders" | "all";
export interface AgentFolder {
  /** Caminho absoluto. */
  path: string;
  write: boolean;
}
export interface AgentFolderAccess {
  mode: AgentFolderMode;
  /** Só vale em "workspace+folders". */
  folders: AgentFolder[];
}
export interface AgentAvatarSpec {
  style: "plush" | "flat";
  seed: string;
  /** null = cor automática pela semente. */
  color: AvatarColorId | null;
}
export interface AgentModelChoice {
  providerId: string | null;
  model: string;
}
export type AgentStatus = "offline" | "starting" | "ready" | "working" | "waiting";

export interface AgentConversation {
  paneId: string;
  workspacePath: string | null;
  createdAt: number;
  /** Nome da conversa: o que a pessoa deu ou o começo do primeiro pedido. */
  title?: string;
}

/** Conversa apagada: fica na lixeira por 7 dias. */
export interface RemovedConversation extends AgentConversation {
  deletedAt: number;
}

export interface Agent {
  /** "agt_" + 12 caracteres. */
  id: string;
  name: string;
  title: string;
  description: string;
  /** AGENTS.md próprio do agente, em Markdown. */
  instructions: string;
  avatar: AgentAvatarSpec;
  /** Host do CLI: "claude", "codex", "gemini", "openclaude"... */
  cli: string;
  providerId: string | null;
  model: string | null;
  backupModels: AgentModelChoice[];
  effort?: "low" | "medium" | "high" | null;
  /** Projeto do agente; cwd do pane. */
  workspacePath: string | null;
  /** Seção da sidebar; null = seção do projeto. */
  section: string | null;
  folderAccess: AgentFolderAccess;
  /** IDs dos agentes com quem este agente se comunica. */
  talksTo: string[];
  /** Skills liberadas; [] = todas. */
  skills: string[];
  /** C6.1: hosts do cofre que este agente usa sem pedir; [] = nenhum. Opcional para dados antigos. */
  accessHostIds?: string[];
  /** Suprime notifica??es atribu?das ?s sess?es deste agente. */
  notificationsMuted?: boolean;
  /** Modo YOLO: o Codebrain aprova sozinho os pedidos de permissão deste agente. */
  yolo?: boolean;
  templateId: string | null;
  createdAt: number;
  updatedAt: number;
  /** Calculado, não salvo. */
  status: AgentStatus;
  /** Panes vivos ligados a ele, calculado. */
  paneIds: string[];
  conversations?: AgentConversation[];
  removedConversations?: RemovedConversation[];
}

type Computed = "id" | "createdAt" | "updatedAt" | "status" | "paneIds" | "conversations" | "removedConversations";
export type AgentCreateInput = Partial<Omit<Agent, Computed>> & { name: string };
export type AgentPatch = Partial<Omit<Agent, Computed>>;
export interface AgentResult {
  ok: boolean;
  agent?: Agent;
  /** Em pt-BR, pronto para a UI. */
  error?: string;
}
export interface AgentTrashEntry {
  id: string;
  name: string;
  workspacePath: string | null;
  expiresAt: number;
  title?: string;
  avatar?: AgentAvatarSpec;
  /** Quantas conversas voltam junto com o agente. */
  conversationCount?: number;
  /** Só em conversa apagada: de qual agente ela é. `id` é o paneId. */
  conversationOf?: { agentId: string; agentName: string };
}

export type AgentTrashResult = { ok: true; items: AgentTrashEntry[] } | { ok: false };

export interface AgentSkillInfo {
  id: string;
  name: string;
  description: string;
  source: "codebrain" | "claude" | "agents" | "codex";
}

export interface AgentsBridge {
  list: () => Promise<Agent[]>;
  listTrash: () => Promise<AgentTrashResult>;
  get: (args: { id: string }) => Promise<Agent | null>;
  create: (input: AgentCreateInput) => Promise<AgentResult>;
  update: (args: { id: string; patch: AgentPatch }) => Promise<AgentResult>;
  setYolo: (args: { id: string; enabled: boolean }) => Promise<AgentResult>;
  duplicate: (args: { id: string }) => Promise<AgentResult>;
  remove: (args: { id: string }) => Promise<AgentResult>;
  restore: (args: { id: string }) => Promise<AgentResult>;
  /** Apaga de vez o que já está na lixeira. Sem ids, esvazia tudo. */
  purge: (args: { ids?: string[] }) => Promise<{ ok: boolean; error?: string }>;
  renameConversation: (args: { agentId: string; paneId: string; title: string }) => Promise<AgentResult>;
  removeConversation: (args: { agentId: string; paneId: string }) => Promise<AgentResult>;
  restoreConversation: (args: { agentId: string; paneId: string }) => Promise<AgentResult>;
  /** Outro agente escreveu para um agente parado: a janela abre e responde com `woken`. */
  onWake?: (callback: (request: { requestId: string; agentId: string; paneId?: string }) => void) => () => void;
  woken?: (args: { requestId: string; ok: boolean; paneId?: string; error?: string }) => void;
  attachPane: (args: { agentId: string; paneId: string }) => Promise<{ ok: boolean; error?: string }>;
  conversationSession?: (args: { agentId: string; paneId: string }) => Promise<NativeResumePane | null>;
  detachPane: (args: { paneId: string }) => Promise<{ ok: boolean }>;
  skills: () => Promise<AgentSkillInfo[]>;
  pickFolder: (args?: { title?: string }) => Promise<string | null>;
  onChanged: (callback: (agents: Agent[]) => void) => () => void;
}

export const AGENT_LIMITS = {
  name: 60,
  conversationTitle: 80,
  title: 80,
  description: 2_000,
  instructions: 20_000,
  backupModels: 5,
  folders: 32,
  skills: 500,
} as const;

/** Lixeira: exclusões ficam recuperáveis por 7 dias. */
export const AGENT_TRASH_MS = 7 * 24 * 60 * 60 * 1000;

/** C2 → C5: o formato do agente para o `folderAccess` do pty:spawn. */
export function toFolderAccessPolicy(access: AgentFolderAccess): FolderAccessPolicy {
  if (access.mode === "all") return { mode: "full", folders: [] };
  if (access.mode === "workspace") return { mode: "workspace", folders: [] };
  return {
    mode: "workspace-plus",
    folders: access.folders.map((folder) => ({ path: folder.path, access: folder.write ? "write" : "read" })),
  };
}
