import { describe, expect, it, vi } from "vitest";
import { copyProtectedLocal } from "./protected-env-local";

describe("protected local copy", () => {
  it("asks with names only and does not copy on denial", async () => {
    const ports = { read: () => ({ SOURCE: "fixture-secret" }), approve: vi.fn(async () => false), copy: vi.fn() };
    await expect(copyProtectedLocal({ source: "SOURCE", destination: "NEW" }, ports)).rejects.toThrow();
    expect(ports.approve).toHaveBeenCalledWith({ source: "SOURCE", destination: "NEW" });
    expect(ports.copy).not.toHaveBeenCalled();
  });
  it("copies after approval and returns no value", async () => {
    const ports = { read: () => ({ SOURCE: "fixture-secret" }), approve: vi.fn(async () => true), copy: vi.fn() };
    expect(await copyProtectedLocal({ source: "SOURCE", destination: "NEW" }, ports)).toEqual({ ok: true });
    expect(ports.copy).toHaveBeenCalledWith("SOURCE", "NEW", "fixture-secret");
    await expect(copyProtectedLocal({ source: "SOURCE", destination: "SOURCE" }, ports)).rejects.toThrow();
  });
});
