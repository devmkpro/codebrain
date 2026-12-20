export interface LocalImportItem {
  id: string;
  /** Id do harness de origem no registro de CLIs, ou "agents" para ~/.agents. */
  source: string;
  sourceLabel?: string;
  kind: "skill" | "agent" | "mcp";
  name: string;
  description?: string;
  /** Nome da pasta do projeto, quando o item não é da pasta do usuário. */
  project?: string;
  status: "available" | "existing" | "unsupported" | "conflict";
  detail?: string;
}

export interface LocalImportsBridge {
  /** `folder`: projeto onde procurar também; sem ele, vale o projeto aberto, se houver. */
  scan: (folder?: string | null) => Promise<{ ok: boolean; items: LocalImportItem[] }>;
  apply: (ids: string[], folder?: string | null) => Promise<{ ok: boolean; imported: string[]; skipped: string[] }>;
}
