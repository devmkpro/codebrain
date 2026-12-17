import { describe, expect, it } from "vitest";
import { allowsSecretCopy, forgetRemovedBindings, rememberProtectedApi, rememberSecretCopy, type ProtectedApiGrants } from "./protected-env-api-grants";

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
