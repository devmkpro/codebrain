import { describe, expect, it } from "vitest";
import { JsonRpcPeer, JsonRpcRequestError, type JsonRpcStreams } from "./json-rpc";
import { findExecutable, npmShimScript, resolveSpawnTarget } from "./spawn-target";
import { errorText, isAuthError } from "./common";

function pair() {
  const written: string[] = [];
  const lines: Array<(line: string) => void> = [];
  const closes: Array<(code: number | null) => void> = [];
  const streams: JsonRpcStreams = { write: (line) => written.push(line), onLine: (l) => lines.push(l), onClose: (c) => closes.push(c) };
  return { streams, written, feed: (msg: unknown) => lines.forEach((l) => l(typeof msg === "string" ? msg : JSON.stringify(msg))), close: (code: number | null) => closes.forEach((c) => c(code)) };
}

describe("JsonRpcPeer", () => {
  it("casa respostas por id, mesmo fora de ordem", async () => {
    const io = pair();
    const peer = new JsonRpcPeer(io.streams);
    const a = peer.request("a", { x: 1 });
    const b = peer.request("b");
    expect(io.written.map((line) => JSON.parse(line))).toEqual([{ jsonrpc: "2.0", id: 1, method: "a", params: { x: 1 } }, { jsonrpc: "2.0", id: 2, method: "b" }]);
    io.feed({ id: 2, result: "B" });
    io.feed({ id: 1, error: { code: -32000, message: "Authentication required" } });
    expect(await b).toBe("B");
    await expect(a).rejects.toBeInstanceOf(JsonRpcRequestError);
  });

  it("atende pedidos do outro lado e ignora lixo no stdout", async () => {
    const io = pair();
    const garbage: string[] = [];
    new JsonRpcPeer(io.streams, { onRequest: ({ method }) => (method === "ok" ? { done: true } : Promise.reject(new JsonRpcRequestError(method, { code: -32601, message: "não" }))), onGarbage: (line) => garbage.push(line) });
    io.feed("Loaded cached credentials.");
    io.feed({ jsonrpc: "2.0", id: 9, method: "ok" });
    io.feed({ jsonrpc: "2.0", id: 10, method: "nope" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(garbage).toEqual(["Loaded cached credentials."]);
    expect(io.written.map((line) => JSON.parse(line))).toEqual([{ jsonrpc: "2.0", id: 9, result: { done: true } }, { jsonrpc: "2.0", id: 10, error: { code: -32601, message: "não" } }]);
  });

  it("rejeita pedidos pendentes quando o processo termina e respeita o timeout", async () => {
    const io = pair();
    const peer = new JsonRpcPeer(io.streams);
    const pending = peer.request("x");
    const slow = peer.request("y", undefined, 10);
    await expect(slow).rejects.toThrow(/não respondeu a y/);
    io.close(3);
    await expect(pending).rejects.toThrow(/código 3/);
    await expect(peer.request("z")).rejects.toThrow(/já terminou/);
  });
});

describe("resolveSpawnTarget", () => {
  it("finds registered Linux commands from a desktop launcher with a minimal PATH", () => {
    const installed = new Set(["/home/user name/.local/bin/kiro-cli", "/home/user name/.opencode/bin/opencode", "/snap/bin/codex", "bin/codex"]);
    const linux = { platform: "linux" as const, env: { HOME: "/home/user name", PATH: "bin:/usr/bin" }, exists: (file: string) => installed.has(file) };
    expect(resolveSpawnTarget("kiro-cli", ["acp"], linux)).toEqual({ command: "/home/user name/.local/bin/kiro-cli", args: ["acp"] });
    expect(findExecutable("opencode", linux)).toBe("/home/user name/.opencode/bin/opencode");
    expect(findExecutable("codex", linux)).toBe("/snap/bin/codex");
    expect(findExecutable("codex", { ...linux, allowShell: false })).toBeNull();
  });

  const files = new Set(["C:\\npm\\gemini.cmd", "C:\\npm\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js", "C:\\npm\\node.exe", "C:\\bin\\codex.exe", "C:\\bin\\other.cmd"]);
  const opts = { platform: "win32" as const, env: { Path: "C:\\bin;C:\\npm", COMSPEC: "C:\\Windows\\cmd.exe" }, exists: (file: string) => files.has(file), readText: (file: string) => (file.endsWith("gemini.cmd") ? 'endLocal & "%_prog%"  "%dp0%\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js" %*' : "@echo off\nother.exe %*") };

  it("roda .exe direto e o shim do npm por node, sem cmd.exe", () => {
    expect(resolveSpawnTarget("codex", ["app-server"], opts)).toEqual({ command: "C:\\bin\\codex.exe", args: ["app-server"] });
    expect(resolveSpawnTarget("gemini", ["--acp"], opts)).toEqual({ command: "C:\\npm\\node.exe", args: ["C:\\npm\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js", "--acp"] });
  });

  it("usa cmd.exe só para .cmd sem metacaracteres", () => {
    expect(resolveSpawnTarget("other", ["acp"], opts)).toEqual({ command: "C:\\Windows\\cmd.exe", args: ["/d", "/s", "/c", '"C:\\bin\\other.cmd acp"'], verbatim: true });
    expect(resolveSpawnTarget("other", ["a&b"], opts)).toBeNull();
    expect(resolveSpawnTarget("missing", [], opts)).toBeNull();
    expect(findExecutable("C:\\bin\\codex.exe", opts)).toBe("C:\\bin\\codex.exe");
    expect(npmShimScript("C:\\x\\y.cmd", "nada")).toBeNull();
  });
});

describe("mensagens de erro", () => {
  it("tira a frase interna do JSON do provedor", () => {
    const nested = JSON.stringify({ error: { message: JSON.stringify({ error: { code: 401, message: "API key not valid. Please pass a valid API key.", status: "UNAUTHENTICATED" } }) } });
    expect(errorText(new Error(nested))).toBe("API key not valid. Please pass a valid API key.");
    expect(errorText("simples")).toBe("simples");
  });

  it("reconhece falta de login", () => {
    expect(isAuthError("unexpected status 401 Unauthorized")).toBe(true);
    expect(isAuthError("Authentication required")).toBe(true);
    expect(isAuthError("x", 401)).toBe(true);
    expect(isAuthError("file not found")).toBe(false);
  });
});
