import { request } from "node:https";
import { AccessVaultError } from "./access-vault";
import { publicLookup } from "./protected-env-http";
import { normalizeGitLabUrl, validateToken } from "./git-digest/gitlab-client";
import type { AccessAuditEntry } from "./access-grants";

/* Executor protegido das variáveis de CI de um projeto do GitLab.
   O valor sai do cofre direto para a API: nunca volta em resposta, erro, log ou auditoria. */

export type GitLabVarOp = "get" | "create" | "update" | "delete";
export type GitLabVarType = "env_var" | "file";

export interface GitLabVarInput {
  op: GitLabVarOp;
  tokenName: string;
  project: string;
  key: string;
  environment?: string;
  sourceName?: string;
  type?: GitLabVarType;
  protected?: boolean;
  masked?: boolean;
  raw?: boolean;
}

export interface GitLabVarApproval {
  op: GitLabVarOp;
  tokenName: string;
  origin: string;
  endpoint: string;
  project: string;
  key: string;
  environment: string;
  sourceName?: string;
  type?: GitLabVarType;
  protected?: boolean;
  masked?: boolean;
  raw?: boolean;
}

export interface GitLabRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: URL;
  token: string;
  body?: Record<string, unknown>;
}

export interface GitLabResponse {
  status: number;
  json?: unknown;
}

export interface GitLabVarMetadata {
  key: string;
  type: string;
  environment: string;
  protected: boolean;
  masked: boolean;
  raw: boolean;
  hidden?: boolean;
}

export interface GitLabVarResult {
  op: GitLabVarOp;
  project: { id: number; path: string };
  exists: boolean;
  variable?: GitLabVarMetadata;
  deleted?: boolean;
  /** create/update: o GitLab guardou exatamente o valor do cofre (null quando a API oculta o valor). */
  verified?: boolean | null;
  /** get com sourceName: o valor no GitLab é igual ao do cofre (null quando a API oculta o valor). */
  valueMatches?: boolean | null;
  /** Forma do valor enviado, sem conteúdo: ajuda a conferir chaves OpenSSH. */
  value?: { endsWithNewline: boolean; crlf: boolean; lines: number };
}

type AuditDraft = Pick<AccessAuditEntry, "result" | "reason"> & Partial<Pick<AccessAuditEntry, "status" | "code">>;

export interface GitLabVarPorts {
  read(): Record<string, string>;
  approve(request: GitLabVarApproval): Promise<false | { reason: string }>;
  authorized?(project: { id: number; path: string }): void;
  send(request: GitLabRequest): Promise<GitLabResponse>;
  audit(entry: Omit<AccessAuditEntry, "agentId" | "agentName" | "paneId">): void;
  now?(): number;
}

