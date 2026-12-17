#!/usr/bin/env node
/**
 * Agente ACP falso para o teste de carga do Codebrain em modo dev.
 *
 * Fala JSON-RPC por stdio como um CLI real (initialize, session/new,
 * session/prompt) e responde cada prompt com um turno longo: texto em
 * markdown transmitido em pedaços pequenos, blocos de código, tabela e
 * chamadas de ferramenta com saída. Não chama nenhum modelo nem a rede.
 *
 * Ritmo configurável por variáveis de ambiente:
 *   STRESS_CHUNK_MS   intervalo entre pedaços (padrão 40)
 *   STRESS_TURN_CHARS tamanho aproximado de cada resposta (padrão 6000)
 */
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

const CHUNK_MS = Number(process.env.STRESS_CHUNK_MS) || 40;
const TURN_CHARS = Number(process.env.STRESS_TURN_CHARS) || 6000;
let turn = 0;
const cancelled = new Set();

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const update = (sessionId, payload) => send({ method: "session/update", params: { sessionId, update: payload } });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const WORDS = "o serviço lê a fila valida o payload grava no banco e responde ao cliente com o status da operação quando o cache expira a consulta volta ao postgres e o tempo sobe".split(" ");
const sentence = () => {
  const n = 8 + Math.floor(Math.random() * 14);
  const words = Array.from({ length: n }, () => WORDS[Math.floor(Math.random() * WORDS.length)]);
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return words.join(" ") + ".";
};

function buildTurnText(n) {
  const parts = [`## Passo ${n}: análise do módulo \`worker-${n % 7}\`\n\n`];
  while (parts.join("").length < TURN_CHARS) {
    const kind = Math.random();
    if (kind < 0.45) parts.push(`${sentence()} ${sentence()} ${sentence()}\n\n`);
    else if (kind < 0.65) parts.push(Array.from({ length: 4 }, () => `- **${WORDS[Math.floor(Math.random() * WORDS.length)]}**: ${sentence()}`).join("\n") + "\n\n");
    else if (kind < 0.85) {
      const lines = Array.from({ length: 12 }, (_, i) => `  const value${i} = await queue.pop(${i}); // ${WORDS[i % WORDS.length]}`);
      parts.push("```ts\nexport async function handle() {\n" + lines.join("\n") + "\n  return { ok: true };\n}\n```\n\n");
    } else {
      const rows = Array.from({ length: 5 }, (_, i) => `| rota-${i} | ${Math.round(Math.random() * 900)} ms | ${Math.round(Math.random() * 100)}% |`);
      parts.push("| Rota | p95 | CPU |\n|---|---|---|\n" + rows.join("\n") + "\n\n");
    }
  }
  return parts.join("");
}

async function runTurn(id, sessionId) {
  turn++;
  const text = buildTurnText(turn);
  const tools = 1 + Math.floor(Math.random() * 3);
  const toolAt = new Set(Array.from({ length: tools }, () => Math.floor(Math.random() * text.length)));
  let i = 0;
  while (i < text.length) {
    if (cancelled.has(sessionId)) break;
    if ([...toolAt].some((at) => at >= i && at < i + 24)) {
      const toolCallId = randomUUID();
      const command = `rg -n "queue.pop" src/worker-${turn % 7}`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, status: "in_progress", title: command, kind: "execute", content: [], locations: [] });
      await sleep(300 + Math.random() * 700);
      const output = Array.from({ length: 20 }, (_, k) => `src/worker-${turn % 7}/file${k}.ts:${k * 7}:  const value = await queue.pop(${k});`).join("\n");
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", title: command, kind: "execute", content: [{ type: "content", content: { type: "text", text: output } }], locations: [] });
      toolAt.clear();
    }
    const size = 8 + Math.floor(Math.random() * 24);
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: text.slice(i, i + size) } });
    i += size;
    await sleep(CHUNK_MS);
  }
  const stopReason = cancelled.delete(sessionId) ? "cancelled" : "end_turn";
  send({ id, result: { stopReason, usage: { inputTokens: 1200, outputTokens: Math.round(text.length / 4), totalTokens: 1200 + Math.round(text.length / 4) } } });
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: { loadSession: false, promptCapabilities: { image: false, embeddedContext: true }, mcpCapabilities: { http: true, sse: false } }, agentInfo: { name: "stress-fake-acp", version: "1.0.0" } } });
  } else if (method === "session/new") {
    send({ id, result: { sessionId: randomUUID(), models: { availableModels: [{ modelId: "fake-stress", name: "Fake stress" }], currentModelId: "fake-stress" } } });
  } else if (method === "session/prompt") {
    void runTurn(id, params?.sessionId);
  } else if (method === "session/cancel") {
    cancelled.add(params?.sessionId);
  } else if (id !== undefined) {
    send({ id, result: {} });
  }
});
rl.on("close", () => process.exit(0));
