import { describe, expect, it } from "vitest";
import { releaseNotes } from "../../scripts/release-metadata.mjs";

describe("release metadata", () => {
  const changelog = "# Changelog\n\n## [2.0.14] — 2026-12-01\n\n### Fixes\n- SSH corrigido\n\n## [2.0.13] — 2026-11-26\n- Antigo\n";
  it("extracts only the exact release notes", () => {
    expect(releaseNotes("v2.0.14", "2.0.14", changelog)).toBe("### Fixes\n- SSH corrigido");
  });
  it("refuses mismatched tags, missing or empty notes", () => {
    expect(() => releaseNotes("v2.0.13", "2.0.14", changelog)).toThrow();
    expect(() => releaseNotes("v2.0.15", "2.0.15", changelog)).toThrow();
    expect(() => releaseNotes("v2.0.14", "2.0.14", "## [2.0.14]\n")).toThrow();
  });
});
