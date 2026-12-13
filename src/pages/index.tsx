/* Páginas Memória, Tarefas, Rotinas, Skills e Findings,
   (dono: FAZ TUDO 2). O shell monta <PageRoutes route={…} /> nas rotas de
   PAGE_ROUTES e <PagesHost /> uma vez. */
import React from "react";
import { useCronStore } from "../stores/cron-store";
import { useMemoryStore } from "../stores/memory-store";
import { useTasksStore } from "../stores/tasks-store";
import { AccessPage } from "./access/AccessPage";
import { AccessApprovalHost } from "./access/AccessApprovalHost";
import { AccessAudit, AgentAccessPage, type AgentAccessPageProps } from "./access/AgentAccessPage";
import { FindingsPage } from "./findings/FindingsPage";
import { MemoryPage } from "./memory/MemoryPage";
import { openPage } from "./parts";
import { RoutinesPage } from "./routines/RoutinesPage";
import { SkillsPage } from "./skills/SkillsPage";
import { TasksPage } from "./tasks/TasksPage";

export { AccessAudit, AccessPage, AgentAccessPage, type AgentAccessPageProps, FindingsPage, MemoryPage, RoutinesPage, SkillsPage, TasksPage, openPage };

export const PAGE_ROUTES = ["/memoria", "/tarefas", "/rotinas", "/skills", "/findings", "/acessos"] as const;

export function PageRoutes({ route }: { route: string }) {
  if (route === "/memoria") return <MemoryPage />;
  if (route === "/tarefas") return <TasksPage />;
  if (route === "/rotinas") return <RoutinesPage />;
  if (route === "/skills") return <SkillsPage />;
  if (route === "/findings") return <FindingsPage />;
  if (route === "/acessos") return <AccessPage />;
  return null;
}

/* Ponte com os painéis antigos: quem ainda liga `visible` no tasks-store,
   cron-store ou memory-store (Ctrl+K, atalhos, Missões) cai na página nova.
   Os stores, o IPC e as ferramentas MCP não mudam. */
function useLegacyPanelRedirect(): void {
  const tasks = useTasksStore((state: any) => Boolean(state.visible));
  const cron = useCronStore((state) => state.visible);
  const memory = useMemoryStore((state) => state.visible);
  React.useEffect(() => {
    if (tasks) {
      useTasksStore.setState({ visible: false } as any);
      openPage("/tarefas");
    }
    if (cron) {
      useCronStore.setState({ visible: false });
      openPage("/rotinas");
    }
    if (memory) {
      useMemoryStore.setState({ visible: false });
      openPage("/memoria");
    }
  }, [tasks, cron, memory]);
}

export function PagesHost() {
  useLegacyPanelRedirect();
  return (
    <>
      <AccessApprovalHost />
    </>
  );
}
