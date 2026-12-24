"use strict";

const { buildWakeMessage, buildWakeMessageParts } = require("./handoff-wake-message.js");
const { clarifyBroadcastPayload } = require("./clarify-broadcast.js");
const { describeEvidence, evaluateHandoff } = require("./contract.js");
const { createSessionHandlers, paneIdentity, workspaceKey } = require("./session-handlers.js");
const { deliverHandoff } = require("./handoff-handlers.js");
const { canDeliver, composeAgentMessage, deliverToAgent, findAgentRequest, teamActivity } = require("./agent-messages.js");
const { paneSafety, shellWriteGuard, describeShell, isGitDiffPager, isSystemctlPager, isShellInputRecovery } = require("./coordination/pane-safety.js");

/**
 * Memory protocol injected into pane_write so the AI agent is
 * constantly reminded to use memory_read/write/search and pattern_write.
 * This is code-level enforcement — not just a prompt suggestion.
 */
const MEMORY_PROTOCOL_PREFIX = `
Contexto: para task não trivial, use memory_search + pattern_list uma vez antes de agir.
Entrega: use handoff_submit ao concluir; registre decisões duráveis com memory_write.
Coordenação: pane_write entrega tasks; pane_send_message envia updates curtos.
`.trim();

/**
 * Worker contract footer — auto-appended to task writes (>80 chars) to
 * ensure workers always terminate with handoff_submit instead of going idle.
 * Ensures workers always terminate via handoff_submit instead of going idle silently.
 */
const WORKER_CONTRACT_FOOTER = `
Final da task: chame mcp__codebrain__handoff_submit({ paneId: "<your_pane_id>", summary: "...", status: "done"|"blocked"|"error", artifacts: [...], evidence: { commands: [{ cmd, exitCode }], checks: [...], files: [...], tested } }) como última ação.`;

/**
 * Orchestrator no-edit warning — injected on first write to orchestrator panes.
 * Code-level enforcement that the orchestrator MUST NOT edit files.
 * This reinforces the prompt-based rule with a visible code-level warning.
 */
const ORCHESTRATOR_NO_EDIT_BANNER = `
ORCHESTRATOR: não edite arquivos nem rode Bash para implementar. Use task_create → task_assign → pane_write.
`.trim();

// Stuck detection: 5 minutes without output → fire event
const STUCK_THRESHOLD_MS = 5 * 60 * 1000;
const STUCK_SCAN_INTERVAL_MS = 60 * 1000;
// Idle unproductive: worker idle >2min with no task in_progress
const IDLE_UNPRODUCTIVE_THRESHOLD_S = 120;

/**
 * Pane-related bridge handlers (spawn, read, write, list, idle, roles, messages).
 */
