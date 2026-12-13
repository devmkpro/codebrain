import path from "node:path";
import type { Agent, AgentCreateInput, AgentResult } from "../../../../src/types/agents";
import type { TeamLayout } from "../../../../src/types/teams";
import { parseAgentPackage, exportAgentPackage } from "../agents/agent-package";
import { TeamLayoutService } from "./team-layout";

const pathsFor = (root: string) => /^(?:[a-z]:[\\/]|\\\\|\/\/[^/])/i.test(root) ? path.win32 : path.posix;

interface PortableTeam {
  kind: "codebrain.team";
  version: 1;
  sections: { id: string; parentId: string | null; name: string }[];
  agents: { id: string; sectionId: string; agent: AgentCreateInput; talksTo: string[] }[];
}
interface AgentsPort {
  list(): Agent[];
  create(input: AgentCreateInput): AgentResult;
  update(id: string, patch: Partial<AgentCreateInput>): AgentResult;
  remove(id: string): AgentResult;
}

/** Team files contain portable definitions, never host grants or machine-local folders. */
export function exportTeam(layout: TeamLayout, agents: Agent[], rootId: string): string {
  const root = layout.sections.find(s => s.id === rootId);
  if (!root) throw new Error("Time não encontrado.");
  const sections = [root];
  for (let i = 0; i < sections.length; i++) sections.push(...layout.sections.filter(s => s.parentId === sections[i].id));
  const sectionIds = new Set(sections.map(s => s.id));
  const included = agents.filter(a => sectionIds.has(layout.agentAssignments[a.id]));
  const ids = new Set(included.map(a => a.id));
  const pkg: PortableTeam = {
    kind: "codebrain.team", version: 1,
    sections: sections.map(s => ({ id: s.id, parentId: s.id === rootId ? null : s.parentId, name: s.name })),
    agents: included.map(a => ({ id: a.id, sectionId: layout.agentAssignments[a.id], agent: JSON.parse(exportAgentPackage(a)).agent, talksTo: (a.talksTo ?? []).filter(id => ids.has(id)) })),
  };
  return JSON.stringify(pkg, null, 2);
}

export function parseTeam(text: string): PortableTeam {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 2_000_000) throw new Error("Pacote inválido ou grande demais.");
  const data = JSON.parse(text) as PortableTeam;
  if (!data || data.kind !== "codebrain.team" || data.version !== 1 || !Array.isArray(data.sections) || !data.sections.length || data.sections.length > 100 || !Array.isArray(data.agents) || data.agents.length > 100) throw new Error("Pacote de time inválido.");
  const sections = new Set<string>();
  for (const s of data.sections) {
    if (!s || typeof s.id !== "string" || !s.id || sections.has(s.id) || typeof s.name !== "string" || !s.name.trim() || s.name.trim().length > 80 || (sections.size === 0 ? s.parentId !== null : !sections.has(s.parentId!))) throw new Error("Árvore de time inválida.");
    sections.add(s.id);
  }
  const ids = new Set<string>();
  for (const a of data.agents) {
    if (!a || typeof a.id !== "string" || !a.id || ids.has(a.id) || !sections.has(a.sectionId) || !Array.isArray(a.talksTo) || a.talksTo.some(id => typeof id !== "string")) throw new Error("Agentes do time inválidos.");
    ids.add(a.id);
    a.agent = parseAgentPackage(JSON.stringify({ kind: "codebrain.agent", version: 1, agent: a.agent }));
  }
  if (data.agents.some(a => a.talksTo.some(id => !ids.has(id)))) throw new Error("Vínculo externo inválido.");
  return data;
}

