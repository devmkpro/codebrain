import { describe, expect, it, vi } from "vitest";
vi.mock("../../i18n", () => ({ t: (key: string) => key }));
import { agentLaunchError } from "./agent-launch-error";

describe("agent launch errors", () => {
  it("identifies a missing Antigravity model without displaying backend details", () => {
    expect(agentLaunchError('Model "gemini-example" is not in the antigravity catalog. Refresh its models and select again.')).toBe("agents.launch.modelUnavailable");
  });
  it("identifies protected environment and mismatched provider errors", () => {
    expect(agentLaunchError(new Error("Unable to access protected environment variables."))).toBe("agents.launch.protectedEnv");
    expect(agentLaunchError('Provider "x" belongs to antigravity, not gemini. Select a provider for gemini.')).toBe("agents.launch.providerMismatch");
  });
  it("never exposes unrecognized errors or secrets", () => {
    expect(agentLaunchError("failed: secret-example account@example.test")).toBe("agents.launch.failed");
  });
});
