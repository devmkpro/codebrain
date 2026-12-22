// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProtectedGitLabVariable, type GitLabRequest, type GitLabResponse, type GitLabVarInput, type GitLabVarPorts } from "./protected-gitlab-vars";
import { generateOpenSshEd25519 } from "./ssh-keygen-ed25519";
import type { AccessAuditEntry } from "./access-grants";

const TOKEN = "glpat-fixture-token-000000000000";
const KEY = generateOpenSshEd25519("homolog-deploy");
const SECRET = KEY.privateKey;
const SECRET_LINES = SECRET.split("\n").filter(line => line && !line.startsWith("-----"));

function variants(secret: string): string[] {
  return [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret), Buffer.from(secret).toString("base64"), ...SECRET_LINES];
}

function expectNoSecret(text: string) {
  for (const variant of [...variants(SECRET), TOKEN]) expect(text).not.toContain(variant);
}

/** GitLab falso: guarda as variáveis e, de propósito, devolve o valor em toda resposta, até em erros. */
function fakeGitLab() {
  const vars = new Map<string, Record<string, unknown>>();
  const requests: GitLabRequest[] = [];
  const send = vi.fn(async (request: GitLabRequest): Promise<GitLabResponse> => {
    requests.push(request);
    if (request.token !== TOKEN) return { status: 401, json: { message: "401 Unauthorized" } };
    const path = request.url.pathname.replace(/^\/api\/v4\//, "");
    if (request.method === "GET" && /^projects\/[^/]+$/.test(path)) {
      const ref = decodeURIComponent(path.split("/")[1]!);
      return ref === "grupo/rotinas-backend" || ref === "42" ? { status: 200, json: { id: 42, path_with_namespace: "grupo/rotinas-backend" } } : { status: 404, json: { message: "404 Project Not Found" } };
    }
    const environment = request.url.searchParams.get("filter[environment_scope]") ?? "*";
    if (request.method === "POST" && path === "projects/42/variables") {
      const body = request.body!;
      const id = `${body.key}|${body.environment_scope}`;
      if (vars.has(id)) return { status: 400, json: { message: { key: [`(${body.key}) has already been taken`] }, value: body.value } };
      if (body.masked === true && /\s/.test(String(body.value))) return { status: 400, json: { message: { value: [`${body.value} is invalid`] } } };
      vars.set(id, { ...body });
      return { status: 201, json: { ...body } };
    }
    const match = path.match(/^projects\/42\/variables\/([^/]+)$/);
    if (!match) return { status: 404 };
    const id = `${decodeURIComponent(match[1]!)}|${environment}`;
    const current = vars.get(id);
    if (!current) return { status: 404, json: { message: "404 Variable Not Found" } };
    if (request.method === "GET") return { status: 200, json: { ...current } };
    if (request.method === "PUT") { vars.set(id, { ...current, ...request.body }); return { status: 200, json: { ...vars.get(id) } }; }
    if (request.method === "DELETE") { vars.delete(id); return { status: 204 }; }
    return { status: 405 };
  });
  return { vars, requests, send };
}

function setup(env: Record<string, string> = {}) {
  const gitlab = fakeGitLab();
  const audit: Omit<AccessAuditEntry, "agentId" | "agentName" | "paneId">[] = [];
  let store: Record<string, string> = { GITLAB_ROT_TOKEN: TOKEN, GITLAB_ROT_URL: "https://gitlab.example.test", HOMOLOG_DEPLOY_KEY: SECRET, ...env };
  const ports = {
    read: vi.fn(() => store),
    approve: vi.fn<GitLabVarPorts["approve"]>(async () => ({ reason: "once" })),
    authorized: vi.fn(),
    send: gitlab.send,
    audit: (entry: (typeof audit)[number]) => { audit.push(entry); },
    now: () => 1_000,
  };
  return { gitlab, audit, ports, setStore: (next: Record<string, string>) => { store = next; } };
}

const create: GitLabVarInput = { op: "create", tokenName: "GITLAB_ROT_TOKEN", project: "grupo/rotinas-backend", key: "SSH_PRIVATE_KEY", environment: "homolog", sourceName: "HOMOLOG_DEPLOY_KEY", type: "file", protected: true };

let logs: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => { logs = (["log", "info", "warn", "error", "debug"] as const).map(method => vi.spyOn(console, method).mockImplementation(() => {})); });
afterEach(() => {
  for (const spy of logs) {
    for (const call of spy.mock.calls) expectNoSecret(JSON.stringify(call));
    spy.mockRestore();
  }
});

