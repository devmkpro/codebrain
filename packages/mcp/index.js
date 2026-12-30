"use strict";

const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { z } = require("zod");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

// ── Token-aware truncation helpers ───────────────────────────────────────────
// These prevent massive MCP responses from flooding the LLM context window.
// They operate ONLY on the serialized output — internal logic is untouched.

/**
 * Truncate a long string (e.g. HTML) and append a notice.
 * Returns the original string if it's within the limit.
 */
function truncateText(text, maxChars = 50_000) {
  if (typeof text !== "string" || text.length <= maxChars) return text;
  const truncated = text.slice(0, maxChars);
  const omitted = text.length - maxChars;
  return (
    truncated +
    `\n\n<!-- [TRUNCATED by MCP — ${omitted.toLocaleString()} chars omitted. ` +
    `Use browser_get_text() or browser_get_accessibility_tree() for a compact view, ` +
    `or pass a CSS selector to get_html() to target a specific element.] -->`
  );
}

// Binary screenshots are opt-in image blocks, never escaped base64 inside a
// giant JSON text field. The default stays a compact artifact receipt.
function screenshotResponse(shot, detail = {}) {
  const { data, ...artifact } = shot || {};
  const content = [{ type: "text", text: JSON.stringify({ ...artifact, ...detail }) }];
  if (data) content.push({ type: "image", data, mimeType: artifact.mimeType || `image/${artifact.format || "png"}` });
  return { content, isError: artifact.ok === false };
}

/**
 * Strip heavy fields from pane metadata returned by ptyManager.list().
 * Keeps only what the orchestrator needs to manage workers.
 * Heavy fields: args (string[]), session (Record<string,unknown>),
 * workspacePath, claudeSessionId — can be 5-20 KB each when present.
 */
function stripHeavyPaneFields(panes) {
  if (!Array.isArray(panes)) return panes;
  return panes.map(({ args, session, workspacePath, claudeSessionId, ...rest }) => rest);
}

function recipientActivity(bridge, paneId) {
  const recipient = bridge.teamActivity?.({ callerPaneId: paneId })?.find((member) => member.paneId === paneId);
  if (!recipient) return {};
  const { you, ...activity } = recipient;
  return { recipient: activity };
}

// ── Message Bus (file-based, cross-process) ─────────────────────────────────
const MESSAGES_DIR = path.join(os.homedir(), ".codebrain", "messages");

function ensureMessagesDir() {
  if (!fs.existsSync(MESSAGES_DIR)) {
    fs.mkdirSync(MESSAGES_DIR, { recursive: true });
  }
}

function paneInbox(paneId) {
  return path.join(MESSAGES_DIR, paneId);
}

