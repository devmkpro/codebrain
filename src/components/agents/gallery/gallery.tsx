import React from "react";
import { createRoot } from "react-dom/client";
import "../../../index.css";
import { useAgentsStore } from "../../../stores/agents-store";
import { useNavStore } from "../../../stores/nav-store";
import type { Agent } from "../../../types/agents";
import { AgentDeleteUndoToast, AgentSettingsPanel, FirstAgentSetup, useAgentsUi, type AgentSettingsPage } from "../index";

/* Vitrine do C2 para capturas do UI Tester e do revisor. Sem texto próprio:
   só os componentes reais, sobre a ponte real do app dev isolado. */

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "new";
const page = (params.get("page") || null) as AgentSettingsPage;
const project = params.get("project");
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
if (project) (useNavStore.getState() as any).openWorkspace?.(project);

async function sampleAgent(): Promise<Agent | null> {
  await useAgentsStore.getState().load();
  const existing = useAgentsStore.getState().agents.find((agent) => agent.templateId === "backend");
  if (existing) return existing;
  const result = await useAgentsStore.getState().create({
    name: "Backend",
    title: "APIs, dados e serviços",
    description: "Implementa APIs, regras de negócio, banco de dados e integrações, com testes.",
    instructions: "Você implementa o backend deste projeto.\n\n- Siga as convenções do código existente.",
    cli: "codex",
    workspacePath: project,
    templateId: "backend",
    avatar: { style: "plush", seed: "cb-template:backend", color: "blue" },
    folderAccess: { mode: "workspace+folders", folders: project ? [{ path: project, write: false }] : [] },
  });
  return result.agent ?? null;
}

function Gallery() {
  const [agent, setAgent] = React.useState<Agent | null>(null);
  React.useEffect(() => {
    if (view === "new") return;
    void sampleAgent().then((found) => {
      setAgent(found);
      if (found) useAgentsUi.getState().openSettings(found.id, page);
    });
  }, []);
  if (view === "new") return <FirstAgentSetup mode="additional" onCancel={() => {}} onCreated={() => {}} />;
  return (
    <div className="cb-agents-gallery" style={{ display: "flex", justifyContent: "flex-end", height: "100vh", background: "var(--background)" }}>
      {agent && <AgentSettingsPanel agentId={agent.id} onClose={() => {}} />}
      <AgentDeleteUndoToast />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
