import { describe, expect, it, vi } from "vitest";
import { useProtectedGithubToken } from "./protected-env-github";

describe("mediated GitHub token check", () => {
  it("requires approval and sends no value to the approval or result", async () => {
    const ports = { read: () => ({ TOKEN: "fixture-secret" }), approve: vi.fn(async () => true), check: vi.fn(async () => "accepted" as const) };
    const result = await useProtectedGithubToken("TOKEN", ports);
    expect(ports.approve).toHaveBeenCalledWith("TOKEN");
    expect(ports.check).toHaveBeenCalledWith("fixture-secret");
    expect(result).toEqual({ ok: true, result: "accepted" });
    expect(JSON.stringify(result)).not.toContain("fixture-secret");
  });
  it("never calls GitHub on refusal, changed or invalid input", async () => {
    const check = vi.fn(async () => "accepted" as const);
    await expect(useProtectedGithubToken("TOKEN", { read: () => ({ TOKEN: "fixture-secret" }), approve: async () => false, check })).rejects.toThrow();
    const read = vi.fn().mockReturnValueOnce({ TOKEN: "fixture-secret" }).mockReturnValueOnce({ TOKEN: "changed" });
    await expect(useProtectedGithubToken("TOKEN", { read, approve: async () => true, check })).rejects.toThrow();
    await expect(useProtectedGithubToken("TOKEN", { read: () => ({ TOKEN: "bad\nheader" }), approve: async () => true, check })).rejects.toThrow();
    expect(check).not.toHaveBeenCalled();
  });
});
