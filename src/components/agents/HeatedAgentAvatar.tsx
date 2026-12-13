import React from "react";
import { Flame } from "lucide-react";
import { AgentAvatar, type AgentAvatarProps } from "../ui/ob/AgentAvatar";
import type { AvatarHeat } from "../ui/ob/agent-avatar";
import { useAvatarHeat } from "../../stores/agent-heat-store";
import { useT } from "@/i18n";

export interface HeatTarget {
  /** Pane da sessão, quando há uma aberta. */
  paneId?: string | null;
  /** Agente salvo, quando o avatar é de um. */
  agentId?: string | null;
}

export interface HeatedAgentAvatarProps extends Omit<AgentAvatarProps, "heat">, HeatTarget {}

/**
 * Avatar com o calor de uso do agente (coroa de chamas). O nível vem do
 * token-tracker pelo agent-heat-store; sem dados, o avatar fica frio.
 */
export function HeatedAgentAvatar({ paneId = null, agentId = null, ...props }: HeatedAgentAvatarProps): React.ReactElement {
  const heat = useAvatarHeat({ paneId, agentId });
  return <AgentAvatar {...props} heat={heat} />;
}

/**
 * Selo com o nível de uso (Faísca, Brasa, Chama, Incêndio). Frio não mostra
 * selo: a ausência já diz que o agente está parado.
 */
export function AgentHeatTag({ heat, className }: { heat: AvatarHeat; className?: string }): React.ReactElement | null {
  const t = useT();
  if (heat <= 0) return null;
  const level = t(`agents.heat.${heat}`);
  return (
    <span
      className={className ? `agent-heat-tag ${className}` : "agent-heat-tag"}
      data-heat={heat}
      role="img"
      aria-label={t("agents.heat.label", { level })}
      title={`${t("agents.heat.label", { level })}\n${t("agents.heat.hint")}`}
    >
      <Flame aria-hidden className="agent-heat-tag-icon" />
      <span>{level}</span>
    </span>
  );
}

/** Selo do nível de um pane ou agente salvo, assinando o calor. */
export function AgentHeatTagFor({ paneId = null, agentId = null, className }: HeatTarget & { className?: string }): React.ReactElement | null {
  const heat = useAvatarHeat({ paneId, agentId });
  return <AgentHeatTag heat={heat} className={className} />;
}
