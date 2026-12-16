/* Páginas Memória, Tarefas, Rotinas, Skills, Findings, Acessos e Progresso.
   O shell monta <PageRoutes route={…} /> nas rotas de PAGE_ROUTES e
   <PagesHost /> uma vez. Cada página só entra na memória quando é aberta:
   não reexporte uma página daqui, isso a carregaria junto com o app. */
import React from "react";
import { AccessApprovalHost } from "./access/AccessApprovalHost";
import { openPage } from "./parts";

export { openPage };

const PAGES: Record<string, React.ComponentType> = {
  "/memoria": React.lazy(() => import("./memory/MemoryPage").then((page) => ({ default: page.MemoryPage }))),
  "/tarefas": React.lazy(() => import("./tasks/TasksPage").then((page) => ({ default: page.TasksPage }))),
  "/rotinas": React.lazy(() => import("./routines/RoutinesPage").then((page) => ({ default: page.RoutinesPage }))),
  "/skills": React.lazy(() => import("./skills/SkillsPage").then((page) => ({ default: page.SkillsPage }))),
  "/findings": React.lazy(() => import("./findings/FindingsPage").then((page) => ({ default: page.FindingsPage }))),
  "/acessos": React.lazy(() => import("./access/AccessPage").then((page) => ({ default: () => <page.AccessPage /> }))),
  "/progresso": React.lazy(() => import("./progress/ProgressPage").then((page) => ({ default: page.ProgressPage }))),
};

export const PAGE_ROUTES = ["/memoria", "/tarefas", "/rotinas", "/skills", "/findings", "/acessos", "/progresso"] as const;

export function PageRoutes({ route }: { route: string }) {
  const Page = PAGES[route];
  return Page ? <React.Suspense fallback={null}><Page /></React.Suspense> : null;
}

export function PagesHost() {
  return <AccessApprovalHost />;
}
