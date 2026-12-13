import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { transform } from "esbuild";

const source = readFileSync(new URL("../electron/main/services/chat/structured-pane.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "node22" });
const { StructuredPane } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const checks = [];
const next = (events, name) => once(events, name, { signal: AbortSignal.timeout(3000) });

async function setup(unavailable = []) {
  const events = new EventEmitter();
  const attempts = [];
  const turns = [];
  const provider = agent => {
    const stream = new EventEmitter();
    return {
      agent,
      busy: false,
      onEvent(callback) {
        stream.on("event", callback);
        return () => stream.off("event", callback);
      },
      async start() {
        if (unavailable.includes(agent)) stream.emit("event", { type: "login-required" });
      },
      async send({ text }) {
        this.busy = true;
        turns.push({ agent, text });
        events.emit("sent");
      },
      end(status, error) {
        this.busy = false;
        stream.emit("event", { type: "turn-completed", status, error, turnId: "t" });
      },
      exit() { stream.emit("event", { type: "exit", code: 1 }); },
      approveLater() { stream.emit("event", { type: "approval-request", approval: { id: "pending", title: "Review" } }); },
      async interrupt() {},
      async dispose() {},
    };
  };
  const pane = new StructuredPane(() => provider("codex"), {
    idle: () => events.emit("idle"),
    event: event => events.emit(event.type, event),
    output() {},
    exit: () => events.emit("closed"),
  });
  pane.fallback = {
    candidates: () => ["claude", "antigravity", "codex"].map(agent => ({ agent })),
    mask: async text => text.replace("fixture-secret", "[redacted]"),
    switchTo: ({ agent }, signal) => new Promise(resolve => {
      attempts.push(agent);
      const result = pane.queueRuntimeHandover({
        create: () => provider(agent),
        commit: () => signal.throwIfAborted(),
        finished: resolve,
      });
      if (!result.ok) resolve(result);
    }),
  };
  await pane.start();
  pane.submit("request fixture-secret");
  return { pane, attempts, turns, events };
}

{
  const { pane, attempts, turns, events } = await setup();
  pane.submit("queued");
  const first = next(events, "sent");
  const codex = pane.current;
  codex.end("failed", "Usage limit reached");
  codex.exit();
  await first;
  const second = next(events, "sent");
  pane.current.end("failed", "Rate limit exceeded");
  await second;
  assert.deepEqual(turns.map(t => t.agent), ["codex", "claude", "antigravity"]);
  assert.ok(turns.slice(1).every(t => t.text.includes("[redacted]") && !t.text.includes("fixture-secret")));
  const queued = next(events, "sent");
  pane.current.end("failed", "HTTP 429");
  await queued;
  assert.deepEqual(attempts, ["claude", "antigravity"]);
  assert.equal(turns.length, 4);
  assert.equal(turns[3].text, "queued");
  pane.kill();
  checks.push("quota, deferred exit, masked continuation, finite chain, FIFO");
}

{
  const { pane, attempts, turns, events } = await setup(["claude"]);
  const sent = next(events, "sent");
  pane.current.exit();
  await sent;
  assert.deepEqual(attempts, ["claude", "antigravity"]);
  assert.equal(turns[1].agent, "antigravity");
  pane.kill();
  checks.push("unexpected exit skips unavailable backup");
}

{
  const { pane, turns, events } = await setup();
  const idle = next(events, "idle");
  pane.current.end("failed", "quota exceeded");
  await pane.interrupt();
  await idle;
  assert.equal(turns.length, 1);
  pane.kill();
  checks.push("stop during fallback");
}

{
  const { pane, turns, attempts, events } = await setup();
  pane.fallback.mask = async () => { throw new Error("masking unavailable"); };
  const idle = next(events, "idle");
  pane.current.end("failed", "quota exceeded");
  await idle;
  assert.equal(turns.length, 1);
  assert.equal(attempts.length, 0);
  pane.kill();
  checks.push("masking failure prevents forwarding");
}

{
  const { pane, attempts } = await setup();
  pane.current.approveLater();
  pane.current.end("failed", "rate limit");
  assert.equal(pane.isRecovering, false);
  assert.equal(attempts.length, 0);
  pane.kill();
  checks.push("no handover with a pending approval");
}

for (const [status, error] of [["interrupted", "429"], ["failed", "permission denied"], ["completed", ""]]) {
  const { pane, attempts } = await setup();
  const original = pane.current;
  original.end(status, error);
  assert.equal(pane.isRecovering, false);
  assert.equal(attempts.length, 0);
  pane.kill();
  checks.push(status + " does not switch");
}

mkdirSync("local", { recursive: true });
writeFileSync("local/chat-fallback-smoke.json", JSON.stringify({ checks }, null, 2));
console.log("PASS", checks);
