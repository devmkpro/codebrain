import { describe, expect, it, vi } from "vitest";
import { isAllowedLoginUrl, probeCliLogin } from "./cli-login";
import { cursorOptionIndex, describeLoginScreen, detectLoginScreen } from "./cli-screens";
import { ChatService } from "./chat-service";

const files = (...present: string[]) => (file: string) => present.some((suffix) => file.replace(/\\/g, "/").endsWith(suffix));

describe("probeCliLogin", () => {
  it("uses only the presence of credential files or variables", () => {
    expect(probeCliLogin("claude", { env: {}, home: "/h", platform: "win32", exists: files(".claude/.credentials.json") })).toEqual({ agent: "claude", state: "signed-in", via: "file" });
    expect(probeCliLogin("claude", { env: {}, home: "/h", platform: "win32", exists: files() })).toEqual({ agent: "claude", state: "signed-out" });
    expect(probeCliLogin("claude", { env: { CLAUDE_CONFIG_DIR: "/alt" }, home: "/h", platform: "win32", exists: files("/alt/.credentials.json") }).state).toBe("signed-in");
    expect(probeCliLogin("claude", { env: {}, home: "/h", platform: "darwin", exists: files() }).state).toBe("unknown");
    expect(probeCliLogin("codex", { env: { OPENAI_API_KEY: "x" }, home: "/h", exists: files() })).toEqual({ agent: "codex", state: "signed-in", via: "env" });
    expect(probeCliLogin("codex", { env: {}, home: "/h", exists: files(".codex/auth.json") }).state).toBe("signed-in");
    expect(probeCliLogin("gemini-cli", { env: {}, home: "/h", exists: files() })).toEqual({ agent: "gemini", state: "signed-out" });
    expect(probeCliLogin("claude", { env: {}, home: "/h", platform: "win32", exists: files(), savedKey: () => true }).via).toBe("codebrain");
    expect(probeCliLogin("kiro", { env: {}, home: "/h", exists: files() }).state).toBe("unknown");
    expect(probeCliLogin("antigravity", { env: {}, home: "/h", exists: files("antigravity-cli/antigravity-oauth-token") }).state).toBe("signed-out");
    expect(probeCliLogin("antigravity", { env: { GEMINI_HOME: "/alt" }, home: "/h", exists: files("/alt/antigravity-acp/antigravity-oauth-token") }).state).toBe("signed-in");
  });

  it("a credencial do Claude com a sessão caída conta como deslogada", () => {
    const deps = { env: {}, home: "/h", platform: "win32" as const, exists: files(".claude/.credentials.json") };
    expect(probeCliLogin("claude", { ...deps, sessionEnded: () => true }).state).toBe("signed-out");
    expect(probeCliLogin("claude", { ...deps, sessionEnded: () => false }).state).toBe("signed-in");
  });

  it("only opens known login hosts", () => {
    expect(isAllowedLoginUrl("https://claude.ai/oauth/authorize?code=true")).toBe(true);
    expect(isAllowedLoginUrl("https://auth.openai.com/oauth/authorize")).toBe(true);
    expect(isAllowedLoginUrl("http://localhost:1455/auth/callback")).toBe(true);
    expect(isAllowedLoginUrl("https://evil.example.com/claude.ai")).toBe(false);
    expect(isAllowedLoginUrl("javascript:alert(1)")).toBe(false);
  });

  it("checks the Codex sandbox profile or its explicit Codex home", () => {
    const defaultHome = { home: "/installed", platform: "win32" as const };
    const env = { USERPROFILE: "/qa", HOME: "/other" };
    expect(probeCliLogin("codex", { ...defaultHome, env, exists: files("/installed/.codex/auth.json") }).state).toBe("signed-out");
    expect(probeCliLogin("codex", { ...defaultHome, env, exists: files("/qa/.codex/auth.json") }).state).toBe("signed-in");
    expect(probeCliLogin("codex", { ...defaultHome, env: { ...env, CODEX_HOME: "/qa-codex" }, exists: files("/qa-codex/auth.json") }).state).toBe("signed-in");
  });
});

describe("login screen details", () => {
  it("reads options, a wrapped link and the code prompt", () => {
    const menu = "Select login method:\n ❯ 1. Claude account with subscription · Pro, Max\n   2. Anthropic Console account · API usage billing\n   3. 3rd-party platform";
    expect(describeLoginScreen(menu, "claude")).toEqual({
      options: ["Claude account with subscription · Pro, Max", "Anthropic Console account · API usage billing", "3rd-party platform"],
      acceptsApiKey: true,
    });
    expect(cursorOptionIndex(menu)).toBe(0);
    expect(cursorOptionIndex(menu.replace(" ❯ 1.", "   1.").replace("   2.", " ❯ 2."))).toBe(1);
    const progress = "Browser didn't open? Use the url below to sign in:\nhttps://claude.ai/oauth/authorize?code=true&client_id=\nabc123&state=xyz\n\nPaste code here if prompted >";
    expect(detectLoginScreen(progress)).toBe("in-progress");
    expect(describeLoginScreen(progress, "claude")).toMatchObject({ url: "https://claude.ai/oauth/authorize?code=true&client_id=abc123&state=xyz", needsCode: true });
    expect(describeLoginScreen("Enter this one-time code: ABCD-12345 at https://auth.openai.com/codex/device", "codex")).toMatchObject({ userCode: "ABCD-12345", url: "https://auth.openai.com/codex/device" });
    expect(describeLoginScreen("Not logged in https://evil.example.com/x", "kiro").url).toBeUndefined();
  });
});

