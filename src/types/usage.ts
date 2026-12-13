/** Contrato C7 (página Uso): tokens e custo gravados pelo token-tracker. Dono: Backend Worker 2. */

export interface UsageAmounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
}

export interface UsageDay extends UsageAmounts {
  /** AAAA-MM-DD no fuso do computador. */
  date: string;
  costStatus?: "available" | "partial" | "unavailable";
}

export interface UsageAgentRow extends UsageAmounts {
  paneId: string;
  /** Nome do agente, ou o CLI quando o agente não tem nome. */
  name: string;
  /** CLI do agente ("claude", "codex"...), quando conhecido. */
  agent?: string;
  workspacePath: string;
  lastSeen: number;
}

export interface UsageWorkspaceRow extends UsageAmounts {
  workspacePath: string;
  agents: number;
}

/** Uma linha da aba "Por provedor": um CLI do Codebrain ou um provedor configurado. */
export interface UsageProviderRow extends UsageAmounts {
  key: string;
  kind: "cli" | "provider" | "unknown";
  name: string;
  /** CLI (o próprio, ou o que hospeda o provedor). */
  cli: string;
  /** null = não se aplica. */
  installed: boolean | null;
  /** "protocol": o CLI informa tokens por resposta; "terminal": só se ele imprimir o resumo na tela. */
  method: "protocol" | "terminal";
  /** Tem cota de conta que o Codebrain sabe ler. */
  quota: boolean;
  /** Custo: informado pelo CLI, estimado pela tabela, incompleto, indisponível, ou sem uso. */
  cost: "reported" | "estimated" | "partial" | "unavailable" | "none";
  agents: number;
  lastSeen: number;
}

export interface UsageReport {
  providers?: UsageProviderRow[];
  totals: UsageAmounts;
  daily: UsageDay[];
  agents: UsageAgentRow[];
  workspaces: UsageWorkspaceRow[];
  /** Primeiro e último registro do período (ms); 0 sem registros. */
  firstSeen: number;
  lastSeen: number;
}

/** Calor do avatar: 0 frio, 1 faísca, 2 brasa, 3 chama, 4 incêndio. */
export type AgentHeatLevel = 0 | 1 | 2 | 3 | 4;

/** Níveis de calor dos últimos 7 dias. Quem não aparece está frio (0). */
export interface AgentHeatReport {
  /** Por id de agente salvo. */
  agents: Record<string, AgentHeatLevel>;
  /** Por pane; o de um agente salvo repete o nível do agente. */
  panes: Record<string, AgentHeatLevel>;
  updatedAt: number;
}

export interface UsageBridge {
  /** Calor do avatar por agente e por pane. */
  heat?: () => Promise<{ ok: boolean; data?: AgentHeatReport; error?: string }>;
  /** `days` null = todo o histórico. */
  report: (args: { days: number | null }) => Promise<{ ok: boolean; data?: UsageReport; error?: string }>;
}
