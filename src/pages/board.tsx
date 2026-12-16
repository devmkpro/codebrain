import React from "react";
import { HeatedAgentAvatar } from "../components/agents/HeatedAgentAvatar";
import type { AvatarActivity } from "../components/ui/ob/AvatarActivity";
import type { AvatarMood } from "../components/ui/ob/agent-avatar";
import { useAgentsStore } from "../stores/agents-store";
import { usePanesStore } from "../stores/panes-store";
import type { Agent } from "../types/agents";
import "./board.css";

export interface AgentFaceData {
  id: string;
  name: string;
  seed: string;
  color: Agent["avatar"]["color"] | null;
  /** Há uma conversa aberta para abrir. */
  live: boolean;
  agentId?: string;
}

/** Nome e boneco do agente a partir do id do pane, do agente salvo ou do nome gravado. Id sem dono não é nome. */
export function useAgentLookup(): (id?: string | null) => AgentFaceData | null {
  const panes = usePanesStore((state: any) => state.panes) as { id: string; label?: string; agent?: string; avatarSeed?: string; agentId?: string }[];
  const agents = useAgentsStore((state) => state.agents);
  return React.useCallback((id) => {
    if (!id) return null;
    const pane = panes.find((item) => item.id === id);
    const saved = agents.find((agent) => agent.id === id || agent.id === pane?.agentId || agent.paneIds?.includes(id) || agent.conversations?.some((topic) => topic.paneId === id) || agent.name === id);
    if (saved) return { id, name: saved.name, seed: saved.avatar.seed, color: saved.avatar.color, live: Boolean(pane), agentId: saved.id };
    if (pane) return { id, name: pane.label || pane.agent || id, seed: pane.avatarSeed ?? id, color: null, live: true };
    return /\s/.test(id) || id.length < 16 ? { id, name: id, seed: id, color: null, live: false } : null;
  }, [panes, agents]);
}

export function AgentFace({ agent, size, activity, mood }: { agent: AgentFaceData; size: number; activity?: AvatarActivity; mood?: AvatarMood }) {
  return <HeatedAgentAvatar paneId={agent.id} agentId={agent.agentId} seed={agent.seed} color={agent.color ?? undefined} size={size} motion="idle" activity={activity} mood={mood} />;
}

/** Quadro de colunas: ocupa toda a largura e rola cada coluna junto com a página. */
export function Board({ children }: { children: React.ReactNode }) {
  return <div className="cb-board-area"><div className="cb-board">{children}</div></div>;
}

export function BoardColumn({ id, title, count, tone, empty, closed, footer, children }: {
  id: string;
  title: string;
  count: string;
  tone: "info" | "muted" | "danger" | "success" | "warning" | "accent";
  empty: string;
  closed?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode[];
}) {
  return (
    <section className="cb-board-column" data-tone={tone} data-closed={closed ? "" : undefined} aria-labelledby={id}>
      <h2 id={id}><i aria-hidden />{title} <span>{count}</span></h2>
      {children.length > 0 ? <ul>{children}</ul> : <p className="cb-board-empty">{empty}</p>}
      {footer}
    </section>
  );
}