describe("ChatService.loginAction", () => {
  function setup() {
    const writeKeys = vi.fn();
    const submit = vi.fn();
    const openExternal = vi.fn();
    const saveApiKey = vi.fn().mockReturnValue({ ok: true });
    const onLoginCleared = vi.fn();
    const chat = new ChatService({
      submit, writeKeys, openExternal, saveApiKey, onLoginCleared, keyDelayMs: 0,
      isAlive: () => true,
      pane: () => ({ agent: "claude", cwd: "/w", name: "Claude Code" }),
      livePaneIds: () => ["a"],
      transcriptFile: () => undefined,
      emitUpdated: () => {},
      emitState: () => {},
    });
    return { chat, writeKeys, submit, openExternal, saveApiKey, onLoginCleared };
  }

  it("refuses actions when no login is on screen, except saving a key", () => {
    const { chat, saveApiKey } = setup();
    expect(chat.loginAction("a", { kind: "chooseOption", index: 0 }).ok).toBe(false);
    expect(chat.loginAction("a", { kind: "saveApiKey", apiKey: "sk-ant-qa" })).toEqual({ ok: true, restartRequired: true });
    expect(saveApiKey).toHaveBeenCalledWith("claude", "sk-ant-qa");
    expect(chat.loginAction("a", { kind: "saveApiKey", apiKey: "com espaço" }).ok).toBe(false);
  });

  it("moves the menu cursor, pastes codes, opens the link and clears when the screen goes away", () => {
    const { chat, writeKeys, submit, openExternal, onLoginCleared } = setup();
    chat.onOutput("a", "Select login method:\n ❯ 1. Claude account with subscription\n   2. Anthropic Console account\n   3. 3rd-party platform");
    expect(chat.state("a").login).toMatchObject({ reason: "select-method", options: ["Claude account with subscription", "Anthropic Console account", "3rd-party platform"] });
    expect(chat.loginAction("a", { kind: "chooseOption", index: 1 })).toEqual({ ok: true });
    expect(writeKeys.mock.calls.map((call) => call[1])).toEqual(["\x1b[B", "\r"]);
    expect(chat.loginAction("a", { kind: "chooseOption", index: 7 }).ok).toBe(false);
    chat.onOutput("a", "\x1b[2JBrowser didn't open? Use the url below to sign in:\nhttps://claude.ai/oauth/authorize?x=1\n\nPaste code here if prompted >");
    expect(chat.state("a").login).toMatchObject({ reason: "in-progress", url: "https://claude.ai/oauth/authorize?x=1", needsCode: true });
    expect(chat.loginAction("a", { kind: "openUrl" })).toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledWith("https://claude.ai/oauth/authorize?x=1");
    expect(chat.loginAction("a", { kind: "submitCode", code: "  abc#def  " })).toEqual({ ok: true });
    expect(submit).toHaveBeenCalledWith("a", "abc#def");
    expect(chat.loginAction("a", { kind: "submitCode", code: "a\nb" }).ok).toBe(false);
    chat.onOutput("a", "\x1b[2JLogin successful. Press Enter to continue");
    expect(chat.state("a").login).toBeUndefined();
    expect(onLoginCleared).toHaveBeenCalledWith("a", "claude");
  });
});

describe("ChatService.promptAction", () => {
  it("answers a CLI choice screen by index and refuses without one", () => {
    const writeKeys = vi.fn();
    const chat = new ChatService({
      submit: vi.fn(), writeKeys, keyDelayMs: 0,
      isAlive: () => true,
      pane: () => ({ agent: "claude", cwd: "/w" }),
      livePaneIds: () => ["a"],
      transcriptFile: () => undefined,
      emitUpdated: () => {},
      emitState: () => {},
    });
    expect(chat.promptAction("a", { kind: "chooseOption", index: 0 }).ok).toBe(false);
    chat.onOutput("a", "Do you trust the files in this folder?");
    expect(chat.state("a").cliPrompt?.options).toBeUndefined();
    expect(chat.promptAction("a", { kind: "chooseOption", index: 0 }).ok).toBe(false);
    chat.onOutput("a", "❯ 1. Yes, proceed\n  2. No, exit");
    expect(chat.state("a").cliPrompt?.options).toEqual(["Yes, proceed", "No, exit"]);
    expect(chat.promptAction("a", { kind: "chooseOption", index: 1 })).toEqual({ ok: true });
    expect(writeKeys.mock.calls.map((call) => call[1])).toEqual(["\x1b[B", "\r"]);
    expect(chat.promptAction("a", { kind: "chooseOption", index: 5 }).ok).toBe(false);
    expect(chat.promptAction("a", { kind: "cancel" })).toEqual({ ok: true });
  });
});
