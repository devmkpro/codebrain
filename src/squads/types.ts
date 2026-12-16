import type { AvatarColorId, AvatarExpressionId, AvatarSilhouetteId } from "../components/ui/ob/agent-avatar";

/* Squads prontos do Codebrain v2.

   Um squad é um grupo de agentes que já nasce configurado: nome, papel,
   avatar, instruções, skills, acesso a pastas, CLI/modelo preferido e com
   quem cada um conversa. As definições ficam em `catalog.ts`; os textos
   (nomes, descrições e instruções) ficam nos catálogos de tradução em
   `locales/`, como pede o I18N.md. */

/** Papel que o Codebrain entende ao abrir o agente (prompt de sistema). */
export type SquadRuntimeRole = "orchestrator" | "worker" | "ui-tester";

/**
 * Perfil de modelo. O squad diz a intenção; o resolvedor escolhe entre os
 * CLIs e modelos que o usuário tem de fato.
 *   plan   — raciocínio longo: planeja, investiga, coordena (Opus e afins)
 *   build  — escreve código e executa (Codex, Sonnet e afins)
 *   review — lê com atenção e tenta quebrar (Claude, depois o que houver)
 */
export type SquadModelTier = "plan" | "build" | "review";

/** Mesmo vocabulário do AgentFolders do OpenBot (contrato C2). */
export type SquadFolderMode = "workspace" | "workspace+folders" | "all";

export interface SquadFolderGrant {
  path: string;
  access: "read" | "write";
}

export interface SquadFolderAccess {
  mode: SquadFolderMode;
  extra?: SquadFolderGrant[];
}

export interface SquadAvatarFace {
  silhouette: AvatarSilhouetteId;
  expression: AvatarExpressionId;
  /** Uma das cores automáticas: é a cor que o avatar terá em todo o app. */
  color: AvatarColorId;
}

export interface SquadAgentDefinition {
  /** Único dentro do squad. As chaves de texto derivam dele. */
  id: string;
  runtimeRole: SquadRuntimeRole;
  tier: SquadModelTier;
  /** O agente que coordena o squad e recebe o primeiro pedido. */
  lead?: boolean;
  avatar: SquadAvatarFace;
  /** Skills cb-* liberadas para este agente. */
  skills: string[];
  folders: SquadFolderAccess;
  /** Com quem este agente conversa diretamente (ids do mesmo squad). */
  talksTo: string[];
}

export type SquadCategory = "build" | "fix" | "review" | "research" | "release" | "design";

export interface SquadDefinition {
  id: string;
  category: SquadCategory;
  agents: SquadAgentDefinition[];
}

/** Agente já com textos no idioma ativo, pronto para a tela e para instalar. */
export interface SquadAgentView extends SquadAgentDefinition {
  name: string;
  title: string;
  description: string;
  instructions: string;
  avatarSeed: string;
  /** Cor escolhida à mão; sem ela, a da semente. */
  avatarColor?: AvatarColorId | null;
  preferredModel?: { providerId: string; model: string };
}

export interface SquadView {
  id: string;
  category: SquadCategory;
  name: string;
  tagline: string;
  description: string;
  agents: SquadAgentView[];
  /** true para squads montados pelo usuário no assistente. */
  custom?: boolean;
  /** true enquanto o squad está sendo criado do zero, sem registro salvo. */
  draft?: boolean;
}
