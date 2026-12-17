// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isWebAddress } from "./external-links";

describe("isWebAddress", () => {
  it("aceita http e https", () => {
    expect(isWebAddress("https://kiro.dev/docs/cli/")).toBe(true);
    expect(isWebAddress("http://localhost:5173")).toBe(true);
  });
  it("recusa outros esquemas e credenciais", () => {
    for (const url of ["file:///C:/Windows", "javascript:alert(1)", "ms-settings:", "https://user:pass@example.com", 42, ""]) {
      expect(isWebAddress(url)).toBe(false);
    }
  });
});
