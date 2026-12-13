export interface TeamSection { id: string; name: string; parentId: string | null; collapsed: boolean }
export interface TeamLayout { revision: number; sections: TeamSection[]; agentAssignments: Record<string, string>; agentOrder: string[] }
export type TeamAction =
  | { type: "create"; name: string; parentId: string | null }
  | { type: "create-with-agents"; name: string; agentIds: string[]; parentId?: string | null }
  | { type: "rename"; id: string; name: string }
  | { type: "move"; id: string; parentId: string | null; beforeId: string | null }
  | { type: "remove"; id: string }
  | { type: "collapse"; id: string; collapsed: boolean }
  | { type: "assign"; agentId: string; sectionId: string | null; beforeAgentId: string | null };
export interface TeamResult { ok: boolean; layout?: TeamLayout; error?: string }
export interface TeamsBridge {
  get(): Promise<TeamLayout>;
  export(args: { sectionId: string }): Promise<{ ok: boolean; text?: string; error?: string }>;
  import(args: { text: string; workspacePath: string }): Promise<{ ok: boolean; rootId?: string; agentIds?: string[]; externalFolders?: string[]; layout?: TeamLayout; error?: string }>;
  copy(args: { sectionId: string; workspacePath: string; agentIds?: string[] }): Promise<{ ok: boolean; rootId?: string; agentIds?: string[]; externalFolders?: string[]; layout?: TeamLayout; error?: string }>;
  mutate(action: TeamAction): Promise<TeamResult>;
  onChanged(callback: (layout: TeamLayout) => void): () => void;
}
