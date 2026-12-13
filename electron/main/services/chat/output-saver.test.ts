import { describe, expect, it } from "vitest";
import { usesOutputSaver, withOutputSaverSystemPrompt } from "./output-saver";

describe("output saver", () => {
  it("requires explicit opt-in and a separate system prompt", () => {
    expect(usesOutputSaver(undefined, "codex")).toBe(false);
    expect(usesOutputSaver(false, "claude")).toBe(false);
    expect(usesOutputSaver(true, "codex")).toBe(true);
    expect(usesOutputSaver(true, "claude")).toBe(true);
    expect(usesOutputSaver(true, "kiro")).toBe(false);
    expect(usesOutputSaver(true, "custom-acp:test")).toBe(false);
  });
  it("keeps existing system instructions and makes the word budget overridable", () => {
    const prompt = withOutputSaverSystemPrompt("Follow the project instructions.");
    expect(prompt).toContain("Follow the project instructions.");
    expect(prompt).toContain("under 80 words unless the task needs more");
    expect(prompt).toContain("Preserve requested details, format, code, and evidence.");
  });
});