const TOKEN_NAME = /^GITLAB(?:_[A-Z0-9]+)*_TOKEN$/;
const VAULT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const PROJECT = /^(?:[1-9]\d{0,11}|[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,20})$/;
const KEY = /^[A-Za-z0-9_]{1,255}$/;
const ENVIRONMENT = /^[A-Za-z0-9_.\/*-]{1,255}$/;
const MAX_VALUE_BYTES = 128 * 1024;

function fail(code: string, message: string): never {
  throw new AccessVaultError(code, message);
}

function validate(input: GitLabVarInput) {
  const op = input?.op;
  if (op !== "get" && op !== "create" && op !== "update" && op !== "delete") fail("INVALID_INPUT", "Use op get, create, update ou delete.");
  if (typeof input.tokenName !== "string" || input.tokenName.length > 128 || !TOKEN_NAME.test(input.tokenName)) fail("INVALID_INPUT", "tokenName deve ser uma variável protegida GITLAB_*_TOKEN com a URL em GITLAB_*_URL.");
  if (typeof input.project !== "string" || input.project.length > 255 || !PROJECT.test(input.project) || input.project.split("/").some(part => part === "." || part === "..")) fail("INVALID_INPUT", "project deve ser o caminho completo (grupo/projeto) ou o ID numérico.");
  if (typeof input.key !== "string" || !KEY.test(input.key)) fail("INVALID_INPUT", "key aceita letras, números e _ (até 255).");
  const environment = input.environment ?? "*";
  if (typeof environment !== "string" || !ENVIRONMENT.test(environment)) fail("INVALID_INPUT", "environment é o escopo de ambiente do GitLab, como * ou homolog.");
  const writes = op === "create" || op === "update";
  if (writes && input.sourceName === undefined) fail("INVALID_INPUT", "create e update exigem sourceName, a variável do cofre com o valor.");
  if (input.sourceName !== undefined && (typeof input.sourceName !== "string" || !VAULT_NAME.test(input.sourceName))) fail("INVALID_INPUT", "sourceName deve ser o nome de uma variável protegida.");
  if (!writes && (input.type !== undefined || input.protected !== undefined || input.masked !== undefined || input.raw !== undefined)) fail("INVALID_INPUT", "type, protected, masked e raw valem só para create e update.");
  if (input.type !== undefined && input.type !== "env_var" && input.type !== "file") fail("INVALID_INPUT", "type aceita env_var ou file.");
  for (const flag of [input.protected, input.masked, input.raw]) if (flag !== undefined && typeof flag !== "boolean") fail("INVALID_INPUT", "protected, masked e raw são booleanos.");
  return { op, environment, sourceName: op === "delete" ? undefined : input.sourceName };
}

function readConfig(env: Record<string, string>, tokenName: string) {
  const urlName = tokenName.replace(/_TOKEN$/, "_URL");
  if (!Object.hasOwn(env, tokenName) || !Object.hasOwn(env, urlName)) return null;
  const raw = env[urlName].trim();
  if (/[\s\\?#@]/.test(raw) || raw.length > 512) return null;
  const address = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/|$)/i.test(raw) ? `https://${raw}` : raw;
  if (!/^https:\/\//i.test(address)) return null;
  try {
    const base = normalizeGitLabUrl(address);
    if (!base.startsWith("https://")) return null;
    return { raw, base, origin: new URL(base).origin, token: validateToken(env[tokenName]) };
  } catch {
    return null;
  }
}

function readValue(env: Record<string, string>, name: string): string {
  const value = Object.hasOwn(env, name) ? env[name] : undefined;
  if (typeof value !== "string" || !value || value.includes("\0") || Buffer.byteLength(value) > MAX_VALUE_BYTES) {
    fail("SOURCE_UNAVAILABLE", "A variável do cofre não existe, está vazia ou passa de 128 KiB.");
  }
  return value;
}

/** Regra comum a todas as versões do GitLab: valor mascarado tem uma linha e ao menos 8 caracteres. */
function maskable(value: string): boolean {
  return value.length >= 8 && !/\s/.test(value);
}

function shape(value: string) {
  return { endsWithNewline: value.endsWith("\n"), crlf: value.includes("\r\n"), lines: value.split("\n").length - (value.endsWith("\n") ? 1 : 0) };
}

function metadata(json: unknown): GitLabVarMetadata | undefined {
  const item = json as Record<string, unknown> | null;
  if (!item || typeof item !== "object" || typeof item.key !== "string") return undefined;
  return {
    key: item.key,
    type: item.variable_type === "file" ? "file" : "env_var",
    environment: typeof item.environment_scope === "string" ? item.environment_scope : "*",
    protected: item.protected === true,
    masked: item.masked === true,
    raw: item.raw === true,
    ...(typeof item.hidden === "boolean" ? { hidden: item.hidden } : {}),
  };
}

function storedValue(json: unknown): string | null {
  const value = (json as Record<string, unknown> | null)?.value;
  return typeof value === "string" ? value : null;
}

function alreadyTaken(json: unknown): boolean {
  const message = (json as Record<string, unknown> | null)?.message;
  return JSON.stringify(message ?? "").includes("has already been taken");
}

function httpFailure(status: number): never {
  if (status === 401) fail("GITLAB_UNAUTHORIZED", "O GitLab recusou o token. Confira validade e escopo api.");
  if (status === 403) fail("GITLAB_FORBIDDEN", "O token não tem permissão para esta operação neste projeto (exige Maintainer).");
  if (status === 404) fail("GITLAB_NOT_FOUND", "O GitLab não encontrou o projeto ou a variável para este token.");
  if (status === 400 || status === 409 || status === 422) fail("GITLAB_REJECTED", "O GitLab recusou os dados da variável: nome, escopo, tipo ou regra de máscara.");
  if (status === 429) fail("GITLAB_RATE_LIMITED", "O GitLab limitou as requisições. Tente de novo em instantes.");
  fail("GITLAB_UNAVAILABLE", `O GitLab não concluiu a operação (HTTP ${status}).`);
}

export async function useProtectedGitLabVariable(input: GitLabVarInput, ports: GitLabVarPorts): Promise<GitLabVarResult> {
  const { op, environment, sourceName } = validate(input);
  const now = ports.now ?? Date.now;
  const config = readConfig(ports.read(), input.tokenName);
  if (!config) fail("GITLAB_CONFIG_INVALID", "Confira o par GITLAB_*_TOKEN e GITLAB_*_URL (HTTPS) no cofre.");
  const writes = op === "create" || op === "update";
  const value = sourceName ? readValue(ports.read(), sourceName) : undefined;
  if (writes && input.masked === true && !maskable(value!)) fail("MASK_UNSUPPORTED", "O GitLab não mascara valores com quebra de linha, espaço ou menos de 8 caracteres. Use masked: false (o tipo file já tira o valor do log).");
  const base = {
    hostId: config.origin, hostLabel: input.project, action: "gitlab_variable" as const, operation: op, target: config.origin,
    project: input.project, key: input.key, environment, tokenName: input.tokenName,
    ...(sourceName ? { sourceName } : {}), ...(input.type ? { variableType: input.type } : {}),
  };
  let projectId: number | undefined;
  const record = (draft: AuditDraft) => ports.audit({ at: now(), ...base, ...(projectId ? { projectId } : {}), ...draft });
  const approval = await ports.approve({
    op, tokenName: input.tokenName, origin: config.origin, endpoint: config.base, project: input.project, key: input.key, environment,
    ...(sourceName ? { sourceName } : {}),
    ...(input.type !== undefined ? { type: input.type } : {}),
    ...(input.protected !== undefined ? { protected: input.protected } : {}),
    ...(input.masked !== undefined ? { masked: input.masked } : {}),
    ...(input.raw !== undefined ? { raw: input.raw } : {}),
  });
  if (!approval) {
    record({ result: "denied", reason: "user" });
    fail("APPROVAL_DENIED", "Operação não autorizada.");
  }
  const reason = approval.reason;
  try {
    const current = readConfig(ports.read(), input.tokenName);
    if (!current || current.raw !== config.raw || current.token !== config.token || (sourceName && readValue(ports.read(), sourceName) !== value)) {
      fail("CONFIG_CHANGED", "O token, a URL ou o valor mudou durante a aprovação. Peça de novo.");
    }
    const api = (path: string) => new URL(`${config.base}/api/v4/${path}`);
    const send = (method: GitLabRequest["method"], url: URL, body?: Record<string, unknown>) => ports.send({ method, url, token: config.token, ...(body ? { body } : {}) });
    const found = await send("GET", api(`projects/${encodeURIComponent(input.project)}`));
    if (found.status !== 200) httpFailure(found.status);
    const info = found.json as Record<string, unknown> | undefined;
    if (!info || !Number.isSafeInteger(info.id) || typeof info.path_with_namespace !== "string") fail("GITLAB_UNAVAILABLE", "O GitLab devolveu um projeto inválido.");
    const project = { id: info.id as number, path: info.path_with_namespace };
    projectId = project.id;
    ports.authorized?.(project);
    const variableUrl = () => {
      const url = api(`projects/${project.id}/variables/${encodeURIComponent(input.key)}`);
      url.searchParams.set("filter[environment_scope]", environment);
      return url;
    };
    const finish = (result: GitLabVarResult, status: number) => {
      record({ result: reason === "once" || reason === "always" ? "approved" : "allowed", reason, status });
      return result;
    };
    if (op === "delete") {
      const removed = await send("DELETE", variableUrl());
      if (removed.status === 404) return finish({ op, project, exists: false, deleted: false }, 404);
      if (removed.status !== 204 && removed.status !== 200) httpFailure(removed.status);
      return finish({ op, project, exists: false, deleted: true }, removed.status);
    }
    if (op === "get") {
      const read = await send("GET", variableUrl());
      if (read.status === 404) return finish({ op, project, exists: false }, 404);
      if (read.status !== 200) httpFailure(read.status);
      const stored = storedValue(read.json);
      return finish({
        op, project, exists: true, variable: metadata(read.json),
        ...(value !== undefined ? { valueMatches: stored === null ? null : stored === value, value: shape(value) } : {}),
      }, 200);
    }
    const options = {
      ...(input.type !== undefined ? { variable_type: input.type } : {}),
      ...(input.protected !== undefined ? { protected: input.protected } : {}),
      ...(input.masked !== undefined ? { masked: input.masked } : {}),
      ...(input.raw !== undefined ? { raw: input.raw } : {}),
    };
    const written = op === "create"
      ? await send("POST", api(`projects/${project.id}/variables`), {
        variable_type: "env_var", protected: false, masked: false, raw: true, ...options,
        key: input.key, value, environment_scope: environment,
      })
      : await send("PUT", variableUrl(), { ...options, value });
    if (op === "create" && (written.status === 400 || written.status === 409) && alreadyTaken(written.json)) {
      fail("VARIABLE_EXISTS", "A variável já existe neste escopo. Use op update para rotacionar.");
    }
    if (op === "update" && written.status === 404) fail("VARIABLE_NOT_FOUND", "A variável não existe neste escopo. Use op create.");
    if (written.status !== 200 && written.status !== 201) httpFailure(written.status);
    const check = await send("GET", variableUrl());
    const stored = check.status === 200 ? storedValue(check.json) : null;
    return finish({
      op, project, exists: check.status === 200 || written.status === 201 || written.status === 200,
      variable: metadata(check.status === 200 ? check.json : written.json),
      verified: check.status !== 200 ? false : stored === null ? null : stored === value,
      value: shape(value!),
    }, written.status);
  } catch (error) {
    const code = error instanceof AccessVaultError ? error.code : "GITLAB_UNAVAILABLE";
    record({ result: "failed", reason, code });
    if (error instanceof AccessVaultError) throw error;
    fail("GITLAB_UNAVAILABLE", "O GitLab não respondeu em HTTPS ou não tem endereço público disponível.");
  }
}

const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REQUEST_MS = 30_000;

/** HTTPS sem redirecionamento, só para endereço público; o corpo nunca sai deste processo. */
export function sendGitLabRequest({ method, url, token, body }: GitLabRequest): Promise<GitLabResponse> {
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(new AccessVaultError("GITLAB_UNAVAILABLE", "O GitLab não respondeu em HTTPS ou não tem endereço público disponível."));
    if (url.protocol !== "https:") return unavailable();
    const payload = body ? Buffer.from(JSON.stringify(body), "utf8") : undefined;
    const req = request(url, {
      method, agent: false, family: 4, lookup: publicLookup, rejectUnauthorized: true,
      headers: {
        accept: "application/json", "user-agent": "Codebrain", "private-token": token,
        ...(payload ? { "content-type": "application/json", "content-length": String(payload.length) } : {}),
      },
    }, (response) => {
      const status = response.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) { response.destroy(); unavailable(); } else chunks.push(chunk);
      });
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        chunks.forEach(chunk => chunk.fill(0));
        let json: unknown;
        try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
        resolve({ status, ...(json !== undefined ? { json } : {}) });
      });
      response.on("error", unavailable);
      response.on("aborted", unavailable);
    });
    const timeout = setTimeout(() => { req.destroy(); unavailable(); }, MAX_REQUEST_MS);
    req.once("close", () => clearTimeout(timeout));
    req.on("error", unavailable);
    if (payload) req.write(payload);
    req.end();
  });
}
