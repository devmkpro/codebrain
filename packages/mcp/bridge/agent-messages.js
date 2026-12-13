"use strict";

/**
 * Conversa entre agentes: texto que chega ao destinatário e retrato do que cada
 * um está fazendo agora. A entrega entra no turno em andamento (ver
 * StructuredPane.deliver); aqui só se monta a mensagem e se lê o estado.
 */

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
  if (typeof opts.agentActivity !== "function") return [];
  const key = (value) => String(value || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return (ptyManager.list?.() || [])
    .filter((pane) => pane.agent && pane.agent !== "shell" && pane.agent !== "browser" && !exclude.includes(pane.paneId))
    .filter((pane) => !workspace || key(pane.workspacePath || pane.cwd) === key(workspace))
    .map((pane) => ({ paneId: pane.paneId, name: labelOf(opts, pane.paneId), agent: pane.agent, ...(opts.agentActivity(pane.paneId) || {}) }));
}

/**
 * O cabeçalho identifica quem mandou com o id inteiro (o destinatário precisa
 * dele para responder) e traz o estado do remetente e do resto da equipe.
 */
function composeAgentMessage(ptyManager, opts, { from, to, type, content, workspace }) {
  const lines = [`[MESSAGE from ${labelOf(opts, from)} (${from}) | ${String(type || "update").toUpperCase()}] ${content}`];
  const sender = opts.agentActivity?.(from);
  if (sender) {
    lines.push("", `Sender now: ${describeActivity(sender)}`);
    const team = teamActivity(ptyManager, opts, { workspace, exclude: [from, to] });
    if (team.length) {
      lines.push("Team now:");
      for (const member of team.slice(0, MAX_TEAM_LINES)) lines.push(`- ${member.name} (${member.paneId}): ${describeActivity(member)}`);
      if (team.length > MAX_TEAM_LINES) lines.push(`- +${team.length - MAX_TEAM_LINES}: pane_list`);
    }
    lines.push(`Reply with pane_send_message({ to: "${from}" }) only when an answer or a result is needed. Keep working on your own task otherwise.`);
  }
  return lines.join("\n");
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

module.exports = { canDeliver, composeAgentMessage, deliverToAgent, describeActivity, teamActivity };
