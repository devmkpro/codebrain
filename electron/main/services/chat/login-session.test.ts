import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CliLoginSession } from "../../../../src/types/chat";
import { LoginSessions, type LoginPty } from "./login-session";

function fakePty() {
  let data: (chunk: string) => void = () => {};
  let exit: (code: number) => void = () => {};
  const pty: LoginPty & { emit: (chunk: string) => void; exit: (code: number) => void; writes: string[]; killed: boolean } = {
    writes: [],
    killed: false,
    write(chunk) { this.writes.push(chunk); },
    kill() { this.killed = true; },
    onData(callback) { data = callback; },
    onExit(callback) { exit = callback; },
    emit: (chunk) => data(chunk),
    exit: (code) => exit(code),
  };
  return pty;
}

function setup(signedIn = true) {
  const pty = fakePty();
  const events: CliLoginSession[] = [];
  const spawn = vi.fn().mockResolvedValue(pty);
  const openExternal = vi.fn();
  const sessions = new LoginSessions({
    loginCommand: (agent) => ({ claude: "claude auth login", gemini: "gemini", antigravity: "agy acp --login", kiro: "kiro-cli login" })[agent as "claude" | "gemini" | "antigravity" | "kiro"] ?? null,
    spawn,
    cwd: path.join(os.tmpdir(), "cb-login-test"),
    isSignedIn: async () => signedIn,
    openExternal,
    saveApiKey: () => ({ ok: true }),
    emit: (session) => events.push(session),
    keyDelayMs: 0,
  });
  return { sessions, pty, events, spawn, openExternal };
}

describe("LoginSessions", () => {
  it("reaproveita o login do Kiro quando o CLI confirma a sessão", async () => {
    const { sessions, spawn } = setup();
    expect((await sessions.start("kiro")).status).toBe("done");
    expect(spawn).not.toHaveBeenCalled();
    const signedOut = setup(false);
    expect((await signedOut.sessions.start("kiro")).status).toBe("running");
    expect(signedOut.spawn).toHaveBeenCalledWith("kiro", ["login"], expect.any(String));
  });

  it("conclui o Gemini quando a credencial muda sem o processo sair", async () => {
    let version: string | null = null;
    let signedIn = false;
    const pty = fakePty();
    const sessions = new LoginSessions({ loginCommand: () => "gemini", spawn: async () => pty, cwd: path.join(os.tmpdir(), "cb-login-test"), isSignedIn: async () => signedIn, openExternal: () => {}, saveApiKey: () => ({ ok: true }), emit: () => {}, credentialVersion: () => version, credentialPollMs: 10 });
    const started = await sessions.start("gemini");
    pty.emit("Enter the authorization code:");
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(sessions.get(started.id)?.status).toBe("running");
    signedIn = true;
    version = "new-file";
    await vi.waitFor(() => expect(sessions.get(started.id)?.status).toBe("done"));
    expect(pty.killed).toBe(true);
  });

  it("não conclui por credencial antiga ou depois do cancelamento", async () => {
    let version: string | null = "existing";
    const pty = fakePty();
    const sessions = new LoginSessions({ loginCommand: () => "gemini", spawn: async () => pty, cwd: path.join(os.tmpdir(), "cb-login-test"), isSignedIn: async () => true, openExternal: () => {}, saveApiKey: () => ({ ok: true }), emit: () => {}, credentialVersion: () => version, credentialPollMs: 10 });
    const started = await sessions.start("gemini");
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(sessions.get(started.id)?.status).toBe("running");
    sessions.stop(started.id);
    version = "changed";
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(sessions.get(started.id)?.status).toBe("cancelled");
  });
  it("runs the CLI login command in a private terminal and exposes the login screen", async () => {
    const { sessions, pty, spawn, openExternal } = setup();
    const started = await sessions.start("claude");
    expect(spawn).toHaveBeenCalledWith("claude", ["auth", "login"], expect.stringContaining("cb-login-test"));
    expect(started.status).toBe("running");
    pty.emit("Opening browser to sign in…\r\nBrowser didn't open? Use the url below to sign in:\r\nhttps://claude.ai/oauth/authorize?code=true\r\n\r\nPaste code here if prompted >");
    expect(sessions.get(started.id)?.login).toMatchObject({ reason: "in-progress", url: "https://claude.ai/oauth/authorize?code=true", needsCode: true });
    expect(sessions.action(started.id, { kind: "openUrl" })).toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledWith("https://claude.ai/oauth/authorize?code=true");
    expect(sessions.action(started.id, { kind: "submitCode", code: "abc" })).toEqual({ ok: true });
    expect(pty.writes[0]).toBe("\x1b[200~abc\x1b[201~");
    expect((await sessions.start("claude")).id).toBe(started.id);
  });

  it("trusts only the login folder and captures the Gemini authorization link and code prompt", async () => {
    const { sessions, pty } = setup(false);
    const started = await sessions.start("gemini");
    pty.emit("Select a workspace trust level:\r\n> 1. Trust folder (cli-login)\r\n2. Trust parent folder (userData)\r\n3. Don't trust");
    await vi.waitFor(() => expect(pty.writes).toEqual(["\r"]));
    pty.emit("https://accounts.google.com/o/oauth2/v2/auth?state=fixture\r\n\r\nEnter the authorization code:");
    expect(sessions.get(started.id)?.login).toMatchObject({
      reason: "in-progress",
      url: "https://accounts.google.com/o/oauth2/v2/auth?state=fixture",
      needsCode: true,
    });
    sessions.stop(started.id);
  });

  it("oferece o campo do Antigravity assim que o link aparece e envia o código por linha", async () => {
    const { sessions, pty, events } = setup();
    const started = await sessions.start("antigravity");
    const code = "4/EXAMPLE-ONLY";
    const url = "https://accounts.google.com/o/oauth2/v2/auth?state=fixture";
    expect(sessions.action(started.id, { kind: "submitCode", code }).ok).toBe(false);
    pty.emit(`Open the following URL:\n${url}\n`);
    expect(sessions.get(started.id)?.login).toMatchObject({ url, needsCode: true });
    expect(sessions.action(started.id, { kind: "submitCode", code })).toEqual({ ok: true });
    expect(pty.writes).toEqual([`${code}\n`]);
    pty.emit(`\nProcessing ${code}`);
    expect(JSON.stringify(events)).not.toContain(code);
    pty.exit(0);
    await vi.waitFor(() => expect(sessions.get(started.id)?.status).toBe("done"));
  });

  it("finishes as done when the CLI reports success and the credential appears", async () => {
    const { sessions, pty, events } = setup(true);
    const started = await sessions.start("claude");
    pty.emit("Login successful.");
    await vi.waitFor(() => expect(sessions.get(started.id)?.status).toBe("done"));
    expect(pty.killed).toBe(true);
    expect(events.at(-1)).toMatchObject({ status: "done" });
    expect(sessions.action(started.id, { kind: "openUrl" }).ok).toBe(false);
  });

  it("fails when the CLI exits without a credential, and cancels on request", async () => {
    const first = setup(false);
    const started = await first.sessions.start("claude");
    first.pty.exit(1);
    await vi.waitFor(() => expect(first.sessions.get(started.id)?.status).toBe("failed"));
    const second = setup();
    const other = await second.sessions.start("claude");
    expect(second.sessions.action(other.id, { kind: "cancel" })).toEqual({ ok: true });
    expect(second.sessions.get(other.id)?.status).toBe("cancelled");
    expect((await second.sessions.start("unsupported")).status).toBe("failed");
  });
});
