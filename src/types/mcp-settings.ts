export interface McpDefinition {
  name: string;
  transport: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  envVars?: string[];
  url?: string;
  bearerTokenEnvVar?: string;
  envHttpHeaders?: Record<string, string>;
}

export interface McpEntry {
  oauth?: "available" | "connected";
  name: string;
  source: "manual" | "codex" | "claude" | "legacy";
  disabled: boolean;
  definition?: McpDefinition;
  missing: string[];
  revision: string;
}

export type McpRequest =
  | { action: "cancelLogin" }
  | { action: "preview"; definition: McpDefinition }
  | { action: "list" }
  | { action: "parse"; text: string }
  | { action: "save"; definition: McpDefinition; revision?: string }
  | { action: "enable" | "disable" | "remove" | "test" | "login" | "logout"; name: string; revision: string };

export type McpResult =
  | { ok: true; entries: McpEntry[]; definitions?: McpDefinition[]; tools?: number; requiresLogin?: boolean }
  | { ok: false; error: "invalid" | "conflict" | "unavailable" | "missing" | "denied" | "connection" | "unsupported" | "oauth" | "cancelled" };

export interface McpSettingsBridge {
  run: (request: McpRequest) => Promise<McpResult>;
}
