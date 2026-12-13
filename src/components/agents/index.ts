/* Agentes persistentes (contrato C2.1). Veja contracts.md. */
export { useAgents, useAgentsUi, liveAgentStatus, type AgentSettingsPage, type UseAgentsResult } from "./use-agents";
export { NewAgentDialog } from "./NewAgentDialog";
export { FirstAgentSetup, createAgentDraft, type FirstAgentSetupProps } from "./FirstAgentSetup";
export { AgentSettingsPanel, type AgentSettingsPanelProps } from "./AgentSettingsPanel";
export { AgentDeleteUndoToast, UNDO_TOAST_MS } from "./AgentDeleteUndoToast";
export { openAgent, saveQuickAgent, buildAgentSpawnConfig, cliFolderSupport, defaultCliChoice, agentSessionContext } from "./agent-launch";
export { AGENT_TEMPLATES, templateKey, type AgentTemplate } from "./agent-templates";
