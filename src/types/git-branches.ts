export type BranchAction = "current" | "list" | "fetch" | "update" | "switch";

export interface BranchRequest {
  paneId: string;
  action: BranchAction;
  expected?: string;
  ref?: string;
}

export interface BranchInfo {
  name: string;
  detached: boolean;
  repository: string;
  revision: string;
  upstream?: string;
  branches?: { name: string; remote: boolean; upstreamRef?: string }[];
  hasRemote?: boolean;
}

export type BranchResult =
  | { ok: true; data: BranchInfo }
  | { ok: false; error: "missing" | "invalid" | "busy" | "changed" | "dirty" | "fetch" | "update" | "switch" | "unavailable" };

export interface GitBranchesBridge {
  run: (request: BranchRequest) => Promise<BranchResult>;
}