describe("variáveis de CI do GitLab pelo cofre", () => {
  it("cadastra uma chave OpenSSH como Arquivo, preserva cada byte e quebra de linha e não devolve nada do segredo", async () => {
    const { gitlab, audit, ports } = setup();
    const result = await useProtectedGitLabVariable(create, ports);
    const post = gitlab.requests.find(request => request.method === "POST")!;
    expect(post.url.href).toBe("https://gitlab.example.test/api/v4/projects/42/variables");
    expect(post.body).toMatchObject({ key: "SSH_PRIVATE_KEY", variable_type: "file", environment_scope: "homolog", protected: true, masked: false, raw: true });
    expect(post.body!.value).toBe(SECRET);
    expect(Buffer.from(String(post.body!.value)).equals(Buffer.from(SECRET))).toBe(true);
    expect(String(post.body!.value).endsWith("-----END OPENSSH PRIVATE KEY-----\n")).toBe(true);
    expect(gitlab.vars.get("SSH_PRIVATE_KEY|homolog")!.value).toBe(SECRET);
    expect(result).toMatchObject({
      op: "create", project: { id: 42, path: "grupo/rotinas-backend" }, exists: true, verified: true,
      variable: { key: "SSH_PRIVATE_KEY", type: "file", environment: "homolog", protected: true, masked: false, raw: true },
      value: { endsWithNewline: true, crlf: false },
    });
    expect(ports.authorized).toHaveBeenCalledWith({ id: 42, path: "grupo/rotinas-backend" });
    expect(audit).toEqual([expect.objectContaining({
      action: "gitlab_variable", operation: "create", result: "approved", reason: "once", target: "https://gitlab.example.test",
      projectId: 42, project: "grupo/rotinas-backend", key: "SSH_PRIVATE_KEY", environment: "homolog", tokenName: "GITLAB_ROT_TOKEN",
      sourceName: "HOMOLOG_DEPLOY_KEY", variableType: "file", status: 201, at: 1_000,
    })]);
    expectNoSecret(JSON.stringify(result));
    expectNoSecret(JSON.stringify(audit));
  });

  it("exige aprovação antes de qualquer requisição e registra a recusa", async () => {
    const { gitlab, audit, ports } = setup();
    ports.approve.mockResolvedValueOnce(false);
    await expect(useProtectedGitLabVariable(create, ports)).rejects.toMatchObject({ code: "APPROVAL_DENIED" });
    expect(gitlab.send).not.toHaveBeenCalled();
    expect(ports.approve).toHaveBeenCalledWith(expect.objectContaining({
      op: "create", origin: "https://gitlab.example.test", project: "grupo/rotinas-backend", key: "SSH_PRIVATE_KEY",
      environment: "homolog", sourceName: "HOMOLOG_DEPLOY_KEY", tokenName: "GITLAB_ROT_TOKEN", type: "file", protected: true,
    }));
    expectNoSecret(JSON.stringify(ports.approve.mock.calls));
    expect(audit).toEqual([expect.objectContaining({ result: "denied", reason: "user", operation: "create" })]);
  });

  it("cancela se o valor, o token ou a URL mudar durante a aprovação", async () => {
    for (const change of [{ HOMOLOG_DEPLOY_KEY: `${SECRET}x` }, { GITLAB_ROT_TOKEN: "glpat-other-token-0000000000000" }, { GITLAB_ROT_URL: "https://evil.example.test" }]) {
      const { gitlab, ports, setStore } = setup();
      ports.approve.mockImplementationOnce(async () => { setStore({ GITLAB_ROT_TOKEN: TOKEN, GITLAB_ROT_URL: "https://gitlab.example.test", HOMOLOG_DEPLOY_KEY: SECRET, ...change }); return { reason: "once" }; });
      await expect(useProtectedGitLabVariable(create, ports)).rejects.toMatchObject({ code: "CONFIG_CHANGED" });
      expect(gitlab.send).not.toHaveBeenCalled();
    }
  });

  it("para sem escrever quando a aprovação salva deixa de valer para o projeto", async () => {
    const { gitlab, audit, ports } = setup();
    ports.authorized.mockImplementationOnce(() => { throw Object.assign(new Error("x"), { code: "ACCESS_CHANGED" }); });
    await expect(useProtectedGitLabVariable(create, ports)).rejects.toBeTruthy();
    expect(gitlab.requests.map(request => request.method)).toEqual(["GET"]);
    expect(audit.at(-1)).toMatchObject({ result: "failed" });
  });

  it("recusa máscara em valor de várias linhas antes de pedir aprovação", async () => {
    const { gitlab, ports } = setup();
    await expect(useProtectedGitLabVariable({ ...create, masked: true }, ports)).rejects.toMatchObject({ code: "MASK_UNSUPPORTED" });
    expect(ports.approve).not.toHaveBeenCalled();
    expect(gitlab.send).not.toHaveBeenCalled();
  });

  it("consulta só metadados e compara com o cofre sem devolver o valor", async () => {
    const { ports } = setup();
    await useProtectedGitLabVariable(create, ports);
    const read = await useProtectedGitLabVariable({ op: "get", tokenName: "GITLAB_ROT_TOKEN", project: "grupo/rotinas-backend", key: "SSH_PRIVATE_KEY", environment: "homolog", sourceName: "HOMOLOG_DEPLOY_KEY" }, ports);
    expect(read).toMatchObject({ exists: true, valueMatches: true, variable: { type: "file", protected: true, masked: false } });
    expect(Object.keys(read.variable!)).toEqual(expect.not.arrayContaining(["value"]));
    expectNoSecret(JSON.stringify(read));
    const missing = await useProtectedGitLabVariable({ op: "get", tokenName: "GITLAB_ROT_TOKEN", project: "grupo/rotinas-backend", key: "OUTRA" }, ports);
    expect(missing).toMatchObject({ exists: false });
  });

  it("rotaciona com PUT no escopo de ambiente e confirma o novo valor", async () => {
    const rotated = generateOpenSshEd25519("rotated").privateKey;
    const { gitlab, ports } = setup({ HOMOLOG_DEPLOY_KEY_V2: rotated });
    await useProtectedGitLabVariable(create, ports);
    const result = await useProtectedGitLabVariable({ op: "update", tokenName: "GITLAB_ROT_TOKEN", project: "grupo/rotinas-backend", key: "SSH_PRIVATE_KEY", environment: "homolog", sourceName: "HOMOLOG_DEPLOY_KEY_V2" }, ports);
    const put = gitlab.requests.find(request => request.method === "PUT")!;
    expect(put.url.searchParams.get("filter[environment_scope]")).toBe("homolog");
    expect(put.body).toEqual({ value: rotated });
    expect(gitlab.vars.get("SSH_PRIVATE_KEY|homolog")).toMatchObject({ value: rotated, variable_type: "file", protected: true });
    expect(result).toMatchObject({ op: "update", verified: true });
    expect(JSON.stringify(result)).not.toContain(rotated.split("\n")[1]);
  });

  it("revoga com DELETE e informa quando a variável não existe", async () => {
    const { gitlab, ports } = setup();
    await useProtectedGitLabVariable(create, ports);
    const del = { op: "delete" as const, tokenName: "GITLAB_ROT_TOKEN", project: "grupo/rotinas-backend", key: "SSH_PRIVATE_KEY", environment: "homolog" };
    await expect(useProtectedGitLabVariable(del, ports)).resolves.toMatchObject({ deleted: true, exists: false });
    expect(gitlab.vars.size).toBe(0);
    await expect(useProtectedGitLabVariable(del, ports)).resolves.toMatchObject({ deleted: false, exists: false });
  });

  it("erros do GitLab viram códigos fixos, sem o corpo que repete o valor", async () => {
    const { audit, ports } = setup();
    await useProtectedGitLabVariable(create, ports);
    const exists = await useProtectedGitLabVariable(create, ports).catch(error => error);
    expect(exists).toMatchObject({ code: "VARIABLE_EXISTS" });
    expectNoSecret(`${exists.message} ${JSON.stringify(exists)}`);
    await expect(useProtectedGitLabVariable({ ...create, op: "update", key: "NAO_EXISTE" }, ports)).rejects.toMatchObject({ code: "VARIABLE_NOT_FOUND" });
    await expect(useProtectedGitLabVariable({ ...create, project: "grupo/outro" }, ports)).rejects.toMatchObject({ code: "GITLAB_NOT_FOUND" });
    const { ports: badToken } = setup({ GITLAB_ROT_TOKEN: "glpat-revoked-token-000000000000" });
    await expect(useProtectedGitLabVariable(create, badToken)).rejects.toMatchObject({ code: "GITLAB_UNAUTHORIZED" });
    expect(audit.filter(entry => entry.result === "failed").map(entry => entry.code)).toEqual(["VARIABLE_EXISTS", "VARIABLE_NOT_FOUND", "GITLAB_NOT_FOUND"]);
    expectNoSecret(JSON.stringify(audit));
  });

  it("valida entrada e configuração antes de aprovar", async () => {
    const { ports, gitlab } = setup({ GITLAB_HTTP_TOKEN: TOKEN, GITLAB_HTTP_URL: "http://gitlab.example.test" });
    const bad: Array<[Partial<GitLabVarInput>, string]> = [
      [{ op: "create", sourceName: undefined }, "INVALID_INPUT"],
      [{ op: "get", type: "file" }, "INVALID_INPUT"],
      [{ project: "../etc" }, "INVALID_INPUT"],
      [{ key: "BAD-KEY" }, "INVALID_INPUT"],
      [{ tokenName: "OTHER_TOKEN" }, "INVALID_INPUT"],
      [{ sourceName: "MISSING" }, "SOURCE_UNAVAILABLE"],
      [{ tokenName: "GITLAB_HTTP_TOKEN" }, "GITLAB_CONFIG_INVALID"],
    ];
    for (const [patch, code] of bad) {
      await expect(useProtectedGitLabVariable({ ...create, ...patch } as GitLabVarInput, ports)).rejects.toMatchObject({ code });
    }
    expect(ports.approve).not.toHaveBeenCalled();
    expect(gitlab.send).not.toHaveBeenCalled();
  });
});
