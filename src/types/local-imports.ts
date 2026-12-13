export interface LocalImportItem {
  id: string;
  source: "claude" | "codex";
  kind: "skill" | "agent" | "mcp";
  name: string;
  status: "available" | "existing" | "unsupported" | "conflict";
  detail?: string;
}

export interface LocalImportsBridge {
  scan: () => Promise<{ ok: boolean; items: LocalImportItem[] }>;
  apply: (ids: string[]) => Promise<{ ok: boolean; imported: string[]; skipped: string[] }>;
}
