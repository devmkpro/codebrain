/* Páginas Memória, Tarefas, Rotinas, Skills e Findings,
   (dono: FAZ TUDO 2). O shell monta <PageRoutes route={…} /> nas rotas de
   PAGE_ROUTES e <PagesHost /> uma vez. */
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

export function PagesHost() {
  return <AccessApprovalHost />;
}
