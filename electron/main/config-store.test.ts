// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({ dir: "", available: true }));
vi.mock("electron", () => ({ app: { getPath: () => fake.dir }, safeStorage: {
  isEncryptionAvailable: () => fake.available,
  getSelectedStorageBackend: () => "gnome_libsecret",
  encryptString: (value: string) => Buffer.from(value.split("").reverse().join("")),
  decryptString: (value: Buffer) => value.toString().split("").reverse().join(""),
} }));
import { ConfigStore } from "./config-store";
import { allowsProtectedApi, rememberProtectedApi } from "./services/protected-env-api-grants";
beforeEach(() => { fake.dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-config-")); fake.available = true; });
afterEach(() => fs.rmSync(fake.dir, { recursive: true, force: true }));
describe("protected global environment", () => {
  it("persists approvals by agent and destination and allows revoking them without deleting secrets", () => {
    const store = new ConfigStore();
    store.createProtectedEnvironment("OPTICK_TRADE", "fixture-optick");
    store.createProtectedEnvironment("GITLAB", "fixture-gitlab");
    const optick = { origin: "https://optick-trade.com", header: "authorization" };
    const gitlab = { origin: "https://gitlab.example.com", header: "private-token" };
    const saved = rememberProtectedApi(store.getProtectedApiGrants(), "optick-agent", "OPTICK_TRADE", optick, "all");
    store.saveProtectedApiGrants(rememberProtectedApi(saved, "git-agent", "GITLAB", gitlab, "variable"));
    const persisted = JSON.parse(fs.readFileSync(path.join(fake.dir, "app-config.json"), "utf8"));
    expect(persisted.protectedApiGrants).toBeUndefined();
    expect(typeof persisted.protectedApiGrantsEncrypted).toBe("string");
    const reloaded = new ConfigStore();
    const grants = reloaded.getProtectedApiGrants();
    expect(allowsProtectedApi(grants, "optick-agent", "OPTICK_TRADE", optick)).toBe(true);
    expect(allowsProtectedApi(grants, "optick-agent", "GITLAB", gitlab)).toBe(true);
    expect(allowsProtectedApi(grants, "optick-agent", "GITLAB", optick)).toBe(false);
    expect(allowsProtectedApi(grants, "git-agent", "GITLAB", { ...gitlab, header: "authorization" })).toBe(false);
    expect(allowsProtectedApi(grants, "git-agent", "OPTICK_TRADE", optick)).toBe(false);
    expect(allowsProtectedApi(grants, "unknown-agent", "GITLAB", gitlab)).toBe(false);
    expect(reloaded.getPublic().protectedApiGrants).toBeUndefined();
    reloaded.set({ globalEnv: { OPTICK_TRADE: "********" } });
    expect(allowsProtectedApi(reloaded.getProtectedApiGrants(), "optick-agent", "GITLAB", gitlab)).toBe(false);
    reloaded.set({ revokeProtectedApiGrants: true, protectedApiGrants: grants });
    expect(reloaded.getProtectedApiGrants()).toEqual({ bindings: [], agents: [], copies: [], gitlab: [] });
    expect(reloaded.getGlobalEnvironment()).toEqual({ OPTICK_TRADE: "fixture-optick" });
  });

  it("ignores grants injected into the plaintext config", () => {
    fs.writeFileSync(path.join(fake.dir, "app-config.json"), JSON.stringify({
      protectedApiGrants: { bindings: [{ name: "TOKEN", origin: "https://example.com", header: "authorization" }], agents: [{ agentId: "agent" }], gitlab: [{ agentId: "agent", tokenName: "GITLAB_TOKEN", origin: "https://example.com", projectPath: "g/p", projectId: 1, environment: "*", op: "create", key: "K", sourceName: "S" }] },
    }));
    expect(new ConfigStore().getProtectedApiGrants()).toEqual({ bindings: [], agents: [], copies: [], gitlab: [] });
  });

  it("rejects a stale environment replacement after a variable is created", () => {
    const store = new ConfigStore();
    const revision = store.getPublic().globalEnvRevision;
    store.createProtectedEnvironment("CREATED", "example-value");
    expect(() => store.setWithExpectedEnvironmentRevision({ globalEnv: {} }, revision)).toThrow();
    expect(store.getProtectedEnvironmentNames()).toContain("CREATED");
    const current = store.getPublic().globalEnvRevision;
    store.setWithExpectedEnvironmentRevision({ globalEnv: {} }, current);
    expect(store.getProtectedEnvironmentNames()).not.toContain("CREATED");
  });
  it("creates a protected variable without replacing an existing value", () => {
    const store = new ConfigStore();
    store.createProtectedEnvironment("NEW_KEY", "example-value");
    expect(store.getPublic().globalEnv).toMatchObject({ NEW_KEY: "********" });
    expect(() => store.createProtectedEnvironment("NEW_KEY", "replacement")).toThrow();
    expect(new ConfigStore().getGlobalEnvironment().NEW_KEY).toBe("example-value");
  });
  it("copies only to a new name while the approved source is unchanged", () => {
    const store = new ConfigStore();
    store.set({ globalEnv: { SOURCE: "fixture-secret", OTHER: "existing" } });
    expect(() => store.copyProtectedEnvironment("SOURCE", "OTHER", "fixture-secret")).toThrow();
    expect(() => store.copyProtectedEnvironment("SOURCE", "NEW", "stale")).toThrow();
    store.copyProtectedEnvironment("SOURCE", "NEW", "fixture-secret");
    expect(new ConfigStore().getGlobalEnvironment().NEW).toBe("fixture-secret");
    expect(store.getPublic().globalEnv).toEqual({ SOURCE: "********", OTHER: "********", NEW: "********" });
    expect(fs.readFileSync(path.join(fake.dir, "app-config.json"), "utf8")).not.toContain("fixture-secret");
  });
  it("enables output saving by default and preserves an explicit opt-out", () => {
    const store = new ConfigStore();
    expect(new ConfigStore().getPublic().outputSaver).toBe(true);
    store.set({ theme: "dark" });
    expect(new ConfigStore().get().outputSaver).toBe(true);
    store.set({ outputSaver: false });
    expect(new ConfigStore().getPublic().outputSaver).toBe(false);
  });
  it("migrates plaintext, masks IPC values, preserves them on update and resolves for new processes", () => {
    const file = path.join(fake.dir, "app-config.json");
    fs.writeFileSync(file, JSON.stringify({ theme: "dark", globalEnv: { TESTE_VAR: "fixture-secret" } }));
    const store = new ConfigStore();
    expect(fs.readFileSync(file, "utf8")).not.toContain("fixture-secret");
    expect(store.getPublic().globalEnv).toEqual({ TESTE_VAR: "********" });
    store.set({ globalEnv: { TESTE_VAR: "********", OTHER: "new-secret" } });
    expect(new ConfigStore().get().globalEnv).toEqual({ TESTE_VAR: "fixture-secret", OTHER: "new-secret" });
    expect(fs.readFileSync(file, "utf8")).not.toContain("new-secret");
  });
  it("refuses changes without system encryption and preserves legacy data", () => {
    fake.available = false;
    const file = path.join(fake.dir, "app-config.json");
    const original = JSON.stringify({ globalEnv: { TESTE_VAR: "legacy" } }); fs.writeFileSync(file, original);
    const store = new ConfigStore();
    expect(() => store.set({ globalEnv: { TESTE_VAR: "changed" } })).toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe(original);
  });
  it("never overwrites protected data when decryption fails", () => {
    const file = path.join(fake.dir, "app-config.json");
    fs.writeFileSync(file, JSON.stringify({ globalEnvEncrypted: "invalid" }));
    const store = new ConfigStore(); expect(() => store.set({ theme: "dark" })).toThrow();
    expect(store.getProtectedEnvironmentNames()).toBeNull();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ globalEnvEncrypted: "invalid" });
  });
  it("can provide the names for subprocess filtering when encrypted values are unavailable", () => {
    const store = new ConfigStore();
    store.set({ globalEnv: { SERVICE_TOKEN: "fixture-secret" } });
    fake.available = false;
    const reopened = new ConfigStore();
    expect(reopened.getProtectedEnvironmentNames()).toEqual(["SERVICE_TOKEN"]);
    expect(() => reopened.getGlobalEnvironment()).toThrow();
    expect(reopened.getPublic()).not.toHaveProperty("globalEnvNames");
    expect(reopened.getPublic()).not.toHaveProperty("globalEnv");
  });
});
