import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStructuredPane } from "./structured-spawn";
import { resolveSpawnTarget } from "./transports/shared/spawn-target";
import { resolveProvider } from "../spawn/provider-resolver";
import { createStructuredTransport, transportKindFor } from "./transports";

describe("ACP personalizado no spawn", () => {
  it("preserva o ID e modelo sem herdar provider de outra CLI", () => {
    const ctx: any = { configStore: { get: () => ({}) } };
    expect(resolveProvider(ctx, { agent: "custom-acp:example", model: "modelo-local", providerId: "codex-oauth" }))
      .toEqual({ agent: "custom-acp:example", provider: null, providerId: null, model: "modelo-local" });
    expect(transportKindFor("custom-acp:example")).toBe("acp");
    expect(createStructuredTransport({ paneId: "p", agent: "custom-acp:example", cwd: "." })).toBeNull();
    expect(createStructuredTransport({ paneId: "p", agent: "custom-acp:example", cwd: ".", customAcp: { command: "agent", args: ["a b"] } })?.kind).toBe("acp");
  });

  it("recusa batch arbitrário sem shell e aceita shim npm com argumentos separados", () => {
    const opts = { platform: "win32" as const, env: { PATH: "C:\\bin" }, exists: (file: string) => /agent\.cmd$|node\.exe$|agent\.js$/i.test(file) };
    expect(resolveSpawnTarget("agent", ["hello world"], { ...opts, readText: () => "@echo off", allowShell: false })).toBeNull();
    const target = resolveSpawnTarget("agent", ["hello world"], { ...opts, readText: () => '"%dp0%\\agent.js" %*', allowShell: false });
    expect(target?.command).toMatch(/node\.exe$/i);
    expect(target?.args).toEqual(["C:\\bin\\agent.js", "hello world"]);
  });

  it("abre um processo ACP personalizado real e entrega uma resposta estruturada", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codebrain-acp-"));
    const script = path.join(dir, "agent.cjs");
    fs.writeFileSync(script, `const readline=require('node:readline');
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line); const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');
if(m.method==='initialize') send({jsonrpc:'2.0',id:m.id,result:{protocolVersion:1,agentCapabilities:{}}});
if(m.method==='session/new') send({jsonrpc:'2.0',id:m.id,result:{sessionId:'session'}});
if(m.method==='session/prompt'){send({jsonrpc:'2.0',method:'session/update',params:{sessionId:'session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'resposta ACP'}}}});send({jsonrpc:'2.0',id:m.id,result:{stopReason:'end_turn'}})} });`);
    const events: any[] = [];
    let pane: Awaited<ReturnType<typeof openStructuredPane>>;
    try {
      pane = await openStructuredPane({ config: { paneId: "custom-test", agent: "shell", cwd: dir }, agent: "custom-acp:fixture", cwd: dir, env: {}, args: [], customAcp: { command: process.execPath, args: [script] } }, {
        attach: (_config, connect) => { connect({ output: () => {}, idle: () => {}, exit: () => {}, event: (event) => events.push(event) }); return "custom-test"; },
        resolveCommand: () => { throw new Error("não deve resolver como CLI conhecida"); }, startTimeoutMs: 5000,
      });
      expect(pane?.paneId).toBe("custom-test");
      pane!.flush();
      pane!.pane.submit("olá");
      await viWait(() => events.some(event => event.type === "turn-completed"));
      expect(events).toContainEqual(expect.objectContaining({ type: "message-delta", text: "resposta ACP" }));
    } finally {
      pane?.pane.kill();
      await new Promise(resolve => setTimeout(resolve, 250));
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

async function viWait(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Resposta ACP não chegou a tempo");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
