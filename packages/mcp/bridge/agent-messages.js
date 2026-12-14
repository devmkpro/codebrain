"use strict";

/**
 * Conversa entre agentes: texto que chega ao destinatário e retrato do que cada
 * um está fazendo agora. A entrega entra no turno em andamento (ver
 * StructuredPane.deliver); aqui só se monta a mensagem e se lê o estado.
 */

const { workspaceKey } = require("./session-handlers.js");
const MAX_TEAM_LINES = 8;

function clip(value, max) {
  const line = String(value || "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function labelOf(opts, paneId) {
  const activity = opts.agentActivity?.(paneId);
  return activity?.name || opts.paneLabels?.get?.(paneId) || opts.paneConfigs?.get?.(paneId)?.label || paneId;
}

/** Uma linha: "working · Edit src/app.ts · task: Corrigir o login". */
function describeActivity(activity) {
  if (!activity) return "unknown";
  const parts = [activity.status];
  if (activity.waitingFor) parts.push(`waiting for ${activity.waitingFor}`);
  if (activity.doing) parts.push(clip(activity.doing, 120));
  if (activity.status === "working" && activity.task) parts.push(`task: ${clip(activity.task, 120)}`);
  return parts.join(" · ");
}

/** Agentes do mesmo projeto, sem terminais nem navegadores. */
function teamActivity(ptyManager, opts, { workspace, exclude = [] } = {}) {
  const scope = workspaceKey(workspace);
  return (ptyManager.list?.() || [])
    .filter((pane) => pane.agent && pane.agent !== "shell" && pane.agent !== "browser" && !exclude.includes(pane.paneId))
    .filter((pane) => !workspace || workspaceKey(pane.workspacePath || pane.cwd) === scope)
    .map((pane) => ({ paneId: pane.paneId, name: labelOf(opts, pane.paneId), agent: pane.agent, ...(opts.agentActivity?.(pane.paneId) || {}) }));
}

/**
 * O cabeçalho identifica quem mandou com o id inteiro (o destinatário precisa
 * dele para responder) e traz o estado do remetente e do resto da equipe.
 */
function composeAgentMessage(ptyManager, opts, { from, to, type, content, workspace, messageId }) {
  const lines = [`[MESSAGE from ${labelOf(opts, from)} (${from}) | ${String(type || "update").toUpperCase()}] ${content}`];
  const sender = opts.agentActivity?.(from);
  lines.push("", `Sender now: ${describeActivity(sender)}`);
  if (sender && workspace && type !== "result") {
    const team = teamActivity(ptyManager, opts, { workspace, exclude: [from, to] });
    if (team.length) {
      lines.push("Team now:");
      for (const member of team.slice(0, MAX_TEAM_LINES)) lines.push(`- ${member.name} (${member.paneId}): ${describeActivity(member)}`);
      if (team.length > MAX_TEAM_LINES) lines.push(`- +${team.length - MAX_TEAM_LINES}: pane_list`);
    }
  }
  const reply = { from: to, to: from, type: "result", content: "<resposta completa>" };
  if (type === "task") {
    const args = { paneId: to, replyTo: messageId, status: "done", summary: "<resultado completo e evidências>" };
    lines.push(`Codebrain reply: Entregue uma única vez a ${from} via tool_invoke(${JSON.stringify({ name: "handoff_submit", arguments: args })}). Use blocked ou error se necessário. Não repita por pane_send_message.`);
  } else if (type === "question") {
    lines.push(`Codebrain reply: Responda uma única vez via pane_send_message(${JSON.stringify(reply)}).`);
  } else {
    lines.push("Codebrain reply: Incorpore esta informação. Não confirme recebimento nem devolva outro resultado automaticamente.");
  }
  return lines.join("\n");
}

function findAgentRequest(store, { worker, sender, replyTo, workspace }) {
  const rows = store?.getAgentConversation?.({ paneId: worker, limit: 500 })?.messages ?? [];
  const request = rows.findLast(row => row.to_pane === worker && row.from_pane !== worker &&
    (!sender || row.from_pane === sender) && (!replyTo || row.id === replyTo) &&
    (row.type === "task" || (sender && row.type === "question")) &&
    (!workspace || workspaceKey(row.workspace) === workspaceKey(workspace)));
  if (!request) return null;
  const result = rows.findLast(row => row.type === "result" && row.from_pane === worker &&
    row.to_pane === request.from_pane && row.parent_id === request.id);
  return { sender: request.from_pane, id: request.id, workspace: request.workspace, result };
}

/** Entrega imediata; sem o app (daemon), cai no submit do PTY. */
async function deliverToAgent(ptyManager, opts, paneId, text) {
  if (typeof opts.deliverToAgent === "function") return opts.deliverToAgent(paneId, text);
  if (typeof ptyManager.deliver === "function") return ptyManager.deliver(paneId, text);
  await ptyManager.submit(paneId, text);
  return "now";
}

function canDeliver(ptyManager, opts) {
  return typeof opts.deliverToAgent === "function" || typeof ptyManager.deliver === "function" || typeof ptyManager.submit === "function";
}

module.exports = { canDeliver, composeAgentMessage, deliverToAgent, describeActivity, findAgentRequest, teamActivity };