function createPaneHandlers(ptyManager, opts) {
  const roleMap = opts.roleMap || new Map();
  const idleWaiters = new Map();
  const previousHandoffs = new Map();
  const delegatedTasks = new Map();

  /** Agente salvo parado: abre (só o app sabe abrir) e devolve o pane que vai receber o texto. */
  async function openStoppedAgent(paneId) {
    if (ptyManager.hasPane(paneId)) return { ok: true, paneId };
    const opened = await opts.wakeAgent?.(paneId);
    return opened?.ok && opened.paneId ? { ok: true, paneId: opened.paneId } : { ok: false, error: opened?.error || "pane not found" };
  }

  function resolveIdleWaiters(paneId, result) {
    const waiters = idleWaiters.get(paneId);
    if (!waiters) return;
    idleWaiters.delete(paneId);
    for (const finish of waiters) finish(result);
  }

  function currentHandoff(paneId) {
    const result = opts.memoryStore?.getHandoff?.({ paneId });
    if (!result?.ok || !result.handoff) return null;
    if (previousHandoffs.has(paneId) && result.handoff.id === previousHandoffs.get(paneId)) return null;
    return result.handoff;
  }
  // Serializes pokeOrchestrator writes per worker pane to avoid race conditions
  const handoffPokeChain = new Map();
  const handoffDeliveryQueue = new Map();
  const shellWrites = new Set();
  const sessionHandlers = createSessionHandlers(opts);

  function registerActor(data) {
    const store = opts.memoryStore;
    const previous = store?.actorGetMetadata?.({ paneId: data.paneId });
    const result = store?.actorRegister?.(data);
    // actorRegister uses INSERT OR REPLACE. Do not discard unrelated metadata
    // (including existing access/owner context) while refreshing runtime data.
    if (result?.ok && previous?.ok && Object.keys(previous.metadata || {}).length)
      store.actorSetMetadata?.({ paneId: data.paneId, metadata: previous.metadata });
  }

  function finishSpawn(result, request) {
    if (!result.paneId || result.ok === false || !request.initialPrompt || request.agent === "shell") return result;
    const persisted = sessionHandlers.persistSpawnAssignment({
      paneId: result.paneId, prompt: request.initialPrompt, name: request.label,
      workspace: result.cwd || request.cwd, missionId: result.missionId || request.missionId,
      parentPaneId: request.parentPaneId,
    });
    return { ...result, ok: persisted.ok, taskId: persisted.taskId || null,
      assignmentPersisted: persisted.persisted, ...(persisted.ok ? {} : { error: persisted.error }) };
  }

  // ── Update turn count in actor registry when pane produces output ──────────
  // ptyManager emits: ("output", paneId, data) — note positional args, not object
  const outputTurnDebounce = new Map();
  ptyManager.on("output", (paneId, _data) => {
    try {
      const store = opts.memoryStore;
      if (!store?.actorUpdateTurn) return;
      // Debounce turn updates to every 5 seconds per pane to avoid spamming SQLite
      const now = Date.now();
      const last = outputTurnDebounce.get(paneId) || 0;
      if (now - last < 5000) return;
      outputTurnDebounce.set(paneId, now);
      store.actorUpdateTurn({ paneId });
    } catch {}
  });

  ptyManager.on("idle", ({ paneId, idle }) => {
    resolveIdleWaiters(paneId, { idle: true, lastOutput: idle?.lastOutput });
    // Update actor registry: pane went idle → success
    try {
      const store = opts.memoryStore;
      if (store?.actorUpdateStatus) {
        store.actorUpdateStatus({ paneId, status: 'idle', lastOutcome: 'success' });
      }
    } catch {}
  });

  // ── Watchdog dedup state ──────────────────────────────────────────────────
  // Tracks which workers have already been alerted about (paneId:state → true)
  const watchdogAlerted = new Map();

  /**
   * Poke the orchestrator of a worker's mission with a watchdog alert.
   * Uses the same serialized writeSilent pattern as handoff's pokeOrchestrator.
   * Deduplicates: only alerts once per paneId+state until the state changes.
   */
  function watchdogPokeOrchestrator(workerPaneId, state, label, durationSec) {
    const dedupKey = `${workerPaneId}:${state}`;
    if (watchdogAlerted.has(dedupKey)) return;
    watchdogAlerted.set(dedupKey, true);

    const workerLabel = label || opts.paneLabels?.get(workerPaneId) || workerPaneId.slice(0, 8);
    const shortId = workerPaneId.slice(0, 8);
    const msg = `[watchdog] Worker "${workerLabel}" (pane ${shortId}) parou — status=${state}, sem atividade há ~${durationSec}s. Verifique com pane_read/actor_status e decida: respawn (swarm_respawn), reassign task, ou seguir sem ele.`;

    // Find orchestrator — same logic as handoffSubmit pokeOrchestrator
    const orchestratorPaneId = (() => {
      try {
        const store = opts.memoryStore;
        if (store?.getActorRole && store?.findOrchestrator) {
          const workerRole = store.getActorRole({ paneId: workerPaneId });
          if (workerRole.ok && workerRole.missionId) {
            const orchs = store.findOrchestrator({ missionId: workerRole.missionId });
            if (orchs.ok && orchs.count >= 1) {
              const pid = orchs.orchestrators[0];
              if (ptyManager.hasPane(pid)) return pid;
            }
          }
        }
      } catch {}
      for (const [pid, role] of roleMap) {
        if (role === "orchestrator" && ptyManager.hasPane(pid)) return pid;
      }
      return null;
    })();

    if (!orchestratorPaneId) return;

    // Serialize using the same handoffPokeChain to avoid collision
    const prevChain = handoffPokeChain.get(workerPaneId) ?? Promise.resolve();
    const nextChain = prevChain.then(async () => {
      if (!ptyManager.hasPane(orchestratorPaneId)) return;
      ptyManager.writeSilent(orchestratorPaneId, msg);
      await new Promise(r => setTimeout(r, 500));
      if (!ptyManager.hasPane(orchestratorPaneId)) return;
      ptyManager.write(orchestratorPaneId, "\r");
      await new Promise(r => setTimeout(r, 350));
    });
    handoffPokeChain.set(workerPaneId, nextChain);
  }

  // Clear dedup when a worker produces new output (state changed)
  ptyManager.on("output", (paneId) => {
    // Remove all dedup entries for this paneId so future stalls re-alert
    for (const key of watchdogAlerted.keys()) {
      if (key.startsWith(paneId + ":")) watchdogAlerted.delete(key);
    }
  });

  // ── Watchdog: poke orchestrator when a worker exits unexpectedly ──────────
  ptyManager.on("exit", (paneId, exitCode) => {
    resolveIdleWaiters(paneId, { idle: false, exited: true, exitCode });
    previousHandoffs.delete(paneId);
    delegatedTasks.delete(paneId);
    try {
      // Only alert for workers (not orchestrators, not shell, not browser)
      const store = opts.memoryStore;
      let isWorker = false;
      let label = opts.paneLabels?.get(paneId) || "";
      try {
        if (store?.getActorRole) {
          const role = store.getActorRole({ paneId });
          if (role?.ok && role?.role === "worker") isWorker = true;
          if (role?.ok && role?.role === "orchestrator") return; // don't alert about orchestrator itself
        }
      } catch {}
      // Fallback: check roleMap
      if (!isWorker) {
        const role = roleMap.get(paneId);
        if (role === "orchestrator") return;
        if (role === "worker") isWorker = true;
      }
      // Skip shell and browser panes
      if (!isWorker) {
        const agent = opts.paneConfigs?.get?.(paneId)?.agent;
        if (agent === "shell" || !agent) return;
      }

      watchdogPokeOrchestrator(paneId, 'exited', label, 0);
    } catch {}
  });

  // ── Stuck detection fiber (scans every 60s) ────────────────────────────────
  const stuckScanTimer = setInterval(() => {
    try {
      const store = opts.memoryStore;
      if (!store?.actorDetectStuck) return;
      const { stuck = [] } = store.actorDetectStuck({ thresholdMs: STUCK_THRESHOLD_MS });
      for (const actor of stuck) {
        // Only flag panes that are still alive in the PTY manager
        if (!ptyManager.hasPane(actor.pane_id)) continue;
        // Mark as stuck in DB
        store.actorUpdateStatus({ paneId: actor.pane_id, status: 'stuck' });
        // Fire hooksManager event so the orchestrator can react
        try {
          opts.hooksManager?.fire?.('pane_stuck', {
            paneId: actor.pane_id,
            label: actor.label || actor.agent || actor.pane_id.slice(0, 8),
            lastTurnTime: actor.last_turn_time,
            stuckDuration: Date.now() - actor.last_turn_time,
          });
        } catch {}
        // Watchdog: poke the orchestrator about this stuck worker
        const stuckDurationSec = Math.round((Date.now() - (actor.last_turn_time || Date.now())) / 1000);
        watchdogPokeOrchestrator(actor.pane_id, 'stuck', actor.label || actor.agent, stuckDurationSec);
      }

      // ── Watchdog: detect "idle unproductive" workers ──────────────────────
      // Workers that are idle but have NO task in_progress in the kanban board.
      // These are workers waiting for work or that lost their task context.
      // Threshold: IDLE_UNPRODUCTIVE_THRESHOLD_MS (default 120s = 2min).
      try {
        if (store?.listKanbanTasks) {
          const allPanes = ptyManager.list();
          for (const pane of allPanes) {
            if (pane.status !== 'idle') continue;
            // Skip non-workers
            const role = roleMap.get(pane.paneId);
            if (role === 'orchestrator' || role === undefined) continue;
            const agent = opts.paneConfigs?.get?.(pane.paneId)?.agent;
            if (agent === 'shell' || agent === 'browser' || !agent) continue;

            // Check last turn time
            let actorData = null;
            try { actorData = store.getActorRole?.({ paneId: pane.paneId }); } catch {}
            const lastTurn = actorData?.last_turn_time || 0;
            const idleSec = lastTurn > 0 ? Math.round((Date.now() - lastTurn) / 1000) : 999;
            if (idleSec < IDLE_UNPRODUCTIVE_THRESHOLD_S) continue;

            // Check if worker has any task in_progress
            const tasks = store.listKanbanTasks({ assigned_to: pane.paneId, column: 'in_progress', limit: 5 });
            if (tasks?.ok && tasks.tasks && tasks.tasks.length > 0) continue; // has active task, skip

            // Worker is idle + no active task → poke orchestrator
            const label = opts.paneLabels?.get(pane.paneId) || pane.paneId.slice(0, 8);
            watchdogPokeOrchestrator(pane.paneId, 'idle_unproductive', label, idleSec);
          }
        }
      } catch {}
    } catch {}
  }, STUCK_SCAN_INTERVAL_MS);
  // Prevent the interval from keeping Node.js alive when the app exits
  if (stuckScanTimer.unref) stuckScanTimer.unref();

  // ── Find idle worker helper ──────────────────────────────────────────────
  // Scans actor_registry for a worker that is:
  //   - role=worker, status=idle (not running/stuck/cancelled)
  //   - pane is still alive in ptyManager
  //   - has NO kanban task with column=in_progress assigned to it
  //   - matches model/providerId/agent (if specified)
  //   - not in excludePaneIds
  // Returns the best candidate (lowest turn_count) or null.
  function findIdleWorker({ model, providerId, agent, cwd, effort, accountId, allowedSkills, parentPaneId, missionId, agentName, excludePaneIds = [] } = {}) {
    try {
      const store = opts.memoryStore;
      if (!store?.actorList) return null;
      const { actors } = store.actorList({ status: "idle", includeTerminal: true });
      if (!actors || actors.length === 0) return null;

      const excludeSet = new Set(excludePaneIds);
      const panesAlive = ptyManager.list();
      const aliveIds = new Set(panesAlive.map(p => p.paneId));

      // Collect kanban tasks in_progress to exclude busy workers
      let busyPaneIds = new Set();
      try {
        const { tasks } = store.listKanbanTasks({ column: "in_progress", limit: 500 });
        if (tasks) {
          for (const t of tasks) {
            if (t.assigned_to) busyPaneIds.add(t.assigned_to);
          }
        }
      } catch {}

      const candidates = [];
      for (const actor of actors) {
        // Must be a worker
        if (actor.role !== "worker") continue;
        // Must be idle (not running/stuck/cancelled)
        if (actor.status !== "idle") continue;
        // Pane must still be alive
        if (!aliveIds.has(actor.pane_id)) continue;
        const livePane = panesAlive.find((pane) => pane.paneId === actor.pane_id);
        if (livePane?.status && livePane.status !== "idle") continue;
        // Not in exclude list
        if (excludeSet.has(actor.pane_id)) continue;
        // Must not have an in_progress kanban task
        if (busyPaneIds.has(actor.pane_id)) continue;
        // Explicit compatibility constraints are strict. Missing metadata is not
        // proof of compatibility and must never reuse a different CLI silently.
        if (model && actor.model !== model) continue;
        if (providerId && actor.provider_id !== providerId) continue;
        if (agent && actor.agent !== agent) continue;
        if (!matchesRuntime(actor.pane_id, { cwd, effort, accountId, allowedSkills, parentPaneId, missionId, agentName })) continue;

        candidates.push(actor);
      }

      if (candidates.length === 0) return null;

      // Prefer the worker with lowest turn_count (least used)
      candidates.sort((a, b) => (a.turn_count || 0) - (b.turn_count || 0));
      return candidates[0];
    } catch {
      return null;
    }
  }

  // A live CLI cannot change its account, skill permissions or working directory
  // when it receives a second task. Reuse only a matching runtime.
  function matchesRuntime(paneId, requested) {
    const cfg = opts.paneConfigs?.get?.(paneId);
    const live = ptyManager.list().find((pane) => pane.paneId === paneId);
    const safety = paneSafety(ptyManager, opts, paneId);
    if (safety.agent === "shell" && (!requested.parentPaneId || !shellWriteGuard(safety, requested.parentPaneId).ok)) return false;
    for (const key of ["cwd", "effort", "accountId", "parentPaneId", "missionId", "agentName"]) {
      if (requested[key] !== undefined && requested[key] !== (cfg?.[key] ?? live?.[key])) return false;
    }
    if (requested.allowedSkills !== undefined) {
      const current = cfg?.allowedSkills;
      if (!Array.isArray(current)) return false;
      const wanted = new Set(requested.allowedSkills);
      if (current.length !== wanted.size || current.some((skill) => !wanted.has(skill))) return false;
    }
    return true;
  }

  /**
   * Avisa a tela de que um pane mudou de nome, tarefa ou entrega. Esforço e conta
   * vêm do que o pane realmente abriu: reaproveitar não muda o processo.
   */
  function emitPaneMeta(paneId, meta) {
    const config = opts.paneConfigs?.get?.(paneId);
    if (config) {
      if (meta.label) config.label = meta.label;
      if (meta.taskType) config.taskType = meta.taskType;
    }
    opts.emitToRenderer?.("pane:meta", {
      paneId,
      effort: config?.effort,
      accountLabel: config?.accountLabel,
      ...meta,
    });
  }

  return {
    roleMap,
    findIdleWorker,
    emitPaneMeta,
    persistSpawnAssignment: sessionHandlers.persistSpawnAssignment,
    setSpawnPromptDelivery: sessionHandlers.setSpawnPromptDelivery,

    async spawnPane({ agent, cwd, providerId, model, label, description, parentPaneId, reuseIdle = true, effort, allowedSkills, accountId, accountLabel, taskType, missionId, initialPrompt, spawnBrief, agentName }) {
      try {
        const assignmentRequest = { agent, cwd, label, missionId, parentPaneId, initialPrompt };
        // ── Idle worker reuse: find a compatible idle worker before spawning ──
        // If reuseIdle is enabled (default) and no explicit NEW label is provided,
        // try to find an idle worker with matching model/provider instead of spawning.
        if (reuseIdle) {
          const idleWorker = findIdleWorker({ model, providerId, agent, cwd, effort, accountId, allowedSkills, parentPaneId, missionId, agentName });
          if (idleWorker) {
            // Update label/description if provided (rebrand the reused worker)
            if (label && opts.paneLabels) {
              opts.paneLabels.set(idleWorker.pane_id, label);
            }
            // Register in actor registry with new task context
            try {
              const workspace = cwd || idleWorker.workspace || opts.getCurrentWorkspacePath?.() || null;
              registerActor({
                paneId: idleWorker.pane_id, parentPaneId: parentPaneId ?? idleWorker.parent_pane_id ?? null,
                agent: agent ?? idleWorker.agent, label, description, workspace,
                cwd: cwd ?? idleWorker.cwd, providerId: providerId ?? idleWorker.provider_id,
                model: model ?? idleWorker.model, role: "worker",
                missionId: idleWorker.mission_id ?? missionId,
              });
            } catch {}
            emitPaneMeta(idleWorker.pane_id, { label, taskType });
            return finishSpawn({
              ok: true,
              paneId: idleWorker.pane_id,
              agent: idleWorker.agent,
              providerId: idleWorker.provider_id || undefined,
              model: idleWorker.model || undefined,
              cwd: idleWorker.cwd || cwd,
              reused: true,
              label: label || null,
              message: `Reused idle worker ${idleWorker.pane_id.slice(0, 8)} (turns: ${idleWorker.turn_count || 0}). No new pane spawned.`,
            }, assignmentRequest);
          }
        }

        // ── Duplicate guard: if a pane with this label already exists and is alive, reuse it ──
        // BUT only if providerId+model match — otherwise the user wants a different provider.
        if (reuseIdle && label && opts.paneLabels) {
          for (const [existingPaneId, existingLabel] of opts.paneLabels) {
            if (existingLabel === label) {
              // Check if the pane is still alive
              const panes = ptyManager.list();
              const pane = panes.find(p => p.paneId === existingPaneId);
              if (pane && pane.status !== "exited") {
                // Check if provider/model match — if not, don't reuse (user wants different provider)
                const agentMatch = !agent || pane.agent === agent;
                const providerMatch = !providerId || pane.providerId === providerId;
                const modelMatch = !model || pane.model === model;
                if (pane.status === "idle" && agentMatch && providerMatch && modelMatch && matchesRuntime(existingPaneId, { cwd, effort, accountId, allowedSkills, parentPaneId, missionId, agentName })) {
                  emitPaneMeta(existingPaneId, { label, taskType });
                  return finishSpawn({
                    ok: true,
                    paneId: existingPaneId,
                    agent: pane.agent,
                    providerId: pane.providerId,
                    model: pane.model,
                    cwd: pane.cwd,
                    reused: true,
                    label,
                    message: `Reusing existing "${label}" pane (${existingPaneId}). It is already active.`,
                  }, assignmentRequest);
                }
                // Keep the live pane's identity. A matching label does not
                // make a busy or incompatible process safe to reuse.
              } else {
                // Pane exited — remove stale label
                opts.paneLabels.delete(existingPaneId);
              }
            }
          }
        }

        if (opts.spawnPaneFn) {
          const result = await opts.spawnPaneFn({ agent, cwd, providerId, model, effort, allowedSkills, accountId, accountLabel, label, taskType, missionId, parentPaneId, role: "worker", initialPrompt, spawnBrief, agentName });
          if (result.ok && result.paneId) {
            roleMap.set(result.paneId, "worker");
            if (label && opts.paneLabels) opts.paneLabels.set(result.paneId, label);
            // Register in actor registry
            try {
              const workspace = result.workspacePath || result.cwd || cwd || opts.getCurrentWorkspacePath?.() || null;
              registerActor({
                paneId: result.paneId, parentPaneId: parentPaneId || null,
                agent: result.agent || agent, label, description, workspace,
                cwd: result.cwd || cwd,
                providerId: result.providerId || providerId,
                model: result.model || model,
                role: "worker",
                missionId: result.missionId ?? opts.memoryStore?.getActorRole?.({ paneId: result.paneId })?.missionId ?? missionId,
              });
            } catch {}
          }
          return finishSpawn({
            ...result,
            agent: result.agent || agent || "openclaude",
            providerId: result.providerId || providerId || undefined,
            model: result.model || model || undefined,
            cwd: result.cwd || cwd || undefined,
          }, assignmentRequest);
        }
        const config = { agent: agent || "openclaude", cwd: cwd || undefined, providerId: providerId || undefined, model: model || undefined };
        const paneId = await ptyManager.spawn(config);
        roleMap.set(paneId, "worker");
        if (label && opts.paneLabels) opts.paneLabels.set(paneId, label);
        if (opts.onPaneCreated) opts.onPaneCreated({ paneId, agent: config.agent, cwd: config.cwd, providerId, model, label, taskType, effort, accountLabel });
        // Register in actor registry
        try {
          const workspace = cwd || opts.getCurrentWorkspacePath?.() || null;
          registerActor({
            paneId, parentPaneId: parentPaneId || null,
            agent: config.agent, label, description, workspace, cwd, providerId, model, role: "worker", missionId,
          });
        } catch {}
        return finishSpawn({ paneId }, assignmentRequest);
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },

    openStoppedAgent,

    async writePane(paneId, text, submit = true, context = {}) {
      if (typeof paneId !== "string" || !paneId.trim()) return { ok: false, error: "pane not found" };
      const target = await openStoppedAgent(paneId);
      if (!target.ok) return target;
      paneId = target.paneId;
      if (typeof text !== "string") return { ok: false, error: "text must be a string" };
      const safety = paneSafety(ptyManager, opts, paneId);
      const guarded = shellWriteGuard(safety, context.fromPaneId || context.callerPaneId || opts.getCallerPaneId?.() || context.defaultOwnerId);
      const pagerQuit = !guarded.ok && guarded.code === "shell_state_unknown" &&
        !safety.readOnly && text === "q" && submit === false &&
        (isGitDiffPager(ptyManager, paneId) || isSystemctlPager(ptyManager, paneId));
      const controlInput = safety.agent === "shell" && submit === false && (text === "\x03" || text === "\x15");
      const recoverInput = controlInput && !guarded.ok && guarded.code === "shell_state_unknown" &&
        !safety.readOnly && isShellInputRecovery(ptyManager, paneId, text);
      // Interactive SSH programs may deliberately await stdin without a shell
      // prompt. This is opt-in and never bypasses ownership or read-only checks.
      const interactiveInput = context.interactiveInput === true && !guarded.ok &&
        guarded.code === "shell_state_unknown" && !safety.readOnly &&
        safety.agent === "shell" && Boolean(opts.paneConfigs?.get?.(paneId)?.sshHostId);
      if (!guarded.ok && !pagerQuit && !recoverInput && !interactiveInput) return guarded;
      if (safety.agent === "shell" && shellWrites.has(paneId)) return { ok: false, code: "shell_write_pending", error: "Shell já tem uma escrita em andamento" };
      // SSH panes are shells, not AI workers. Roles can be stale; only a
      // known agent runtime may receive natural-language task decorations.
      const agent = safety.agent;
      const isAgentPane = Boolean(agent && agent !== "shell" && agent !== "browser");
      if (context.recorded && !isAgentPane) return { ok: false, code: "not_agent_pane", error: "Recipient is not an agent" };
      // Tarefa mandada por outro agente: fica na conversa dos dois, com remetente
      // e estado da equipe, em vez de parecer digitada pelo usuário.
      const sender = context.fromPaneId || context.callerPaneId;
      let request;
      if (isAgentPane && submit && sender && sender !== paneId) {
        const workspace = paneIdentity(opts, paneId)?.workspace || null;
        const source = paneIdentity(opts, sender);
        const live = ptyManager.list?.().find(pane => pane.paneId === sender);
        if (live?.agent && live.agent !== "shell" && live.agent !== "browser") {
          const saved = context.recorded ? { id: context.messageId } :
            opts.memoryStore?.saveAgentMessage?.({ fromPane: sender, toPane: paneId, content: text, type: "task", workspace });
          if (saved?.ok === false) return saved;
          request = { sender, id: saved?.id, workspace, senderWorkspace: source?.workspace };
          if (!context.recorded) text = composeAgentMessage(ptyManager, opts, { from: sender, to: paneId, type: "task", content: text, workspace, messageId: saved?.id });
        }
      }
      // ── Code-level memory protocol enforcement ────────────────────────────
      // Prepend memory protocol instructions on the first write to each pane
      // and whenever a pane receives a new task after going idle.
      // This is enforced in code, not just in prompt files.
      let finalText = text;
      if (isAgentPane && opts.paneMemoryState) {
        const existing = opts.paneMemoryState.get(paneId);
        const isFirstWrite = !existing;
        const isAfterIdle = existing?.wentIdleSinceLastWrite === true;
        // Keep greetings and short conversational writes at one turn. The
        // protocol is useful for delegated work, not for every user message.
        const isTaskWrite = text.length > 80 || /\b(task|tarefa|implement|corrig|refactor|refator|test|teste)\b/i.test(text);
        if (!request && (isFirstWrite || isAfterIdle) && isTaskWrite) {
          finalText = MEMORY_PROTOCOL_PREFIX + "\n\n" + text;
        }
        // Track pane state
        opts.paneMemoryState.set(paneId, {
          ...(existing || {}),
          protocolInjected: true,
          lastWriteAt: Date.now(),
          wentIdleSinceLastWrite: false,
          hasMemoryActivity: false,
        });
      }
      // ── Worker contract footer (auto-append for task writes) ──────────────
      // Appended when: text is long enough to be a task (>80 chars),
      // does NOT already contain handoff_submit, and this is a submit write.
      // Auto-append contract footer to long task writes.
      // NOTE: Only for workers — orchestrators get the no-edit banner instead.
      const paneRole = isAgentPane
        ? roleMap.get(paneId) || opts.memoryStore?.getActorRole?.({ paneId })?.role || null
        : null;
      const isOrchestratorPane = paneRole === "orchestrator";

      // ── Orchestrator no-edit banner (code-level enforcement) ───────────
      // Inject on first write to orchestrator panes. The orchestrator's
      // prompt already has the rule, but this makes it visible in the
      // terminal as a code-level guard that cannot be ignored.
      if (isOrchestratorPane) {
        const orchState = opts.paneMemoryState?.get(paneId);
        if (!orchState?.orchestratorBannerInjected) {
          finalText = request ? finalText + " " + ORCHESTRATOR_NO_EDIT_BANNER : ORCHESTRATOR_NO_EDIT_BANNER + "\n\n" + finalText;
          if (opts.paneMemoryState) {
            opts.paneMemoryState.set(paneId, {
              ...(orchState || {}),
              orchestratorBannerInjected: true,
            });
          }
        }
      }
      if (
        isAgentPane &&
        submit &&
        finalText.length > 80 &&
        !request && !text.includes("handoff_submit") &&
        !isOrchestratorPane
      ) {
        finalText = finalText + WORKER_CONTRACT_FOOTER;
      }
      // ── Bracketed paste mode: preserves multi-line formatting ────────────
      // Instead of sanitizing newlines to spaces (which destroys prompt structure),
      // wrap the text in \x1b[200~ ... \x1b[201~ so readline treats \n as literal
      // newlines inside the paste — not as Enter keypresses.
      // Normalize \r\n → \n but keep \n intact for the agent to read structure.
      const pasteText = finalText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      // writeSilent with useBracketedPaste=true — suppresses echo + uses paste mode
      if (agent === "shell") shellWrites.add(paneId);
      try {
        if (interactiveInput) {
          ptyManager.write(paneId, text + (submit ? "\r" : ""));
          return { ok: true };
        }
        if (isAgentPane && submit && canDeliver(ptyManager, opts)) {
          const previous = opts.memoryStore?.getHandoff?.({ paneId });
          const delivery = await deliverToAgent(ptyManager, opts, paneId, pasteText);
          if (request) delegatedTasks.set(paneId, request);
          else delegatedTasks.delete(paneId);
          if (previous?.ok && previous.handoff?.id) previousHandoffs.set(paneId, previous.handoff.id);
          return opts.deliverToAgent ? { ok: true, delivery } : { ok: true };
        }
        if (pagerQuit || controlInput) ptyManager.write(paneId, text);
        else ptyManager.writeSilent(paneId, pasteText, true);
        if (submit) {
          // Delay scales with text length so readline can finish the paste.
          const delay = Math.min(3000, Math.max(150, 150 + pasteText.length * 0.3));
          await new Promise((r) => setTimeout(r, delay));
          if (!ptyManager.hasPane(paneId)) return { ok: false, error: "pane closed before submit" };
          ptyManager.write(paneId, "\r");
          if (request) delegatedTasks.set(paneId, request);
          else delegatedTasks.delete(paneId);
        }
        return { ok: true };
      } finally { shellWrites.delete(paneId); }
    },

    async readPane(paneId, lastN = 200) {
      const lines = ptyManager.read(paneId, lastN);
      // Shell: diz se terminou (idle), roda, pede senha ou confirmação.
      const agent = ptyManager.list?.().find((pane) => pane.paneId === paneId)?.agent ?? opts.paneConfigs?.get?.(paneId)?.agent;
      if (agent !== "shell") return { lines };
      return { lines, shell: describeShell(ptyManager, paneId).state };
    },

    async waitPaneIdle(paneId, timeout = 300000) {
      if (ptyManager.hasPane?.(paneId) === false) return { idle: false, error: "pane not found" };
      return new Promise((resolve) => {
        const waiters = idleWaiters.get(paneId) ?? new Set();
        const finish = (result) => {
          clearTimeout(timer);
          waiters.delete(finish);
          if (!waiters.size) idleWaiters.delete(paneId);
          resolve(result);
        };
        const timer = setTimeout(() => finish({ idle: false, timedOut: true }), timeout);
        waiters.add(finish);
        idleWaiters.set(paneId, waiters);
      });
    },

    async listPanes(paneLabels) {
      const livePanes = ptyManager.list();
      const liveIds = new Set(livePanes.map((p) => p.paneId));
      for (const [paneId, config] of opts.paneConfigs || []) {
        if (config.sshHostId && !liveIds.has(paneId)) {
          livePanes.push({ paneId, agent: "shell", cwd: config.cwd, status: "exited" });
        }
      }
      return livePanes.map((p) => {
        const base = {
          ...p,
          role: roleMap.get(p.paneId) || "worker",
          label: paneLabels.get(p.paneId) || opts.paneConfigs?.get?.(p.paneId)?.label || p.agent,
        };
        const activity = p.agent === "shell" || p.agent === "browser" ? undefined : opts.agentActivity?.(p.paneId);
        if (activity) base.activity = activity;
        const paneConfig = opts.paneConfigs?.get?.(p.paneId);
        const safety = paneSafety(ptyManager, opts, p.paneId);
        base.ownerPaneId = safety.ownerPaneId;
        if (safety.agent === "shell") {
          base.shell = safety.shell;
          base.shellBusy = safety.shellBusy;
          base.readOnly = safety.readOnly;
        }
        if (paneConfig) {
          if (paneConfig.sshHostId) base.sshHostId = paneConfig.sshHostId;
          base.taskType = paneConfig.taskType;
          base.effort = paneConfig.effort;
          base.accountLabel = paneConfig.accountLabel;
        }
        // Enrich with store data (role + mission_id from actor_registry)
        try {
          const store = opts.memoryStore;
          if (store?.getActorRole) {
            const storeRole = store.getActorRole({ paneId: p.paneId });
            if (storeRole.ok) {
              base.role = storeRole.role || base.role;
              base.mission_id = storeRole.missionId || null;
            }
          }
        } catch {}
        return base;
      });
    },

    /** Texto de uma mensagem entre agentes, com quem mandou e o que a equipe faz agora. */
    composeAgentMessage(message) {
      return composeAgentMessage(ptyManager, opts, message);
    },

    /** O que cada agente do projeto está fazendo neste momento. */
    teamActivity({ callerPaneId, workspace } = {}) {
      const scope = workspace || paneIdentity(opts, callerPaneId)?.workspace || opts.getCurrentWorkspacePath?.() || null;
      const stopped = (opts.stoppedAgents?.() ?? [])
        .filter((agent) => !scope || workspaceKey(agent.cwd) === workspaceKey(scope))
        .map(({ paneId, label, agent, status }) => ({ paneId, name: label, agent, status }));
      return [...teamActivity(ptyManager, opts, { workspace: scope }).map((member) => (member.paneId === callerPaneId ? { ...member, you: true } : member)), ...stopped];
    },

    async setRole(paneId, role, missionId) {
      roleMap.set(paneId, role);
      // Persist to actor_registry SQLite
      try { opts.memoryStore?.setActorRole?.({ paneId, role, missionId }); } catch {}
      return { ok: true, paneId, role, missionId: missionId || null };
    },

    async notifyPane(paneId, message) {
      try {
        ptyManager.injectOutput(paneId, message);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },

    /**
     * Send a message to a pane's stdin via writeSilent (echo-suppressed).
     * Unlike notifyPane (injectOutput = display only), this reaches the agent's CLI process.
     */
    async messagePane(paneId, message, submit = false) {
      try {
        const target = await openStoppedAgent(paneId);
        if (!target.ok) return target;
        paneId = target.paneId;
        const { agent } = paneSafety(ptyManager, opts, paneId);
        if (!agent || agent === "shell" || agent === "browser")
          return { ok: false, code: "not_agent_pane", error: "Mensagens de agentes não são comandos de shell. Use shell_run com aprovação ou um pane próprio com estado confirmado." };
        // Use bracketed paste so message formatting remains literal, then
        // submit with a separate CR after readline has processed the paste.
        const text = String(message).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        // A single queued submission prevents concurrent messages from being
        // merged before Enter, including for structured agent sessions.
        if (submit && canDeliver(ptyManager, opts)) {
          const delivery = await deliverToAgent(ptyManager, opts, paneId, text);
          return opts.deliverToAgent ? { ok: true, delivery } : { ok: true };
        }
        ptyManager.writeSilent(paneId, text, true);
        if (submit) {
          const delay = Math.min(1000, Math.max(150, 150 + text.length * 0.3));
          await new Promise((resolve) => setTimeout(resolve, delay));
          ptyManager.write(paneId, "\r");
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },

    recordAgentMessage(message) {
      return opts.memoryStore?.saveAgentMessage?.(message);
    },

    agentRequest(args) {
      return findAgentRequest(opts.memoryStore, args);
    },

    async handoffSubmit({ paneId, summary, status, artifacts, evidence, output, replyTo }) {
      try {
        const store = opts.memoryStore;
        if (!store) return { ok: false, error: "memory store not available" };
        const workspace = paneIdentity(opts, paneId)?.workspace || null;
        const pending = delegatedTasks.get(paneId);
        const requestId = replyTo || pending?.id;
        const recorded = requestId && findAgentRequest(store, { worker: paneId, replyTo: requestId, workspace });
        const request = pending && (!replyTo || replyTo === pending.id) && (!recorded || recorded.sender === pending.sender)
          ? { ...pending, result: recorded?.result } : recorded;
        if ((replyTo && !request) || (request && workspaceKey(request.workspace) !== workspaceKey(workspace))) {
          return { ok: false, error: "Unknown task for this worker and workspace" };
        }
        if (request?.result) {
          const prior = store.getHandoff?.({ paneId })?.handoff;
          if (prior && prior.summary === summary && prior.status === status && request.result.content.includes(summary)) {
            return { ok: true, id: prior.id, duplicate: true, delivery: { paneId: request.sender, delivered: false, acknowledged: false, stored: true, reason: "already_recorded", messageId: request.result.id } };
          }
          if (prior && prior.status !== "done" && status === "done" && request.result.content.includes(prior.summary)) {
            request.result = null;
          }
        }

        // Contrato do spawn: a entrega volta para o worker enquanto houver tentativa.
        const contract = opts.paneContracts?.get(paneId);
        const verdict = evaluateHandoff({ status, output, evidence, contract });
        if (!verdict.accepted) {
          emitPaneMeta(paneId, { handoffStatus: "rejected", contractStatus: verdict.status, evidence: describeEvidence(evidence, verdict.status) });
          return {
            ok: false,
            rejected: true,
            missing: verdict.problems,
            message: "Entrega recusada pelo contrato. Corrija o que falta e chame handoff_submit de novo.",
          };
        }
        const result = store.submitHandoff({ paneId, summary, status, artifacts, workspace, evidence, output, contractStatus: verdict.status });
        if (!result?.ok) return result || { ok: false, error: "handoff not saved" };
        if (status === "done" || status === "error") opts.paneContracts?.delete(paneId);
        // Fire hook event
        try { opts.hooksManager?.fire?.("handoff_submitted", { paneId, status, summary: summary.slice(0, 100) }); } catch {}
        emitPaneMeta(paneId, { handoffStatus: status, contractStatus: verdict.status, evidence: describeEvidence(evidence, verdict.status) });

        // ── Auto-record handoff as searchable memory (FASE 2) ─────────────
        // Every handoff result becomes an episodic memory so other agents can
        // discover it via memory_search. This makes worker results visible to
        // the orchestrator and to other workers without explicit pull.
        try {
          const ts = Date.now();
          const agentLabel = opts.paneLabels?.get(paneId) || paneId.slice(0, 8);
          // Resolve mission_id from actor registry if available
          let missionTag = "";
          try {
            const actorRole = store.getActorRole?.({ paneId });
            if (actorRole?.ok && actorRole.missionId) missionTag = actorRole.missionId;
          } catch {}
          const tags = ["handoff", agentLabel];
          if (missionTag) tags.push(missionTag);
          store.write({
            type: "episodic",
            key: `handoff-${agentLabel}-${ts}`,
            content: `[${status.toUpperCase()}] ${summary}`.slice(0, 500),
            tags,
            agent_id: paneId,
            workspace,
          });
        } catch {}

        // ── Auto-complete tasks assigned to this worker ─────────────────────
        // When a worker submits handoff, keep pending work active or mark it done.
        try {
          if (store.listKanbanTasks && store.moveKanbanTask) {
            const actorRole = store.getActorRole?.({ paneId });
            const missionId = actorRole?.ok ? actorRole.missionId : null;
            if (missionId) {
              const assignedTasks = store.listKanbanTasks({ mission_id: missionId, assigned_to: paneId, limit: 10 });
              if (assignedTasks?.ok) {
                const targetColumn = status === "done" ? "done" : "in_progress";
                for (const task of (assignedTasks.tasks || [])) {
                  if (task.column_name !== "done" && task.column_name !== targetColumn) {
                    try { store.moveKanbanTask({ id: task.id, column: targetColumn }); } catch {}
                  }
                }
              }
            }
          }
        } catch {}

        // ── pokeOrchestrator: notify the orchestrator automatically ────────
        // Find the orchestrator pane (role === "orchestrator") and inject the
        // result as a structured wake message.
        // Uses buildWakeMessage for human-legible output with status glyphs,
        // item references, and technical pointers.
        // Clarify entries also get a clarify broadcast payload.
        let delivery = { paneId: null, delivered: false, acknowledged: false, reason: "no_unambiguous_destination" };
        try {
          const squadRole = opts.agentActivity?.(paneId)?.name || opts.paneLabels?.get(paneId) || paneId;

          // Build structured wake message using pure builder (handoff-wake-message.js)
          const entry = { paneId, summary, status, artifacts };
          const msg = `${buildWakeMessage(entry, squadRole)} [${describeEvidence(evidence, verdict.status)}]`;

          delivery = await deliverHandoff(ptyManager, opts, handoffDeliveryQueue, paneId, msg, request);

          // ── Clarify broadcast: push suggestions to the orchestrator ─────
          // When status is awaiting_clarification with suggestions, also
          // build a structured payload that the UI can render as a card.
          const clarifyPayload = clarifyBroadcastPayload(entry);
          if (clarifyPayload) {
            try {
              opts.hooksManager?.fire?.("clarify_broadcast", clarifyPayload);
            } catch {}
          }
        } catch {}

        return { ...result, delivery };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },

    async handoffWait({ paneIds, returnOn = "all", timeoutMs = 300000 }) {
      const store = opts.memoryStore;
      if (!store) return { ok: false, error: "memory store not available" };
      if (!Array.isArray(paneIds) || paneIds.length === 0) return { ok: false, error: "paneIds array is required" };

      const deadline = Date.now() + timeoutMs;
      const pollInterval = 500; // ms

      while (Date.now() < deadline) {
        const results = [];
        for (const pid of paneIds) {
          const handoff = currentHandoff(pid);
          if (handoff) results.push(handoff);
        }

        if (returnOn === "any" && results.length > 0) {
          return { ok: true, handoffs: results, waited: true };
        }
        if (returnOn === "all" && results.length === paneIds.length) {
          return { ok: true, handoffs: results, waited: true };
        }

        // Wait before next poll
        await new Promise(r => setTimeout(r, Math.min(pollInterval, deadline - Date.now())));
      }

      // Timeout — return whatever we have
      const finalResults = [];
      for (const pid of paneIds) {
        const handoff = currentHandoff(pid);
        if (handoff) finalResults.push(handoff);
      }
      return { ok: true, handoffs: finalResults, timedOut: true };
    },

    /**
     * Kill a pane and ALL its registered children recursively (cancel cascade).
     * Inspired by MiMo's actor.cancel() which calls listByParent + cancel recursively.
     */
    async killPaneCascade(paneId, _depth = 0) {
      if (_depth > 20) throw new Error("pane cascade depth limit exceeded");
        const store = opts.memoryStore;
        // 1. Recursively kill children first
        if (store?.actorListChildren) {
          const { actors: children = [] } = store.actorListChildren({ parentPaneId: paneId });
          for (const child of children) {
            await this.killPaneCascade(child.pane_id, _depth + 1);
          }
        }
        // 2. Kill the pane itself
        if (!ptyManager.hasPane(paneId) && !opts.paneConfigs?.has?.(paneId)) throw new Error("pane not found or already closed");
        if (ptyManager.hasPane(paneId)) ptyManager.kill(paneId);
        if (ptyManager.hasPane(paneId)) throw new Error("pane process did not close");
        opts.emitToRenderer?.("pane:removed", { paneId });
        opts.paneConfigs?.delete?.(paneId);
        roleMap.delete(paneId);
        // 3. Update actor registry
        if (store?.actorUpdateStatus) {
          store.actorUpdateStatus({ paneId, status: 'idle', lastOutcome: 'cancelled' });
        }
    },

    /**
     * Spawn a pane and block until idle (run mode, like MiMo's action:"run").
     * Returns the pane output after completion.
     * @param {number} timeoutMs - Max wait time (default 10 minutes)
     */
    async paneSpawnAndWait({ agent, cwd, providerId, model, label, description, parentPaneId, reuseIdle = true, timeoutMs = 600_000 }) {
      // 1. Spawn (or reuse idle worker)
      const spawnResult = await this.spawnPane({ agent, cwd, providerId, model, label, description, parentPaneId, reuseIdle });
      if (!spawnResult.paneId) return { ok: false, error: spawnResult.error || 'spawn failed' };
      const { paneId } = spawnResult;
      const reused = spawnResult.reused || false;

      // 2. Wait for idle with timeout
      const waitResult = await this.waitPaneIdle(paneId, timeoutMs);
      if (waitResult.error || waitResult.exited) return { ok: false, paneId, ...waitResult, error: waitResult.error || "pane exited before idle" };

      // 3. Read output
      const { lines } = await this.readPane(paneId, 300);

      // 4. Parse return header if present (Melhoria 5 — standardized format)
      let parsedStatus = null;
      let parsedSummary = null;
      if (lines && lines.length > 0) {
        const outputText = lines.join('\n').replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, '');
        // Compact worker contract: STATUS|summary|files. Keep the legacy
        // markdown parser for older workers and external CLIs.
        const compactMatch = outputText.match(/(?:^|\n)\s*(OK|PART|FAIL|BLOCK)\|([^|\r\n]*)\|([^\r\n]*)/i);
        if (compactMatch) {
          parsedStatus = ({ OK: 'success', PART: 'partial', FAIL: 'failed', BLOCK: 'blocked' })[compactMatch[1].toUpperCase()] || null;
          parsedSummary = compactMatch[2].trim();
        } else {
          const statusMatch = outputText.match(/\*\*Status\*\*:\s*(success|partial|failed|blocked)/i);
          const summaryMatch = outputText.match(/\*\*Summary\*\*:\s*(.+)/i);
          if (statusMatch) parsedStatus = statusMatch[1].toLowerCase();
          if (summaryMatch) parsedSummary = summaryMatch[1].trim();
        }
      }

      return {
        ok: true,
        paneId,
        timedOut: waitResult.timedOut || false,
        lines,
        reportedStatus: parsedStatus,
        reportedSummary: parsedSummary,
        reused: spawnResult.reused || false,
      };
    },

    /**
     * Get actor registry info for a pane (status, turn count, last turn time, etc).
     */
    actorStatus({ paneId }) {
      const store = opts.memoryStore;
      if (!store?.actorGet) return { ok: false, error: 'actor registry not available' };
      return store.actorGet({ paneId });
    },

    /**
     * List all active actors in the current workspace.
     */
    actorList({ workspace, includeTerminal } = {}) {
      const store = opts.memoryStore;
      if (!store?.actorList) return { ok: false, error: 'actor registry not available' };
      const ws = workspace || opts.getCurrentWorkspacePath?.() || undefined;
      const result = store.actorList({ workspace: ws, includeTerminal });
      // Enrich each actor with 'available' field:
      // available = worker + idle + no kanban task in_progress assigned
      if (result.ok && result.actors) {
        let busyPaneIds = new Set();
        try {
          const { tasks } = store.listKanbanTasks({ column: "in_progress", limit: 500 });
          if (tasks) {
            for (const t of tasks) {
              if (t.assigned_to) busyPaneIds.add(t.assigned_to);
            }
          }
        } catch {}
        for (const actor of result.actors) {
          actor.available = actor.role === "worker"
            && actor.status === "idle"
            && !busyPaneIds.has(actor.pane_id);
        }
      }
      return result;
    },

    /**
     * Render active actors summary for agent context.
     */
    actorRenderForAgent({ workspace } = {}) {
      const store = opts.memoryStore;
      if (!store?.actorRenderForAgent) return { ok: true, text: '' };
      const ws = workspace || opts.getCurrentWorkspacePath?.() || undefined;
      return store.actorRenderForAgent({ workspace: ws });
    },

    /**
     * Block until any/all of the listed panes go idle OR submit a handoff.
     * Returns as soon as the returnOn condition is met.
     * Eliminates the model-driven polling loop of repeated pane_wait_idle calls.
     * Blocks until any/all panes go idle or submit a handoff.
     */
    async waitManyPanes({ paneIds, returnOn = "any", timeoutMs = 300000, matchStrings = [] }) {
      if (!Array.isArray(paneIds) || paneIds.length === 0) return { ok: false, error: "paneIds required" };

      const deadline = Date.now() + timeoutMs;
      const pollMs = 500;
      const doneIds = new Set();

      // Subscribe to idle events for fast detection
      const onIdle = ({ paneId }) => {
        if (paneIds.includes(paneId)) doneIds.add(paneId);
      };
      ptyManager.on("idle", onIdle);

      try {
        while (true) {
          for (const pid of paneIds) {
            if (doneIds.has(pid)) continue;
            if (currentHandoff(pid)) doneIds.add(pid);
            else if (matchStrings.length && ptyManager.hasPane(pid)) {
              const text = ptyManager.read(pid, 30).join("\n");
              if (matchStrings.some(s => text.includes(s))) doneIds.add(pid);
            }
          }

          if (returnOn === "any" && doneIds.size > 0) {
            return { ok: true, done: [...doneIds], remaining: paneIds.filter(p => !doneIds.has(p)), returnOn };
          }
          if (returnOn === "all" && paneIds.every(p => doneIds.has(p))) {
            return { ok: true, done: [...doneIds], remaining: [], returnOn };
          }

          const remainingMs = deadline - Date.now();
          if (remainingMs <= 0) break;
          await new Promise(r => setTimeout(r, Math.min(pollMs, remainingMs)));
        }
        return { ok: true, done: [...doneIds], remaining: paneIds.filter(p => !doneIds.has(p)), timedOut: true };
      } finally {
        ptyManager.off("idle", onIdle);
      }
    },

    async writeManyPanes({ paneIds, text, submit = true, fromPaneId }) {
      if (!Array.isArray(paneIds) || paneIds.length === 0) return { ok: false, error: "paneIds array is required" };
      if (!text) return { ok: false, error: "text is required" };

      const results = [];
      for (const paneId of paneIds) {
        try {
          const result = await this.writePane(paneId, text, submit, { fromPaneId });
          results.push({ paneId, ...result });
        } catch (err) {
          results.push({ paneId, ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return { ok: true, results, count: results.length };
    },
  };
}

module.exports = { createPaneHandlers };
