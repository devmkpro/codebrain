import { describe, expect, it } from "vitest";
import { allowsSecretCopy, findGitLabVarGrant, forgetRemovedBindings, isGitLabVarGrant, rememberGitLabVar, rememberProtectedApi, rememberSecretCopy, type GitLabVarScope, type ProtectedApiGrants } from "./protected-env-api-grants";

const empty: ProtectedApiGrants = { bindings: [], agents: [] };
const tom = { hostId: "h1", target: "user@10.0.0.1:22" };

describe("cópia de segredo para servidor", () => {
  it("sem permissão salva, pergunta", () => {
    expect(allowsSecretCopy(empty, "API_KEY", "h1", tom.target)).toBe(false);
  });

  it("sempre neste servidor vale só para a variável, o servidor e o destino", () => {
    const grants = rememberSecretCopy(empty, "API_KEY", tom);
    expect(allowsSecretCopy(grants, "API_KEY", "h1", tom.target)).toBe(true);
    expect(allowsSecretCopy(grants, "API_KEY", "h2", tom.target)).toBe(false);
    expect(allowsSecretCopy(grants, "API_KEY", "h1", "root@10.0.0.9:22")).toBe(false);
    expect(allowsSecretCopy(grants, "OUTRA", "h1", tom.target)).toBe(false);
  });

  it("sempre em qualquer servidor vale para a variável em todos", () => {
    const grants = rememberSecretCopy(rememberSecretCopy(empty, "API_KEY", tom), "API_KEY", "any");
    expect(allowsSecretCopy(grants, "API_KEY", "h9", "x@y:1")).toBe(true);
    expect(grants.copies).toEqual([{ name: "API_KEY" }]);
  });

  it("guardar API não apaga as cópias, e variável removida leva a permissão junto", () => {
    let grants = rememberSecretCopy(empty, "API_KEY", "any");
    grants = rememberProtectedApi(grants, "a1", "API_KEY", { origin: "https://x.test", header: "Authorization" }, "variable");
    expect(grants.copies).toHaveLength(1);
    expect(forgetRemovedBindings(grants, {}).copies).toEqual([]);
  });
});

describe("variável de CI do GitLab", () => {
  const scope: GitLabVarScope = { agentId: "a1", tokenName: "GITLAB_ROT_TOKEN", origin: "https://gitlab.example.test", projectPath: "grupo/app", environment: "homolog", op: "create", key: "SSH_PRIVATE_KEY", sourceName: "HOMOLOG_DEPLOY_KEY" };

  it("sempre vale só para o mesmo agente, token, origem, projeto, ambiente, operação, variável e valor de origem", () => {
    const grants = rememberGitLabVar(empty, { ...scope, projectId: 42 });
    expect(findGitLabVarGrant(grants, scope)?.projectId).toBe(42);
    expect(findGitLabVarGrant(grants, { ...scope, projectPath: "Grupo/App" })).toBeDefined();
    for (const change of [{ agentId: "a2" }, { tokenName: "GITLAB_OUTRO_TOKEN" }, { origin: "https://evil.test" }, { projectPath: "grupo/outro" }, { environment: "production" }, { op: "update" as const }, { key: "OUTRA" }, { sourceName: "PROD_KEY" }, { sourceName: undefined }]) {
      expect(findGitLabVarGrant(grants, { ...scope, ...change })).toBeUndefined();
    }
  });

  it("substitui a mesma concessão, sai com a variável removida e descarta registros inválidos", () => {
    let grants = rememberGitLabVar(empty, { ...scope, projectId: 42 });
    grants = rememberGitLabVar(grants, { ...scope, projectId: 43 });
    expect(grants.gitlab).toEqual([{ ...scope, projectId: 43 }]);
    expect(forgetRemovedBindings(grants, { GITLAB_ROT_TOKEN: "t", HOMOLOG_DEPLOY_KEY: "k" }).gitlab).toHaveLength(1);
    expect(forgetRemovedBindings(grants, { GITLAB_ROT_TOKEN: "t" }).gitlab).toEqual([]);
    expect(isGitLabVarGrant({ ...scope, projectId: 42 })).toBe(true);
    expect(isGitLabVarGrant({ ...scope, projectId: 42, op: "delete" })).toBe(false);
    expect(isGitLabVarGrant({ ...scope, projectId: "42" })).toBe(false);
  });
});
