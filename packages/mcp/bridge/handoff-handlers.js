"use strict";

const { paneIdentity, workspaceKey } = require("./session-handlers.js");
const { canDeliver, composeAgentMessage, deliverToAgent } = require("./agent-messages.js");

// Never fall back to an arbitrary orchestrator in another project.
function resolveHandoffDestination(ptyManager, opts, paneId, request) {
  const identity = paneIdentity(opts, paneId);
  if (!identity?.workspace) return null;
  const isDestination = (id, workspace) => {
    const target = paneIdentity(opts, id);
    const live = ptyManager.list?.().find((pane) => pane.paneId === id);
    return (
      id !== paneId &&
      ptyManager.hasPane(id) &&
      target &&
      live?.agent &&
      live?.agent !== "shell" &&
      live?.agent !== "browser" &&
      workspaceKey(target.workspace) === workspaceKey(workspace)
    );
  };
  if (request) {
    if (workspaceKey(identity.workspace) !== workspaceKey(request.workspace)) return null;
    const senderWorkspace = request.senderWorkspace || paneIdentity(opts, request.sender)?.workspace || identity.workspace;
    return isDestination(request.sender, senderWorkspace) ? request.sender : null;
  }
  const sameWorkspace = id => isDestination(id, identity.workspace);
  if (identity.parentPaneId && sameWorkspace(identity.parentPaneId)) return identity.parentPaneId;
  if (!identity.missionId) return null;
  const found = opts.memoryStore?.findOrchestrator?.({
    missionId: identity.missionId,
    workspace: identity.workspace,
  });
  const candidates = (found?.ok ? found.orchestrators : [])?.filter(sameWorkspace) || [];
  return candidates.length === 1 ? candidates[0] : null;
}

async function deliverHandoff(ptyManager, opts, queues, paneId, message, request) {
  if (request && !request.result && !ptyManager.hasPane(request.sender)) await Promise.resolve(opts.wakeAgent?.(request.sender)).catch(() => {});
  const destination = resolveHandoffDestination(ptyManager, opts, paneId, request);
  const workspace = paneIdentity(opts, paneId)?.workspace;
  const offlineSender = request && !ptyManager.hasPane(request.sender) && workspace &&
    workspaceKey(request.workspace) === workspaceKey(workspace) ? request.sender : null;
  if (request?.result) {
    return { paneId: request.sender, delivered: false, acknowledged: false, stored: true, reason: "already_recorded", messageId: request.result.id };
  }
  let stored = false;
  let messageId;
  if (destination || offlineSender) {
    try {
      const saved = opts.memoryStore?.saveAgentMessage?.({
        fromPane: paneId, toPane: destination || offlineSender, content: message,
        type: "result", parentId: request?.id, workspace,
      });
      stored = saved?.ok === true;
      messageId = saved?.id;
    } catch {}
  }
  if (!destination)
    return {
      paneId: offlineSender,
      stored,
      messageId,
      delivered: false,
      acknowledged: false,
      reason: offlineSender ? "destination_closed" : "no_unambiguous_destination",
    };

  // Queue by destination, not sender: two workers must not interleave a paste.
  const previous = queues.get(destination) || Promise.resolve();
  const pending = previous
    .catch(() => {})
    .then(async () => {
      if (resolveHandoffDestination(ptyManager, opts, paneId, request) !== destination)
        return {
          paneId: destination,
          delivered: false,
          acknowledged: false,
          reason: "destination_changed",
        };
      try {
        if (canDeliver(ptyManager, opts)) {
          const envelope = composeAgentMessage(ptyManager, opts, { from: paneId, to: destination, type: "result", content: message, workspace });
          const via = await deliverToAgent(ptyManager, opts, destination, envelope);
          return { paneId: destination, delivered: via !== "held", acknowledged: false, via };
        }
        ptyManager.writeSilent(destination, message, true);
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (!ptyManager.hasPane(destination))
          return {
            paneId: destination,
            delivered: false,
            acknowledged: false,
            reason: "destination_closed",
          };
        ptyManager.write(destination, "\r");
        // This confirms only the stdin write, not that the remote model read it.
        return { paneId: destination, delivered: true, acknowledged: false, via: "stdin" };
      } catch (error) {
        return {
          paneId: destination,
          delivered: false,
          acknowledged: false,
          reason: "write_failed",
          error: error.message || String(error),
        };
      }
    });
  queues.set(destination, pending);
  try {
    return { ...(await pending), stored, messageId };
  } finally {
    if (queues.get(destination) === pending) queues.delete(destination);
  }
}

module.exports = { resolveHandoffDestination, deliverHandoff };
