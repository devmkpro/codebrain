import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!DOCTYPE html>", { url: "https://localhost" });
for (const key of ["window","document","navigator","localStorage","HTMLElement","CustomEvent","Event","Node","Element"])
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
const { useAgentsStore } = await import("../src/stores/agents-store");
const { usePanesStore } = await import("../src/stores/panes-store");
const { useProvidersStore } = await import("../src/stores/providers-store");
const { startBackgroundAgents } = await import("../src/components/agents/background-agents");
const { openAgent } = await import("../src/components/agents/agent-launch");
const { ingestMissionPane } = await import("../src/components/missions/mission-association");
const { stableAgentRows } = await import("../src/components/shell/stable-agent-rows");
const workspacePath = "/workspace";
const agents = Array.from({length:30}, (_,i) => ({
  id:"a"+i, name:"Agent "+i, title:i===29?"Orquestrador central":"Especialista",
  cli:"codex", providerId:"codex-oauth", model:"gpt-6.2-sol", workspacePath, instructions:"", description:"",
  folderAccess:{mode:"workspace",folders:[]}, skills:[], paneIds:[], avatar:{seed:String(i)},
  conversations: i===29 ? [{paneId:"saved",workspacePath}] : []
}));
const queue = [];
const calls = [];
const attached = [];
let busy = 0;
let peak = 0;
let pause = true;
window.requestIdleCallback = fn => queue.push(fn);
window.cancelIdleCallback = () => {};
window.setTimeout = (fn, delay) => { if (delay === 15000) checkPause = true; queue.push(fn); };
window.codeBrainApp = {
  agents:{
    conversationSession: async () => ({agent:"codex",model:"gpt-6.2-astra",providerId:"codex-oauth"}),
    attachPane: async ({agentId}) => { attached.push(agentId); return {ok:true}; }
  },
  pty:{ spawn:async config => {
    peak = Math.max(peak, ++busy);
    await new Promise(resolve => setImmediate(resolve));
    busy--;
    if (pause) {pause=false;return {ok:false,deferred:true};}
    calls.push(config);
    ingestMissionPane({paneId:config.paneId,agent:"codex",cwd:workspacePath});
    const panels = usePanesStore.getState().panes;
    const order = agents.map(agent => agent.id);
    const rows = stableAgentRows(panels,agents,{agentOrder:order},agents);
    assert.deepEqual(rows.map(row=>row.pane?.agentId ?? row.agent.id), order);
    assert.equal(panels.find(panel=>panel.id===config.paneId).agentId,config.backgroundAgentId);
    return {ok:true,paneId:config.paneId};
  } }
};
useProvidersStore.setState({loaded:true,providers:[{id:"codex-oauth",host:"codex",type:"codex",models:["gpt-6.2-sol","gpt-6.2-astra"]}]});
useAgentsStore.setState({loaded:true,agents});
usePanesStore.setState({panes:[{id:"active",status:"running",agentId:"a0",cwd:workspacePath}],activePaneId:"active"});
const stop = startBackgroundAgents();
const tick = () => new Promise(resolve=>setImmediate(resolve));
let checkPause=false;
let duplicate;
for(let count=0;count<250 && (queue.length||busy);count++) {
  queue.shift()?.();
  await tick();
  if(busy && checkPause && !duplicate) duplicate=openAgent(agents[29],{background:true});
}
await duplicate;
assert.ok(checkPause);
assert.equal(peak,1);
assert.equal(calls.length,29);
assert.equal(new Set(attached).size,29);
assert.equal(calls[0].paneId,"saved");
assert.ok(calls.every(c=>c.model==="gpt-6.2-sol" && c.effort==="medium" && !c.initialPrompt));
assert.equal(usePanesStore.getState().activePaneId,"active");
stop();
const report = {count:agents.length,started:calls.length,existing:1,peak,checkPause,focusPreserved:true};
mkdirSync("local",{recursive:true});
writeFileSync("local/startup-agents.json",JSON.stringify(report));
console.log(report);
dom.window.close();

ingestMissionPane({paneId:"external",agent:"codex",parentPaneId:"active",cwd:workspacePath});
assert.equal(usePanesStore.getState().activePaneId,"active");
const { CodexAppServerTransport } = await import("../electron/main/services/chat/transports/codex-app-server/codex-transport");
const { ReplayProcess, loadFixture } = await import("../electron/main/services/chat/transports/__fixtures__/replay");
const processes = [];
const spawn = () => {
  const rows = loadFixture("codex-turn-text.jsonl");
  if (processes.length) rows.find(row => row.msg.method==="thread/start").msg.method="thread/resume";
  const proc = new ReplayProcess(rows, {fallback:{"account/read":{account:{type:"apiKey"}}}});
  processes.push(proc);
  return proc;
};
const sessions = calls.map(c => new CodexAppServerTransport({...c,deferCodexStart:true},{spawn}));
await Promise.all(sessions.map(session=>session.start()));
assert.equal(processes.length,0);
const session = sessions[0];
const original = globalThis.setTimeout;
let release;
globalThis.setTimeout = (fn,ms,...args) => {
  if(ms!==120000) return original(fn,ms,...args);
  release=fn;
  return {unref(){}};
};
try {
  for(let i=0;i<2;i++){
    const completed = new Promise(resolve=>{
      const off=session.onEvent(e=>{if(e.type==="turn-completed"){off();resolve()}});
    });
    await session.send({text:"oi",messageId:"msg-1"});
    await completed;
    const proc = processes[i];
    assert.equal(proc.sent.find(msg=>msg.method==="turn/start").params.effort,"medium");
    if(i===1)assert.equal(proc.sent.find(msg=>msg.method==="thread/resume").params.threadId,session.sessionId);
    assert.equal(proc.killed,false);
    release();
    assert.equal(proc.killed,true);
  }
} finally {
  globalThis.setTimeout=original;
  await Promise.all(sessions.map(s=>s.dispose()));
}
console.log("PASS deferred Codex, medium effort, idle release, native resume and focus");