function ensureInbox(paneId) {
  const dir = paneInbox(paneId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Creates a CodeBrain MCP server that exposes PTY and task management tools
 * to Claude/Gemini/Codex agents running inside the app.
 *
 * @param {Object} bridge - { spawnPane, writePane, readPane, waitPaneIdle, listPanes, setRole, todoManager }
 * @returns {McpServer}
 */
function createCodebrainMCPServer(bridge) {
  const server = new McpServer(
    { name: "codebrain", version: require("./package.json").version },
    { capabilities: { tools: {} } }
  );

  // Debounce map for message notifications: paneId → lastNotifyTimestamp
  let msgNotifyDebounce = null; // lazy-initialized to avoid polluting scope

  // ── mcp__codebrain__pane_spawn ─────────────────────────────────────────────
  server.tool(
    "pane_spawn",
    "Open a NEW VISIBLE terminal pane in the CodeBrain workspace grid, OR reuse an idle worker if one is compatible (default: reuseIdle=true). Returns paneId + reused flag. For squad coordination, activate the coordination group and check actor_list() first.",
    {
      cwd: z
        .string()
        .optional()
        .describe(
          "Working directory for the new pane. STRONGLY RECOMMENDED — always pass your workspace path here to ensure the pane opens in the correct project. If omitted, the system guesses from active panes."
        ),
      agent: z
        .enum([
          "claude",
          "openclaude",
          "codex",
          "gemini",
          "kimi",
          "cursor",
          "copilot",
          "kiro",
          "opencode",
          "grok",
          "antigravity",
          "hermes",
          "muse",
          "commandcode",
          "shell",
        ])
        .or(z.string())
        .optional()
        .describe(
          "Exact CLI binary to open. When the user names a CLI, this field is REQUIRED and must match it (for example, Codex → codex, Antigravity → antigravity). Omit only when the user did not choose a CLI."
        ),
      providerId: z.string().optional().describe("Provider ID to use for the new pane."),
      accountId: z.string().optional().describe("Explicit account ID when the user selected a configured CLI account."),
      missionId: z.string().optional().describe("Operational mission ID. Normally inherited from parentPaneId."),
      model: z.string().optional().describe("Model to use for the new pane."),
      label: z
        .string()
        .optional()
        .describe(
          "A short label to identify this pane in pane_list (e.g. 'backend', 'frontend', 'ui-tester'). Helps the orchestrator reuse existing workers."
        ),
      description: z
        .string()
        .optional()
        .describe(
          "Short description of the task this pane will perform. Stored in actor registry for status/monitoring."
        ),
      parentPaneId: z
        .string()
        .optional()
        .describe(
          "The pane_id of the parent/orchestrator that spawned this pane. Used for cancel cascade and hierarchy tracking."
        ),
      reuseIdle: z
        .boolean()
        .optional()
        .default(true)
        .describe(
          "If true (default), automatically reuse a compatible idle worker instead of spawning a new pane. Set to false to force a new spawn."
        ),
      prompt: z
        .string()
        .optional()
        .describe("The task. The pane is born already executing it, and the harness table picks CLI, model, effort, account and skills. Say what to do; only set agent/model when the user named them."),
      name: z.string().optional().describe("2 to 5 words starting with the verb of the result. Becomes the pane label."),
      task: z.string().optional().describe("Task type id from the harness table. Omit to let the app classify the prompt."),
      effort: z.enum(["low", "medium", "high"]).optional().describe("Only when the user asked for a specific effort."),
      skills: z.array(z.string()).optional().describe("Only when the user named skills. Replaces the row's whitelist."),
      expect: z
        .object({
          schema: z.record(z.string(), z.any()).optional().describe("JSON Schema the handoff output must match."),
          retries: z.number().int().min(0).max(3).optional().describe("Times the delivery can be refused. Default 1."),
          requireEvidence: z.boolean().optional().describe("Default true: a 'done' without evidence is refused."),
        })
        .optional()
        .describe("Delivery contract, checked at handoff_submit."),
      panes: z
        .array(
          z.object({
            prompt: z.string(),
            name: z.string().optional(),
            task: z.string().optional(),
            cwd: z.string().optional(),
            agent: z.string().optional(),
            model: z.string().optional(),
            providerId: z.string().optional(),
            accountId: z.string().optional(),
            missionId: z.string().optional(),
            parentPaneId: z.string().optional(),
            effort: z.enum(["low", "medium", "high"]).optional(),
            skills: z.array(z.string()).optional(),
            reuseIdle: z.boolean().optional(),
          })
        )
        .optional()
        .describe("N independent tasks in ONE call, started in parallel."),
    },
    async (args) => {
      try {
        const result = await bridge.spawnTask({
          agent: args.agent,
          cwd: args.cwd,
          providerId: args.providerId,
          accountId: args.accountId,
          missionId: args.missionId,
          model: args.model,
          label: args.label,
          description: args.description,
          parentPaneId: args.parentPaneId,
          reuseIdle: args.reuseIdle ?? true,
          prompt: args.prompt,
          name: args.name ?? args.label,
          task: args.task,
          effort: args.effort,
          skills: args.skills,
          expect: args.expect,
          panes: args.panes,
        });

        // Spawn dirigido: o recibo já é a resposta inteira.
        if (result?.receipt || result?.panes) {
          return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.ok === false };
        }

        const paneId = result?.paneId;
        if (!paneId || result?.error) {
          return {
            content: [{ type: "text", text: `error: ${result?.error ?? "spawn failed"}` }],
            isError: true,
          };
        }
        const out = {
          paneId,
          ok: true,
          reused: result.reused || false,
          agent: result.agent,
          providerId: result.providerId,
          model: result.model,
          cwd: result.cwd,
        };
        if (result.message) out.message = result.message;
        return { content: [{ type: "text", text: JSON.stringify(out) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_spawn_and_wait ────────────────────────────────────
  server.tool(
    "pane_spawn_and_wait",
    "Spawn a pane and BLOCK until it goes idle (run mode). Returns the pane output + parsed status header. Use when you need the result inline (like MiMo action:'run'). For fire-and-forget, use pane_spawn instead.",
    {
      cwd: z.string().optional().describe("Working directory for the new pane."),
      agent: z
        .enum([
          "claude",
          "openclaude",
          "codex",
          "gemini",
          "kimi",
          "cursor",
          "copilot",
          "kiro",
          "opencode",
          "grok",
          "antigravity",
          "hermes",
          "muse",
          "commandcode",
          "shell",
        ])
        .or(z.string())
        .optional()
        .describe(
          "Exact CLI binary to open. When the user names a CLI, this field is REQUIRED and must match it."
        ),
      providerId: z.string().optional().describe("Provider ID to use."),
      model: z.string().optional().describe("Model to use."),
      label: z.string().optional().describe("Label to identify this pane."),
      description: z
        .string()
        .min(1)
        .describe("Short description of the task (3-5 words). Required."),
      parentPaneId: z
        .string()
        .optional()
        .describe("Parent orchestrator pane_id for hierarchy tracking."),
      reuseIdle: z
        .boolean()
        .optional()
        .default(true)
        .describe("If true (default), reuse a compatible idle worker instead of spawning new."),
      timeout_ms: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Max wait time in milliseconds (default 600000 = 10 min)."),
    },
    async (args) => {
      try {
        const result = await bridge.paneSpawnAndWait({
          agent: args.agent,
          cwd: args.cwd,
          providerId: args.providerId,
          model: args.model,
          label: args.label,
          description: args.description,
          parentPaneId: args.parentPaneId,
          reuseIdle: args.reuseIdle ?? true,
          timeoutMs: args.timeout_ms,
        });
        if (!result.ok)
          return { content: [{ type: "text", text: `error: ${result.error}` }], isError: true };
        const output = (result.lines || []).join("\n").slice(-8000); // cap to avoid context overflow
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  paneId: result.paneId,
                  timedOut: result.timedOut,
                  reportedStatus: result.reportedStatus,
                  reportedSummary: result.reportedSummary,
                  output,
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_kill_cascade ─────────────────────────────────────
  server.tool(
    "pane_close",
    "Close a terminal and remove its visible pane, including any registered children. Does not close SSH tunnels in other terminals.",
    { paneId: z.string().describe("ID of the pane to close.") },
    async ({ paneId }) => {
      try {
        await bridge.killPaneCascade(paneId);
        return { content: [{ type: "text", text: JSON.stringify({ ok: true, paneId }) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    },
  );
  server.tool(
    "pane_kill_cascade",
    "Close a terminal pane and remove it from the UI, including registered children recursively. Reports errors when the pane cannot be closed.",
    {
      paneId: z.string().describe("The pane to kill (with all its children)."),
    },
    async (args) => {
      try {
        await bridge.killPaneCascade(args.paneId);
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: true, paneId: args.paneId }) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__actor_status ──────────────────────────────────────────
  server.tool(
    "actor_status",
    "Get the actor registry entry for a pane: status (pending/running/idle/stuck/cancelled), turn_count, last_turn_time, last_error, parent_pane_id, description.",
    {
      paneId: z.string().describe("The pane ID to inspect."),
    },
    async (args) => {
      try {
        const result = bridge.actorStatus({ paneId: args.paneId });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__actor_list ────────────────────────────────────────────
  server.tool(
    "actor_list",
    "List all active actors (panes) in the current workspace from the persistent registry. Shows status, turn count, parent hierarchy, stuck detection, and 'available' field (true = idle worker with no in_progress task, ready for delegation). More detailed than pane_list.",
    {
      include_terminal: z
        .boolean()
        .optional()
        .describe("Include already-completed panes (default false — only active ones)."),
    },
    async (args) => {
      try {
        const result = bridge.actorList({ includeTerminal: args.include_terminal });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__worker_find_idle ──────────────────────────────────────
  server.tool(
    "worker_find_idle",
    "Find an idle worker that is available for a new task. Returns the best candidate (lowest turn count) or null if none available. A worker is 'available' when: role=worker, status=idle, no kanban task in_progress assigned to it.",
    {
      model: z
        .string()
        .optional()
        .describe("Filter by model (e.g. 'mimo-v2.5-pro'). Omit to match any model."),
      providerId: z
        .string()
        .optional()
        .describe("Filter by provider ID. Omit to match any provider."),
      agent: z
        .string()
        .optional()
        .describe("Filter by agent binary (e.g. 'openclaude'). Omit to match any agent."),
    },
    async (args) => {
      try {
        const candidate = bridge.findIdleWorker({
          model: args.model,
          providerId: args.providerId,
          agent: args.agent,
        });
        if (!candidate) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: true,
                  found: false,
                  message: "No idle worker available matching criteria.",
                }),
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: true,
                found: true,
                paneId: candidate.pane_id,
                model: candidate.model,
                providerId: candidate.provider_id,
                agent: candidate.agent,
                turnCount: candidate.turn_count || 0,
                message: `Idle worker ${candidate.pane_id.slice(0, 8)} available (${candidate.model || "any model"}, ${candidate.turn_count || 0} turns). Use pane_write to delegate a task.`,
              }),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_write ─────────────────────────────────────────────
  server.tool(
    "pane_write",
    "Write to an existing pane. A `stopped` agent opens first. Missing panes and shell collision guards return errors, never fake ok. Supply fromPaneId for ownership checks (omit outside a pane); a coordination hint, not authenticated identity. For validation commands prefer system/shell_run, not shared/dev-server stdin.",
    {
      paneId: z.string().describe("The target pane ID."),
      text: z.string().describe("Text to send to the pane's stdin."),
      submit: z.boolean().optional().describe("If true, append a newline to submit as a command."),
      fromPaneId: z.string().optional().describe("Calling pane ID for shell ownership checks, not a credential."),
      interactiveInput: z.boolean().optional().describe("Explicitly send raw stdin to an owned SSH pane awaiting interactive input. Do not use for ordinary commands."),
    },
    async (args) => {
      try {
        const shouldSubmit = args.submit !== false; // default true
        const result = await bridge.writePane(args.paneId, args.text, shouldSubmit, { fromPaneId: args.fromPaneId, interactiveInput: args.interactiveInput });
        return { content: [{ type: "text", text: JSON.stringify(result || { ok: true }) }], isError: result?.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_read ──────────────────────────────────────────────
  server.tool(
    "pane_read",
    "Read recent terminal output. Shell panes end with [shell: idle|running|password|confirm]. Idle means the prompt is back. Only the user enters passwords.",
    {
      paneId: z.string().describe("The target pane ID."),
      lastN: z.number().optional().describe("Number of recent lines to return (default 200)."),
    },
    async (args) => {
      try {
        const result = await bridge.readPane(args.paneId, args.lastN ?? 200);
        const text = Array.isArray(result?.lines) ? result.lines.join("\n") : (result?.lines ?? "");
        const state = typeof result?.shell === "string" ? `\n[shell: ${result.shell}]` : "";
        return { content: [{ type: "text", text: text + state }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_wait_idle ─────────────────────────────────────────
  server.tool(
    "pane_wait_idle",
    "Wait until a pane becomes idle (no new output for ~3s). Call after pane_write to know when the agent finished.",
    {
      paneId: z.string().describe("The pane to wait on."),
      timeout: z.number().optional().describe("Max milliseconds to wait (default 300000 = 5 min)."),
    },
    async (args) => {
      try {
        const result = await bridge.waitPaneIdle(args.paneId, args.timeout ?? 300000);
        return { content: [{ type: "text", text: JSON.stringify(result ?? { idle: true }) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_list ──────────────────────────────────────────────
  server.tool(
    "pane_list",
    "List all active terminal panes in the current session, including panes created by the user via +Terminal. For agents, `activity` says what each one is doing right now. Returns paneId, label, providerId, model, status, isOrchestrator, and hasAgent (true if the pane has already received a pane_write or user input).",
    {},
    async () => {
      try {
        const panes = await bridge.listPanes();
        const lean = stripHeavyPaneFields(panes);
        const stopped = bridge.stoppedAgents?.() ?? [];
        return { content: [{ type: "text", text: JSON.stringify(Array.isArray(lean) ? [...lean, ...stopped] : lean, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__team_activity ─────────────────────────────────────────
  server.tool(
    "team_activity",
    "See what every agent in your project is doing RIGHT NOW: status, current step (tool and file/command), the task in progress, the last thing it said and what it is waiting for. Call it before starting work that may overlap, before editing a shared file and before asking an agent for status.",
    {
      callerPaneId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional().describe("Your pane ID. Scopes the answer to your project and marks you in the list."),
    },
    async (args) => {
      try {
        const agents = bridge.teamActivity?.({ callerPaneId: args.callerPaneId }) ?? [];
        return { content: [{ type: "text", text: JSON.stringify({ agents }) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_set_role ──────────────────────────────────────────
  server.tool(
    "pane_set_role",
    "Mark an existing pane as a worker or orchestrator. Use this to claim panes created by the user via +Terminal and assign them a role in the squad.",
    {
      paneId: z.string().describe("The target pane ID (from pane_list or pane_spawn)."),
      role: z
        .enum(["worker", "orchestrator"])
        .describe('Role to assign: "worker" or "orchestrator".'),
      mission_id: z
        .string()
        .optional()
        .describe("Optional mission ID to associate this pane with."),
    },
    async (args) => {
      try {
        const result = await bridge.setRole(args.paneId, args.role, args.mission_id);
        if (!result?.ok) {
          return {
            content: [{ type: "text", text: `error: ${result?.error ?? "unknown error"}` }],
            isError: true,
          };
        }
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__todo_manager ───────────────────────────────────────────
  server.tool(
    "todo_manager",
    "Manage the user-visible task list shown in the CodeBrain sidebar. Actions: set_tasks, add_task, move_to_task, read_list, mark_all_done.",
    {
      action: z
        .enum(["set_tasks", "add_task", "move_to_task", "read_list", "mark_all_done"])
        .describe("Action to perform."),
      tasks: z.array(z.string()).optional().describe("For set_tasks: ordered list of task names."),
      task: z.string().optional().describe("For add_task: task name to add."),
      moveToTask: z
        .string()
        .optional()
        .describe("For move_to_task: task name to activate (marks previous ones done)."),
      taskNameActive: z.string().optional().describe("Display name while the task is in-progress."),
      taskNameComplete: z.string().optional().describe("Display name when the task is done."),
    },
    async (args) => {
      try {
        const result = await bridge.todoManager(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__task_tree ─────────────────────────────────────────────
  server.tool(
    "task_tree",
    "Manage hierarchical tasks with tree structure (T1, T1.1, T1.2). SQLite-backed, persistent. Actions: create, update, list, get, delete, gate. Gate returns incomplete tasks for pre-stop check.",
    {
      action: z
        .enum(["create", "update", "list", "get", "delete", "gate"])
        .describe("Action: create, update, list, get, delete, gate."),
      id: z
        .string()
        .optional()
        .describe("Task ID (pattern: T1, T1.1, T1.2). Required for create/update/get/delete."),
      description: z.string().optional().describe("Task description. Required for create."),
      status: z
        .enum(["open", "in_progress", "blocked", "done", "abandoned"])
        .optional()
        .describe("New status for update action."),
      parentId: z.string().optional().describe("Parent task ID for create (makes this a subtask)."),
      owner: z.string().optional().describe("Pane ID of the assigned agent."),
      sessionId: z.string().optional().describe("Session ID for grouping."),
      workspace: z.string().optional().describe("Workspace path filter."),
    },
    async (args) => {
      try {
        const store = opts.memoryStore;
        if (!store)
          return {
            content: [{ type: "text", text: "error: memory store not available" }],
            isError: true,
          };
        let result;
        switch (args.action) {
          case "create":
            result = store.taskTreeCreate({
              id: args.id,
              description: args.description,
              parentId: args.parentId,
              sessionId: args.sessionId,
              owner: args.owner,
              workspace: args.workspace,
            });
            break;
          case "update":
            result = store.taskTreeUpdate({
              id: args.id,
              status: args.status,
              owner: args.owner,
              workspace: args.workspace,
            });
            break;
          case "list":
            result = store.taskTreeList({
              sessionId: args.sessionId,
              status: args.status,
              workspace: args.workspace,
              parentId: args.parentId,
            });
            break;
          case "get":
            result = store.taskTreeGet({ id: args.id });
            break;
          case "delete":
            result = store.taskTreeDelete({ id: args.id });
            break;
          case "gate":
            result = store.taskTreeGate({ workspace: args.workspace });
            break;
          default:
            result = { ok: false, error: `unknown action: ${args.action}` };
        }
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__auto_dream ────────────────────────────────────────────
  server.tool(
    "auto_dream",
    "Run auto-dream (consolidate working memories into semantic summaries) or auto-distill (extract repeated workflow patterns from trajectories). Use periodically for memory hygiene.",
    {
      mode: z
        .enum(["dream", "distill"])
        .describe(
          "Mode: 'dream' consolidates working memories, 'distill' extracts workflow patterns from trajectories."
        ),
      workspace: z.string().optional().describe("Workspace to scope the operation."),
      maxAge: z
        .number()
        .optional()
        .describe(
          "For dream: max age in seconds of working memories to consolidate (default: 7 days)."
        ),
      minOccurrences: z
        .number()
        .optional()
        .describe("For distill: minimum occurrences to count as pattern (default: 2)."),
    },
    async (args) => {
      try {
        const store = opts.memoryStore;
        if (!store)
          return {
            content: [{ type: "text", text: "error: memory store not available" }],
            isError: true,
          };
        let result;
        if (args.mode === "dream") {
          result = store.autoDream({ workspace: args.workspace, maxAge: args.maxAge });
        } else {
          result = store.autoDistill({
            workspace: args.workspace,
            minOccurrences: args.minOccurrences,
          });
        }
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_write_many ────────────────────────────────────────
  server.tool(
    "pane_write_many",
    "Write the same text to multiple panes at once. Useful for broadcasting a task prompt to all workers simultaneously.",
    {
      paneIds: z.array(z.string()).describe("Array of pane IDs to write to."),
      text: z.string().describe("Text to send to each pane's stdin."),
      submit: z.boolean().optional().describe("If true (default), append newline to submit."),
    },
    async (args) => {
      try {
        const result = await bridge.writeManyPanes({
          paneIds: args.paneIds,
          text: args.text,
          submit: args.submit !== false,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_wait_many ────────────────────────────────────────
  server.tool(
    "pane_wait_many",
    "Block until any or all of the listed worker panes go idle or submit a handoff. Use instead of polling pane_wait_idle in a loop — one call handles multiple workers efficiently. returnOn='any' returns as soon as the first worker finishes; returnOn='all' waits for every worker.",
    {
      paneIds: z.array(z.string()).describe("Worker pane IDs to watch."),
      returnOn: z
        .enum(["any", "all"])
        .optional()
        .describe("'any' = return on first completion (default), 'all' = wait for every worker."),
      timeoutMs: z.number().optional().describe("Max wait time in ms (default 300000 = 5 min)."),
      matchStrings: z
        .array(z.string())
        .optional()
        .describe(
          "Optional text patterns — if any pane's recent output contains one, it counts as done."
        ),
    },
    async (args) => {
      try {
        const result = await bridge.waitManyPanes({
          paneIds: args.paneIds,
          returnOn: args.returnOn || "any",
          timeoutMs: args.timeoutMs || 300000,
          matchStrings: args.matchStrings || [],
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__handoff_submit ────────────────────────────────────────
  server.tool(
    "handoff_submit",
    "Submit the full result once. Use replyTo from the task to notify its sender. Inspect delivery before retrying. Do not repeat the result with pane_write or pane_send_message.",
    {
      paneId: z.string().describe("The worker's pane ID."),
      replyTo: z.string().optional().describe("Task message ID from the Codebrain reply instructions."),
      summary: z
        .string()
        .describe("Brief summary of what was accomplished or what blocked progress."),
      status: z
        .enum(["done", "blocked", "error"])
        .describe("Result status: done (success), blocked (needs help), error (failed)."),
      artifacts: z
        .array(z.string())
        .optional()
        .describe("List of artifact paths or identifiers produced (e.g. file paths, URLs)."),
      evidence: z
        .object({
          commands: z.array(z.object({ cmd: z.string(), exitCode: z.number().optional() })).optional(),
          checks: z.array(z.object({ requirement: z.string(), status: z.enum(["pass", "fail"]), verify: z.string().optional() })).optional(),
          files: z.array(z.string()).optional(),
          tested: z.string().optional(),
        })
        .optional()
        .describe("Proof of the claim. A refused handoff lists what is missing."),
      output: z.any().optional().describe("Structured result, checked against the spawn's expect.schema."),
    },
    async (args) => {
      try {
        const result = await bridge.handoffSubmit(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result?.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Findings: um defeito por registro, com evidência e ciclo de vida ───────
  server.tool(
    "finding_add",
    "Record one defect. Evidence is required (file:line or screenshot path). The same defect appends evidence to its existing ID; a resolved one that came back is reopened on the same ID.",
    {
      title: z.string(),
      category: z.enum(["functional", "usability", "visual", "performance", "security"]),
      severity: z.enum(["high", "medium", "low"]).describe("high: blocks use or release, or loses data. medium: has a workaround. low: polish."),
      evidence: z.string().describe("file:line with the excerpt, or the screenshot path."),
      location: z.string().optional().describe("Screen, route or file."),
      steps: z.string().optional(),
      expected: z.string().optional(),
      observed: z.string().optional(),
      reporter: z.string().optional().describe("Your paneId."),
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(await bridge.findingAdd(args)) }] })
  );
  server.tool(
    "finding_update",
    "Move a finding: open→fixed|needs_decision, fixed→verified|reopened, reopened→fixed|needs_decision, needs_decision→open, verified→reopened. 'fixed' requires note; 'verified' and 'reopened' require evidence, and whoever fixed cannot verify.",
    {
      id: z.string().describe("F-001"),
      status: z.enum(["open", "fixed", "verified", "reopened", "needs_decision"]),
      actor: z.string().optional().describe("Your paneId."),
      note: z.string().optional().describe("Root cause and how it was validated."),
      commit: z.string().optional(),
      evidence: z.string().optional(),
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(await bridge.findingUpdate(args)) }] })
  );
  server.tool(
    "finding_list",
    "List findings of the current workspace, most severe first.",
    {
      status: z.enum(["open", "fixed", "verified", "reopened", "needs_decision"]).optional(),
      severity: z.enum(["high", "medium", "low"]).optional(),
      limit: z.number().optional(),
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(await bridge.findingList(args)) }] })
  );

  // ── Mídia gerada e catálogo local ──────────────────────────────────────────
  server.tool(
    "media_generate",
    "Generate an image or video and save it under <workspace>/assets/generated. Returns the file path. Uses the first provider with a key unless `provider` is set.",
    {
      prompt: z.string(),
      kind: z.enum(["image", "video"]).optional().describe("Default image. Video requires an OpenAI key."),
      provider: z.enum(["openai", "gemini", "openrouter"]).optional(),
      size: z.string().optional().describe("e.g. 1024x1024 (OpenAI only)."),
      style: z.string().optional().describe("Prefix applied to the prompt. Repeat the same text across a batch for a consistent look."),
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(await bridge.mediaGenerate(args)) }] })
  );
  server.tool(
    "media_list",
    "List generated images and videos of the current workspace, newest first.",
    {},
    async () => ({ content: [{ type: "text", text: JSON.stringify(bridge.mediaList()) }] })
  );
  server.tool(
    "catalog_list",
    "Search the skills and agents installed on this machine and workspace.",
    {
      kind: z.enum(["skill", "agent"]).optional(),
      query: z.string().optional().describe("Matches name and description."),
    },
    async (args) => ({ content: [{ type: "text", text: JSON.stringify(bridge.catalogList(args)) }] })
  );

  // ── mcp__codebrain__handoff_wait ──────────────────────────────────────────
  server.tool(
    "handoff_wait",
    "Orchestrator waits for workers to submit their handoff results. Polls until returnOn condition is met or timeout.",
    {
      paneIds: z.array(z.string()).describe("Worker pane IDs to wait for."),
      returnOn: z
        .enum(["any", "all"])
        .optional()
        .describe("Return when: 'any' (first result) or 'all' (every worker). Default: all."),
      timeoutMs: z.number().optional().describe("Max wait time in ms (default 300000 = 5 min)."),
    },
    async (args) => {
      try {
        const result = await bridge.handoffWait({
          paneIds: args.paneIds,
          returnOn: args.returnOn || "all",
          timeoutMs: args.timeoutMs || 300000,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__agent_list ────────────────────────────────────────────
  // Saved agents and teams use the desktop services rather than pane history.
  const organizationCall = async (method, ...args) => {
    if (typeof bridge[method] !== "function") return { content: [{ type: "text", text: "Organization requires the Codebrain desktop app." }], isError: true };
    try {
      const result = await bridge[method](...args);
      return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result?.ok === false };
    } catch { return { content: [{ type: "text", text: "Could not update organization. Check the supplied IDs and settings." }], isError: true }; }
  };
  const agentFields = {
    name: z.string().min(1).max(60).optional(), title: z.string().max(80).optional(),
    avatar: z.object({ style: z.enum(["plush", "flat"]), seed: z.string().max(200), color: z.enum(["brand", "magenta", "cyan", "green", "yellow", "blue", "red", "violet", "sand", "grey"]).nullable() }).strict().optional(),
    description: z.string().max(2000).optional(), instructions: z.string().max(20000).optional(),
    cli: z.string().max(100).optional(), providerId: z.string().max(200).nullable().optional(),
    model: z.string().max(200).nullable().optional(), workspacePath: z.string().max(4096).nullable().optional(),
    effort: z.enum(["low", "medium", "high"]).nullable().optional(),
    skills: z.array(z.string().max(200)).max(500).optional(),
    backupModels: z.array(z.object({ providerId: z.string().max(200).nullable(), model: z.string().max(200) }).strict()).max(5).optional(),
    notificationsMuted: z.boolean().optional(),
  };
  server.tool("configuration_catalog", "List detected CLIs and available providers and model IDs. Never returns API keys, environment values, account identifiers or provider URLs.", {}, () => organizationCall("configurationCatalog"));
  server.tool("saved_agents_list", "List saved Codebrain agents and settings; no credentials.", {}, () => organizationCall("savedAgentsList"));
  server.tool("saved_agent_skills_list", "List available skill IDs and descriptions to configure a saved agent. An empty skills list on an agent allows all skills.", {}, () => organizationCall("savedAgentSkillsList"));
  server.tool("saved_agent_create", "Create a saved agent. This does not grant SSH or additional folder access.", { ...agentFields, name: z.string().min(1).max(60) }, (args) => organizationCall("savedAgentCreate", args));
  server.tool("saved_agent_update", "Update a saved agent's identity, CLI, provider, model, workspace or skills. Cannot change access permissions.", { id: z.string(), patch: z.object(agentFields).strict() }, ({ id, patch }) => organizationCall("savedAgentUpdate", id, patch));
  server.tool("teams_list", "List sidebar teams and agent assignments.", {}, () => organizationCall("teamLayoutGet"));
  // Sidebar folders and teams share the same persisted section tree.
  server.tool("folder_create", "Create an organization folder in the Codebrain sidebar; parentId nests it under another folder. Does not create a filesystem directory.", { name: z.string().min(1).max(80), parentId: z.string().nullable().optional() }, ({ name, parentId }) => organizationCall("teamLayoutMutate", { type: "create", name, parentId: parentId ?? null }));
  server.tool("folder_move", "Move a sidebar folder to another folder or position.", { id: z.string(), parentId: z.string().nullable(), beforeId: z.string().nullable().optional() }, ({ id, parentId, beforeId }) => organizationCall("teamLayoutMutate", { type: "move", id, parentId, beforeId: beforeId ?? null }));
  server.tool("folder_rename", "Rename a sidebar folder.", { id: z.string(), name: z.string().min(1).max(80) }, ({ id, name }) => organizationCall("teamLayoutMutate", { type: "rename", id, name }));
  server.tool("folder_set_collapsed", "Expand or collapse a sidebar folder.", { id: z.string(), collapsed: z.boolean() }, ({ id, collapsed }) => organizationCall("teamLayoutMutate", { type: "collapse", id, collapsed }));

  server.tool("team_create", "Create a team or nested sidebar section.", { name: z.string().min(1).max(80), parentId: z.string().nullable().optional() }, ({ name, parentId }) => organizationCall("teamLayoutMutate", { type: "create", name, parentId: parentId ?? null }));
  server.tool("team_create_with_agents", "Create a root sidebar team and assign existing unassigned agents in one operation. List agents and teams first; this does not create agents or grant access.", { name: z.string().min(1).max(80), agentIds: z.array(z.string().min(1)).min(1).max(100) }, ({ name, agentIds }) => organizationCall("teamLayoutMutate", { type: "create-with-agents", name, agentIds }));
  server.tool("team_assign_agent", "Move a saved agent into a team or the project section.", { agentId: z.string(), sectionId: z.string().nullable(), beforeAgentId: z.string().nullable().optional() }, ({ agentId, sectionId, beforeAgentId }) => organizationCall("teamLayoutMutate", { type: "assign", agentId, sectionId, beforeAgentId: beforeAgentId ?? null }));
  server.tool("team_move", "Move a team or folder to another parent or position.", { id: z.string(), parentId: z.string().nullable(), beforeId: z.string().nullable().optional() }, ({ id, parentId, beforeId }) => organizationCall("teamLayoutMutate", { type: "move", id, parentId, beforeId: beforeId ?? null }));
  server.tool("agent_request_ssh_access", "Request user approval to grant a saved agent access to an already authorized SSH host. Never accepts or reveals credentials.", { agentId: z.string(), hostId: z.string() }, (args) => organizationCall("configureAgentAccess", args));
  server.tool("agent_request_folder_access", "Request user approval for a saved agent's project and folder permissions.", { agentId: z.string(), folderAccess: z.object({ mode: z.enum(["workspace", "workspace+folders", "all"]), folders: z.array(z.object({ path: z.string().min(1).max(4096), write: z.boolean() }).strict()).max(32) }).strict() }, (args) => organizationCall("configureAgentAccess", args));
  server.tool("team_rename", "Rename a sidebar team.", { id: z.string(), name: z.string().min(1).max(80) }, ({ id, name }) => organizationCall("teamLayoutMutate", { type: "rename", id, name }));

  server.tool(
    "agent_list",
    "List all active and recently exited agents (panes) with their role, model, and status. Data is persisted in SQLite for session history.",
    {
      workspace: z.string().optional().describe("Filter by workspace path."),
      limit: z.number().optional().describe("Max results (default 50)."),
    },
    async (args) => {
      try {
        const result = await bridge.agentList({ workspace: args.workspace, limit: args.limit });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__agent_messages ────────────────────────────────────────
  server.tool(
    "agent_messages",
    "Retrieve messages sent to a specific agent pane from other agents. Includes full message history persisted in SQLite (unlike pane_read_messages which uses file-based inbox).",
    {
      paneId: z.string().describe("Target pane ID to get messages for."),
      unreadOnly: z.boolean().optional().describe("If true, only return unread messages."),
      workspace: z.string().optional().describe("Filter by workspace path."),
      limit: z.number().optional().describe("Max results (default 50)."),
    },
    async (args) => {
      try {
        const result = await bridge.agentMessages({
          paneId: args.paneId,
          unreadOnly: args.unreadOnly,
          workspace: args.workspace,
          limit: args.limit,
        });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_send_message ──────────────────────────────────────
  server.tool(
    "pane_send_message",
    "Talk to another AGENT (up to 16000 characters), never a shell/dev server. It arrives right away, even while the recipient works: `delivery` is now, mid-turn (joined the turn in progress), next-step (joins as soon as its current tool ends) or held (the recipient waits for the user to log in or answer a screen). `recipient` says what it is doing. Updates/questions/results are not silently shortened. The receipt distinguishes stored from submitted-to-stdin; neither proves model receipt. If stored:true, inspect the message before retrying to avoid duplication. For completion use handoff_submit.",
    {
      from: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).describe("Your pane ID (sender)."),
      to: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).describe("Target pane ID (recipient)."),
      content: z
        .string()
        .min(1).max(16000)
        .describe("Message content — be specific and include all context the recipient needs."),
      type: z
        .enum(["task", "update", "question", "result"])
        .optional()
        .describe(
          "Message type: task (assign work), update (notify about changes), question (ask something), result (report completion). Default: update."
        ),
    },
    async (args) => {
      try {
        // Agente parado abre antes: a mensagem é gravada com o id da conversa que a recebeu.
        const target = args.from === args.to ? null : await bridge.openStoppedAgent?.(args.to);
        if (target?.ok) args = { ...args, to: target.paneId };
        const senderWorkspace = bridge.getPaneWorkspacePath?.(args.from);
        const recipientWorkspace = bridge.getPaneWorkspacePath?.(args.to);
        const workspace = recipientWorkspace || senderWorkspace || bridge.getCurrentWorkspacePath?.() || null;

        if (args.from === args.to) {
          return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: "Cannot message yourself" }) }], isError: true };
        }
        const request = args.type === "result" ? bridge.agentRequest?.({ worker: args.from, sender: args.to, workspace: senderWorkspace || workspace }) : null;
        if (request?.result?.content === args.content) {
          return { content: [{ type: "text", text: JSON.stringify({ ok: true, stored: true, submitted: false, duplicate: true, messageId: request.result.id }) }] };
        }
        ensureMessagesDir();
        const inbox = ensureInbox(args.to);
        const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const msgType = args.type ?? "update";
        const msg = {
          id,
          from: args.from,
          to: args.to,
          content: args.content,
          type: msgType,
          timestamp: Date.now(),
          read: false,
          workspace,
        };
        const filePath = path.join(inbox, `${id}.json`);
        const jsonStr = JSON.stringify(msg, null, 2);
        fs.writeFileSync(filePath, jsonStr, "utf-8");
        // Force fsync to ensure file is visible on Windows before read
        try {
          const fd = fs.openSync(filePath, "r+");
          fs.fsyncSync(fd);
          fs.closeSync(fd);
        } catch {}

        let mailboxId;
        try {
          const row = { fromPane: args.from, toPane: args.to, content: args.content, type: msgType, workspace, parentId: request?.id };
          const saved = bridge.recordAgentMessage ? bridge.recordAgentMessage(row) : bridge.memoryStore?.saveAgentMessage?.(row);
          if (saved?.ok) mailboxId = saved.id;
        } catch {}
        try {
          bridge.hooksManager?.fire?.(
            "message_sent",
            {
              from: args.from,
              to: args.to,
              type: msgType,
              messageId: id,
              preview: args.content.slice(0, 200),
            },
            args.from
          );
        } catch {}
        // Deliver message to recipient's PTY stdin.
        // Every explicit agent-to-agent message is a new turn. Writing a
        // banner without Enter leaves it stranded in the recipient's prompt,
        // which looks delivered but is never seen by the CLI agent.
        let delivery = { ok: false, error: "Recipient runtime unavailable" };
        try {
          const wakeMsg = bridge.composeAgentMessage?.({ from: args.from, to: args.to, type: msgType, content: args.content, workspace, messageId: mailboxId })
            ?? `[MESSAGE from ${args.from} | ${msgType.toUpperCase()}] ${args.content}`;
          if (msgType === "task" && typeof bridge.writePane === "function") {
            // "task" messages wake the recipient — full pane_write with submit
            delivery = await bridge.writePane(args.to, wakeMsg, true, { fromPaneId: args.from, recorded: true, messageId: mailboxId }) || { ok: false, error: "Entrega não confirmada." };
          } else if (typeof bridge.messagePane === "function") {
            delivery = await bridge.messagePane(args.to, wakeMsg, true) || { ok: false, error: "Entrega não confirmada." };
          }
          if (delivery.ok === true) bridge.hooksManager?.fire?.(
            "message_received",
            {
              from: args.from,
              to: args.to,
              type: msgType,
              messageId: id,
            },
            args.to
          );
        } catch { delivery = { ok: false, error: "Não foi possível confirmar entrega ao stdin; a mensagem foi armazenada." }; }

        // ── Desktop notification for incoming message ─────────────────────
        try {
          const configStore = bridge.configStore;
          if (configStore?.get) {
            const notifSettings = configStore.get()?.notifications;
            if (notifSettings?.onMessage) {
              const { Notification } = require("electron");
              if (Notification.isSupported()) {
                const shortFrom = args.from.slice(0, 8);
                new Notification({
                  title: "Codebrain",
                  body: `Mensagem de ${shortFrom}: ${args.content.slice(0, 80)}`,
                }).show();
              }
            }
          }
        } catch {}

        return { content: [{ type: "text", text: JSON.stringify({ ok: delivery.ok === true, stored: true, messageId: id, mailboxId,
          submitted: delivery.ok === true && delivery.delivery !== "held", ...(delivery.delivery ? { delivery: delivery.delivery } : {}), ...recipientActivity(bridge, args.to), ...(delivery.ok === false ? { deliveryError: delivery.error } : {}) }) }], isError: delivery.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pane_read_messages ─────────────────────────────────────
  server.tool(
    "pane_read_messages",
    "Read messages sent to your pane from other agents. Check this before starting work and periodically during execution to catch updates from the orchestrator or other workers.",
    {
      paneId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).describe("Your pane ID — reads messages from your inbox."),
      unreadOnly: z
        .boolean()
        .optional()
        .describe("If true (default), only return unread messages. Set false to read all."),
    },
    async (args) => {
      try {
        ensureMessagesDir();
        const inbox = paneInbox(args.paneId);
        if (!fs.existsSync(inbox)) {
          // Double-check after a small delay (Windows fsync race)
          await new Promise((r) => setTimeout(r, 100));
          if (!fs.existsSync(inbox)) {
            return {
              content: [{ type: "text", text: JSON.stringify({ messages: [], count: 0 }) }],
            };
          }
        }

        const files = fs
          .readdirSync(inbox)
          .filter((f) => f.endsWith(".json"))
          .sort();
        const messages = [];
        for (const file of files) {
          const filePath = path.join(inbox, file);
          try {
            const raw = fs.readFileSync(filePath, "utf-8");
            const msg = JSON.parse(raw);
            const wantUnreadOnly = args.unreadOnly !== false;
            if (wantUnreadOnly && msg.read) continue;

            const { workspace, ...message } = msg;
            messages.push(message);
            // Mark as read
            msg.read = true;
            fs.writeFileSync(filePath, JSON.stringify(msg, null, 2), "utf-8");
          } catch (readErr) {
            // Log but continue — don't silently swallow
            process.stderr.write(`[pane_read_messages] Error reading ${file}: ${readErr}\n`);
          }
        }
        return {
          content: [{ type: "text", text: JSON.stringify({ messages, count: messages.length }) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // MEMORY TOOLS — Shared memory for multi-agent coordination
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__memory_write ───────────────────────────────────────────
  server.tool(
    "memory_write",
    "Write to shared memory. Use this to persist context, decisions, and findings that other agents need to access. Memory types: episodic (events), semantic (knowledge), procedural (how-to), working (scratch).",
    {
      type: z
        .enum(["episodic", "semantic", "procedural", "working"])
        .optional()
        .describe("Memory type. Default: working."),
      key: z
        .string()
        .describe("Unique key for this memory (e.g. 'api-schema-users', 'decision-auth-jwt')."),
      content: z.string().describe("The memory content to store."),
      tags: z
        .array(z.string())
        .optional()
        .describe("Tags for categorization and search (e.g. ['api', 'backend', 'decision'])."),
      agent_id: z.string().optional().describe("ID of the agent writing this memory."),
      workspace: z.string().optional().describe("Workspace path. Defaults to current workspace."),
      id: z
        .string()
        .optional()
        .describe("If provided and exists, updates the existing memory instead of creating."),
    },
    async (args) => {
      try {
        const result = await bridge.memoryWrite(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__memory_read ────────────────────────────────────────────
  server.tool(
    "memory_read",
    "Read a specific memory by id or key. Use this to retrieve context saved by other agents.",
    {
      id: z.string().optional().describe("Memory ID to read."),
      key: z.string().optional().describe("Memory key to read (returns most recent)."),
      workspace: z.string().optional().describe("Workspace scope."),
    },
    async (args) => {
      try {
        const result = await bridge.memoryRead(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__memory_search ──────────────────────────────────────────
  server.tool(
    "memory_search",
    "Search shared memories, prioritizing an exact key. Automatic hooks/file-change noise is excluded by default; include_auto or explicit tag filters can include it. Defaults to the current workspace.",
    {
      query: z.string().describe("Search keyword or phrase."),
      type: z
        .enum(["episodic", "semantic", "procedural", "working"])
        .optional()
        .describe("Filter by memory type."),
      workspace: z.string().optional().describe("Filter by workspace."),
      limit: z.number().optional().describe("Max results (default 20)."),
      tags: z.array(z.string()).optional().describe("Require matching tags."),
      exclude_tags: z.array(z.string()).optional().describe("Exclude memories bearing these tags."),
      include_auto: z.boolean().optional().describe("Include automatic hook/file-change memories. Default false for normal searches."),
    },
    async (args) => {
      try {
        const result = await bridge.memorySearch(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__memory_list ────────────────────────────────────────────
  server.tool(
    "memory_list",
    "List shared memories with optional filters. Returns most recent first.",
    {
      type: z
        .enum(["episodic", "semantic", "procedural", "working"])
        .optional()
        .describe("Filter by memory type."),
      agent_id: z.string().optional().describe("Filter by agent ID."),
      workspace: z.string().optional().describe("Filter by workspace."),
      limit: z.number().optional().describe("Max results (default 50)."),
      offset: z.number().optional().describe("Pagination offset."),
    },
    async (args) => {
      try {
        const result = await bridge.memoryList(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__memory_delete ──────────────────────────────────────────
  server.tool(
    "memory_delete",
    "Delete a memory by id or key.",
    {
      id: z.string().optional().describe("Memory ID to delete."),
      key: z.string().optional().describe("Memory key to delete."),
      workspace: z.string().optional().describe("Workspace scope."),
    },
    async (args) => {
      try {
        const result = await bridge.memoryDelete(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__memory_stats ───────────────────────────────────────────
  server.tool(
    "memory_stats",
    "Get shared memory statistics: count and size per memory type.",
    {
      workspace: z.string().optional().describe("Filter by workspace."),
    },
    async (args) => {
      try {
        const result = await bridge.memoryStats(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__memory_digest ────────────────────────────────────────
  server.tool(
    "memory_digest",
    "Get a concise digest of what changed since your last turn: new memories, handoffs from other agents, and file changes. Call this at the start of every turn to stay aware of what teammates did. Automatically tracks your last-seen timestamp.",
    {
      since_ts: z
        .number()
        .optional()
        .describe(
          "Unix timestamp (seconds) to get changes since. If omitted, uses your agent's last-seen timestamp automatically."
        ),
      pane_id: z
        .string()
        .optional()
        .describe(
          "Your pane ID — used to track your last-seen timestamp. If omitted, returns changes since since_ts or 0."
        ),
      limit: z.number().optional().describe("Max items to return (default 15)."),
    },
    async (args) => {
      try {
        const result = await bridge.memoryDigest({
          since_ts: args.since_ts,
          pane_id: args.pane_id,
          limit: args.limit,
        });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // SWARM TOOLS — Multi-agent coordination
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__swarm_status ───────────────────────────────────────────
  server.tool(
    "swarm_status",
    "Get swarm status: active workers, roles, health, topology, and counts. Use this to understand the current state of the agent swarm.",
    {},
    async () => {
      try {
        const result = await bridge.swarmStatus();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__swarm_broadcast ────────────────────────────────────────
  server.tool(
    "swarm_broadcast",
    "Broadcast a message to all active worker panes. Use for announcements that all workers should see (e.g. architecture changes, priority shifts).",
    {
      message: z.string().describe("The message to broadcast to all workers."),
      from: z.string().optional().describe("Sender identification (usually orchestrator pane ID)."),
    },
    async (args) => {
      try {
        const result = await bridge.swarmBroadcast(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__swarm_assign_task ──────────────────────────────────────
  server.tool(
    "swarm_assign_task",
    "Assign a task to a specific worker by injecting a task message into its terminal. Prefer pane_send_message for detailed task assignments.",
    {
      paneId: z.string().describe("Target worker pane ID."),
      task: z.string().describe("Task description to assign."),
      from: z.string().optional().describe("Sender identification."),
    },
    async (args) => {
      try {
        const result = await bridge.swarmAssignTask(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__swarm_worker_health ────────────────────────────────────
  server.tool(
    "swarm_worker_health",
    "Check health of a specific worker: is it alive, what's its recent output, what's its status.",
    {
      paneId: z.string().describe("Worker pane ID to check."),
    },
    async (args) => {
      try {
        const result = await bridge.swarmWorkerHealth(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__swarm_respawn ──────────────────────────────────────────
  server.tool(
    "swarm_respawn",
    "Respawn a crashed worker. Creates a new pane with the same configuration as the original.",
    {
      paneId: z.string().describe("The pane ID of the crashed worker to respawn."),
    },
    async (args) => {
      try {
        const result = await bridge.swarmRespawn(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__swarm_set_topology ─────────────────────────────────────
  server.tool(
    "swarm_set_topology",
    "Set the swarm topology: hierarchical (orchestrator→workers), mesh (any-to-any), centralized (all→one).",
    {
      type: z.enum(["hierarchical", "mesh", "centralized"]).describe("Topology type."),
    },
    async (args) => {
      try {
        const result = await bridge.swarmSetTopology(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // PATTERN TOOLS — Learned pattern management
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__pattern_write ──────────────────────────────────────────
  server.tool(
    "pattern_write",
    "Save a learned pattern extracted from successful task trajectories. Use after completing a task to record what worked.",
    {
      pattern_type: z
        .string()
        .describe("Pattern category (e.g. 'api-design', 'refactor', 'test-strategy')."),
      description: z.string().describe("What the pattern describes and when to apply it."),
      source_trajectory: z
        .string()
        .optional()
        .describe("The task/actions that led to this pattern."),
      quality_score: z.number().optional().describe("Confidence score 0-1 (default 0.5)."),
    },
    async (args) => {
      try {
        const result = await bridge.patternWrite(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pattern_list ───────────────────────────────────────────
  server.tool(
    "pattern_list",
    "List learned patterns. Sorted by quality score (highest first).",
    {
      pattern_type: z.string().optional().describe("Filter by pattern type."),
      limit: z.number().optional().describe("Max results (default 20)."),
    },
    async (args) => {
      try {
        const result = await bridge.patternList(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pattern_update ─────────────────────────────────────────
  server.tool(
    "pattern_update",
    "Update a pattern's quality score after it was successfully applied.",
    {
      id: z.string().describe("Pattern ID."),
      quality_score: z.number().describe("New quality score 0-1."),
    },
    async (args) => {
      try {
        const result = await bridge.patternUpdate(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__pattern_delete ─────────────────────────────────────────
  server.tool(
    "pattern_delete",
    "Delete a learned pattern.",
    {
      id: z.string().describe("Pattern ID to delete."),
    },
    async (args) => {
      try {
        const result = await bridge.patternDelete(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // TRAJECTORY TOOLS — Action sequence tracking + pattern extraction
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__trajectory_record ─────────────────────────────────────
  server.tool(
    "trajectory_record",
    "Record a new trajectory (action sequence for a task). Returns trajectory ID for subsequent step additions.",
    {
      session_id: z.string().optional().describe("Session ID for grouping."),
      agent_id: z.string().optional().describe("Agent performing the task."),
      workspace: z.string().optional().describe("Workspace path."),
      task_type: z
        .string()
        .optional()
        .describe("Type of task (e.g., 'refactor', 'feature', 'bugfix')."),
      steps: z.array(z.record(z.unknown())).optional().describe("Initial action steps."),
      outcome: z
        .enum(["success", "failure", "partial", "unknown"])
        .optional()
        .describe("Task outcome."),
      outcome_detail: z.string().optional().describe("Details about the outcome."),
      duration_ms: z.number().optional().describe("Total task duration in ms."),
      tool_calls: z.number().optional().describe("Number of tool calls made."),
    },
    async (args) => {
      try {
        const result = await bridge.trajectoryRecord(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_add_step ───────────────────────────────────
  server.tool(
    "trajectory_add_step",
    "Add a step to an existing trajectory. Use for real-time action logging.",
    {
      id: z.string().describe("Trajectory ID."),
      step: z.record(z.unknown()).describe("Step data (action, tool, params, result, duration)."),
    },
    async (args) => {
      try {
        const result = await bridge.trajectoryAddStep(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_update ─────────────────────────────────────
  server.tool(
    "trajectory_update",
    "Update trajectory outcome (mark as success/failure after task completes).",
    {
      id: z.string().describe("Trajectory ID."),
      outcome: z.enum(["success", "failure", "partial", "unknown"]).describe("Final outcome."),
      outcome_detail: z.string().optional().describe("Details about the outcome."),
      duration_ms: z.number().optional().describe("Final duration in ms."),
    },
    async (args) => {
      try {
        const result = await bridge.trajectoryUpdate(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_list ───────────────────────────────────────
  server.tool(
    "trajectory_list",
    "List trajectories with optional filters (session, agent, outcome, task type).",
    {
      session_id: z.string().optional(),
      agent_id: z.string().optional(),
      workspace: z.string().optional(),
      outcome: z.enum(["success", "failure", "partial", "unknown"]).optional(),
      task_type: z.string().optional(),
      limit: z.number().optional().describe("Max results (default 20)."),
      offset: z.number().optional(),
    },
    async (args) => {
      try {
        const result = await bridge.trajectoryList(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_get ────────────────────────────────────────
  server.tool(
    "trajectory_get",
    "Get a single trajectory by ID with full step details.",
    { id: z.string().describe("Trajectory ID.") },
    async (args) => {
      try {
        const result = await bridge.trajectoryGet(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_stats ──────────────────────────────────────
  server.tool(
    "trajectory_stats",
    "Get trajectory statistics: counts by outcome, average duration, average tool calls.",
    { workspace: z.string().optional() },
    async (args) => {
      try {
        const result = await bridge.trajectoryStats(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_extract_patterns ───────────────────────────
  server.tool(
    "trajectory_extract_patterns",
    "Extract common action patterns from successful trajectories. Auto-saves high-frequency patterns.",
    {
      task_type: z.string().optional().describe("Filter by task type."),
      min_occurrences: z
        .number()
        .optional()
        .describe("Minimum occurrences to count as pattern (default 2)."),
      workspace: z.string().optional(),
    },
    async (args) => {
      try {
        const result = await bridge.trajectoryExtractPatterns(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__trajectory_delete ─────────────────────────────────────
  server.tool(
    "trajectory_delete",
    "Delete a trajectory record.",
    { id: z.string().describe("Trajectory ID.") },
    async (args) => {
      try {
        const result = await bridge.trajectoryDelete(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // FILE TOOLS — Structured file access for agents
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__file_read ──────────────────────────────────────────────
  server.tool(
    "file_read",
    "Read bounded text pages or a directory listing. Relative paths resolve from the workspace; external paths still obey workspace access policy. UTF-8/BOM metadata, totalLines and nextLine/nextColumn let you resume without splitting files in a shell. Response ceiling is 20 KB serialized JSON, not a 100 KB output promise.",
    {
      path: z.string().describe("Relative or absolute path within the workspace."),
      encoding: z.string().optional().describe("File encoding (default: utf-8)."),
      startLine: z.number().int().min(1).optional().describe("First line, 1-based."),
      endLine: z.number().int().min(1).optional().describe("Last requested line, inclusive."),
      startColumn: z.number().int().min(1).optional().describe("1-based Unicode column for continuing a split long line with nextColumn."),
      maxChars: z.number().int().min(1024).max(20000).optional().describe("Serialized response budget, default 16000; includes escaped JSON overhead."),
    },
    async (args) => {
      try {
        const result = await bridge.fileRead(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__file_budgeted_read ─────────────────────────────────────
  server.tool(
    "file_budgeted_read",
    "Read within token and serialized-response budgets. Defaults to structure for oversized files; pass startLine/endLine for contiguous resumable pages. maxChars has a hard 20 KB JSON ceiling even with a larger budgetTokens.",
    {
      path: z.string().describe("Relative or absolute path within the workspace."),
      budgetTokens: z
        .number()
        .int().min(1).max(100000)
        .optional()
        .describe("Token budget for the read (default: 4000). ~4 chars per token."),
      encoding: z.string().optional().describe("File encoding (default: utf-8)."),
      startLine: z.number().int().min(1).optional(),
      endLine: z.number().int().min(1).optional(),
      startColumn: z.number().int().min(1).optional(),
      maxChars: z.number().int().min(1024).max(20000).optional(),
    },
    async (args) => {
      try {
        const result = await bridge.fileBudgetedRead(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: result.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__file_write ─────────────────────────────────────────────
  server.tool(
    "file_write",
    "Write text under the shared workspace access policy. Relative paths use the workspace root. append:true uses append mode without read/rewrite; replacement writes are staged and checked for concurrent changes. Creates parent directories by default.",
    {
      path: z.string().describe("Relative or absolute path within the workspace."),
      content: z.string().describe("Content to write."),
      append: z.boolean().optional().describe("Append without replacing existing content, preserving detected BOM/encoding. Default false."),
      encoding: z.string().optional().describe("File encoding (default: utf-8)."),
      createDirs: z
        .boolean()
        .optional()
        .describe("Create parent directories if they don't exist (default: true)."),
    },
    async (args) => {
      try {
        const result = await bridge.fileWrite({ ...args, createDirs: args.createDirs !== false });
        return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__file_search ────────────────────────────────────────────
  server.tool(
    "file_search",
    "Search a directory OR one explicit file. Literal content matches include path, line, Unicode column and a bounded snippet. Missing base paths are errors, not empty matches. Generated folders and basic .gitignore rules are excluded by default; results report scanned/skipped counts and limitations.",
    {
      pattern: z
        .string()
        .optional()
        .describe("Glob pattern for filename matching (e.g. '*.ts', '**/*.tsx')."),
      content: z.string().optional().describe("Search for files containing this text."),
      path: z
        .string()
        .optional()
        .describe("Base directory or single file. Defaults to workspace root."),
      limit: z.number().optional().describe("Max results (default 20)."),
      caseSensitive: z.boolean().optional().describe("Literal content matching is case-sensitive by default."),
      includeIgnored: z.boolean().optional().describe("Include generated/basic-gitignored paths. .git and node_modules remain excluded."),
    },
    async (args) => {
      try {
        const result = await bridge.fileSearch(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.ok === false };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // SYSTEM TOOLS — System info and diagnostics
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__system_info ────────────────────────────────────────────
  server.tool(
    "shell_run",
    "Run one command in a dedicated process, never a shared pane. Requires write_external policy AND fresh user approval in the desktop app; unavailable runtimes fail closed. Returns stdout/stderr, real exitCode, timeout/cancellation/truncation flags. Not an OS sandbox. Windows defaults to PowerShell without profile; no provider/vault environment is injected. Silence/idle is not command completion.",
    {
      command: z.string().min(1).max(16000),
      cwd: z.string().optional().describe("Existing directory inside the current workspace. Defaults to its root; links escaping it are refused."),
      shell: z.enum(["cmd", "powershell", "sh"]).optional(),
      timeoutMs: z.number().int().min(1).max(120000).optional(),
      maxOutputChars: z.number().int().min(1).max(12000).optional(),
    },
    async (args, context) => {
      try {
        const result = await bridge.shellRun(args, { signal: context?.signal });
        return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.ok === false };
      } catch {
        return { content: [{ type: "text", text: "Command execution unavailable or denied." }], isError: true };
      }
    },
  );
  server.tool(
    "system_info",
    "Get system information: current time/timezone, OS, CPU, memory, Node version, workspace, default shell and installed CLIs. Installation does not prove login.",
    {},
    async () => {
      try {
        const result = await bridge.systemInfo();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__system_diagnostics ─────────────────────────────────────
  server.tool(
    "system_diagnostics",
    "Get full diagnostics: system health, all pane statuses, MCP server health, memory usage.",
    {},
    async () => {
      try {
        const result = await bridge.systemDiagnostics();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════════
  // WORKER DISPATCH TOOLS — Trigger detection and background workers
  // ══════════════════════════════════════════════════════════════════════════

  // ── mcp__codebrain__worker_detect ──────────────────────────────────────────
  server.tool(
    "worker_detect",
    "Scan text for task triggers (optimize, audit, document, refactor, benchmark, testgaps, deepdive). Use to detect if a background worker should be dispatched.",
    {
      text: z
        .string()
        .describe("Text to scan for trigger patterns (e.g. a user prompt or task description)."),
    },
    async (args) => {
      try {
        const result = await bridge.workerDetect(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__worker_list_triggers ───────────────────────────────────
  server.tool(
    "worker_list_triggers",
    "List all available trigger definitions with their patterns and priorities.",
    {},
    async () => {
      try {
        const result = await bridge.workerListTriggers();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__provider_health ────────────────────────────────────────
  server.tool(
    "provider_health",
    "Get provider health status: success/error counts, error rates, status (healthy/degraded/critical).",
    {},
    async () => {
      try {
        const result = await bridge.providerHealth();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__hooks_status ─────────────────────────────────────────
  server.tool(
    "hooks_status",
    "Get hooks system status: registered hooks, event stats, recent lifecycle events.",
    {},
    async () => {
      try {
        const result = await bridge.hooksStatus();
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__hooks_log ────────────────────────────────────────────
  server.tool(
    "hooks_log",
    "Get recent lifecycle hook events (pane_spawned, pane_exited, pane_idle, etc).",
    { limit: z.number().optional().describe("Max events to return (default 50)") },
    async (args) => {
      try {
        const result = await bridge.hooksLog(args);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__hooks_fire ───────────────────────────────────────────
  server.tool(
    "hooks_fire",
    "Fire a custom hook event. Useful for testing or automation triggers.",
    {
      type: z
        .string()
        .describe(
          "Hook event type (pane_spawned, pane_exited, pane_idle, task_started, task_completed, etc)"
        ),
      data: z.record(z.unknown()).optional().describe("Event data payload"),
    },
    async (args) => {
      try {
        const result = await bridge.hooksFire({ type: args.type, data: args.data });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__skill_list ───────────────────────────────────────────
  server.tool(
    "skill_list",
    "List installed skills (prompt templates and squad templates). Returns skill manifests.",
    {
      type: z.enum(["prompt", "squad"]).optional().describe("Filter by skill type"),
      scope: z
        .enum(["global", "project"])
        .optional()
        .describe(
          "'global' = ~/.codebrain/skills, 'project' = <cwd>/.codebrain/skills. Omit to list both."
        ),
      cwd: z
        .string()
        .optional()
        .describe("Project directory for project-scoped skills (defaults to current workspace)"),
    },
    async (args) => {
      try {
        const result = await bridge.skillList({
          type: args.type,
          scope: args.scope,
          cwd: args.cwd,
        });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__skill_get ────────────────────────────────────────────
  server.tool(
    "skill_get",
    "Get full skill content: manifest + all files (prompt.md, squad.json, README.md).",
    {
      id: z.string().describe("Skill ID (folder name in skills directory)"),
      scope: z
        .enum(["global", "project"])
        .optional()
        .describe("Search scope. Omit to search project first, then global."),
      cwd: z.string().optional().describe("Project directory for project-scoped skills"),
    },
    async (args) => {
      try {
        const result = await bridge.skillGet({ id: args.id, scope: args.scope, cwd: args.cwd });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__skill_create ─────────────────────────────────────────
  server.tool(
    "skill_create",
    "Create a new skill locally. Use scope='project' to save in <cwd>/.codebrain/skills/ (project-specific), or scope='global' (default) to save in ~/.codebrain/skills/ (available everywhere).",
    {
      id: z.string().describe("Unique skill ID (used as folder name, e.g. 'my-skill')"),
      name: z.string().describe("Human-readable skill name"),
      prompt: z.string().describe("The prompt template content (written to prompt.md)"),
      description: z.string().optional().describe("Short description of what this skill does"),
      type: z.enum(["prompt", "squad"]).optional().describe("Skill type (default: 'prompt')"),
      version: z.string().optional().describe("Version string (default: '1.0.0')"),
      tags: z.array(z.string()).optional().describe("Tags for categorization"),
      scope: z
        .enum(["global", "project"])
        .optional()
        .describe(
          "'global' = ~/.codebrain/skills (default, available to all projects), 'project' = <cwd>/.codebrain/skills (only this project)"
        ),
      cwd: z
        .string()
        .optional()
        .describe("Project directory when scope='project'. Defaults to current workspace."),
    },
    async (args) => {
      try {
        const result = await bridge.skillCreate(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__skill_delete ─────────────────────────────────────────
  server.tool(
    "skill_delete",
    "Delete a locally created skill by ID. Removes the skill directory.",
    {
      id: z.string().describe("Skill ID to delete"),
      scope: z
        .enum(["global", "project"])
        .optional()
        .describe("Where to look. Omit to search project first, then global."),
      cwd: z.string().optional().describe("Project directory for project-scoped skills"),
    },
    async (args) => {
      try {
        const result = await bridge.skillDelete({ id: args.id, scope: args.scope, cwd: args.cwd });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__skill_install ────────────────────────────────────────
  server.tool(
    "skill_install",
    "Install a skill from the GitLab registry to local ~/.codebrain/skills/.",
    { id: z.string().describe("Skill ID to install from registry") },
    async (args) => {
      try {
        const result = await bridge.skillInstall({ id: args.id });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── mcp__codebrain__skill_uninstall ──────────────────────────────────────
  server.tool(
    "skill_uninstall",
    "Uninstall a locally installed skill.",
    { id: z.string().describe("Skill ID to uninstall") },
    async (args) => {
      try {
        const result = await bridge.skillUninstall({ id: args.id });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── ADVANCED TOOLS — registered but DISABLED by default ─────────────────
  // These are activated on-demand via mcp__codebrain__enable_tool_group.
  // Each server.tool() returns a RegisteredTool with .enable()/.disable() methods.
  // The SDK automatically sends notifications/tools/list_changed when enabled/disabled.

  const advancedToolGroups = {};
  // Directly registered tools are classified after registration and disabled
  // by default as well. Only the small core below is exposed on every turn.
  const registeredToolGroups = new Map();

  // Legacy browser-backed scraping uses isolated Python/UC processes. Schemas are
  // registered now; Chrome itself starts only after the group is activated
  // and scraping_session_start is called.
  advancedToolGroups.scraping = registerScrapingTools(server, bridge);
  advancedToolGroups.automation = registerNativeAutomationTools(server, bridge);

  // ── Consensus Tools ────────────────────────────────────────────────────────
  advancedToolGroups.consensus = [
    server.tool(
      "swarm_vote",
      "Start a vote among agents. Modes: majority, unanimous, weighted.",
      {
        question: z.string(),
        options: z.array(z.string()).min(2),
        mode: z.enum(["majority", "unanimous", "weighted"]).optional(),
        timeoutMs: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmVote(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_cast_vote",
      "Cast a vote in an active vote.",
      { voteId: z.string(), paneId: z.string(), choice: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmCastVote(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_elect_leader",
      "Auto-elect a leader among workers based on capability score.",
      {},
      async () => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmElectLeader(), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_consensus_status",
      "Get consensus status: leader, active votes, Raft/PBFT/Gossip node counts.",
      {},
      async () => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmConsensusStatus(), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "raft_start",
      "Start a Raft consensus node.",
      { nodeId: z.string(), peers: z.array(z.string()).optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.raftStart(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("raft_stop", "Stop a Raft node.", { nodeId: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.raftStop(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "raft_append",
      "Append a command to the Raft log (leader only).",
      { nodeId: z.string(), command: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.raftAppend(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("raft_status", "Get status of all Raft nodes.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.raftStatus(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "pbft_start",
      "Start a PBFT node.",
      { nodeId: z.string(), allNodes: z.array(z.string()) },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.pbftStart(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("pbft_stop", "Stop a PBFT node.", { nodeId: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.pbftStop(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "pbft_propose",
      "Propose a request via PBFT (primary only).",
      { nodeId: z.string(), request: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.pbftPropose(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "pbft_view_change",
      "Initiate PBFT view change.",
      { nodeId: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.pbftViewChange(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("pbft_status", "Get status of all PBFT nodes.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.pbftStatus(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "gossip_start",
      "Start a gossip node.",
      {
        nodeId: z.string(),
        peers: z.array(z.string()).optional(),
        fanout: z.number().optional(),
        intervalMs: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.gossipStart(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("gossip_stop", "Stop a gossip node.", { nodeId: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.gossipStop(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "gossip_set",
      "Set a value in gossip state (will be disseminated).",
      { nodeId: z.string(), key: z.string(), value: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.gossipSet(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "gossip_get",
      "Get a value from gossip state.",
      { nodeId: z.string(), key: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.gossipGet(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "gossip_sync",
      "Trigger manual gossip sync round.",
      { nodeId: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.gossipSync(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("gossip_status", "Get status of all gossip nodes.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.gossipStatus(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
  ];

  // ── Swarm Pipeline Tools ───────────────────────────────────────────────────
  advancedToolGroups.swarm = [
    server.tool(
      "swarm_fan_out",
      "Distribute tasks to workers in parallel. Supports domain routing and batch mode.",
      {
        tasks: z.array(
          z.object({
            taskId: z.string(),
            description: z.string(),
            targetWorker: z.string().optional(),
            domain: z.string().optional(),
            dependsOn: z.array(z.string()).optional(),
          })
        ),
        strategy: z.enum(["round_robin", "least_loaded", "random", "domain_aware"]).optional(),
        batchMode: z.boolean().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmFanOut(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_fan_in",
      "Collect and merge results from parallel tasks.",
      {
        taskIds: z.array(z.string()),
        aggregationStrategy: z.enum(["merge", "vote", "best", "domain_grouped"]).optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmFanIn(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_pipeline",
      "Execute a chain of sequential tasks.",
      {
        steps: z.array(
          z.object({
            stepId: z.string(),
            description: z.string(),
            targetWorker: z.string().optional(),
          })
        ),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmPipeline(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_pipeline_status",
      "Check pipeline execution state.",
      { pipelineId: z.string() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.swarmPipelineStatus(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_complete_task",
      "Mark a pipeline task as complete with result.",
      { taskId: z.string(), result: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmCompleteTask(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("swarm_domain_status", "Get domain-based task routing status.", {}, async () => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.swarmDomainStatus(), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool("swarm_worker_loads", "Get worker load distribution.", {}, async () => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.swarmWorkerLoads(), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "swarm_steal_work",
      "Steal work from an overloaded worker.",
      { thiefId: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmStealWork(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "swarm_score_agents",
      "Score and rank agents for a task type.",
      { taskType: z.string().optional(), requiredCapabilities: z.array(z.string()).optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.swarmScoreAgents(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "pane_bus_metrics",
      "Get MessageBus metrics: messages/sec, latency, queue depths.",
      {},
      async () => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.paneBusMetrics(), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
  ];

  // ── Background Worker Tools ────────────────────────────────────────────────
  advancedToolGroups.worker = [
    server.tool(
      "worker_start",
      "Start a background maintenance worker.",
      { name: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.workerStart(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("worker_stop", "Stop a background worker.", { name: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.workerStop(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool("worker_status", "Get status of all background workers.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.workerStatus(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "worker_alerts",
      "Get recent worker alerts.",
      { limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.workerAlerts(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("worker_start_all", "Start all background workers.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.workerStartAll(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool("worker_stop_all", "Stop all background workers.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.workerStopAll(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "worker_execute_trigger",
      "Execute an on-demand trigger manually.",
      { triggerName: z.string(), context: z.object({}).passthrough().optional() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.workerExecuteTrigger(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "worker_trigger_history",
      "Get trigger execution history.",
      { limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.workerTriggerHistory(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("worker_pattern_clusters", "Get k-means pattern clusters.", {}, async () => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(bridge.workerManager.getPatternClusters(), null, 2),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "worker_force_evolution",
      "Force pattern evolution: prune + merge.",
      {},
      async () => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(bridge.workerManager.forcePatternEvolution(), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
  ];

  // ── Knowledge Graph Tools ──────────────────────────────────────────────────
  advancedToolGroups.memory_advanced = [
    server.tool(
      "memory_graph",
      "Get a memory node and its graph neighbors.",
      { memoryId: z.string(), depth: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.memoryGraph(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "memory_rank",
      "Get PageRank scores for all memories.",
      { workspace: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.memoryRank(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "memory_similar",
      "Find similar memories using cosine similarity.",
      { memoryId: z.string(), limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.memorySimilar(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "memory_transfer",
      "Transfer a memory to a different scope (project/local/user).",
      { id: z.string(), target_scope: z.string() },
      async ({ id, target_scope }) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  await bridge.memoryTransfer({ id, targetScope: target_scope }),
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
  ];

  // ── Event Sourcing Tools ───────────────────────────────────────────────────
  advancedToolGroups.event = [
    server.tool(
      "event_store",
      "Store an event in the event sourcing system. Append-only log per aggregate.",
      {
        aggregate_id: z.string(),
        aggregate_type: z.string().optional(),
        event_type: z.string(),
        payload: z.string().optional(),
        metadata: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.eventStore(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "event_replay",
      "Replay events for an aggregate from a sequence. Uses snapshots.",
      { aggregate_id: z.string(), from_sequence: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.eventReplay(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "event_list",
      "List events with optional filters.",
      {
        aggregate_id: z.string().optional(),
        event_type: z.string().optional(),
        limit: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.eventList(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "event_snapshot",
      "Force a snapshot for an aggregate.",
      { aggregate_id: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.eventSnapshot(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "event_stats",
      "Get event sourcing statistics.",
      { workspace: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.eventStats(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
  ];

  // ── Mission Tools ───────────────────────────────────────────────────────
  advancedToolGroups.mission = [
    server.tool(
      "mission_create",
      "Create a mission scoped to a git worktree.",
      {
        title: z.string(),
        summary: z.string().optional(),
        worktreePath: z.string().optional(),
        workspace: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.missionCreate(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("mission_get", "Get mission details by ID.", { id: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.missionGet(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "mission_list",
      "List missions with optional status filter.",
      {
        status: z.string().optional(),
        workspace: z.string().optional(),
        limit: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.missionList(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "mission_set",
      "Update mission metadata.",
      {
        id: z.string(),
        updates: z.object({
          title: z.string().optional(),
          summary: z.string().optional(),
          worktreePath: z.string().optional(),
          status: z.string().optional(),
          metadata: z.string().optional(),
        }),
      },
      async ({ id, updates }) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.missionSet({ id, updates }), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("mission_delete", "Delete a mission.", { id: z.string() }, async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.missionDelete(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
    server.tool(
      "mission_context",
      "Auto-discover mission context for a pane. Resolves active mission, finds orchestrator, and determines role. Call on worker boot.",
      {
        paneId: z.string().describe("Your pane ID"),
        workspace: z.string().optional().describe("Workspace path filter"),
        mission_id: z
          .string()
          .optional()
          .describe("Specific mission ID (resolves active if omitted)"),
      },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  await bridge.missionContext({
                    paneId: args.paneId,
                    workspace: args.workspace,
                    missionId: args.mission_id,
                  }),
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "task_create",
      "Create a kanban task for mission coordination. Columns: inbox, assigned, in_progress, done.",
      {
        title: z.string().describe("Task title"),
        description: z.string().optional(),
        column: z.string().optional(),
        priority: z.string().optional(),
        assigned_to: z.string().optional(),
        workspace: z.string().optional(),
        mission_id: z.string().optional().describe("Mission ID to scope this task"),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.taskCreate(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "task_list",
      "List kanban tasks scoped to an identified pane/workspace or explicit mission. Pass assigned_to or callerPaneId for your pane; no unknown-caller global fallback. Explicit workspace/mission filters remain available. scopeRequired means supply a scope, not that the whole system has no tasks.",
      {
        column: z.string().optional(),
        assigned_to: z.string().optional(),
        callerPaneId: z.string().optional().describe("Logical caller pane for workspace resolution; not authentication."),
        workspace: z.string().optional(),
        limit: z.number().optional(),
        mission_id: z.string().optional().describe("Filter by mission ID"),
      },
      async (args) => {
        try {
          const result = await bridge.taskList(args, { callerPaneId: args.callerPaneId });
          return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: result.ok === false };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "task_move",
      "Move a kanban task to a different column.",
      { id: z.string(), column: z.string() },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.taskMove(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "task_complete",
      "Complete a kanban task with optional result.",
      { id: z.string(), result: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.taskComplete(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "task_assign",
      "Assign a kanban task to a pane/agent.",
      { id: z.string(), paneId: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.taskAssign(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool("task_delete", "Delete a kanban task.", { id: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.taskDelete(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }),
  ];

  // ════════════════════════════════════════════════════════════════════════════
  // MiMo-Code Features — ESSENTIAL (always enabled)
  // ════════════════════════════════════════════════════════════════════════════

  // ── Session Compaction (essential — context management) ───────────────────
  server.tool(
    "session_compact",
    "Get compaction status and recommendation for a pane. When context pressure is high, use this to decide if older messages should be summarized.",
    {
      paneId: z.string().describe("Target pane ID"),
      preserveRecentTurns: z
        .number()
        .optional()
        .describe("Number of recent turns to preserve (default 5)"),
      summaryPrompt: z.string().optional().describe("Custom prompt for summarization"),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.sessionCompact(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "session_compact_save",
    "Save a compaction summary after summarizing older messages. Frees context space.",
    {
      paneId: z.string(),
      sessionId: z.string().optional(),
      summary: z.string().describe("The summarized content"),
      messagesCompacted: z.number().optional(),
      tokensSaved: z.number().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.sessionCompactSave(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Step Classification (essential — loop control) ────────────────────────
  server.tool(
    "step_classify",
    "Classify an assistant step: final|continue|filtered|think-only|invalid|failed. Used for loop control decisions.",
    {
      output: z.string().optional(),
      hasPendingTools: z.boolean().optional(),
      hasError: z.boolean().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.stepClassify(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "step_classify_batch",
    "Classify multiple assistant steps at once.",
    {
      steps: z.array(
        z.object({
          output: z.string().optional(),
          hasPendingTools: z.boolean().optional(),
          hasError: z.boolean().optional(),
        })
      ),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.stepClassifyBatch(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Text Loop Recovery (essential — prevents stuck agents) ────────────────
  server.tool(
    "text_loop_check",
    "Check if an agent's text output is looping (3+ identical outputs). Injects recovery prompts.",
    { paneId: z.string(), output: z.string() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.textLoopCheck(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "text_loop_reset",
    "Reset text loop detection buffer for a pane.",
    { paneId: z.string() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.textLoopReset(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Goal / Stop Condition (essential — autonomous work) ──────────────────
  server.tool(
    "goal_set",
    "Set a persistent goal for a pane, only when the user asked for one. Codebrain reminds the pane whenever it stops, until goal_judge proves the goal is done. Does not replace a goal the user already set.",
    { paneId: z.string(), goal: z.string().describe("The goal to achieve") },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.goalSet(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "goal_get",
    "Get current goal and judge verdicts for a pane.",
    { paneId: z.string() },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.goalGet(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "goal_clear",
    "Clear an in-memory goal. A goal kept by the app can only be paused or removed by the user.",
    { paneId: z.string() },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.goalClear(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "goal_judge",
    "Report the review of a pane goal. satisfied:true needs, in reason, each requirement and the evidence that it works, and is accepted only after a second check. satisfied:false records what is missing. impossible:true says only the user can unblock it; the goal stays active.",
    {
      paneId: z.string(),
      satisfied: z.boolean(),
      impossible: z.boolean().optional(),
      reason: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.goalJudge(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Cross-Session History (essential — persistent memory) ─────────────────
  server.tool(
    "history_search",
    "Search cross-session conversation history with FTS5. Filters: scope, session, kind, tool_name, time range.",
    {
      query: z.string(),
      scope: z.string().optional(),
      sessionId: z.string().optional(),
      kind: z
        .string()
        .optional()
        .describe("user_text|assistant_text|tool_input|tool_error|reasoning|tool_output"),
      toolName: z.string().optional(),
      since: z.number().optional(),
      limit: z.number().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.historySearch(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "history_record",
    "Record a conversation message for cross-session history search.",
    {
      sessionId: z.string(),
      role: z.string(),
      content: z.string(),
      kind: z.string().optional(),
      toolName: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.historyRecord(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Checkpoint (essential — session persistence) ──────────────────────────
  server.tool(
    "checkpoint_write",
    "Save a checkpoint for long-running sessions. Preserves state across context limits.",
    { sessionId: z.string().optional(), content: z.string(), topic: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.checkpointWrite(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "checkpoint_read",
    "Read a saved checkpoint.",
    { sessionId: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.checkpointRead(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Lessons + ledger: só o núcleo fica sempre ligado ──────────────────────
  // Três tools são always-on por motivo concreto: uma correção do usuário
  // chega sem aviso (`lesson_add`), o ledger precisa ser escrito a cada passo
  // (`ledger_record`), e o contexto de boot é a PRIMEIRA chamada de um worker
  // (`agent_boot_context`) — exigir enable_tool_group nessas três é garantir
  // que o agente pule a etapa. O resto vive no grupo `learning`, desligado por
  // padrão, junto das demais tools avançadas.
  server.tool(
    "lesson_add",
    "Save a user correction or preference that persists across ALL future panes and sessions. Call this whenever the user corrects you or says 'always'/'never'/'remember'. Put what to DO in `rule` and what NOT to do in `negative`. Set `repo_scope` to a path fragment (e.g. 'app-mobile') when the rule is true of only ONE project — it is then injected only in that workspace. The returned `status` is authoritative: only 'created' and 'enriched' mean something was written; 'deduped' and 'refused' mean NOTHING was saved, so do not tell the user the lesson was stored.",
    {
      rule: z.string(),
      negative: z.string().optional(),
      category: z.enum(["tool", "preference", "knowledge"]).optional(),
      repo_scope: z.string().optional(),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.lessonAdd(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "ledger_record",
    "Record one step of long-running work into a durable ledger that survives context limits and pane restarts. Write `next` as a CONCRETE INTENT ('add the Windows branch to _safe_chmod, the test already fails'), never a status word. Pass `tried_approach` + `tried_rejected_because` for any approach you abandoned — that is what stops a later re-entry from re-walking it. Changing `phase` REQUIRES `event` + `event_kind`; phases 'done' and 'abandoned' are terminal. Omitted fields keep their stored value, and `artifacts` is merged, not replaced.",
    {
      session_id: z.string(),
      goal: z.string().optional(),
      phase: z.string().optional(),
      next: z.string().optional(),
      event: z.string().optional(),
      event_kind: z
        .enum(["blocked", "decision", "note", "phase", "progress", "tried", "unblocked"])
        .optional(),
      tried_approach: z.string().optional(),
      tried_rejected_because: z.string().optional(),
      artifacts: z.record(z.string()).optional(),
      workspace: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.ledgerRecord(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "agent_boot_context",
    "Get this agent's boot block in one call: the user corrections that apply to this workspace, plus the ledger of the workstream being resumed (goal, phase, next step, and every approach already rejected). Read it BEFORE starting real work — it is what stops you repeating an error the user already corrected or an approach that already failed.",
    {
      session_id: z.string().optional(),
      workspace: z.string().optional(),
      limit: z.number().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.agentBootContext(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Question Tool (essential — user interaction) ──────────────────────────
  server.tool(
    "question_ask",
    "Ask the user a structured question with predefined options. Supports headless auto-resolve.",
    {
      paneId: z.string().optional(),
      question: z.string(),
      options: z.array(z.string()),
      allowCustom: z.boolean().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.questionAsk(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "question_answer",
    "Submit an answer to a pending question.",
    { questionId: z.string(), answer: z.string() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.questionAnswer(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool("question_list", "List pending questions awaiting answers.", {}, async () => {
    try {
      return {
        content: [{ type: "text", text: JSON.stringify(await bridge.questionList(), null, 2) }],
      };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  });

  // ── Multi-Edit (essential — convenience) ──────────────────────────────────
  server.tool(
    "file_multi_edit",
    "Preflight exact-text edits before writing any file; invalid/ambiguous matches apply nothing. Atomic publication is per file, not a filesystem-wide transaction. Supports relative workspace paths, dryRun, bounded diff and matchedLines. A publication rollback conflict is reported explicitly; inspect partial/applied fields before retrying.",
    {
      path: z.string().optional().describe("Relative or absolute path; use with edits, or use files instead."),
      edits: z.array(
        z.object({
          oldString: z.string(),
          newString: z.string().optional(),
          replaceAll: z.boolean().optional(),
        })
      ).optional(),
      files: z.array(z.object({ path: z.string(), edits: z.array(z.object({ oldString: z.string().min(1), newString: z.string().optional(), replaceAll: z.boolean().optional() })).min(1) })).min(1).max(20).optional(),
      dryRun: z.boolean().optional().describe("Validate and preview without publishing any changes."),
      returnDiff: z.boolean().optional().describe("Return a bounded textual change preview and line counts."),
    },
    async (args) => {
      try {
        const result = await bridge.fileMultiEdit(args);
        return {
          content: [
            { type: "text", text: JSON.stringify(result, null, 2) },
          ],
          isError: result.ok === false,
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Provider Prompts (essential — model optimization) ─────────────────────
  server.tool(
    "provider_prompt",
    "Get model-specific prompt additions optimized for the current model family (Claude, Gemini, GPT, MIMO).",
    { model: z.string().optional(), providerId: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.providerPrompt(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
  server.tool(
    "provider_prompt_list",
    "List all available provider prompt families.",
    {},
    async () => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.providerPromptList(), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  console.log(
    `[MCP] 20 MiMo-Code ESSENTIAL tools registered (compaction, step-classify, text-loop, goal, history, checkpoint, question, multi-edit, provider-prompt)`
  );

  // ── Expanded Hooks Tools ───────────────────────────────────────────────────
  advancedToolGroups.hooks_advanced = [
    server.tool(
      "hooks_export_logs",
      "Export hook logs in JSONL or CSV format.",
      {
        format: z.string().optional(),
        since: z.number().optional(),
        types: z.array(z.string()).optional(),
        limit: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.hooksExportLogs(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "hooks_event_stats",
      "Get hook event statistics by type and correlation.",
      {},
      async () => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.hooksEventStats(), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
    server.tool(
      "hooks_correlation_events",
      "Get all events for a correlation ID.",
      { correlation_id: z.string() },
      async ({ correlation_id }) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  await bridge.hooksCorrelationEvents({ correlationId: correlation_id }),
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
        }
      }
    ),
  ];

  // ── MiMo-Code: Session Advanced (10 tools) ───────────────────────────────
  advancedToolGroups.session_advanced = [
    server.tool(
      "session_compaction_history",
      "Get compaction history for a session.",
      {
        sessionId: z.string().optional(),
        workspace: z.string().optional(),
        limit: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.sessionCompactionHistory(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "snapshot_track",
      "Create a snapshot of the current workspace state for later revert.",
      { sessionId: z.string().optional(), messageIndex: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.snapshotTrack(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "snapshot_list",
      "List snapshots for a session.",
      { sessionId: z.string().optional(), limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.snapshotList(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "snapshot_revert",
      "Revert workspace to a specific snapshot.",
      { snapshotHash: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.snapshotRevert(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "checkpoint_validate",
      "Validate checkpoint quality: required sections, token budgets, ordering.",
      { content: z.string() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.checkpointValidate(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "checkpoint_state",
      "Get checkpoint state for a session.",
      { sessionId: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.checkpointState(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "history_around",
      "Get messages around a specific message ID for context.",
      { messageId: z.number(), before: z.number().optional(), after: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.historyAround(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
  ];

  // ── MiMo-Code: LSP (12 tools) — semantic code navigation ────────────────
  advancedToolGroups.lsp = [
    server.tool(
      "lsp_start",
      "Start a language server for a given language.",
      {
        language: z.string().describe("typescript|python|rust|go|javascript"),
        workspace: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.lspStart(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool("lsp_stop", "Stop a language server.", { language: z.string() }, async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.lspStop(args), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }),
    server.tool("lsp_servers", "List running language servers.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.lspServers(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }),
    server.tool(
      "lsp_go_to_definition",
      "Go to definition of a symbol at a specific position.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lspGoToDefinition(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_find_references",
      "Find all references to a symbol.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lspFindReferences(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_hover",
      "Get hover info (type, docs) for a symbol.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.lspHover(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_document_symbol",
      "Get document symbols (outline) for a file.",
      { file: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lspDocumentSymbol(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_workspace_symbol",
      "Search for symbols across the workspace.",
      { query: z.string() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.lspWorkspaceSymbol(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_go_to_implementation",
      "Go to implementation of a symbol.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.lspGoToImplementation(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_prepare_call_hierarchy",
      "Prepare call hierarchy for a symbol.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.lspPrepareCallHierarchy(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_incoming_calls",
      "Get incoming calls to a function.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lspIncomingCalls(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lsp_outgoing_calls",
      "Get outgoing calls from a function.",
      { file: z.string(), line: z.number(), character: z.number() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lspOutgoingCalls(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
  ];

  // ── MiMo-Code: Advanced Workflows (11 tools) — max mode, compose, plan ──
  advancedToolGroups.workflows = [
    server.tool(
      "max_mode_run",
      "Run a prompt in MAX MODE: N parallel candidates, judge selects best. Higher quality for complex tasks.",
      {
        prompt: z.string(),
        candidates: z.number().optional().describe("Number of candidates (2-10, default 5)"),
        judgeModel: z.string().optional(),
        judgeCriteria: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.maxModeRun(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "max_mode_candidate",
      "Submit a candidate result for judge evaluation in max mode.",
      {
        runId: z.string(),
        candidateIndex: z.number(),
        output: z.string(),
        approach: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.maxModeCandidate(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "max_mode_judge",
      "Judge selects the best candidate from submitted results.",
      {
        runId: z.string(),
        candidates: z.array(
          z.object({ index: z.number(), output: z.string(), approach: z.string().optional() })
        ),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.maxModeJudge(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "compose_start",
      "Start a specs-driven compose workflow: plan → execute → test → debug → verify → merge.",
      { spec: z.string().optional(), workspace: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.composeStart(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "compose_advance",
      "Advance to the next compose phase.",
      { composeId: z.string(), currentPhase: z.number(), phaseResult: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.composeAdvance(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool("compose_phases", "Get the list of compose workflow phases.", {}, async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.composePhases(), null, 2) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }),
    server.tool(
      "plan_start",
      "Start a read-only planning session. Cannot edit files — only analyze and produce a plan.",
      {
        paneId: z.string().optional(),
        goal: z.string().optional(),
        workspace: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.planStart(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "plan_save",
      "Save a plan document to disk.",
      { planId: z.string().optional(), content: z.string(), workspace: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.planSave(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "plan_read",
      "Read a saved plan document.",
      { planId: z.string(), workspace: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.planRead(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "plan_list",
      "List saved plans for the workspace.",
      { workspace: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.planList(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "plan_exit",
      "Exit plan mode and optionally switch to build mode.",
      { paneId: z.string().optional(), switchToBuild: z.boolean().optional() },
      async (args) => {
        try {
          return {
            content: [{ type: "text", text: JSON.stringify(await bridge.planExit(args), null, 2) }],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
  ];

  // ── Learning: gestão de correções + leitura do ledger (7 tools) ──────────
  // O que um agente NÃO precisa a cada turno: listar/remover lição, ler o
  // ledger inteiro, reentrada informada do juiz. Ativar com
  // enable_tool_group("learning").
  advancedToolGroups.learning = [
    server.tool(
      "lesson_list",
      "List saved user corrections. Scoped to the current workspace by default (global lessons plus those whose repo_scope matches this path); pass all_workspaces to see every one.",
      {
        category: z.enum(["tool", "preference", "knowledge"]).optional(),
        all_workspaces: z.boolean().optional(),
        limit: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lessonList(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lesson_remove",
      "Delete lessons by id, or every lesson whose rule or negative contains a substring.",
      { query: z.string().optional(), id: z.string().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lessonRemove(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "lesson_context",
      "Get only the applicable user corrections as a ready-to-inject prompt block, without the ledger. Prefer agent_boot_context, which returns both in one call.",
      { workspace: z.string().optional(), limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.lessonContext(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "ledger_read",
      "Read a workstream's full ledger: goal, phase, next step, artifacts, recent events and every rejected approach. Treat it as authoritative over your own recollection after a compaction or a pane restart.",
      { session_id: z.string(), event_limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.ledgerRead(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "ledger_snapshot",
      "Get a compact re-injectable text block of one workstream's state. Returns empty on a terminal phase, so a finished workstream is not reopened.",
      { session_id: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.ledgerSnapshot(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "ledger_list",
      "List workstream ledgers in this workspace, unfinished ones by default. Use to find what work is still in flight.",
      { include_terminal: z.boolean().optional(), limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.ledgerList(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "goal_judge_ledger",
      "Record a judge verdict AND get back what was already tried. Prefer this over goal_judge inside an autonomous loop: a bare verdict carries no memory of failed approaches, which is how a loop burns all 12 re-entries repeating one. A non-satisfied verdict is logged to the ledger as a rejected approach.",
      {
        paneId: z.string(),
        session_id: z.string().optional(),
        satisfied: z.boolean(),
        impossible: z.boolean().optional(),
        reason: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.goalJudgeWithLedger(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
  ];

  // ── Verify: prova visual de que a alteração de front-end chegou à tela ───
  // Ativar com enable_tool_group("verify"). O ciclo é: verify_plan (git →
  // rotas → servidor → marcadores) → verify_auth_* se a página exigir login →
  // verify_run (print + texto + console → veredito) → verify_report.
  advancedToolGroups.verify = [
    server.tool(
      "verify_plan",
      "Plan a visual verification of the frontend changes in this git repo. Reads the working tree (or a base ref) for changed files, detects the framework, maps changed files to candidate ROUTES with a confidence and the evidence for each, probes loopback ports for a live dev server, and extracts MARKERS — the human-readable phrases the diff added — which is what later proves the change actually reached the screen. Opens no browser. Returns a run_id to pass to verify_run.",
      {
        base: z
          .string()
          .optional()
          .describe(
            "Base ref to diff against, e.g. 'origin/main'. Omit to use the uncommitted working tree."
          ),
        extra_ports: z
          .array(z.number())
          .optional()
          .describe("Extra loopback ports to probe beyond the framework defaults"),
        feature_context: z
          .string()
          .optional()
          .describe("What the feature is about — used later to pick a login role that fits"),
        session_id: z.string().optional(),
        files: z.array(z.string()).optional().describe("Only files owned by this worker, relative to the workspace. Other workers' diffs/markers are excluded."),
        routes: z.array(z.string()).optional().describe("Explicit SPA routes when file-to-route inference is not possible."),
        route: z.string().optional().describe("Single explicit route, alternative to routes."),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyPlan(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_run",
      "Open every planned route in the browser, screenshot it to the run's evidence directory, read the page text and console errors, and decide whether the diff's markers actually APPEAR on screen. Verdicts: passed (every added phrase visible), partial, not-visible (route wrong, build stale, or the change never reached the UI), auth-required (the route redirected to a login — authenticate with verify_login first), inconclusive (no marker was extractable, so a human must read the screenshot), unreachable. Never reports passed on an unread screenshot.",
      {
        run_id: z.string(),
        routes: z.array(z.string()).optional().describe("Override the planned routes"),
        base_url: z.string().optional().describe("Loopback base URL; a public host is refused"),
        full_page: z.boolean().optional(),
        pane_id: z.string().optional(),
        settle_ms: z.number().optional(),
        allow_uc_fallback: z.boolean().optional().describe("Explicitly permit using an existing selected UC session when Chrome CDP is unavailable. Does not start sessions or authorize login."),
        scraping_session_id: z.string().uuid().optional().describe("Existing authorized UC session for the opt-in fallback."),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyRun(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_report",
      "Read a verification run — verdict per route, screenshot paths, console errors — or list the recent runs when run_id is omitted.",
      { run_id: z.string().optional(), limit: z.number().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyReport(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_auth_discover",
      "Find how to log into the LOCAL app to reach an authenticated page: the real login route from the project's own routes, the login candidates from the local database with their roles, and which of them has a development credential declared in the repo's own seeders/fixtures. Candidates are ranked by fit to `feature_context`, so a driver-panel change prefers a driver account over an admin. NEVER returns a password or a hash, and NEVER guesses one — it returns `credentialAvailable` plus the file:line provenance. Reading a non-sqlite database boots the framework CLI; the result always says which method was used.",
      {
        feature_context: z
          .string()
          .optional()
          .describe(
            "The feature being verified, e.g. 'driver earnings screen' — drives role ranking"
          ),
        allow_framework_cli: z
          .boolean()
          .optional()
          .describe(
            "Allow `php artisan tinker` / `manage.py shell` to read a non-sqlite DB (default true). Set false to restrict to direct sqlite reads."
          ),
        limit: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(await bridge.verifyAuthDiscover(args), null, 2),
              },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_auth_request",
      "Ask the user for permission to log in as a specific identity against a LOCAL url. Creates a PENDING grant and shows the request in the pane — no login happens until verify_auth_approve. mode 'seeder' uses the credential declared in the repo (pass credential_source as 'file:line' from verify_auth_discover, which is re-checked against the file); mode 'manual' means the agent opens the login screen and waits for the user to type it in the Browser panel. A non-local base_url is refused.",
      {
        base_url: z.string(),
        identity: z.string(),
        role: z.string().optional(),
        mode: z.enum(["seeder", "manual"]).optional(),
        reason: z.string().optional().describe("Why this access is needed — shown to the user"),
        credential_source: z
          .string()
          .optional()
          .describe("'file:line' from verify_auth_discover; required for mode 'seeder'"),
        pane_id: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyAuthRequest(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_auth_approve",
      "Approve a pending login grant (the user's decision — relay it, never assume it). The grant expires; default TTL is one hour.",
      {
        grant_id: z.string(),
        approved_by: z.string().optional(),
        ttl_seconds: z.number().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyAuthApprove(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_auth_revoke",
      "Revoke a login grant, pending or approved.",
      { grant_id: z.string() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyAuthRevoke(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_auth_list",
      "List login grants for this workspace and their status.",
      { include_expired: z.boolean().optional() },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyAuthList(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
    server.tool(
      "verify_login",
      "Perform the login of an APPROVED grant. mode 'seeder' reads the password from the versioned seeder at the moment of typing — the value is never returned, logged, or stored. mode 'manual' opens the login screen and polls until the user has authenticated in the Browser panel, where real mouse and keyboard work. Success is leaving the login screen (or matching success_selector / success_url_pattern), never a fixed sleep.",
      {
        grant_id: z.string(),
        login_route: z.string().optional(),
        success_selector: z.string().optional(),
        success_url_pattern: z.string().optional(),
        timeout_ms: z
          .number()
          .optional()
          .describe("How long to wait for a manual login (default 120000)"),
        pane_id: z.string().optional(),
      },
      async (args) => {
        try {
          return {
            content: [
              { type: "text", text: JSON.stringify(await bridge.verifyLogin(args), null, 2) },
            ],
          };
        } catch (err) {
          return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
        }
      }
    ),
  ];

  // Advertise native automation immediately. Load the legacy UC schemas on demand.
  const defaultAdvancedGroups = new Set(["automation"]);
  for (const [group, refs] of Object.entries(advancedToolGroups)) {
    if (defaultAdvancedGroups.has(group)) continue;
    refs.forEach((ref) => ref.disable());
  }
  const advancedToolCount = Object.values(advancedToolGroups).reduce(
    (sum, refs) => sum + refs.length,
    0
  );
  console.log(
    `[MCP] ${advancedToolCount - advancedToolGroups.automation.length} advanced tools disabled; native automation is available by default`
  );

  // Browser schemas must be present in the *initial* tools/list response.
  // MCP clients commonly keep that catalog for the entire agent turn, so
  // registering browser_* only after enable_tool_group("browser") made the
  // activation report success while agents still had no browser_open tool to
  // call. Browser itself remains operationally lazy: Chrome/CDP starts only
  // when a browser tool is actually invoked.
  registerBrowserTools(server, bridge);

  // ── Meta-tools: enable_tool_group + tool_groups (always enabled) ────────
  const activatedGroups = new Set(["browser", "automation"]);
  const namesForRefs = refs => Object.entries(server._registeredTools || {})
    .filter(([, ref]) => refs.includes(ref)).map(([name]) => name);
  const groupTools = group => {
    if (group === "browser") return Object.keys(server._registeredTools).filter(name => name.startsWith("browser_") && !name.startsWith("browser_fetch"));
    if (group === "fetch") return Object.keys(server._registeredTools).filter(name => name.startsWith("browser_fetch"));
    return namesForRefs([...(advancedToolGroups[group] || []), ...(registeredToolGroups.get(group) || [])]);
  };
  const discoveryHint = "Use exact names after refreshing tools/list. If the client caches its catalog, call tool_invoke({name, describeOnly:true}), then tool_invoke({name, arguments}). No wildcard load is needed.";

  server.tool(
    "tool_invoke",
    "Describe or invoke ONE exact Codebrain tool, even when the host cached its initial tool catalog. describeOnly returns its schema without executing. Invocation uses the original SDK validation and handler, including normal workspace/access checks. Never use wildcard names.",
    {
      name: z.string().min(1).max(120),
      arguments: z.record(z.string(), z.unknown()).optional(),
      describeOnly: z.boolean().optional(),
    },
    async (args, extra) => {
      const name = args.name.replace(/^(?:codebrain::|mcp__codebrain__)/, "");
      if (name === "tool_invoke" || !Object.hasOwn(server._registeredTools, name)) {
        return { isError: true, content: [{ type: "text", text: "Unknown or recursive tool. Use tool_groups({group, includeTools:true}) for exact names; no wildcards." }] };
      }
      const ref = server._registeredTools[name];
      if (args.describeOnly) {
        const { toJsonSchemaCompat } = require("@modelcontextprotocol/sdk/server/zod-json-schema-compat.js");
        return { content: [{ type: "text", text: JSON.stringify({ name, description: ref.description, enabled: ref.enabled, inputSchema: ref.inputSchema ? toJsonSchemaCompat(ref.inputSchema, { strictUnions: true, pipeStrategy: "input" }) : { type: "object", properties: {} } }) }] };
      }
      // Reuse the SDK request path instead of invoking ref.handler directly:
      // preserve schema/default/output validation and cancellation context.
      ref.enable();
      const handler = server.server._requestHandlers.get("tools/call");
      return handler({ method: "tools/call", params: { name, arguments: args.arguments || {} } }, extra);
    },
  );

  server.tool(
    "enable_tool_group",
    "Activate the smallest additional MCP group needed before using a disabled tool. Default core: pane, memory_search/write, pattern_list, task_list/move, lesson_add. Groups include coordination, files, skills, providers, memory_advanced, session_advanced, workflows, learning, verify, browser, fetch and scraping.",
    {
      group: z.string().min(1).describe("Group name. Use tool_groups() when unsure."),
    },
    async ({ group }) => {
      try {
        // Idempotent: skip if already activated
        if (activatedGroups.has(group)) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: true,
                  group,
                  tools: groupTools(group),
                  next: discoveryHint,
                  message: `${group} tools already active.`,
                }),
              },
            ],
          };
        }

        // Fetch tools are registered lazily. Browser tools are registered at
        // startup so agent clients can discover their schemas before a turn.
        if (group === "browser") {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: true,
                  group,
                  tools_enabled: 60,
                  message: "Browser tools are already available.",
                }),
              },
            ],
          };
        }
        if (group === "fetch") {
          registerFetchTools(server, bridge);
          activatedGroups.add(group);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: true,
                  group,
                  tools_enabled: 5,
                  tools: groupTools(group),
                  next: discoveryHint,
                  message: "Fetch tools activated. You can now use browser_fetch* tools.",
                }),
              },
            ],
          };
        }
        // Advanced and direct registered groups are enabled the same way.
        // A few names (memory_advanced, session_advanced, workflows) have
        // both kinds of references and must enable both sets.
        const refs = [
          ...(advancedToolGroups[group] || []),
          ...(registeredToolGroups.get(group) || []),
        ];
        if (!refs) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: `Unknown group: ${group}. Available: ${[...Object.keys(advancedToolGroups), ...registeredToolGroups.keys()].join(", ")}`,
                }),
              },
            ],
            isError: true,
          };
        }
        if (refs.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: `Unknown group: ${group}. Available: ${[...Object.keys(advancedToolGroups), ...registeredToolGroups.keys()].join(", ")}`,
                }),
              },
            ],
            isError: true,
          };
        }
        refs.forEach((ref) => ref.enable());
        activatedGroups.add(group);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: true,
                group,
                tools_enabled: refs.length,
                tools: groupTools(group),
                next: discoveryHint,
                message: `${group} tools activated (${refs.length} tools now available).`,
              }),
            },
          ],
        };
      } catch (err) {
        return {
          content: [{ type: "text", text: `Error activating group ${group}: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    "tool_groups",
    "List all available MCP tool groups with their status (enabled/disabled) and tool count. Use enable_tool_group to activate disabled groups.",
    { group: z.string().optional(), includeTools: z.boolean().optional() },
    async ({ group, includeTools } = {}) => {
      try {
        const groups = Object.entries(advancedToolGroups).map(([name, refs]) => ({
          name,
          toolCount: refs.length,
          enabled: refs[0] ? refs[0].enabled : false,
        }));
        // Browser, fetch, and MR are lazy (registered on demand, not in advancedToolGroups)
        groups.push({ name: "browser", toolCount: 60, enabled: activatedGroups.has("browser") });
        groups.push({ name: "fetch", toolCount: 5, enabled: activatedGroups.has("fetch") });
        for (const [name, refs] of registeredToolGroups) {
          const existing = groups.find((group) => group.name === name);
          if (existing) {
            existing.toolCount += refs.length;
            existing.enabled = existing.enabled || refs.some((ref) => ref.enabled !== false);
          } else {
            groups.push({
              name,
              toolCount: refs.length,
              enabled: refs.some((ref) => ref.enabled !== false),
            });
          }
        }
        const totalTools = Object.keys(server._registeredTools || {}).length;
        const enabledTools = Object.values(server._registeredTools || {}).filter(
          (t) => t.enabled !== false
        ).length;
        const selected = group ? groups.filter(item => item.name === group) : groups;
        if (group && !selected.length) return { isError: true, content: [{ type: "text", text: `Unknown group: ${group}` }] };
        for (const item of selected) {
          const names = groupTools(item.name);
          item.toolCount = names.length || item.toolCount;
          item.enabledCount = names.filter(name => server._registeredTools[name]?.enabled).length;
          item.enabled = names.length > 0 && item.enabledCount === names.length;
          item.partiallyEnabled = item.enabledCount > 0 && !item.enabled;
          if (includeTools || group) item.tools = names;
        }
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ groups: selected, enabled: enabledTools, total: totalTools, next: discoveryHint }),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Gap-Closing Tools — Auto-Memory Bridge + Security Scanner
  // ═══════════════════════════════════════════════════════════════════════════

  server.tool(
    "memory_import_claude",
    "Import ALL Claude Code native memory files (~/.claude/projects/*/memory/*.md) into Codebrain's SQLite store. Enables cross-project knowledge sharing.",
    {},
    async () => {
      try {
        const result = await bridge.memoryImportClaude();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "memory_bridge_status",
    "Get auto-memory bridge status: how many Claude Code memories exist, how many imported, which projects.",
    {},
    async () => {
      try {
        const result = await bridge.memoryBridgeStatus();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "memory_scan_claude",
    "Scan for available Claude Code memory files without importing. Lists all projects and their memory files.",
    {},
    async () => {
      try {
        const result = await bridge.memoryScanClaude();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "security_scan",
    "Scan workspace for security issues: hardcoded secrets (API keys, passwords, tokens), vulnerabilities (SQL/command injection, eval), and code smells. Returns structured findings with severity levels.",
    {
      path: z.string().optional().describe("Directory to scan (default: current workspace)"),
      type: z
        .enum(["full", "secrets", "vulnerabilities"])
        .optional()
        .describe("Scan type (default: full)"),
      force: z.boolean().optional().describe("Bypass 30-minute cooldown between scans"),
    },
    async (args) => {
      try {
        const result = await bridge.securityScan(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "security_status",
    "Get the last security scan result from memory. Shows findings summary and status.",
    {},
    async () => {
      try {
        const result = await bridge.securityStatus();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Transcript Watcher Tools ──────────────────────────────────────────────

  server.tool(
    "transcript_watcher_start",
    "Start watching CLI transcripts (Claude Code, Codex) for token usage tracking. Tails JSONL files in ~/.claude/projects/ and ~/.codex/sessions/. Idempotent — safe to call multiple times.",
    {
      workspace: z
        .string()
        .optional()
        .describe("Workspace path to watch (default: current workspace)"),
      configDir: z
        .string()
        .optional()
        .describe("CLAUDE_CONFIG_DIR override for multi-account setups"),
    },
    async (args) => {
      try {
        const result = await bridge.transcriptWatcherStart(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "transcript_watcher_stop",
    "Stop all transcript watchers and release file handles.",
    {},
    async () => {
      try {
        const result = await bridge.transcriptWatcherStop();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "transcript_watcher_status",
    "Get transcript watcher diagnostics: which directories are being watched, how many file offsets are tracked, active session-to-pane mappings.",
    {},
    async () => {
      try {
        const result = await bridge.transcriptWatcherStatus();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "transcript_watcher_token_summary",
    "Get token usage summary from CLI transcripts. Filter by session, agent, or time range. Returns per-model breakdowns of input/output/cache tokens.",
    {
      sessionId: z.string().optional().describe("Filter by session ID"),
      agentName: z.string().optional().describe("Filter by agent name (e.g. 'pane:ABC123')"),
      since: z.number().optional().describe("Only include records after this Unix timestamp (ms)"),
    },
    async (args) => {
      try {
        const result = await bridge.transcriptWatcherTokenSummary(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Remote Bridge Tools ────────────────────────────────────────────────────

  server.tool(
    "remote_bridge_start",
    "Start the Remote Bridge WSS server for thin-client (iPhone) control. Generates self-signed TLS cert on first run. Pairing code rotates every 5 min. Default port 8789.",
    {
      port: z
        .number()
        .optional()
        .describe("Port to listen on (default: 8789, or CODEBRAIN_REMOTE_PORT env)"),
    },
    async (args) => {
      try {
        const result = await bridge.remoteBridgeStart(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool("remote_bridge_stop", "Stop the Remote Bridge WSS server.", {}, async () => {
    try {
      const result = await bridge.remoteBridgeStop();
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  });

  server.tool(
    "remote_bridge_status",
    "Get Remote Bridge status: running state, port, connected/authenticated clients, current pairing code expiry, token count.",
    {},
    async () => {
      try {
        const result = await bridge.remoteBridgeStatus();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "remote_bridge_pair_code",
    "Get the current 6-digit pairing code for remote client authentication. Code rotates every 5 minutes.",
    {},
    async () => {
      try {
        const result = await bridge.remoteBridgePairCode();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "remote_bridge_revoke_tokens",
    "Revoke all issued remote bridge tokens. Forces all connected devices to re-pair.",
    {},
    async () => {
      try {
        const result = await bridge.remoteBridgeRevokeTokens();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Remote Spawn Tools ─────────────────────────────────────────────────────

  server.tool(
    "remote_spawn_detect_clis",
    "Detect which agent CLIs (claude, codex, gemini) are available on a remote host via SSH. Validates host alias for safety. Uses BatchMode=yes for fast fail on password-only hosts.",
    {
      host: z
        .string()
        .describe("SSH host alias (from ~/.ssh/config). Only alphanumeric, dots, hyphens allowed."),
    },
    async (args) => {
      try {
        const result = await bridge.remoteSpawnDetectClis(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "remote_spawn_probe",
    "Probe SSH connectivity to a remote host. Returns reachable status and latency.",
    {
      host: z.string().describe("SSH host alias"),
    },
    async (args) => {
      try {
        const result = await bridge.remoteSpawnProbe(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "remote_spawn_parse_ref",
    "Parse an ssh:// workspace reference into host and path components.",
    {
      ref: z.string().describe("SSH URL reference (e.g. ssh://myhost/home/user/project)"),
    },
    async (args) => {
      try {
        const result = await bridge.remoteSpawnParseRef(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "intelligence_consolidate",
    "Run the full intelligence pipeline: RETRIEVE (search memory+patterns), JUDGE (evaluate quality), DISTILL (extract new patterns from trajectories), CONSOLIDATE (promote short-term→long-term, dream, prune stale). One-shot intelligence maintenance pass.",
    {
      query: z.string().optional().describe("Optional search query for the RETRIEVE step"),
      workspace: z.string().optional().describe("Workspace scope"),
    },
    async (args) => {
      try {
        const result = await bridge.intelligenceConsolidate(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Recipe / Harness MCP Tools ────────────────────────────────────────────────
  // Auto-discovery of buildable deliverables based on available agents + skills.
  // Catalog enrichment and recipe proposals.

  server.tool(
    "recipe_enrich_catalog",
    "Classify all installed agents and skills by role (orchestrator/backend/frontend/tester/browser/general) with a short 'when/how to use' blurb. Uses LLM to annotate. Cached for 24h unless force=true.",
    {
      model: z.string().optional().describe("Override LLM model for the enrichment pass"),
      force: z
        .boolean()
        .optional()
        .default(false)
        .describe("Force re-enrichment even if cached (< 24h)"),
    },
    async (args) => {
      try {
        const result = await bridge.recipeEnrichCatalog(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "recipe_propose",
    "Propose 2-4 buildable deliverables (recipes) based on available agents, skills, and LLMs. Each recipe is an executable orchestration plan with ordered steps, favorite model, questions for scope, and delivery definition.",
    {
      model: z.string().optional().describe("Override LLM model for the proposal pass"),
      agents: z
        .array(z.string())
        .optional()
        .describe("Override agent list (default: detected from system)"),
      skills: z
        .array(z.string())
        .optional()
        .describe("Override skill list (default: installed skills)"),
      llms: z.array(z.string()).optional().describe("Override LLM list (default: from providers)"),
    },
    async (args) => {
      try {
        const result = await bridge.recipePropose(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "recipe_get_catalog",
    "Get the cached enriched catalog (agents + skills with roles and blurbs). Returns the last enrichment result without making an LLM call.",
    {},
    async () => {
      try {
        const result = await bridge.recipeGetCatalog();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "recipe_save",
    "Save a recipe (orchestration plan) for later use. The recipe can be recalled and executed by the orchestrator.",
    {
      recipe: z
        .object({
          name: z.string(),
          deliverable: z.string().optional(),
          favoriteModel: z.string().optional(),
          questions: z.array(z.string()).optional(),
          steps: z
            .array(
              z.object({
                role: z.string(),
                skill: z.string(),
                agent: z.string(),
                model: z.string().optional(),
                produces: z.string().optional(),
                parallel: z.boolean().optional(),
              })
            )
            .optional(),
          delivery: z.string().optional(),
        })
        .describe("The recipe object to save"),
    },
    async (args) => {
      try {
        const result = await bridge.recipeSave(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "recipe_list",
    "List all saved recipes (orchestration plans). Returns recipe names, deliverables, and step counts.",
    {},
    async () => {
      try {
        const result = await bridge.recipeList();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "recipe_delete",
    "Delete a saved recipe by name.",
    {
      name: z.string().describe("Recipe name to delete"),
    },
    async (args) => {
      try {
        const result = await bridge.recipeDelete(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "recipe_ingredients",
    "List all available ingredients: agents, skills, and LLMs currently configured in the system. Use this to see what's in the 'pantry' before proposing recipes.",
    {},
    async () => {
      try {
        const result = await bridge.recipeIngredients();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Cron Jobs ─────────────────────────────────────────────────────────────
  // Scheduled autonomous spawns. Jobs use 5-field cron expressions and fire
  // via pane_spawn at the scheduled time. Skip-if-stale: jobs overdue by >5min
  // are silently skipped (handles laptop-closed case).

  server.tool(
    "cron_create",
    "Create a scheduled cron job that spawns a pane at recurring times. Uses standard 5-field cron expressions (minute hour day-of-month month day-of-week, e.g. '*/5 * * * *' for every 5min, '0 9 * * 1-5' for weekdays at 9am). Jobs auto-start their tick loop on creation.",
    {
      name: z
        .string()
        .describe("Human-readable job name (e.g. 'morning-standup', 'hourly-health-check')"),
      schedule: z.string().describe("5-field cron expression (e.g. '0 9 * * 1-5', '*/30 * * * *')"),
      task_prompt: z.string().describe("The prompt/task that will be written to the spawned pane"),
      agent: z.string().optional().describe("Agent binary to use (default: openclaude)"),
      model: z.string().optional().describe("Model to use for the spawned pane"),
      label: z.string().optional().describe("Label for the spawned pane (default: cron-<name>)"),
      workspace: z.string().optional().describe("Workspace path (default: current workspace)"),
    },
    async (args) => {
      try {
        const result = await bridge.cronCreate(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "cron_list",
    "List all cron jobs. Filter by workspace or status (active/paused). Shows schedule, next fire time, last fire time, and error state.",
    {
      workspace: z.string().optional().describe("Filter by workspace path"),
      status: z.string().optional().describe("Filter by status: 'active' or 'paused'"),
    },
    async (args) => {
      try {
        const result = await bridge.cronList(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "cron_delete",
    "Delete a cron job by ID. Stops it from firing permanently.",
    {
      id: z.string().describe("Cron job ID to delete"),
    },
    async (args) => {
      try {
        const result = await bridge.cronDelete(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "cron_update",
    "Update a cron job: pause/resume, change schedule, update task prompt, etc. When schedule changes, next_fire_at is recalculated automatically.",
    {
      id: z.string().describe("Cron job ID to update"),
      name: z.string().optional().describe("New name"),
      schedule: z.string().optional().describe("New 5-field cron expression"),
      status: z.string().optional().describe("New status: 'active' or 'paused'"),
      task_prompt: z.string().optional().describe("New task prompt"),
      agent: z.string().optional().describe("New agent binary"),
      model: z.string().optional().describe("New model"),
      label: z.string().optional().describe("New label"),
    },
    async (args) => {
      try {
        const result = await bridge.cronUpdate(args);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── Centralized SSH access (metadata only; never expose credential values) ──
  const accessResponse = (result) => ({
    content: [{ type: "text", text: JSON.stringify(result) }], isError: result?.ok === false,
  });
  const accessCall = async (method, args) => {
    if (typeof bridge[method] !== "function") return { ok: false, code: "VAULT_UNAVAILABLE", error: "O cofre seguro não está disponível neste servidor." };
    try { return await bridge[method](args); }
    catch { return { ok: false, code: "VAULT_OPERATION_FAILED", error: "Não foi possível concluir a operação segura de acesso." }; }
  };
  server.tool(
    "access_host_list",
    "List SSH machines and credential references authorized for agents, without secrets. With callerPaneId each host says grantedToYou; others ask the user on open. Configure in Acessos.",
    { callerPaneId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional().describe("Your pane ID, so the list shows which machines were granted to you.") },
    async (args) => accessResponse(await accessCall("accessHostList", args)),
  );
  server.tool(
    "access_host_save",
    "Register or update an SSH machine using metadata and an optional credential ID, never secret values. A new machine requires the user's permission in Central → Acessos before agents can connect. Cannot grant permissions.",
    {
      id: z.string().uuid().optional(),
      label: z.string().min(1).max(120),
      hostname: z.string().min(1).max(253),
      username: z.string().min(1).max(64),
      port: z.number().int().min(1).max(65535).optional(),
      credentialId: z.string().uuid().nullable().optional(),
      useSshConfig: z.boolean().optional().describe("Use local SSH identities and ProxyJump. Explicit username and port remain authoritative. Changing a connection route revokes agent permission until the user authorizes it again."),
      ssmTunnel: z.object({ instanceId: z.string(), region: z.string(), profile: z.string(), localPort: z.number().int().min(1).max(65535) }).nullable().optional().describe("Optional AWS SSM tunnel managed by Codebrain; changing it revokes agent access until reauthorized."),
    },
    async (args) => accessResponse(await accessCall("accessHostSave", args)),
  );
  server.tool(
    "access_aws_sso_login",
    "Start AWS SSO login in the user's browser for an explicitly requested AWS profile; the user must complete authentication.",
    { profile: z.string().regex(/^[a-zA-Z0-9_.@+-]{1,128}$/), requestId: z.string().uuid().optional().describe("Check an existing login without opening the browser again.") },
    async (args) => accessResponse(await accessCall("accessAwsSsoLogin", args)),
  );
  server.tool(
    "access_secret_list",
    "List protected variable names only.",
    {},
    async (args) => accessResponse(await accessCall("accessSecretList", args)),
  );
  server.tool(
    "access_secret_create",
    "Prompt in Codebrain to create a protected variable. Name only, no overwrite.",
    { name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/) },
    async (args) => accessResponse(await accessCall("accessSecretCreate", args)),
  );
  server.tool(
    "access_secret_copy_protected",
    "Copy a protected variable to a new vault name with approval.",
    { source: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), destination: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/) },
    async (args) => accessResponse(await accessCall("accessSecretCopyProtected", args)),
  );
  server.tool(
    "access_secret_compare",
    "Compare two vault names with approval. Returns equality only.",
    { left: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), right: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/) },
    async (args) => accessResponse(await accessCall("accessSecretCompare", args)),
  );
  server.tool(
    "access_secret_check_gitlab",
    "Check paired GitLab token and URL names via HTTPS GET /api/v4/user with approval.",
    { name: z.string().max(128).regex(/^GITLAB(?:_[A-Z0-9]+)*_TOKEN$/), urlName: z.string().max(128).regex(/^GITLAB(?:_[A-Z0-9]+)*_URL$/) },
    async (args) => accessResponse(await accessCall("accessSecretCheckGitlab", args)),
  );
  server.tool(
    "access_secret_http_get",
    "Approved public HTTPS GET by vault name. Returns status, time and masked body. Over 128 KiB after filter: JSON outline.",
    {
      name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
      url: z.string().min(1).max(1400).describe("Exact HTTPS URL, no secrets in it."),
      auth: z.enum(["bearer", "x-api-key", "api-key", "private-token"]).optional().describe("Default: bearer."),
      header: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{1,63}$/).optional().describe("Raw value header, e.g. X-Enterprise-Token. Replaces auth."),
      filter: z.object({
        path: z.string().optional(),
        where: z.array(z.object({
          field: z.string(),
          op: z.enum(["eq", "ne", "contains", "gt", "gte", "lt", "lte", "exists"]).optional(),
          value: z.any(),
        })).optional(),
        fields: z.array(z.string()).optional(),
        limit: z.number().optional(),
        offset: z.number().optional(),
      }).optional().describe("Cuts JSON before the limit. Dotted paths; * walks a list or map (data.assets.*); $key is its key."),
    },
    async (args) => accessResponse(await accessCall("accessSecretHttpGet", args)),
  );
  server.tool(
    "access_secret_check_github",
    "Check a vault token name at GitHub’s user endpoint with approval.",
    { name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/) },
    async (args) => accessResponse(await accessCall("accessSecretCheckGithub", args)),
  );
  server.tool(
    "access_secret_copy_local",
    "Approved local copy. Use an absolute path outside the workspace; external destinations always require desktop approval. env sets destination (default name). raw overwrites a non-.env file. Never read back. Stop on APPROVAL_DENIED.",
    {
      name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
      localPath: z.string().min(1).max(1024),
      destination: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/).optional(),
      format: z.enum(["env", "raw"]).optional(),
    },
    async (args) => accessResponse(await accessCall("accessSecretCopyLocal", args)),
  );
  server.tool(
    "access_secret_copy_env",
    "Approved vault copy to plaintext .env via passwordless SSH (AWS SSM too). Keeps owner and mode. Stop on APPROVAL_DENIED.",
    {
      hostId: z.string().uuid(),
      name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
      remotePath: z.string().min(6).max(1024).describe("Absolute remote .env or .env.NAME path; no shell expansion."),
      sudo: z.boolean().optional().describe("Retry PERMISSION_DENIED with sudo -n if passwordless sudo is available."),
    },
    async (args) => accessResponse(await accessCall("accessSecretCopyEnv", args)),
  );
  server.tool(
    "access_gitlab_ci_var",
    "GitLab project CI variable by vault names. get: metadata (+valueMatches with sourceName). create/update(rotate)/delete. Value goes vault to API, never returned. Approval per op, project, environment and key.",
    {
      op: z.enum(["get", "create", "update", "delete"]),
      tokenName: z.string().max(128).regex(/^GITLAB(?:_[A-Z0-9]+)*_TOKEN$/).describe("URL in the paired GITLAB_*_URL."),
      project: z.string().min(1).max(255).describe("group/project path or numeric ID."),
      key: z.string().regex(/^[A-Za-z0-9_]{1,255}$/),
      environment: z.string().regex(/^[A-Za-z0-9_.\/*-]{1,255}$/).optional().describe("Default *."),
      sourceName: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/).optional().describe("Vault value; required for create/update."),
      type: z.enum(["env_var", "file"]).optional(),
      protected: z.boolean().optional(),
      masked: z.boolean().optional().describe("Single-line values only."),
      raw: z.boolean().optional().describe("Default true on create."),
    },
    async (args) => accessResponse(await accessCall("accessGitlabCiVar", args)),
  );
  server.tool(
    "access_secret_read",
    "Read one vault secret in plaintext: name (access_secret_list) or credentialId (access_host_list; ssh-key-path returns the key file path). Only in YOLO mode, which only the user turns on. Never repeat the value.",
    { name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/).optional(), credentialId: z.string().uuid().optional() },
    async (args) => accessResponse(await accessCall("accessSecretRead", args)),
  );
  server.tool(
    "access_ssh_keygen",
    "Generate an ed25519 SSH key into a new vault name. Returns public key and SHA256 fingerprint only.",
    { name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), comment: z.string().regex(/^[A-Za-z0-9@._+-]{0,100}$/).optional() },
    async (args) => accessResponse(await accessCall("accessSshKeygen", args)),
  );
  server.tool(
    "access_ssh_open",
    "Open or reuse authorized SSH terminal. SSM tunnels restart automatically. Reopen frozen sessions. Check pane_read for prompt. User enters passwords.",
    {
      hostId: z.string().uuid(),
      callerPaneId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional().describe("Owner pane ID. Omit outside a pane."),
      newSession: z.boolean().optional().describe("Open another terminal, sharing the SSM tunnel."),
      requestId: z.string().uuid().optional().describe("On auth_required, notify the user immediately. Check the same request after login with this ID. Do not start a second login."),
    },
    async (args) => accessResponse(await accessCall("accessSshOpen", args)),
  );

  server.tool(
    "access_ssh_download",
    "Download any file (.env too) from an agent-enabled vault host (SSM too) into the user's home. No approval. Returns path and size only. Upload: access_ssh_upload (access_write).",
    {
      hostId: z.string().uuid(),
      remotePath: z.string().min(2).max(4096),
      localPath: z.string().min(3).max(4096).describe("Absolute, existing folder."),
      overwrite: z.boolean().optional(),
      sudo: z.boolean().optional().describe("Read with sudo -n."),
    },
    async (args) => accessResponse(await accessCall("accessSshDownload", args)),
  );
  server.tool(
    "access_ssh_upload",
    "Send a local file to an agent-enabled vault host (SSM too). Atomic, SHA-256 checked. Existing files need overwrite. Returns path and size, not content.",
    {
      hostId: z.string().uuid(),
      localPath: z.string().min(3).max(4096).describe("Absolute, in the user's home or temp folder."),
      remotePath: z.string().min(2).max(4096).describe("Absolute file path, existing folder."),
      overwrite: z.boolean().optional(),
      sudo: z.boolean().optional().describe("Write with sudo -n."),
    },
    async (args) => accessResponse(await accessCall("accessSshUpload", args)),
  );
  server.tool(
    "access_ssh_tunnel_open",
    "Forward loopback ports via authorized SSH. Closing the returned pane ends forwarding.",
    {
      hostId: z.string().uuid(),
      callerPaneId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional(),
      direction: z.enum(["local", "remote"]),
      requestId: z.string().uuid().optional().describe("Check the same tunnel request after AWS SSO login."),
      listenPort: z.number().int().min(1).max(65535),
      targetPort: z.number().int().min(1).max(65535),
    },
    async (args) => accessResponse(await accessCall("accessSshTunnelOpen", args)),
  );

  // ── Minimal default surface ───────────────────────────────────────────────
  // The SDK registers every tool so groups can be enabled later, but only the
  // tools below are advertised on a fresh session. This removes schema cost
  // without removing capability: enable_tool_group() re-enables the group.
  const coreToolNames = new Set([
    "pane_spawn",
    "pane_write",
    "pane_read",
    "pane_list",
    "pane_send_message",
    "pane_read_messages",
    "memory_search",
    "memory_write",
    "pattern_list",
    "task_list",
    "task_move",
    "enable_tool_group",
    "tool_groups",
    "tool_invoke",
    // Uma única promoção ao core, e por um motivo que nenhum grupo resolve:
    // a correção do usuário chega SEM AVISO, no meio de uma conversa que
    // talvez não tenha ativado grupo nenhum. Se `lesson_add` exigisse
    // enable_tool_group, o agente pularia o registro exatamente no momento em
    // que ele importa, e a correção morreria com o pane. As demais tools de
    // aprendizado ficam em `learning`; `ledger_record` e `agent_boot_context`
    // ficam em `coordination`, que um agente já ativa ao pegar tarefa real.
    "lesson_add",
  ]);
  const accessWriteToolNames = new Set(["access_gitlab_ci_var", "access_ssh_keygen", "access_secret_read", "access_ssh_upload"]);
  const advancedRefs = new Set(Object.values(advancedToolGroups).flat());
  const groupForTool = (name) => {
    if (name.startsWith("pane_") || name.startsWith("finding_") || name === "team_activity") return "coordination";
    if (name.startsWith("actor_") || name.startsWith("agent_") || name.startsWith("handoff_"))
      return "coordination";
    // `ledger_record` acompanha o trabalho real, que é quando `coordination`
    // já foi ativado — o mesmo grupo de `agent_boot_context`, que cai aqui
    // pelo prefixo `agent_`. Assim um worker escreve o ledger com a ativação
    // que ele já faz, sem um segundo round-trip. As tools de LEITURA do ledger
    // e de gestão de lições vivem em `learning`.
    if (name === "ledger_record") return "coordination";
    if (name.startsWith("ledger_") || name.startsWith("lesson_")) return "learning";
    if (name.startsWith("verify_")) return "verify";
    if (name.startsWith("file_")) return "files";
    if (name.startsWith("skill_") || name.startsWith("catalog_")) return "skills";
    if (name.startsWith("media_")) return "media";
    if (name.startsWith("provider_")) return "providers";
    if (name.startsWith("memory_")) return "memory_advanced";
    if (name.startsWith("pattern_")) return "patterns";
    if (name.startsWith("hooks_")) return "hooks";
    if (
      name.startsWith("session_") ||
      name.startsWith("checkpoint_") ||
      name.startsWith("history_") ||
      name.startsWith("transcript_")
    )
      return "session_advanced";
    if (
      name.startsWith("recipe_") ||
      name.startsWith("plan_") ||
      name.startsWith("compose_") ||
      name.startsWith("max_mode_")
    )
      return "workflows";
    if (name.startsWith("remote_") || name.startsWith("cron_")) return "remote";
    if (name.startsWith("system_") || name.startsWith("security_")) return "system";
    if (name === "shell_run") return "system";
    if (name === "tool_groups") return "system";
    if (
      name.startsWith("todo_") ||
      name.startsWith("trajectory_") ||
      name.startsWith("intelligence_")
    )
      return "advanced";
    return "advanced";
  };

  for (const [name, ref] of Object.entries(server._registeredTools || {})) {
    // The bundled SSH skill must work on a fresh session, without a hidden
    // activation dependency. These three small schemas never accept secrets.
    if (accessWriteToolNames.has(name)) {
      ref.disable();
      const refs = registeredToolGroups.get("access_write") || [];
      refs.push(ref);
      registeredToolGroups.set("access_write", refs);
      continue;
    }
    if (name.startsWith("access_")) {
      ref.enable();
      const refs = registeredToolGroups.get("access") || [];
      refs.push(ref);
      registeredToolGroups.set("access", refs);
      continue;
    }
    // Browser tools are discoverable from the first MCP tools/list response.
    // See the registration note above: disabling them here would leave an
    // agent with an "active" group but no callable browser_* schema.
    if (coreToolNames.has(name) || name.startsWith("browser_") || name === "configuration_catalog" || name.startsWith("saved_agent") || name.startsWith("team_") || name.startsWith("folder_") || name.startsWith("agent_request_")) {
      ref.enable();
      continue;
    }
    // Advanced groups already own their references and stay disabled until
    // their existing group is requested (mission, swarm, consensus, etc.).
    if (advancedRefs.has(ref)) continue;
    const group = groupForTool(name);
    ref.disable();
    const refs = registeredToolGroups.get(group) || [];
    refs.push(ref);
    registeredToolGroups.set(group, refs);
  }

  // Delegation needs mission/task tools as one atomic opt-in group.
  if (advancedToolGroups.mission) {
    registeredToolGroups.set("coordination", [
      ...(registeredToolGroups.get("coordination") || []),
      ...advancedToolGroups.mission,
    ]);
  }
  console.log(
    `[MCP] Core tools enabled: ${coreToolNames.size}; optional groups: ${[...registeredToolGroups.keys()].join(", ")}`
  );

  return server;
}

// ── Browser MCP Tools ────────────────────────────────────────────────────────
// 28 tools for browser automation. Registered on a separate function so the
// main server can import them alongside the existing pane tools.

function registerBrowserTools(server, bridge) {
  // ── MANDATORY GUIDE (must be called before any browser tool) ───────────
  server.tool(
    "browser_guide",
    "MANDATORY: Read this BEFORE using any browser tool. Returns best-practices, navigation rules, and anti-patterns. You MUST call this tool first — other browser tools will not work correctly without this knowledge.",
    {},
    async () => {
      const guide = `# Browser Automation Guide — MANDATORY READING

You MUST read and follow these rules before using any browser tool.

## Rule 1: NEVER guess URLs or routes

WRONG: browser_navigate("http://localhost:3000/login")
WRONG: browser_navigate("http://localhost:3000/dashboard")
WRONG: browser_navigate("http://localhost:3000/api/users")

Why: You don't know if /login, /dashboard, or any route exists. The app might use hash routing (#/login), dynamic segments, or different paths entirely. Guessing URLs leads to 404s, wasted time, and incorrect test results.

RIGHT approach:
1. browser_navigate("http://localhost:3000") — go to the root/home page
2. browser_get_accessibility_tree() or browser_get_html() — read the page
3. Find actual links (<a href="...">, buttons, navigation menus) in the DOM
4. browser_click() on the real link or browser_navigate() with the EXACT href found

## Rule 2: Read the page BEFORE interacting

ALWAYS call browser_get_accessibility_tree() or browser_get_html() BEFORE clicking, filling, or navigating. You need to understand:
- What elements exist on the page
- What their actual selectors are (don't guess CSS selectors)
- What state the page is in (loading? error? content?)

RIGHT approach:
1. browser_get_accessibility_tree() — understand the page structure
2. browser_find_by_text("Login", "link") — find the element
3. browser_click("a[href='/auth/login']") — use the REAL selector from the DOM

## Rule 3: Do NOT open multiple browser panes

WRONG: browser_open() for every page you want to visit
WRONG: Opening 3-4 browser panes simultaneously

Each browser pane consumes memory, WebGL contexts, and system resources. Opening multiple panes causes:
- Performance degradation
- Memory exhaustion
- Confusion about which pane has the current state

RIGHT approach:
- Use ONE browser pane
- browser_navigate() to move between pages
- browser_back() / browser_forward() for history navigation
- Only open a new pane if you TRULY need to see two pages side-by-side

## Rule 4: Use semantic selectors, not guessed ones

WRONG: browser_click(".btn-primary") — guessed class name
WRONG: browser_click("#submit") — guessed ID
WRONG: browser_click("button:nth-child(3)") — fragile positional selector

RIGHT approach:
1. browser_get_accessibility_tree() — see roles, labels, and accessible names
2. browser_find_by_text("Submit", "button") — find by visible text
3. browser_click_text("Submit") — click by text in one call
4. Or use the EXACT selector you confirmed from the DOM

## Rule 5: Wait for page state before asserting

WRONG: browser_get_text() immediately after browser_click() — page may not have updated
WRONG: Checking for content before navigation completes

RIGHT approach:
1. browser_wait_for_load() — after navigation
2. browser_wait_for("selector") — after actions that add elements
3. browser_wait_for_text("expected text") — before assertions
4. Then read/verify the page

## Rule 6: Reuse only the browser assigned to your flow

- If you need to test a different app or a completely different flow, navigate the existing pane
- Never open a new pane just because you're starting a new test case
- Reuse your assigned pane: navigate to home, then follow the new flow
- Do not take over another agent's tab/profile or copy its authenticated session without authorization

## Rule 7: Screenshots are artifacts, not giant text payloads

browser_screenshot() returns a saved image path and a compact page description by default. It does not put base64 into the JSON text.

For visual review, inspect that artifact with an image-capable tool or request inline:true for an MCP image block ONLY when this harness/model supports images. Never read PNG binary through a text reader.

If vision is unavailable, DOM/text/geometry checks remain useful, but explicitly report that appearance was NOT visually verified. A page summary does not prove contrast, clipping, overlap or visual quality.

## Quick Reference — Correct Flow

1. browser_guide() — read this (you're here!)
2. browser_navigate("http://localhost:3000") — go to root
3. browser_wait_for_load() — wait for page
4. browser_get_accessibility_tree() — understand the page
5. Find the real link/button in the DOM
6. browser_click("real-selector-from-dom") — interact
7. browser_wait_for_load() or browser_wait_for("selector") — wait
8. browser_get_text() or browser_screenshot() — verify

NEVER guess. ALWAYS read first. Use ONE pane.`;
      return { content: [{ type: "text", text: guide }] };
    }
  );

  // ── Navigation ──────────────────────────────────────────────────────────
  server.tool(
    "browser_navigate",
    "Navigate the browser pane to a URL. Returns final URL and title after load.",
    {
      url: z.string().describe("URL to navigate to"),
      pane_id: z.string().optional().describe("Browser pane ID (auto-detected if omitted)"),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserNavigate(args.url, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_open",
    "Open a NEW browser pane and navigate to a URL. Returns the new paneId.",
    { url: z.string().describe("URL to open") },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserOpen(args.url)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_get_pane_id",
    "Get the current active browser pane ID. Use this to recover from pane ID loss.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.getBrowserPaneId()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_record_pane",
    "Record/update the active browser pane ID. Call this after opening a browser to maintain persistence.",
    { pane_id: z.string().describe("The browser pane ID to record as active") },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.recordBrowserPane(args.pane_id)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_list_panes",
    "List all active browser panes and show which one is currently active.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.listBrowserPanes()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_clear_pane_cache",
    "Clear the browser pane cache. Use if you need to reset the active pane state.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.clearBrowserPaneCache()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_back",
    "Go back in browser history.",
    { pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserBack(args.pane_id)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_forward",
    "Go forward in browser history.",
    { pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserForward(args.pane_id)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_reload",
    "Reload the current page. Pass hard=true to bypass cache.",
    {
      hard: z.boolean().optional().describe("Hard reload (ignore cache)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserReload(args.hard, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── DOM Reading ─────────────────────────────────────────────────────────
  server.tool(
    "browser_get_html",
    "Get HTML content for scraping. Without a selector, returns only meaningful body content (strips <script>, <style>, <meta>, <link>, comments, icon SVGs). With a selector, returns that element's clean HTML. Response is auto-truncated at 50k chars.",
    {
      selector: z.string().optional().describe("CSS selector (omit for clean body HTML)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        const result = await bridge.browserGetHtml(args.selector, args.pane_id);
        // Truncate the HTML field to protect the LLM context window
        if (result && typeof result === "object" && typeof result.html === "string") {
          result.html = truncateText(result.html);
        }
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_get_text",
    "Get visible text content (no HTML tags) of the page or element.",
    {
      selector: z.string().optional().describe("CSS selector (omit for body)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserGetText(args.selector, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_get_accessibility_tree",
    "Get the accessibility tree (roles, labels, bounds) of the page. Best for AI understanding of page structure.",
    {
      max_depth: z.number().optional().describe("Max tree depth (default 10)"),
      max_nodes: z.number().optional().describe("Max nodes to return (default 300)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserGetA11yTree(args.max_depth, args.max_nodes, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_find_by_text",
    "Find elements by their visible text content. Optionally filter by role (button, link, input, heading, etc).",
    {
      text: z.string().describe("Text to search for"),
      role: z.string().optional().describe("ARIA role filter"),
      exact: z.boolean().optional().describe("Exact match"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserFindByText(args.text, args.role, args.exact, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_get_element_info",
    "Get comprehensive info about an element: bounds, attributes, role, value, visibility, disabled state.",
    { selector: z.string().describe("CSS selector"), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserGetElement(args.selector, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_get_url",
    "Get the current URL and page title.",
    { pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserGetUrl(args.pane_id)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── DOM Interaction ─────────────────────────────────────────────────────
  server.tool(
    "browser_click",
    "Click an element matching the CSS selector. Dispatches full mouse event sequence.",
    { selector: z.string().describe("CSS selector"), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserClick(args.selector, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fill",
    "Fill an input or textarea with a value. Dispatches focus, input, and change events.",
    {
      selector: z.string().describe("CSS selector"),
      value: z.string().describe("Value to fill"),
      clear_first: z.boolean().optional().describe("Clear field before filling"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserFill(args.selector, args.value, args.clear_first, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_select",
    "Select an option in a <select> element by value or visible text.",
    {
      selector: z.string().describe("CSS selector for <select>"),
      value_or_text: z.string().describe("Option value or visible text"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserSelect(args.selector, args.value_or_text, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_check",
    "Check or uncheck a checkbox/radio. Omit checked to toggle.",
    {
      selector: z.string().describe("CSS selector"),
      checked: z.boolean().optional().describe("true=check, false=uncheck, omit=toggle"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserCheck(args.selector, args.checked, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_clear",
    "Clear an input field (select all + delete).",
    { selector: z.string().describe("CSS selector"), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserClear(args.selector, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_focus",
    "Focus an element without clicking it.",
    { selector: z.string().describe("CSS selector"), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserFocus(args.selector, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_hover",
    "Hover over an element (triggers :hover CSS, tooltips, dropdowns).",
    { selector: z.string().describe("CSS selector"), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserHover(args.selector, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Coordinate-based Interaction ────────────────────────────────────────
  server.tool(
    "browser_click_at",
    "Click at exact screen coordinates. Useful when selector is unreliable.",
    {
      x: z.number().describe("X coordinate"),
      y: z.number().describe("Y coordinate"),
      button: z
        .enum(["left", "right", "middle"])
        .optional()
        .describe("Mouse button (default left)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserClickAt(args.x, args.y, args.button, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_hover_at",
    "Hover at exact screen coordinates.",
    { x: z.number(), y: z.number(), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserHoverAt(args.x, args.y, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_drag",
    "Drag from (x1,y1) to (x2,y2). Steps controls interpolation smoothness.",
    {
      x1: z.number(),
      y1: z.number(),
      x2: z.number(),
      y2: z.number(),
      steps: z.number().optional().describe("Interpolation steps (default 10)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserDrag(
                  args.x1,
                  args.y1,
                  args.x2,
                  args.y2,
                  args.steps,
                  args.pane_id
                )
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_scroll",
    "Scroll the page or a specific element.",
    {
      selector: z.string().optional().describe("CSS selector (omit for page)"),
      direction: z.enum(["up", "down", "left", "right"]).describe("Scroll direction"),
      amount: z.number().describe("Pixels to scroll"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserScroll(args.selector, args.direction, args.amount, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Keyboard ────────────────────────────────────────────────────────────
  server.tool(
    "browser_type",
    "Type text character by character into the focused element.",
    {
      text: z.string().describe("Text to type"),
      delay_ms: z.number().optional().describe("Delay between keystrokes in ms (0=instant)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserType(args.text, args.delay_ms, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_key",
    "Press a single key: Enter, Escape, Tab, Backspace, ArrowUp, ArrowDown, Delete, F5, etc.",
    { key: z.string().describe("Key name"), pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserKey(args.key, args.pane_id)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_shortcut",
    "Keyboard shortcut: Ctrl+A, Ctrl+Z, Ctrl+Shift+I, Meta+R, Alt+F4, etc.",
    {
      keys: z.string().describe("Shortcut combo, e.g. 'Ctrl+Shift+I'"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserShortcut(args.keys, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Wait / Assertions ───────────────────────────────────────────────────
  server.tool(
    "browser_wait_for",
    "Wait for an element to appear and be visible in the DOM.",
    {
      selector: z.string().describe("CSS selector"),
      timeout_ms: z.number().optional().describe("Timeout in ms (default 5000)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserWaitFor(args.selector, args.timeout_ms, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_wait_for_text",
    "Wait for text to appear on the page or within a specific element.",
    {
      text: z.string().describe("Text to wait for"),
      selector: z.string().optional().describe("Scope selector (omit for whole page)"),
      timeout_ms: z.number().optional(),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserWaitForText(
                  args.text,
                  args.selector,
                  args.timeout_ms,
                  args.pane_id
                )
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_wait_for_url",
    "Wait for the URL to match a pattern (string substring or regex).",
    {
      pattern: z.string().describe("URL pattern (string or regex)"),
      timeout_ms: z.number().optional(),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserWaitForUrl(args.pattern, args.timeout_ms, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_wait_for_load",
    "Wait for the page to finish loading (network idle).",
    {
      timeout_ms: z.number().optional().describe("Timeout in ms (default 10000)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserWaitForLoad(args.timeout_ms, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Screenshots ─────────────────────────────────────────────────────────
  server.tool(
    "browser_screenshot",
    "Capture viewport or full-page screenshot. Default returns a compact saved artifact path and page summary, not base64 JSON. Use inline:true for an MCP image block when the harness supports vision. Inspect the image for visual validation: DOM text alone does not prove layout or appearance.",
    {
      full_page: z
        .boolean()
        .optional()
        .describe("Capture the entire scrollable page (not just viewport)"),
      pane_id: z.string().optional(),
      inline: z.boolean().optional().describe("Opt-in image content, not inline base64 JSON. Default false."),
      format: z.enum(["png", "jpeg", "webp"]).optional(),
    },
    async (args) => {
      try {
        const screenshot = await bridge.browserScreenshot(args.full_page, args.pane_id, { inline: args.inline, format: args.format });
        const summary = await bridge.browserPageSummary(args.pane_id);
        return screenshotResponse(screenshot, { page: summary });
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_screenshot_element",
    "Capture an element to a saved artifact. Default is compact metadata plus element text; inline:true returns an MCP image block for vision-capable harnesses.",
    { selector: z.string().describe("CSS selector"), pane_id: z.string().optional(), inline: z.boolean().optional(), format: z.enum(["png", "jpeg", "webp"]).optional() },
    async (args) => {
      try {
        const screenshot = await bridge.browserScreenshotElement(args.selector, args.pane_id, { inline: args.inline, format: args.format });
        const elInfo = await bridge.browserGetElement(args.selector, args.pane_id);
        return screenshotResponse(screenshot, { element: elInfo });
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_annotate",
    "Draw boxes, arrows, or text labels on an existing screenshot. Saves _annotated.png.",
    {
      path: z.string().describe("Path to screenshot file"),
      annotations: z
        .array(
          z.object({
            type: z.enum(["box", "arrow", "text"]),
            x: z.number(),
            y: z.number(),
            w: z.number().optional(),
            h: z.number().optional(),
            label: z.string().optional(),
            color: z.string().optional(),
          })
        )
        .describe("Annotations to draw"),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserAnnotate(args.path, args.annotations)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Console & Network Logs ──────────────────────────────────────────────
  server.tool(
    "browser_console_log",
    "Read ALL browser console entries: console.log/warn/error/info/debug, uncaught JS errors (window.onerror), and unhandled promise rejections. Each entry has timestamp, level, message, and source location. Use level='error' to find all bugs. Filter by level, time, and limit.",
    {
      level: z.string().optional().describe("Console level filter"),
      since_ms: z.number().optional().describe("Only entries from last N ms"),
      limit: z.number().optional().describe("Max entries to return"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserConsoleLog(args.level, args.since_ms, args.limit, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool("browser_clear_console", "Clear the stored browser console log.", {}, async () => {
    try {
      return {
        content: [{ type: "text", text: JSON.stringify(await bridge.browserClearConsole()) }],
      };
    } catch (err) {
      return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
    }
  });

  server.tool(
    "browser_network_log",
    "Read captured network activity: fetch, XHR/AJAX, WebSocket (sent AND received messages with full data), resource loads. Filter by URL, method, status ('5xx','4xx'). Default limit: 50. WebSocket entries have type='ws_send' (outgoing) or type='ws_message' (incoming) with a 'data' field containing the message content.",
    {
      url_filter: z.string().optional().describe("URL substring filter"),
      method: z.string().optional().describe("HTTP method (GET, POST, etc)"),
      status: z.string().optional().describe("Status code or range (e.g. '200', '5xx')"),
      since_ms: z.number().optional(),
      limit: z.number().optional().describe("Max entries (default 50)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserNetworkLog(
                  args.url_filter,
                  args.method,
                  args.status,
                  args.since_ms,
                  args.limit || 50,
                  args.pane_id
                )
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_network_wait",
    "Wait for a specific network request or WebSocket message to happen. Matches against URL and WebSocket data content. Useful to confirm an API call or WS message was made after a UI action.",
    {
      pattern: z.string().describe("URL substring to match"),
      method: z.string().optional().describe("HTTP method filter"),
      timeout_ms: z.number().optional().describe("Timeout in ms (default 10000)"),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserNetworkWait(args.pattern, args.method, args.timeout_ms)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool("browser_clear_network", "Clear the stored network request log.", {}, async () => {
    try {
      return {
        content: [{ type: "text", text: JSON.stringify(await bridge.browserClearNetwork()) }],
      };
    } catch (err) {
      return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
    }
  });

  // ── Request Log (SQLite-backed auto-intercept) ──────────────────────────
  server.tool(
    "browser_requests_log",
    "Query ALL captured HTTP requests from SQLite (auto-intercepted, always-on). Returns full request+response details: URL, method, status, headers, body, timing, site URL. Filter by url_filter, method, status, since_ms, site_url. Default limit: 100.",
    {
      url_filter: z.string().optional().describe("URL substring filter"),
      method: z.string().optional().describe("HTTP method filter (GET, POST, etc)"),
      status: z.number().optional().describe("HTTP status code filter"),
      site_url: z.string().optional().describe("Site URL filter"),
      since_ms: z.number().optional().describe("Only requests after this timestamp (ms)"),
      limit: z.number().optional().describe("Max results (default 100)"),
      offset: z.number().optional().describe("Pagination offset"),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserRequestsLog(args)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_requests_search",
    "Search captured requests by text content (URL, request body, response body). Full-text search across all stored data.",
    {
      query: z.string().describe("Search text"),
      url: z.string().optional().describe("URL filter"),
      limit: z.number().optional().describe("Max results (default 50)"),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserRequestsSearch(args)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_requests_stats",
    "Get statistics about all captured requests: total count, by method, by status, top sites, recent requests.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserRequestsStats()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_requests_export",
    "Export captured requests as JSON or CSV. Use for bulk analysis or sharing.",
    {
      format: z.enum(["json", "csv"]).optional().describe("Export format (default: json)"),
      limit: z.number().optional().describe("Max requests to export (default 10000)"),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserRequestsExport(args)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_requests_clear",
    "Clear all captured requests from the SQLite log.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserRequestsClear()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── JavaScript Eval ─────────────────────────────────────────────────────
  server.tool(
    "browser_eval",
    "Execute arbitrary JavaScript in the page context and return the result. Use for advanced interactions not covered by other tools.",
    {
      javascript: z.string().describe("JavaScript code to execute"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserEval(args.javascript, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── Composite / Batch Tools ────────────────────────────────────────────
  server.tool(
    "browser_click_text",
    "Find an element by its visible text and click it in a single fast call. Use instead of find_by_text + click.",
    {
      text: z.string().describe("Text to find and click"),
      role: z.string().optional().describe("ARIA role filter (button, link, etc)"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserClickText(args.text, args.role, args.pane_id)
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fill_form",
    "Fill multiple form fields in a single fast call. Use instead of multiple fill() calls.",
    {
      fields: z
        .array(z.object({ selector: z.string(), value: z.string() }))
        .describe("Array of {selector, value} pairs"),
      pane_id: z.string().optional(),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserFillForm(args.fields, args.pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_page_summary",
    "Get URL, title, visible text, links, inputs, and buttons in a single fast call. Use instead of get_url + get_text + find_by_text.",
    { pane_id: z.string().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserPageSummary(args.pane_id)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ══════════════════════════════════════════════════════════════════════
  // NEW CDP-ONLY TOOLS — Native Chrome browser control
  // These require Chrome with --remote-debugging-port=9222
  // ══════════════════════════════════════════════════════════════════════

  // ── browser_mode — Detect current browser mode (CDP vs webview) ────
  server.tool(
    "browser_mode",
    "Detect if using native Chrome (CDP) or embedded webview. Returns current browser mode, port, and connection status.",
    {},
    async () => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.browserMode()) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_computer — Mouse/keyboard/screen via CDP ──────────────
  server.tool(
    "browser_computer",
    "Perform mouse, keyboard, and screen actions on the native browser via CDP. Actions: left_click, right_click, double_click, triple_click, left_click_drag, type, key, screenshot, wait, scroll, scroll_to, hover, zoom. Requires Chrome with --remote-debugging-port.",
    {
      action: z
        .enum([
          "left_click",
          "right_click",
          "double_click",
          "triple_click",
          "left_click_drag",
          "type",
          "key",
          "screenshot",
          "wait",
          "scroll",
          "scroll_to",
          "hover",
          "zoom",
        ])
        .describe("Action to perform"),
      coordinate: z.array(z.number()).optional().describe("[x, y] screen coordinates"),
      text: z.string().optional().describe("Text to type or key to press"),
      start_coordinate: z.array(z.number()).optional().describe("Start position for drag"),
      scroll_direction: z.enum(["up", "down", "left", "right"]).optional(),
      scroll_amount: z.number().optional(),
      wait_ms: z.number().optional().describe("Milliseconds to wait"),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserComputer(args)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_find — Natural language element search via CDP ────────
  server.tool(
    "browser_find",
    "Find elements on the page by natural language query. Returns matching elements with coordinates and center points. Requires Chrome CDP.",
    {
      query: z
        .string()
        .describe(
          "Natural language query to find elements (e.g. 'Submit button', 'email input', 'navigation menu')"
        ),
      role: z.string().optional().describe("ARIA role filter (button, link, input, heading, etc.)"),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserFindNaturalLanguage(args.query, args.role)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_tabs_list — List all open Chrome tabs ─────────────────
  server.tool(
    "browser_tabs_list",
    "List all open browser tabs in the native Chrome instance. Returns tab ID, title, URL, and active status. Requires Chrome CDP.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserTabsList()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_tabs_create — Open new tab in Chrome ──────────────────
  server.tool(
    "browser_tabs_create",
    "Create a new browser tab in the native Chrome instance. Returns the new tab ID. Requires Chrome CDP.",
    { url: z.string().optional().describe("URL to open in the new tab (default: about:blank)") },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserTabsCreate(args.url)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_tabs_close — Close a Chrome tab ───────────────────────
  server.tool(
    "browser_tabs_close",
    "Close a browser tab in the native Chrome instance by tab ID. Requires Chrome CDP.",
    { tab_id: z.string().describe("Tab ID to close (from browser_tabs_list)") },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserTabsClose(args.tab_id)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_batch — Execute multiple browser actions in one call ──
  server.tool(
    "browser_batch",
    "Execute multiple browser tool calls sequentially in one round trip. Reduces latency for multi-step operations. Requires Chrome CDP.",
    {
      actions: z
        .array(
          z.object({
            tool: z
              .string()
              .describe(
                "Tool name (e.g. 'navigate', 'click', 'fill', 'screenshot', 'computer', 'find')"
              ),
            input: z.object({}).passthrough().optional().describe("Tool arguments"),
          })
        )
        .describe("Array of tool actions to execute sequentially"),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserBatch(args.actions)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_upload_file — Upload files to file input ───────────────
  server.tool(
    "browser_upload_file",
    "Upload files to a file input element using base64-encoded content. Works with <input type='file'> elements. Requires Chrome CDP.",
    {
      selector: z.string().describe("CSS selector for the file input element"),
      files: z
        .array(
          z.object({
            name: z.string().describe("File name (e.g. 'document.pdf')"),
            content: z.string().describe("Base64-encoded file content"),
            mimeType: z
              .string()
              .optional()
              .describe("MIME type (e.g. 'application/pdf', 'image/png')"),
          })
        )
        .describe("Array of files to upload"),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserUploadFile(args)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_upload_image — Upload image to element ─────────────────
  server.tool(
    "browser_upload_image",
    "Upload an image to an element (file input or drop zone). Creates a File object from base64 data and dispatches appropriate events. Useful for chat interfaces with image upload. Requires Chrome CDP.",
    {
      selector: z.string().describe("Target element selector (file input or drop zone)"),
      image_data: z.string().describe("Base64-encoded image data"),
      mime_type: z.string().optional().describe("MIME type (default: 'image/png')"),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserUploadImage(args)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_resize_window — Resize browser window ──────────────────
  server.tool(
    "browser_resize_window",
    "Resize the browser window to specific dimensions. Requires Chrome CDP.",
    {
      width: z.number().describe("New width in pixels"),
      height: z.number().describe("New height in pixels"),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserResizeWindow(args)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_gif_creator — GIF recording ────────────────────────────
  server.tool(
    "browser_gif_creator",
    "Manage GIF recording of browser actions. Actions: start_recording, stop_recording, export, clear. NOTE: Full GIF recording requires the Claude Chrome extension's offscreen document — this is a stub that returns status info.",
    {
      action: z
        .enum(["start_recording", "stop_recording", "export", "clear"])
        .describe("GIF action to perform"),
      frame_delay_ms: z.number().optional().describe("Delay between frames in ms (default: 200)"),
    },
    async (args) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserGifCreator(args)) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_shortcuts_list — List shortcuts ────────────────────────
  server.tool(
    "browser_shortcuts_list",
    "List available browser shortcuts/bookmarks. NOTE: Full shortcuts require the Claude Chrome extension — this returns available navigation shortcuts.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserShortcutsList()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_shortcuts_execute — Execute shortcut ───────────────────
  server.tool(
    "browser_shortcuts_execute",
    "Execute a saved shortcut/bookmark. NOTE: Full shortcuts require the Claude Chrome extension — use browser_navigate as alternative.",
    {
      shortcut_id: z.string().describe("Shortcut ID to execute"),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserShortcutsExecute(args)) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ─── Fetch Interception Tools (CDP Fetch domain) ─────────────────────
  // Intercept, modify, block, or mock HTTP requests in real-time.

  server.tool(
    "browser_intercept_requests",
    "Enable request interception via CDP Fetch domain. Pauses matching requests so they can be modified, blocked, or mocked. Requires Chrome CDP.",
    {
      url_patterns: z
        .array(z.string())
        .optional()
        .describe("URL patterns to intercept (wildcards). Default: ['*'] (all)"),
      resource_types: z
        .array(z.string())
        .optional()
        .describe(
          "Resource types: Document, Stylesheet, Image, Media, Font, Script, XHR, Fetch, WebSocket, etc."
        ),
      handle_auth: z.boolean().optional().describe("Handle auth challenges (default: false)"),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserInterceptRequests(
                  args.url_patterns,
                  args.resource_types,
                  args.handle_auth
                )
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_continue_request",
    "Continue an intercepted (paused) request. Optionally modify URL, method, headers, or POST body. Requires Chrome CDP.",
    {
      request_id: z.string().describe("Paused request ID"),
      url: z.string().optional().describe("Override URL"),
      method: z.string().optional().describe("Override HTTP method"),
      headers: z.record(z.string()).optional().describe("Override headers"),
      post_data: z.string().optional().describe("Override POST body"),
    },
    async (args) => {
      try {
        const overrides = {};
        if (args.url) overrides.url = args.url;
        if (args.method) overrides.method = args.method;
        if (args.headers) overrides.headers = args.headers;
        if (args.post_data !== undefined) overrides.postData = args.post_data;
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserContinueRequest(
                  args.request_id,
                  Object.keys(overrides).length ? overrides : undefined
                )
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fulfill_request",
    "Fulfill an intercepted request with a custom mock response. Requires Chrome CDP.",
    {
      request_id: z.string().describe("Paused request ID"),
      status_code: z.number().optional().describe("HTTP status (default: 200)"),
      headers: z.record(z.string()).optional().describe("Response headers"),
      body: z.string().optional().describe("Response body text"),
      body_base64: z.string().optional().describe("Response body as base64"),
    },
    async (args) => {
      try {
        const response = {
          statusCode: args.status_code,
          headers: args.headers,
          body: args.body_base64 || args.body,
          isBase64: !!args.body_base64,
        };
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserFulfillRequest(args.request_id, response)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fail_request",
    "Block/fail an intercepted request. Use to block ads, trackers, or specific API calls. Requires Chrome CDP.",
    {
      request_id: z.string().describe("Paused request ID"),
      reason: z
        .enum([
          "Failed",
          "Aborted",
          "TimedOut",
          "AccessDenied",
          "ConnectionClosed",
          "ConnectionReset",
          "ConnectionRefused",
          "ConnectionAborted",
          "ConnectionFailed",
          "NameNotResolved",
          "InternetDisconnected",
          "AddressUnreachable",
          "BlockedByClient",
          "BlockedByResponse",
        ])
        .optional()
        .describe("Error reason"),
    },
    async (args) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserFailRequest(args.request_id, args.reason)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_continue_response",
    "Continue an intercepted response (modify headers/body after server responds). Requires Chrome CDP.",
    {
      request_id: z.string().describe("Paused request ID"),
      headers: z.record(z.string()).optional().describe("Modified response headers"),
      body_base64: z.string().optional().describe("Modified response body as base64"),
    },
    async (args) => {
      try {
        const overrides = {};
        if (args.headers) overrides.headers = args.headers;
        if (args.body_base64) overrides.body = args.body_base64;
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await bridge.browserContinueResponse(
                  args.request_id,
                  Object.keys(overrides).length ? overrides : undefined
                )
              ),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_stop_intercepting",
    "Disable request interception. Let all requests flow normally. Requires Chrome CDP.",
    {},
    async () => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await bridge.browserStopIntercepting()) }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_get_paused_requests",
    "Get all paused (intercepted) requests. Returns request ID, URL, method, headers, body for each. Requires Chrome CDP.",
    {},
    async () => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserGetPausedRequests()) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `error: ${String(err)}` }], isError: true };
      }
    }
  );

  // ── browser_launch — Auto-launch native Chrome ────────────────────────
  server.tool(
    "browser_launch",
    "Launch a native Chrome/Chromium browser with remote debugging enabled, or connect to an already-running instance. Auto-detects Chrome/Brave/Chromium on Windows and Linux/macOS. Returns { ok, launched, port, pid }. After this, all browser_* tools use the native browser (much more capable than the embedded webview).",
    {
      url: z.string().optional().describe("URL to open after launch (default: about:blank)"),
      port: z.number().optional().describe("Debug port to use (default: 9222)"),
    },
    async ({ url, port }) => {
      try {
        const result = await bridge.browserLaunch({ url, port });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── browser_form_input — Form filling by element ref ──────────────────
  server.tool(
    "browser_form_input",
    "Set a value in a form element using an element reference from browser_get_accessibility_tree. Handles all input types: text, select (by value or text), checkbox (boolean), radio, date, range, number, textarea. More reliable than browser_fill for complex inputs. Requires Chrome CDP.",
    {
      ref: z
        .string()
        .describe("Element reference ID from browser_get_accessibility_tree (e.g. 'ref_5')"),
      value: z
        .union([z.string(), z.boolean(), z.number()])
        .describe(
          "Value to set. For checkbox/radio use boolean. For select use option text or value. For others use string."
        ),
    },
    async ({ ref, value }) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.browserFormInput({ ref, value })) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ── browser_get_article_text — Smart article extraction ───────────────
  server.tool(
    "browser_get_article_text",
    "Extract the main article/content text from the current page intelligently. Tries article/main/[role=main] selectors, then common content class names, then falls back to body. Returns clean plain text without HTML. Much better than browser_get_text() for news articles, blog posts, and content-heavy pages. Works in both webview and CDP modes.",
    {
      max_chars: z.number().optional().describe("Maximum characters to return (default: 50000)"),
      pane_id: z.string().optional().describe("Browser pane ID (webview mode only)"),
    },
    async ({ max_chars, pane_id }) => {
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(await bridge.browserGetArticleText(max_chars, pane_id)),
            },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// FETCH / SCRAPING TOOLS — HTTP requests with TLS fingerprinting
// ═══════════════════════════════════════════════════════════════════════════════

function registerScrapingTools(server, bridge) {
function registerNativeAutomationTools(server, bridge) {
  const nativeResult = async (method, args) => {
    try {
      const result = await bridge[method](args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: !result.ok };
    } catch (error) {
      return { content: [{ type: "text", text: error.message }], isError: true };
    }
  };
  const refs = [];
  const tool = (...args) => {
    const ref = server.tool(...args);
    refs.push(ref);
    return ref;
  };

  tool(
    "agent_browser",
    "Preferred browser control using the native agent-browser. Use status or start to find/reuse this agent's visible Chrome. open navigates the existing tab. Use snapshot to get @eN refs, then click or fill. There is one named session per agent. Leave it running unless asked to close.",
    {
      action: z.enum(["start", "status", "open", "snapshot", "tabs", "switch_tab", "click", "fill", "press", "close"]),
      url: z.string().url().max(4096).optional(),
      target: z.string().min(1).max(150).optional().describe("Element ref, tab ID, or key combo"),
      text: z.string().max(4000).optional(),
    },
    args => nativeResult("nativeBrowser", args),
  );

  tool(
    "agent_desktop",
    "Control native apps after approval. Launch and snapshot the requested app first. Use fill to replace a field and verify its exact content. type inserts at the cursor; do not retry it blindly. headed enables physical input.",
    {
      action: z.enum(["status", "apps", "windows", "launch", "snapshot", "click", "type", "fill", "value"]),
      target: z.string().min(1).max(150).optional().describe("App identifier for snapshot or qualified ref for an interaction"),
      text: z.string().max(4000).optional(),
      headed: z.boolean().optional().describe("Allow focus and physical input for snapshot, click, type, or fill"),
    },
    args => nativeResult("nativeDesktop", args),
  );
  return refs;
}

  const refs = [];
  const tool = (...args) => {
    const ref = server.tool(...args);
    refs.push(ref);
    return ref;
  };

  tool(
    "scraping_session_start",
    "Open or reuse native Chrome by default. Prefer agent_browser for interaction. Set engine:'uc' for legacy Selenium-only workflows. Reuse an existing compatible UC session before starting another.",
    {
      headless: z.boolean().optional().default(false),
      engine: z.literal("uc").optional().describe("Explicitly select legacy Selenium/UC"),
      new_session: z.boolean().optional().describe("Start a separate Chrome instead of reusing this agent's compatible UC session"),
      profile_path: z
        .string()
        .optional()
        .describe(
          "Dedicated Chrome user-data directory. Do not point at a profile currently open in Chrome."
        ),
      profile_directory: z
        .string()
        .optional()
        .describe("Profile subdirectory such as 'Default' or 'Profile 2'."),
      browser_binary: z.string().optional().describe("Absolute Chrome/Chromium executable path."),
      version_main: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Chrome major version override; normally auto-detected."),
      window_width: z.number().int().min(320).max(7680).optional().describe("Fixed CSS width. Omit both dimensions for a responsive maximized window."),
      window_height: z.number().int().min(320).max(4320).optional(),
      page_load_timeout_ms: z.number().int().min(5000).max(300000).optional().default(90000),
      block_images: z
        .boolean()
        .optional()
        .default(false)
        .describe("Disable images/fonts to reduce bandwidth."),
    },
    async (args) => {
      try {
        const result = await bridge.scrapingSessionStart(args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          isError: result?.ok === false,
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_session_stop",
    "Close a native or UC session from scraping_session_start.",
    { session_id: z.string().uuid() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingSessionStop(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_status",
    "Inspect the session returned by scraping_session_start, or list active UC sessions when session_id is omitted.",
    { session_id: z.string().uuid().optional() },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingStatus(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_navigate",
    "Navigate a UC session to an HTTP(S) URL and return final URL, title, ready state and challenge diagnostics. challenge_wait_ms waits for a visible browser challenge to clear without using a fixed sleep.",
    {
      session_id: z.string().uuid(),
      url: z.string().url(),
      timeout_ms: z.number().int().min(5000).max(300000).optional().default(90000),
      challenge_wait_ms: z.number().int().min(0).max(300000).optional().default(0),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingNavigate(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_wait",
    "Wait until a CSS selector exists, text appears, and/or the detected browser challenge clears. All supplied conditions must match.",
    {
      session_id: z.string().uuid(),
      selector: z.string().optional(),
      text: z.string().optional(),
      challenge_clear: z.boolean().optional().default(false),
      timeout_ms: z.number().int().min(100).max(300000).optional().default(30000),
      poll_ms: z.number().int().min(50).max(2000).optional().default(250),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingWait(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_evaluate",
    "Execute JavaScript in the current UC page. With await_promise=true, script is an async function body, receives `args`, and should `return` a JSON-serializable value. With false, Selenium's regular execute_script semantics apply.",
    {
      session_id: z.string().uuid(),
      script: z.string().min(1).max(100000),
      args: z.array(z.any()).optional().default([]),
      await_promise: z.boolean().optional().default(true),
      timeout_ms: z.number().int().min(100).max(300000).optional().default(30000),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingEvaluate(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_screenshot",
    "Capture a viewport, full page or selected element in an existing UC session. Returns a compact image artifact; inline:true opts into an MCP image block. Does not start a browser, authenticate, copy cookies or change profiles.",
    {
      session_id: z.string().uuid(),
      full_page: z.boolean().optional(),
      selector: z.string().optional(),
      inline: z.boolean().optional(),
      format: z.enum(["png", "jpeg", "webp"]).optional(),
    },
    async (args) => {
      try { return screenshotResponse(await bridge.scrapingScreenshot(args)); }
      catch (error) { return { isError: true, content: [{ type: "text", text: `Screenshot failed: ${error.message}` }] }; }
    },
  );

  tool(
    "scraping_extract",
    "Extract structured DOM data in one browser round-trip. item_selector creates one row per matched item; each field reads text by default or an attribute/html/outerHTML.",
    {
      session_id: z.string().uuid(),
      root_selector: z.string().optional(),
      item_selector: z.string().optional(),
      fields: z
        .array(
          z.object({
            name: z.string().min(1),
            selector: z.string().min(1),
            attribute: z.string().optional().describe("Attribute name, or html/outerHTML."),
            multiple: z.boolean().optional().default(false),
            trim: z.boolean().optional().default(true),
          })
        )
        .min(1)
        .max(100),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingExtract(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_fetch_batch",
    "Run concurrent window.fetch calls inside the UC page, reusing its cookies and browser context. Same-origin is enforced by default. Returns per-URL status, headers, bounded body, timing and challenge detection.",
    {
      session_id: z.string().uuid(),
      urls: z.array(z.string()).min(1).max(100),
      method: z.enum(["GET", "POST", "HEAD"]).optional().default("GET"),
      headers: z.record(z.string()).optional(),
      body: z.string().optional(),
      concurrency: z.number().int().min(1).max(20).optional().default(8),
      timeout_ms: z.number().int().min(500).max(120000).optional().default(30000),
      retries: z.number().int().min(0).max(3).optional().default(1),
      same_origin: z.boolean().optional().default(true),
      max_chars_per_item: z.number().int().min(100).max(250000).optional().default(50000),
    },
    async (args) => {
      try {
        return {
          content: [
            { type: "text", text: JSON.stringify(await bridge.scrapingFetchBatch(args), null, 2) },
          ],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_network_log",
    "Read network requests captured from the same undetected-chromedriver Chrome session. Use this after navigation to inspect XHR, fetch and document requests without switching to the ChatGPT browser extension.",
    {
      session_id: z.string().uuid(),
      url_pattern: z.string().optional().describe("Keep only URLs containing this text."),
      method: z.string().optional().describe("Keep only this HTTP method."),
      limit: z.number().int().min(1).max(1000).optional().default(100),
    },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.scrapingNetworkLog(args), null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_clear_network",
    "Clear captured network events for one UC session before the next navigation or action.",
    { session_id: z.string().uuid() },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.scrapingClearNetwork(args)) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_intercept_start",
    "Enable CDP Fetch interception on the Chrome process owned by a UC session. Matching requests pause until scraping_intercept_continue is called.",
    {
      session_id: z.string().uuid(),
      urlPatterns: z.array(z.string()).min(1).max(50).optional().default(["*"]),
      handleAuthRequests: z.boolean().optional().default(false),
    },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.scrapingInterceptStart(args), null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_intercept_list",
    "List requests currently paused by UC-session interception.",
    { session_id: z.string().uuid() },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.scrapingInterceptList(args), null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_intercept_continue",
    "Release one paused UC request, optionally changing URL, method, headers or body.",
    {
      session_id: z.string().uuid(),
      request_id: z.string().min(1),
      overrides: z.object({
        url: z.string().optional(),
        method: z.string().optional(),
        headers: z.record(z.string()).optional(),
        postData: z.string().optional(),
      }).optional(),
    },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.scrapingInterceptContinue(args), null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  tool(
    "scraping_intercept_stop",
    "Disable Fetch interception and clear paused requests for one UC session.",
    { session_id: z.string().uuid() },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await bridge.scrapingInterceptStop(args), null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  return refs;
}

function registerFetchTools(server, bridge) {
  server.tool(
    "browser_fetch",
    "Make an HTTP request without opening a browser; optional TLS fingerprinting simulates Chrome/Firefox. Returns {status, headers, body, contentType, timing, cfBlocked}. For interactive site work use an authorized scraping session.",
    {
      url: z.string().describe("URL to fetch"),
      method: z
        .enum(["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"])
        .default("GET")
        .describe("HTTP method"),
      headers: z
        .record(z.string())
        .optional()
        .describe(
          "Custom headers (merged with browser-realistic defaults). Set to null to remove a default header."
        ),
      body: z
        .union([z.string(), z.record(z.any())])
        .optional()
        .describe("Request body (string or JSON object)"),
      timeout_ms: z.number().default(30000).describe("Request timeout in ms"),
      tls_profile: z
        .enum(["chrome-131", "chrome-mobile", "firefox-133"])
        .default("chrome-131")
        .describe("TLS fingerprint profile to simulate"),
    },
    async ({ url, method, headers, body, timeout_ms, tls_profile }) => {
      try {
        const result = await bridge.browserFetch({
          url,
          method,
          headers,
          body,
          timeout_ms,
          tls_profile,
        });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fetch_json",
    "Make an HTTP request without opening a browser and parse JSON responses. For API calls; returns a warning if the response is not JSON.",
    {
      url: z.string().describe("URL to fetch"),
      method: z
        .enum(["GET", "POST", "PUT", "DELETE", "PATCH"])
        .default("GET")
        .describe("HTTP method"),
      headers: z.record(z.string()).optional().describe("Custom headers"),
      body: z
        .union([z.string(), z.record(z.any())])
        .optional()
        .describe("Request body"),
      timeout_ms: z.number().default(30000).describe("Request timeout in ms"),
      tls_profile: z
        .enum(["chrome-131", "chrome-mobile", "firefox-133"])
        .default("chrome-131")
        .describe("TLS fingerprint profile"),
    },
    async ({ url, method, headers, body, timeout_ms, tls_profile }) => {
      try {
        const result = await bridge.browserFetchJson({
          url,
          method,
          headers,
          body,
          timeout_ms,
          tls_profile,
        });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fetch_html",
    "Fetch HTML from a URL with TLS fingerprinting. Strips scripts/styles, auto-truncated at 50k chars. Use for scraping — faster than browser_navigate + browser_get_html. Falls back to browser_* tools if Cloudflare is detected (cfBlocked=true in response).",
    {
      url: z.string().describe("URL to fetch"),
      headers: z.record(z.string()).optional().describe("Custom headers"),
      timeout_ms: z.number().default(30000).describe("Request timeout in ms"),
      tls_profile: z
        .enum(["chrome-131", "chrome-mobile", "firefox-133"])
        .default("chrome-131")
        .describe("TLS fingerprint profile"),
    },
    async ({ url, headers, timeout_ms, tls_profile }) => {
      try {
        const result = await bridge.browserFetchHtml({ url, headers, timeout_ms, tls_profile });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fetch_batch",
    "Fetch multiple URLs in parallel (max 10). Returns array of responses. Use for scraping multiple pages simultaneously. Each response includes status, body, timing, and cfBlocked flag.",
    {
      urls: z.array(z.string()).min(1).max(10).describe("Array of URLs to fetch (max 10)"),
      method: z.enum(["GET", "POST"]).default("GET").describe("HTTP method for all requests"),
      headers: z.record(z.string()).optional().describe("Custom headers (applied to all requests)"),
      body: z
        .union([z.string(), z.record(z.any())])
        .optional()
        .describe("Request body (applied to all requests)"),
      timeout_ms: z.number().default(30000).describe("Timeout per request in ms"),
      tls_profile: z
        .enum(["chrome-131", "chrome-mobile", "firefox-133"])
        .default("chrome-131")
        .describe("TLS fingerprint profile"),
      max_concurrent: z.number().default(5).describe("Max concurrent requests (default 5)"),
    },
    async ({ urls, method, headers, body, timeout_ms, tls_profile, max_concurrent }) => {
      try {
        const result = await bridge.browserFetchBatch({
          urls,
          method,
          headers,
          body,
          timeout_ms,
          tls_profile,
          max_concurrent,
        });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "browser_fetch_cookies",
    "Manage HTTP cookies for fetch requests. Actions: list (get all cookies), set (add a cookie), clear (remove cookies). Cookies persist across fetch calls in the same session.",
    {
      action: z.enum(["list", "set", "clear"]).describe("Action: list, set, or clear cookies"),
      domain: z
        .string()
        .optional()
        .describe("Domain to scope the action to (optional for list/clear, required for set)"),
      name: z.string().optional().describe("Cookie name (required for set)"),
      value: z.string().optional().describe("Cookie value (for set)"),
    },
    async ({ action, domain, name, value }) => {
      try {
        const result = await bridge.browserFetchCookies({ action, domain, name, value });
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

module.exports = {
  createCodebrainMCPServer,
  registerBrowserTools,
  registerFetchTools,
  registerScrapingTools,
};
