import type { SquadAgentDefinition, SquadDefinition } from "./types";

/* Os seis squads prontos (VISION.md › Squads pré-feitos).

   Textos não ficam aqui: `squads.catalog.<squad>.*` e
   `squads.catalog.<squad>.agents.<agente>.*` nos catálogos de `locales/`.
   O teste `catalog.test.ts` falha se faltar algum.

   Ligações: o líder fala com todos e todos falam com o líder; quem precisa
   devolver trabalho a outro (QA → Frontend, Verificador → Implementador)
   também tem a ligação direta. Cada agente recebe a lista do squad, com o
   pane de cada colega, no prompt de sistema ao ser criado. */

const WORKSPACE = { mode: "workspace" } as const;

function agent(definition: SquadAgentDefinition): SquadAgentDefinition {
  return definition;
}

export const FULLSTACK_SQUAD: SquadDefinition = {
  id: "fullstack",
  category: "build",
  agents: [
    agent({
      id: "orchestrator",
      runtimeRole: "orchestrator",
      tier: "plan",
      lead: true,
      avatar: { silhouette: "hexagone", expression: "fier", color: "brand" },
      skills: ["cb-pilot", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["backend", "frontend", "ui-qa", "reviewer"],
    }),
    agent({
      id: "backend",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "carre", expression: "attentif", color: "cyan" },
      skills: ["cb-worker", "cb-root-cause", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["orchestrator", "frontend", "reviewer"],
    }),
    agent({
      id: "frontend",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "nuage", expression: "heureux", color: "magenta" },
      skills: ["cb-worker", "cb-showcase", "cb-evidence"],
      folders: WORKSPACE,
      talksTo: ["orchestrator", "backend", "ui-qa"],
    }),
    agent({
      id: "ui-qa",
      runtimeRole: "ui-tester",
      tier: "build",
      avatar: { silhouette: "galet", expression: "curieux", color: "green" },
      skills: ["cb-reviewer", "cb-showcase", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["orchestrator", "frontend"],
    }),
    agent({
      id: "reviewer",
      runtimeRole: "worker",
      tier: "review",
      avatar: { silhouette: "losange", expression: "mefiant", color: "yellow" },
      skills: ["cb-reviewer", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["orchestrator", "backend"],
    }),
  ],
};

export const BUGFIX_SQUAD: SquadDefinition = {
  id: "bugfix",
  category: "fix",
  agents: [
    agent({
      id: "investigator",
      runtimeRole: "worker",
      tier: "plan",
      lead: true,
      avatar: { silhouette: "cercle", expression: "curieux", color: "blue" },
      skills: ["cb-root-cause", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["implementer", "verifier"],
    }),
    agent({
      id: "implementer",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "squircle", expression: "attentif", color: "cyan" },
      skills: ["cb-worker", "cb-evidence"],
      folders: WORKSPACE,
      talksTo: ["investigator", "verifier"],
    }),
    agent({
      id: "verifier",
      runtimeRole: "worker",
      tier: "review",
      avatar: { silhouette: "pentagone", expression: "mefiant", color: "green" },
      skills: ["cb-reviewer", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["investigator", "implementer"],
    }),
  ],
};

export const REVIEW_SQUAD: SquadDefinition = {
  id: "review",
  category: "review",
  agents: [
    agent({
      id: "reviewer",
      runtimeRole: "worker",
      tier: "review",
      lead: true,
      avatar: { silhouette: "losange", expression: "attentif", color: "yellow" },
      skills: ["cb-reviewer", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["security", "verifier"],
    }),
    agent({
      id: "security",
      runtimeRole: "worker",
      tier: "plan",
      avatar: { silhouette: "triangle", expression: "mefiant", color: "red" },
      skills: ["cb-reviewer", "cb-root-cause", "cb-findings", "cb-evidence"],
      folders: WORKSPACE,
      talksTo: ["reviewer", "verifier"],
    }),
    agent({
      id: "verifier",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "pentagone", expression: "neutre", color: "green" },
      skills: ["cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["reviewer", "security"],
    }),
  ],
};

export const RESEARCH_SQUAD: SquadDefinition = {
  id: "research",
  category: "research",
  agents: [
    agent({
      id: "researcher",
      runtimeRole: "worker",
      tier: "plan",
      lead: true,
      avatar: { silhouette: "capsule", expression: "curieux", color: "blue" },
      skills: ["cb-evidence", "cb-root-cause"],
      folders: WORKSPACE,
      talksTo: ["writer", "reviewer"],
    }),
    agent({
      id: "writer",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "nuage", expression: "heureux", color: "magenta" },
      skills: ["cb-copywriting", "cb-worker"],
      folders: WORKSPACE,
      talksTo: ["researcher", "reviewer"],
    }),
    agent({
      id: "reviewer",
      runtimeRole: "worker",
      tier: "review",
      avatar: { silhouette: "losange", expression: "attentif", color: "yellow" },
      skills: ["cb-reviewer", "cb-copywriting", "cb-evidence"],
      folders: WORKSPACE,
      talksTo: ["researcher", "writer"],
    }),
  ],
};

export const RELEASE_SQUAD: SquadDefinition = {
  id: "release",
  category: "release",
  agents: [
    agent({
      id: "release-manager",
      runtimeRole: "worker",
      tier: "plan",
      lead: true,
      avatar: { silhouette: "hexagone", expression: "fier", color: "violet" },
      skills: ["cb-safe-deploy", "cb-ssh-operations", "cb-evidence", "cb-pilot"],
      folders: WORKSPACE,
      talksTo: ["prod-verifier"],
    }),
    agent({
      id: "prod-verifier",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "carre", expression: "attentif", color: "green" },
      skills: ["cb-safe-deploy", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["release-manager"],
    }),
  ],
};

export const DESIGN_SQUAD: SquadDefinition = {
  id: "design",
  category: "design",
  agents: [
    agent({
      id: "designer",
      runtimeRole: "worker",
      tier: "plan",
      lead: true,
      avatar: { silhouette: "nuage", expression: "excite", color: "magenta" },
      skills: ["cb-design-dna", "cb-showcase", "cb-image-assets"],
      folders: WORKSPACE,
      talksTo: ["frontend", "visual-qa"],
    }),
    agent({
      id: "frontend",
      runtimeRole: "worker",
      tier: "build",
      avatar: { silhouette: "squircle", expression: "heureux", color: "cyan" },
      skills: ["cb-worker", "cb-showcase", "cb-evidence"],
      folders: WORKSPACE,
      talksTo: ["designer", "visual-qa"],
    }),
    agent({
      id: "visual-qa",
      runtimeRole: "ui-tester",
      tier: "review",
      avatar: { silhouette: "galet", expression: "mefiant", color: "green" },
      skills: ["cb-reviewer", "cb-showcase", "cb-evidence", "cb-findings"],
      folders: WORKSPACE,
      talksTo: ["designer", "frontend"],
    }),
  ],
};

/** Na ordem em que aparecem na galeria. */
export const SQUAD_CATALOG: readonly SquadDefinition[] = [
  FULLSTACK_SQUAD,
  BUGFIX_SQUAD,
  REVIEW_SQUAD,
  RESEARCH_SQUAD,
  RELEASE_SQUAD,
  DESIGN_SQUAD,
];

export function findSquadDefinition(id: string): SquadDefinition | undefined {
  return SQUAD_CATALOG.find((squad) => squad.id === id);
}

/** As skills cb-* que os squads usam; o teste confere que todas existem em resources/role-skills. */
export function catalogSkills(): string[] {
  return [...new Set(SQUAD_CATALOG.flatMap((squad) => squad.agents.flatMap((agent) => agent.skills)))].sort();
}
