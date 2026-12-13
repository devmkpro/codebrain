// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { compareProtectedEnvironment } from "./protected-env-compare";

const names = { left: "ACTIVE_KEY", right: "STAGED_KEY" };

describe("comparação de variáveis protegidas", () => {
  it.each([["example-value", true], ["other-value", false]])(
    "retorna só o resultado para a comparação de valores fictícios",
    async (right, equal) => {
      const approve = vi.fn(async () => true);
      const result = await compareProtectedEnvironment(names, {
        read: () => ({ ACTIVE_KEY: "example-value", STAGED_KEY: right }),
        approve,
      });
      expect(approve).toHaveBeenCalledExactlyOnceWith(names);
      expect(result).toEqual({ ok: true, equal });
    },
  );

  it("rejeita nomes inválidos e propriedades herdadas sem pedir autorização", async () => {
    const ports = {
      read: () => ({ ACTIVE_KEY: "example-value" }),
      approve: vi.fn(async () => true),
    };
    await expect(compareProtectedEnvironment({ ...names, right: "x=1" }, ports)).rejects.toThrow("nomes");
    await expect(compareProtectedEnvironment({ ...names, right: "toString" }, ports)).rejects.toThrow("cofre");
    expect(ports.approve).not.toHaveBeenCalled();
  });

  it("não retorna comparação após recusa", async () => {
    const read = vi.fn(() => ({ ACTIVE_KEY: "example-value", STAGED_KEY: "example-value" }));
    await expect(compareProtectedEnvironment(names, { read, approve: async () => false }))
      .rejects.toThrow("não foi autorizada");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("cancela se um valor mudar durante a autorização", async () => {
    const read = vi.fn()
      .mockReturnValueOnce({ ACTIVE_KEY: "example-value", STAGED_KEY: "other-value" })
      .mockReturnValueOnce({ ACTIVE_KEY: "other-value", STAGED_KEY: "other-value" });
    await expect(compareProtectedEnvironment(names, { read, approve: async () => true }))
      .rejects.toThrow("mudaram");
  });
});