/** Imports without overwriting. Failed operations are rolled back as far as possible. */
export function importTeam(text: string, teams: TeamLayoutService, agents: AgentsPort, workspacePath: string, copySources?: Agent[]): { rootId: string; agentIds: string[]; externalFolders: string[] } {
  if (typeof workspacePath !== "string" || !(path.win32.isAbsolute(workspacePath) || path.posix.isAbsolute(workspacePath))) throw new Error("Projeto inv?lido.");
  const pkg = parseTeam(text);
  const externalFolders: string[] = [];
  const createdAgents: string[] = [];
  const ownedSections = new Map<string, { name: string; parentId: string | null; collapsed: boolean }>();
  const ownedAgents = new Map<string, Agent>();
  let rootId: string | undefined;
  const sectionMap = new Map<string, string>();
  const agentMap = new Map<string, string>();
  try {
    for (const source of pkg.sections) {
      const before = teams.get();
      const parentId = source.parentId === null ? null : sectionMap.get(source.parentId)!;
      let name = source.name.trim();
      if (source.parentId === null) {
        const names = new Set(before.sections.filter(s => s.parentId === null).map(s => s.name.toLocaleLowerCase()));
        let n = 2; while (names.has(name.toLocaleLowerCase())) { const suffix = ` (${n++})`; name = source.name.trim().slice(0, 80 - suffix.length) + suffix; }
      }
      const after = teams.mutate({ type: "create", name, parentId });
      const previous = new Set(before.sections.map(s => s.id));
      const created = after.sections.find(s => !previous.has(s.id));
      if (!created) throw new Error("Pasta não criada.");
      sectionMap.set(source.id, created.id); ownedSections.set(created.id, { name: created.name, parentId: created.parentId, collapsed: created.collapsed }); rootId ??= created.id;
    }
    for (const source of pkg.agents) {
      const original = copySources?.find(agent => agent.id === source.id);
      const folders = original?.folderAccess.folders.map(folder => {
        const sourceRoot = original.workspacePath;
        if (!sourceRoot) { externalFolders.push(folder.path); return folder; }
        const paths = pathsFor(sourceRoot);
        const relative = paths.relative(sourceRoot, folder.path);
        if (relative === "" || (!relative.startsWith(`..${paths.sep}`) && relative !== ".." && !paths.isAbsolute(relative))) {
          const destinationPaths = pathsFor(workspacePath);
          const target = destinationPaths.resolve(workspacePath, ...relative.split(paths.sep));
          const check = destinationPaths.relative(workspacePath, target);
          if (check === ".." || check.startsWith(".." + destinationPaths.sep) || destinationPaths.isAbsolute(check)) {
            externalFolders.push(folder.path); return folder;
          }
          return { ...folder, path: target };
        }
        externalFolders.push(folder.path); return folder;
      });
      const folderAccess = original ? { ...original.folderAccess, folders: folders! } : undefined;
      const created = agents.create({ ...source.agent, workspacePath, talksTo: [], ...(folderAccess ? { folderAccess } : {}) });
      if (!created.ok || !created.agent) throw new Error(created.error || "Agente não criado.");
      createdAgents.push(created.agent.id); ownedAgents.set(created.agent.id, structuredClone(created.agent)); agentMap.set(source.id, created.agent.id);
    }
    for (const source of pkg.agents) {
      const id = agentMap.get(source.id)!;
      const updated = agents.update(id, { talksTo: source.talksTo.map(target => agentMap.get(target)!) });
      if (!updated.ok || !updated.agent) throw new Error(updated.error || "Vínculo não criado.");
      ownedAgents.set(id, structuredClone(updated.agent));
      teams.mutate({ type: "assign", agentId: id, sectionId: sectionMap.get(source.sectionId)!, beforeAgentId: null });
    }
    return { rootId: rootId!, agentIds: createdAgents, externalFolders: [...new Set(externalFolders)] };
  } catch (error) {
    const failures: string[] = [];
    const currentAgents = new Map(agents.list().map(agent => [agent.id, agent]));
    for (const id of createdAgents) {
      const current = currentAgents.get(id);
      if (!current) continue;
      // Never discard an agent that another flow has changed or started using.
      if (JSON.stringify(current) !== JSON.stringify(ownedAgents.get(id)) || current.paneIds.length) { failures.push(id); continue; }
      try { if (!agents.remove(id).ok) failures.push(id); } catch { failures.push(id); }
    }
    if (rootId) {
      const layout = teams.get();
      const subtree = new Set([rootId]);
      let count = -1;
      while (count !== subtree.size) { count = subtree.size; for (const section of layout.sections) if (section.parentId && subtree.has(section.parentId)) subtree.add(section.id); }
      const altered = [...subtree].some(id => {
        const section = layout.sections.find(item => item.id === id);
        const original = ownedSections.get(id);
        return !section || !original || section.name !== original.name || section.parentId !== original.parentId || section.collapsed !== original.collapsed;
      });
      const foreignAssignment = Object.entries(layout.agentAssignments).some(([id, sectionId]) => subtree.has(sectionId) && (!createdAgents.includes(id) || failures.includes(id)));
      if (altered || foreignAssignment) failures.push(rootId);
      else { try { teams.mutate({ type: "remove", id: rootId }); } catch { failures.push(rootId); } }
    }
    if (failures.length) throw new Error(`Falha na importação; limpeza incompleta: ${failures.join(", ")}`);
    throw error;
  }
}
