"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { KnowledgeGraph } = require("./knowledge-graph.js");
const { tokenize, buildTfIdf, cosineSimilarity } = require("./vector-store.js");
const { runMigrations, applyConnectionPragmas, getVersion } = require("./migrations.js");
const { createLessonsLedgerApi } = require("./lessons-ledger.js");
const { createVerifyStore } = require("./verify-store.js");
const { createFindingsStore } = require("./findings-store.js");
const { migrations: schemaMigrations } = require("./schema-migrations.js");
const { loadDatabase } = require("./sqlite.js");

// O carregador com fallback de ABI vive em ./sqlite.js — o mesmo caminho é
// usado pelos testes, que rodam no Node do sistema.
const Database = loadDatabase();

/**
 * SQLite-backed shared memory store for CodeBrain multi-agent sessions.
 * SQLite-backed memory store with typed entries, patterns, and trajectories.
 *
 * Memory types:
 *   - episodic:  specific events/experiences during a session
 *   - semantic:  general knowledge, facts, decisions
 *   - procedural: how-to knowledge, patterns that work
 *   - working:   temporary scratch space for current task
 *
 * @param {string} dbPath - Path to the SQLite database file
 */
function createMemoryStore(dbPath) {
  // Ensure parent directory exists
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const db = new Database(dbPath);
  // WAL + foreign_keys + busy_timeout + synchronous=NORMAL. O busy_timeout é
  // novo e importa: main, servidor MCP e daemon stdio abrem esta mesma base,
  // e sem ele um escritor concorrente devolvia SQLITE_BUSY na hora.
  applyConnectionPragmas(db);

  // ── Schema ────────────────────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id           TEXT PRIMARY KEY,
      type         TEXT NOT NULL DEFAULT 'working' CHECK(type IN ('episodic','semantic','procedural','working')),
      key          TEXT NOT NULL,
      content      TEXT NOT NULL,
      tags         TEXT DEFAULT '[]',
      agent_id     TEXT,
      workspace    TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      access_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(type);
    CREATE INDEX IF NOT EXISTS idx_memories_key ON memories(key);
    CREATE INDEX IF NOT EXISTS idx_memories_agent ON memories(agent_id);
    CREATE INDEX IF NOT EXISTS idx_memories_workspace ON memories(workspace);
    CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at);

    CREATE TABLE IF NOT EXISTS patterns (
      id                   TEXT PRIMARY KEY,
      pattern_type         TEXT NOT NULL,
      description          TEXT NOT NULL,
      source_trajectory    TEXT,
      quality_score        REAL DEFAULT 0.5,
      success_count        INTEGER DEFAULT 0,
      failure_count        INTEGER DEFAULT 0,
      created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at           INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_patterns_type ON patterns(pattern_type);
    CREATE INDEX IF NOT EXISTS idx_patterns_quality ON patterns(quality_score);

    -- Short-term patterns: session-level, auto-promoted to long-term (patterns table)
    -- when usage_count >= 3 AND quality >= 0.6.
    CREATE TABLE IF NOT EXISTS short_term_patterns (
      id                   TEXT PRIMARY KEY,
      pattern_type         TEXT NOT NULL,
      description          TEXT NOT NULL,
      domain               TEXT DEFAULT 'general',
      embedding            BLOB,
      quality              REAL DEFAULT 0.5,
      usage_count          INTEGER DEFAULT 0,
      success_count        INTEGER DEFAULT 0,
      session_id           TEXT,
      trajectory_id        TEXT,
      metadata             TEXT,
      created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at           INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_stp_type ON short_term_patterns(pattern_type);
    CREATE INDEX IF NOT EXISTS idx_stp_quality ON short_term_patterns(quality);
    CREATE INDEX IF NOT EXISTS idx_stp_session ON short_term_patterns(session_id);

    CREATE TABLE IF NOT EXISTS trajectories (
      id              TEXT PRIMARY KEY,
      session_id      TEXT,
      agent_id        TEXT,
      workspace       TEXT,
      task_type       TEXT,
      steps           TEXT NOT NULL DEFAULT '[]',
      outcome         TEXT NOT NULL DEFAULT 'unknown' CHECK(outcome IN ('success','failure','partial','unknown')),
      outcome_detail  TEXT,
      duration_ms     INTEGER,
      tool_calls      INTEGER DEFAULT 0,
      created_at      INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_traj_session ON trajectories(session_id);
    CREATE INDEX IF NOT EXISTS idx_traj_agent ON trajectories(agent_id);
    CREATE INDEX IF NOT EXISTS idx_traj_outcome ON trajectories(outcome);
    CREATE INDEX IF NOT EXISTS idx_traj_type ON trajectories(task_type);
    CREATE INDEX IF NOT EXISTS idx_traj_created ON trajectories(created_at);

    CREATE TABLE IF NOT EXISTS events (
      id           TEXT PRIMARY KEY,
      aggregate_id TEXT NOT NULL,
      aggregate_type TEXT NOT NULL DEFAULT 'agent',
      event_type   TEXT NOT NULL,
      payload      TEXT NOT NULL DEFAULT '{}',
      metadata     TEXT DEFAULT '{}',
      sequence     INTEGER NOT NULL,
      snapshot_id  TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_events_aggregate ON events(aggregate_id, sequence);
    CREATE INDEX IF NOT EXISTS idx_events_type ON events(event_type);
    CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);

    CREATE TABLE IF NOT EXISTS event_snapshots (
      id           TEXT PRIMARY KEY,
      aggregate_id TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      state        TEXT NOT NULL DEFAULT '{}',
      sequence     INTEGER NOT NULL,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_aggregate ON event_snapshots(aggregate_id);

    CREATE TABLE IF NOT EXISTS session_history (
      id           TEXT PRIMARY KEY,
      pane_id      TEXT,
      label        TEXT,
      agent        TEXT,
      model        TEXT,
      provider_id  TEXT,
      workspace    TEXT,
      started_at   INTEGER,
      ended_at     INTEGER,
      duration_ms  INTEGER,
      exit_code    INTEGER,
      output_preview TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_session_history_workspace ON session_history(workspace);
    CREATE INDEX IF NOT EXISTS idx_session_history_ended ON session_history(ended_at);

    CREATE TABLE IF NOT EXISTS handoffs (
      id             TEXT PRIMARY KEY,
      pane_id        TEXT NOT NULL,
      summary        TEXT,
      status         TEXT CHECK(status IN ('done','blocked','error')),
      artifacts      TEXT,
      submitted_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      workspace      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_handoffs_pane ON handoffs(pane_id);
    CREATE INDEX IF NOT EXISTS idx_handoffs_workspace ON handoffs(workspace);
    CREATE INDEX IF NOT EXISTS idx_handoffs_submitted ON handoffs(submitted_at);

    CREATE TABLE IF NOT EXISTS agents (
      id           TEXT PRIMARY KEY,
      pane_id      TEXT UNIQUE,
      label        TEXT,
      role         TEXT,
      model        TEXT,
      provider_id  TEXT,
      status       TEXT DEFAULT 'active',
      spawned_at   INTEGER,
      exited_at    INTEGER,
      workspace    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);
    CREATE INDEX IF NOT EXISTS idx_agents_workspace ON agents(workspace);

    CREATE TABLE IF NOT EXISTS agent_messages (
      id           TEXT PRIMARY KEY,
      from_pane    TEXT,
      to_pane      TEXT,
      content      TEXT,
      type         TEXT,
      task_id      TEXT,
      parent_id    TEXT,
      read         INTEGER DEFAULT 0,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      workspace    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_msgs_to ON agent_messages(to_pane);
    CREATE INDEX IF NOT EXISTS idx_agent_msgs_from ON agent_messages(from_pane);
    CREATE INDEX IF NOT EXISTS idx_agent_msgs_workspace ON agent_messages(workspace);
    CREATE INDEX IF NOT EXISTS idx_agent_msgs_created ON agent_messages(created_at);
  `);

  // ── Task Tree (MiMo-inspired hierarchical task system) ────────────────────
  // Supports T1, T1.1, T1.2 tree-structured tasks with event audit trail.
  // Unlike the in-memory todo_manager, this is SQLite-backed and persistent.
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_tree (
      id            TEXT NOT NULL,
      session_id    TEXT,
      parent_id     TEXT,
      description   TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'open'
                    CHECK(status IN ('open','in_progress','blocked','done','abandoned')),
      owner         TEXT,
      blocked_by    TEXT,
      workspace     TEXT,
      created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      completed_at  INTEGER,
      PRIMARY KEY (id)
    );
    CREATE INDEX IF NOT EXISTS idx_task_tree_session ON task_tree(session_id);
    CREATE INDEX IF NOT EXISTS idx_task_tree_status ON task_tree(status);
    CREATE INDEX IF NOT EXISTS idx_task_tree_parent ON task_tree(parent_id);
    CREATE INDEX IF NOT EXISTS idx_task_tree_workspace ON task_tree(workspace);

    CREATE TABLE IF NOT EXISTS task_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     TEXT NOT NULL,
      kind        TEXT NOT NULL,
      data        TEXT,
      workspace   TEXT,
      created_at  INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_events_created ON task_events(created_at);
  `);

  // ── FTS5 Full-Text Search (MiMo-inspired) ────────────────────────────────
  // Provides BM25-ranked search over memories, replacing the old LIKE-based search.
  // Content-synced with the memories table via triggers.
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
        key, content, tags, type, workspace, scope,
        content='memories', content_rowid='rowid',
        tokenize='porter unicode61'
      );

      -- Sync triggers: keep memory_fts in sync with memories table
      CREATE TRIGGER IF NOT EXISTS memory_fts_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memory_fts(rowid, key, content, tags, type, workspace, scope)
        VALUES (new.rowid, new.key, new.content, new.tags, new.type, new.workspace, new.scope);
      END;

      CREATE TRIGGER IF NOT EXISTS memory_fts_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memory_fts(memory_fts, rowid, key, content, tags, type, workspace, scope)
        VALUES ('delete', old.rowid, old.key, old.content, old.tags, old.type, old.workspace, old.scope);
      END;

      CREATE TRIGGER IF NOT EXISTS memory_fts_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memory_fts(memory_fts, rowid, key, content, tags, type, workspace, scope)
        VALUES ('delete', old.rowid, old.key, old.content, old.tags, old.type, old.workspace, old.scope);
        INSERT INTO memory_fts(rowid, key, content, tags, type, workspace, scope)
        VALUES (new.rowid, new.key, new.content, new.tags, new.type, new.workspace, new.scope);
      END;
    `);
  } catch (e) {
    // FTS5 not available in this SQLite build — degrade gracefully to LIKE-based search
    if (!String(e.message || e).includes("not supported")) {
      console.warn("[memory] FTS5 setup warning:", e.message);
    }
  }

  // Check if FTS5 is available (used by search() to choose strategy)
  let fts5Available = false;
  try {
    db.prepare("SELECT * FROM memory_fts LIMIT 0").all();
    fts5Available = true;
  } catch { fts5Available = false; }

  // Migration: add scope column if not already present (ALTER TABLE lacks IF NOT EXISTS)
  try {
    db.exec(`ALTER TABLE memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'project' CHECK(scope IN ('project','local','user'))`);
  } catch (e) {
    if (!String(e.message).includes("duplicate column")) throw e;
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(scope)`);

  // FTS5 rebuild: populate from existing memories on first run (or after upgrade)
  if (fts5Available) {
    try {
      const ftsCount = db.prepare("SELECT COUNT(*) as c FROM memory_fts").get();
      const memCount = db.prepare("SELECT COUNT(*) as c FROM memories").get();
      if (ftsCount.c < memCount.c) {
        db.exec(`INSERT INTO memory_fts(memory_fts) VALUES('rebuild')`);
      }
    } catch {}
  }

  // ── FTS5 Query Builder (from MiMo-Code) ────────────────────────────────────
  // Converts free-form user queries into safe FTS5 MATCH expressions.
  // Uses OR-join (not AND) for better recall on multi-word queries.
  // Unicode regex includes CJK letters for international recall.
  function buildFtsQuery(raw) {
    const tokens = raw.match(/[\p{L}\p{N}_]+/gu)?.map(t => t.trim()).filter(Boolean) ?? [];
    if (tokens.length === 0) return null;
    return tokens.map(t => `"${t.replaceAll('"', '')}"`).join(' OR ');
  }

  // ── Kanban Tasks Table ──────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS kanban_tasks (
      id           TEXT PRIMARY KEY,
      title        TEXT NOT NULL,
      description  TEXT DEFAULT '',
      column_name  TEXT NOT NULL DEFAULT 'inbox' CHECK(column_name IN ('inbox','assigned','in_progress','review','done')),
      assigned_to  TEXT,
      priority     TEXT DEFAULT 'normal' CHECK(priority IN ('low','normal','high','critical')),
      result       TEXT,
      workspace    TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_kanban_column ON kanban_tasks(column_name);
    CREATE INDEX IF NOT EXISTS idx_kanban_assigned ON kanban_tasks(assigned_to);
    CREATE INDEX IF NOT EXISTS idx_kanban_workspace ON kanban_tasks(workspace);
  `);

  // ── Missions Table ───────────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS missions (
      id           TEXT PRIMARY KEY,
      title        TEXT NOT NULL,
      summary      TEXT DEFAULT '',
      worktreePath TEXT,
      status       TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','completed','abandoned')),
      workspace    TEXT,
      metadata     TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_missions_status ON missions(status);
    CREATE INDEX IF NOT EXISTS idx_missions_workspace ON missions(workspace);
  `);

  // ── Notifications Table ─────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id          TEXT PRIMARY KEY,
      type        TEXT NOT NULL,
      title       TEXT NOT NULL,
      body        TEXT,
      level       TEXT NOT NULL DEFAULT 'info',
      provider    TEXT,
      read        INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read);
    CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type);
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);
  `);

  // Migration: ensure agents.pane_id has UNIQUE constraint (table may pre-exist without it)
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_pane_unique ON agents(pane_id)`);
  } catch (e) {
    // If pane_id column doesn't exist yet, the table was just created with UNIQUE — fine
    if (!String(e.message).includes("no such table")) throw e;
  }

  // ── Actor Registry (MiMo-inspired — persistent pane/worker state) ─────────
  // Tracks every spawned pane with status, hierarchy, turn count, and stuck detection.
  // Unlike the in-memory paneConfigs Map, this survives restarts and allows cancel cascade.
  db.exec(`
    CREATE TABLE IF NOT EXISTS actor_registry (
      pane_id         TEXT PRIMARY KEY,
      parent_pane_id  TEXT,
      agent           TEXT,
      label           TEXT,
      description     TEXT,
      status          TEXT NOT NULL DEFAULT 'pending'
                        CHECK(status IN ('pending','running','idle','cancelled','stuck')),
      last_outcome    TEXT CHECK(last_outcome IN ('success','partial','failed','blocked','cancelled') OR last_outcome IS NULL),
      turn_count      INTEGER NOT NULL DEFAULT 0,
      last_turn_time  INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      last_error      TEXT,
      workspace       TEXT,
      cwd             TEXT,
      provider_id     TEXT,
      model           TEXT,
      time_created    INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      time_updated    INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      time_completed  INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_actor_status ON actor_registry(status);
    CREATE INDEX IF NOT EXISTS idx_actor_parent ON actor_registry(parent_pane_id);
    CREATE INDEX IF NOT EXISTS idx_actor_workspace ON actor_registry(workspace);
    CREATE INDEX IF NOT EXISTS idx_actor_last_turn ON actor_registry(last_turn_time);
  `);

  // Orphan recovery: on store init, mark all pending/running as failed (process restarted)
  try {
    const now = Date.now();
    db.prepare(`
      UPDATE actor_registry
      SET status = 'idle', last_outcome = 'failed',
          last_error = 'orphaned: process restarted',
          time_updated = ?, time_completed = ?
      WHERE status IN ('pending', 'running')
    `).run(now, now);
  } catch {}

  // Idempotent column migrations (SQLite has no ADD COLUMN IF NOT EXISTS).
  // Wrapped individually so a re-run (column already present) is a no-op.
  const addColumn = (table, colDef) => {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`); } catch {}
  };
  addColumn("actor_registry", "role TEXT DEFAULT 'worker'");
  addColumn("actor_registry", "mission_id TEXT");
  addColumn("actor_registry", "metadata TEXT");
  addColumn("kanban_tasks", "mission_id TEXT");
  // FASE 1: last_seen_ts for proactive digest tracking per agent
  addColumn("agents", "last_seen_ts INTEGER DEFAULT 0");
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_actor_mission ON actor_registry(mission_id)`); } catch {}
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_actor_role ON actor_registry(role)`); } catch {}
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_kanban_mission ON kanban_tasks(mission_id)`); } catch {}

  // ── Token Usage (transcript watcher tracking) ─────────────────────────────
  // Persists per-message token usage extracted from CLI transcripts (Claude Code, Codex).
  // Used by cost-tracker for accurate cost display and by transcript watchers for dedup.
  db.exec(`
    CREATE TABLE IF NOT EXISTS token_usage (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      model               TEXT NOT NULL,
      session_id          TEXT NOT NULL,
      task_id             TEXT,
      agent_name          TEXT,
      message_id          TEXT,
      input_tokens        INTEGER NOT NULL DEFAULT 0,
      output_tokens       INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
      cache_write_5m_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_1h_tokens INTEGER NOT NULL DEFAULT 0,
      created_at          INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      UNIQUE(session_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_token_usage_session ON token_usage(session_id);
    CREATE INDEX IF NOT EXISTS idx_token_usage_agent ON token_usage(agent_name);
    CREATE INDEX IF NOT EXISTS idx_token_usage_created ON token_usage(created_at);
  `);

  // ── Cron Jobs (scheduled autonomous spawns) ─────────────────────────────────
  // Jobs are scheduled with 5-field cron expressions.
  // Skip-if-stale: jobs overdue by >5min are skipped (handles laptop-closed).
  db.exec(`
    CREATE TABLE IF NOT EXISTS cron_jobs (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      schedule      TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused')),
      workspace     TEXT,
      task_prompt   TEXT NOT NULL,
      agent         TEXT DEFAULT 'openclaude',
      model         TEXT,
      label         TEXT,
      next_fire_at  INTEGER,
      last_fired_at INTEGER,
      last_error    TEXT,
      created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_cron_status ON cron_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_cron_next_fire ON cron_jobs(next_fire_at);
    CREATE INDEX IF NOT EXISTS idx_cron_workspace ON cron_jobs(workspace);
  `);

  // ── Migrações versionadas ─────────────────────────────────────────────────
  // Roda *depois* do bloco de schema legado acima, que é idempotente e
  // continua sendo o criador das tabelas base. A versão 1 apenas carimba esse
  // estado como baseline; da versão 2 em diante, toda alteração de schema
  // passa por aqui — com transação, ordem e falha visível. Ver
  // schema-migrations.js para o plano de migração do bloco legado.
  runMigrations(db, schemaMigrations, {
    log: (msg) => console.log(msg),
  });

  // ── Correções aprendidas + ledger de trabalho ─────────────────────────────
  // Depende das tabelas da migração v2, por isso fica depois do runner.
  const lessonsLedger = createLessonsLedgerApi(db);

  // ── Verificação visual: concessões de acesso + execuções ──────────────────
  // Tabelas da migração v3.
  const verifyStore = createVerifyStore(db);

  // ── Harness: findings e recibos de spawn (migração v4) ───────────
  const findingsStore = createFindingsStore(db);
  const insertSpawnReceipt = db.prepare(`
    INSERT INTO spawn_receipts (id, workspace, mission_id, pane_id, name, task_id, task_name, source, agent, model, effort, account, skills, receipt, reused)
    VALUES (@id, @workspace, @mission_id, @pane_id, @name, @task_id, @task_name, @source, @agent, @model, @effort, @account, @skills, @receipt, @reused)
  `);

  // ── Knowledge Graph + Vector Store ────────────────────────────────────────
  let knowledgeGraph;
  try {
    knowledgeGraph = new KnowledgeGraph(db);
  } catch (e) {
    // If KnowledgeGraph fails to initialize, features degrade gracefully
    knowledgeGraph = null;
  }

  // ── Prepared Statements ───────────────────────────────────────────────────
  const stmts = {
    insert: db.prepare(`
      INSERT INTO memories (id, type, key, content, tags, agent_id, workspace, scope)
      VALUES (@id, @type, @key, @content, @tags, @agent_id, @workspace, @scope)
    `),
    update: db.prepare(`
      UPDATE memories SET content = @content, tags = @tags, updated_at = unixepoch()
      WHERE id = @id
    `),
    getById: db.prepare(`SELECT * FROM memories WHERE id = ?`),
    getByKey: db.prepare(`SELECT * FROM memories WHERE key = ? AND (workspace = ? OR workspace IS NULL) ORDER BY updated_at DESC`),
    searchKeyword: db.prepare(`
      SELECT * FROM memories
      WHERE (content LIKE @query OR key LIKE @query OR tags LIKE @query)
        AND (@type IS NULL OR type = @type)
        AND (@workspace IS NULL OR workspace = @workspace)
        AND (@scope IS NULL OR scope = @scope)
      ORDER BY updated_at DESC LIMIT @limit
    `),
    list: db.prepare(`
      SELECT * FROM memories
      WHERE (@type IS NULL OR type = @type)
        AND (@agent_id IS NULL OR agent_id = @agent_id)
        AND (@workspace IS NULL OR workspace = @workspace)
        AND (@scope IS NULL OR scope = @scope)
      ORDER BY updated_at DESC LIMIT @limit OFFSET @offset
    `),
    deleteById: db.prepare(`DELETE FROM memories WHERE id = ?`),
    deleteByKey: db.prepare(`DELETE FROM memories WHERE key = ? AND (workspace = ? OR workspace IS NULL)`),
    incrementAccess: db.prepare(`UPDATE memories SET access_count = access_count + 1 WHERE id = ?`),
    stats: db.prepare(`
      SELECT type, COUNT(*) as count, SUM(LENGTH(content)) as total_bytes
      FROM memories
      WHERE (@workspace IS NULL OR workspace = @workspace)
      GROUP BY type
    `),
    totalCount: db.prepare(`
      SELECT COUNT(*) as total FROM memories
      WHERE (@workspace IS NULL OR workspace = @workspace)
    `),
    // Patterns
    insertPattern: db.prepare(`
      INSERT INTO patterns (id, pattern_type, description, source_trajectory, quality_score)
      VALUES (@id, @pattern_type, @description, @source_trajectory, @quality_score)
    `),
    listPatterns: db.prepare(`
      SELECT * FROM patterns
      WHERE (@pattern_type IS NULL OR pattern_type = @pattern_type)
      ORDER BY quality_score DESC, updated_at DESC LIMIT @limit
    `),
    updatePatternScore: db.prepare(`
      UPDATE patterns SET quality_score = @quality_score, success_count = success_count + 1, updated_at = unixepoch()
      WHERE id = @id
    `),
    deletePattern: db.prepare(`DELETE FROM patterns WHERE id = ?`),
    // Short-term patterns
    insertShortTermPattern: db.prepare(`
      INSERT INTO short_term_patterns (id, pattern_type, description, domain, embedding, quality, usage_count, success_count, session_id, trajectory_id, metadata)
      VALUES (@id, @pattern_type, @description, @domain, @embedding, @quality, @usage_count, @success_count, @session_id, @trajectory_id, @metadata)
    `),
    listShortTermPatterns: db.prepare(`
      SELECT * FROM short_term_patterns
      WHERE (@pattern_type IS NULL OR pattern_type = @pattern_type)
      ORDER BY quality DESC, usage_count DESC
      LIMIT @limit
    `),
    updateShortTermUsage: db.prepare(`
      UPDATE short_term_patterns SET usage_count = usage_count + 1, updated_at = unixepoch() WHERE id = ?
    `),
    updateShortTermSuccess: db.prepare(`
      UPDATE short_term_patterns SET success_count = success_count + 1, quality = (quality * usage_count + 1.0) / (usage_count + 1), usage_count = usage_count + 1, updated_at = unixepoch() WHERE id = ?
    `),
    updateShortTermFailure: db.prepare(`
      UPDATE short_term_patterns SET quality = (quality * usage_count + 0.0) / (usage_count + 1), usage_count = usage_count + 1, updated_at = unixepoch() WHERE id = ?
    `),
    getPromotableShortTerm: db.prepare(`
      SELECT * FROM short_term_patterns WHERE usage_count >= 3 AND quality >= 0.6
    `),
    deleteShortTermPattern: db.prepare(`DELETE FROM short_term_patterns WHERE id = ?`),
    pruneOldShortTerm: db.prepare(`
      DELETE FROM short_term_patterns WHERE created_at < unixepoch() - 86400 AND usage_count < 3
    `),
    countShortTerm: db.prepare(`SELECT COUNT(*) as count FROM short_term_patterns`),
    // Trajectories
    insertTrajectory: db.prepare(`
      INSERT INTO trajectories (id, session_id, agent_id, workspace, task_type, steps, outcome, outcome_detail, duration_ms, tool_calls)
      VALUES (@id, @session_id, @agent_id, @workspace, @task_type, @steps, @outcome, @outcome_detail, @duration_ms, @tool_calls)
    `),
    getTrajectory: db.prepare(`SELECT * FROM trajectories WHERE id = ?`),
    listTrajectories: db.prepare(`
      SELECT * FROM trajectories
      WHERE (@session_id IS NULL OR session_id = @session_id)
        AND (@agent_id IS NULL OR agent_id = @agent_id)
        AND (@workspace IS NULL OR workspace = @workspace)
        AND (@outcome IS NULL OR outcome = @outcome)
        AND (@task_type IS NULL OR task_type = @task_type)
      ORDER BY created_at DESC LIMIT @limit OFFSET @offset
    `),
    deleteTrajectory: db.prepare(`DELETE FROM trajectories WHERE id = ?`),
    trajectoryStats: db.prepare(`
      SELECT outcome, COUNT(*) as count, AVG(duration_ms) as avg_duration, AVG(tool_calls) as avg_tool_calls
      FROM trajectories
      WHERE (@workspace IS NULL OR workspace = @workspace)
      GROUP BY outcome
    `),
    successfulByType: db.prepare(`
      SELECT * FROM trajectories
      WHERE outcome = 'success' AND (@task_type IS NULL OR task_type = @task_type)
      ORDER BY created_at DESC LIMIT @limit
    `),
    // Events
    insertEvent: db.prepare(`
      INSERT INTO events (id, aggregate_id, aggregate_type, event_type, payload, metadata, sequence)
      VALUES (@id, @aggregate_id, @aggregate_type, @event_type, @payload, @metadata, @sequence)
    `),
    getEventsByAggregate: db.prepare(`SELECT * FROM events WHERE aggregate_id = ? AND sequence > ? ORDER BY sequence`),
    getEventsByType: db.prepare(`SELECT * FROM events WHERE event_type = ? ORDER BY created_at DESC LIMIT ?`),
    getLatestSnapshot: db.prepare(`SELECT * FROM event_snapshots WHERE aggregate_id = ? ORDER BY sequence DESC LIMIT 1`),
    insertSnapshot: db.prepare(`
      INSERT INTO event_snapshots (id, aggregate_id, aggregate_type, state, sequence)
      VALUES (@id, @aggregate_id, @aggregate_type, @state, @sequence)
    `),
    eventCount: db.prepare(`SELECT COUNT(*) as count FROM events WHERE aggregate_id = ?`),
    pruneEvents: db.prepare(`DELETE FROM events WHERE aggregate_id = ? AND sequence <= ?`),
    // Session history
    insertSessionHistory: db.prepare(`
      INSERT INTO session_history (id, pane_id, label, agent, model, provider_id, workspace, started_at, ended_at, duration_ms, exit_code, output_preview)
      VALUES (@id, @pane_id, @label, @agent, @model, @provider_id, @workspace, @started_at, @ended_at, @duration_ms, @exit_code, @output_preview)
    `),
    listSessionHistory: db.prepare(`
      SELECT * FROM session_history
      WHERE (@workspace IS NULL OR workspace = @workspace)
      ORDER BY ended_at DESC LIMIT @limit OFFSET @offset
    `),
    getSessionHistory: db.prepare(`SELECT * FROM session_history WHERE id = ?`),
    deleteSessionHistory: db.prepare(`DELETE FROM session_history WHERE id = ?`),
    clearSessionHistory: db.prepare(`DELETE FROM session_history WHERE (@workspace IS NULL OR workspace = @workspace)`),
    // Handoffs
    insertHandoff: db.prepare(`
      INSERT OR REPLACE INTO handoffs (id, pane_id, summary, status, artifacts, submitted_at, workspace, evidence, output, contract_status)
      VALUES (@id, @pane_id, @summary, @status, @artifacts, @submitted_at, @workspace, @evidence, @output, @contract_status)
    `),
    getHandoffByPane: db.prepare(`SELECT * FROM handoffs WHERE pane_id = ? ORDER BY submitted_at DESC LIMIT 1`),
    listHandoffs: db.prepare(`
      SELECT * FROM handoffs
      WHERE (@workspace IS NULL OR workspace = @workspace)
      ORDER BY submitted_at DESC LIMIT @limit
    `),
    clearHandoffs: db.prepare(`DELETE FROM handoffs WHERE (@workspace IS NULL OR workspace = @workspace)`),
    // Agents
    upsertAgent: db.prepare(`
      INSERT INTO agents (id, pane_id, label, role, model, provider_id, status, spawned_at, workspace)
      VALUES (@id, @pane_id, @label, @role, @model, @provider_id, @status, @spawned_at, @workspace)
      ON CONFLICT(pane_id) DO UPDATE SET
        label = excluded.label, role = excluded.role, model = excluded.model,
        provider_id = excluded.provider_id, status = excluded.status
    `),
    updateAgentStatus: db.prepare(`UPDATE agents SET status = ?, exited_at = ? WHERE pane_id = ?`),
    listAgents: db.prepare(`
      SELECT * FROM agents
      WHERE (@workspace IS NULL OR workspace = @workspace)
      ORDER BY spawned_at DESC LIMIT @limit
    `),
    getAgentByPane: db.prepare(`SELECT * FROM agents WHERE pane_id = ?`),
    getAgentLastSeenTs: db.prepare(`SELECT last_seen_ts FROM agents WHERE pane_id = ?`),
    updateAgentLastSeenTs: db.prepare(`UPDATE agents SET last_seen_ts = ? WHERE pane_id = ?`),
    // Digest: memories created since a timestamp (workspace-scoped)
    digestMemories: db.prepare(`
      SELECT 'memory' as source, id, key, type, tags, agent_id, content, created_at
      FROM memories
      WHERE created_at > @since_ts
        AND (@workspace IS NULL OR workspace = @workspace)
      ORDER BY created_at ASC
      LIMIT @limit
    `),
    // Digest: handoffs submitted since a timestamp (workspace-scoped)
    digestHandoffs: db.prepare(`
      SELECT 'handoff' as source, id, pane_id as key, status as type, '[]' as tags, pane_id as agent_id, summary as content, submitted_at as created_at
      FROM handoffs
      WHERE submitted_at > @since_ts
        AND (@workspace IS NULL OR workspace = @workspace)
      ORDER BY submitted_at ASC
      LIMIT @limit
    `),
    // Agent Messages
    insertAgentMessage: db.prepare(`
      INSERT INTO agent_messages (id, from_pane, to_pane, content, type, task_id, parent_id, workspace)
      VALUES (@id, @from_pane, @to_pane, @content, @type, @task_id, @parent_id, @workspace)
    `),
    getAgentMessages: db.prepare(`
      SELECT * FROM agent_messages
      WHERE to_pane = @to_pane
        AND from_pane <> 'codebrain:goal'
        AND (@workspace IS NULL OR workspace = @workspace)
        AND (@unread_only = 0 OR read = 0)
      ORDER BY created_at DESC LIMIT @limit
    `),
    markMessageRead: db.prepare(`UPDATE agent_messages SET read = 1 WHERE id = ?`),
    // Notifications
    insertNotification: db.prepare(`
      INSERT INTO notifications (id, type, title, body, level, provider, read)
      VALUES (@id, @type, @title, @body, @level, @provider, 0)
    `),
    listNotifications: db.prepare(`
      SELECT * FROM notifications ORDER BY created_at DESC LIMIT @limit
    `),
    unreadNotificationCount: db.prepare(`SELECT COUNT(*) as count FROM notifications WHERE read = 0`),
    markNotificationRead: db.prepare(`UPDATE notifications SET read = 1 WHERE id = ?`),
    markAllNotificationsRead: db.prepare(`UPDATE notifications SET read = 1 WHERE read = 0`),
    deleteNotification: db.prepare(`DELETE FROM notifications WHERE id = ?`),
    clearNotifications: db.prepare(`DELETE FROM notifications`),
  };

  // ── ID Generator ──────────────────────────────────────────────────────────
  function genId() {
    return `mem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  function genPatternId() {
    return `pat_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  function genEventId() {
    return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  function genSnapshotId() {
    return `snap_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  function genHandoffId() {
    return `hoff_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  function genAgentId() {
    return `agent_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  // ── Public API ────────────────────────────────────────────────────────────
  return {
    // Correções aprendidas + ledger de trabalho (ver lessons-ledger.js).
    // Espalhado primeiro, de propósito: se um dia um método daqui colidir com
    // um do store, o do store ganha e a colisão não passa silenciosa.
    ...lessonsLedger,

    // Verificação visual de front-end (ver verify-store.js).
    ...verifyStore,

    ...findingsStore,

    recordSpawnReceipt({ workspace, missionId, paneId, name, taskId, taskName, source, agent, model, effort, account, skills, receipt, reused }) {
      const id = `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      insertSpawnReceipt.run({
        id, workspace: workspace ?? null, mission_id: missionId ?? null, pane_id: paneId, name: name ?? null,
        task_id: taskId ?? null, task_name: taskName ?? null, source: source ?? null, agent: agent ?? null,
        model: model ?? null, effort: effort ?? null, account: account ?? null,
        skills: JSON.stringify(skills ?? []), receipt: receipt ?? null, reused: reused ? 1 : 0,
      });
      return { ok: true, id };
    },

    /** Recibos com a última entrega de cada pane: é o que a tela da missão mostra. */
    listSpawnReceipts({ workspace, limit = 60 }) {
      const rows = db.prepare(`
        SELECT r.*, h.summary AS handoff_summary, h.status AS handoff_status, h.evidence AS handoff_evidence,
               h.contract_status AS handoff_contract, h.submitted_at AS handoff_at
        FROM spawn_receipts r
        LEFT JOIN handoffs h ON h.id = (SELECT id FROM handoffs WHERE pane_id = r.pane_id ORDER BY submitted_at DESC LIMIT 1)
        WHERE (@workspace IS NULL OR r.workspace = @workspace)
        ORDER BY r.created_at DESC, r.rowid DESC LIMIT @limit
      `).all({ workspace: workspace ?? null, limit: Math.min(limit, 300) });
      return {
        ok: true,
        receipts: rows.map((row) => ({
          ...row,
          skills: JSON.parse(row.skills || "[]"),
          handoff_evidence: row.handoff_evidence ? JSON.parse(row.handoff_evidence) : null,
        })),
      };
    },

    /**
     * Versão de schema deste banco (PRAGMA user_version).
     * Exposto para diagnóstico — a tela de sistema mostra isto junto do
     * histórico de migrações.
     * @returns {number}
     */
    schemaVersion() {
      return getVersion(db);
    },

    /**
     * Write a memory entry. If `id` is provided and exists, updates it.
     * @param {{ type?: string, key: string, content: string, tags?: string[], agent_id?: string, workspace?: string, id?: string, scope?: 'project'|'local'|'user' }} opts
     * @returns {{ ok: boolean, id: string }}
     */
    write({ id, type = "working", key, content, tags = [], agent_id, workspace, scope = 'project' }) {
      if (!key || !content) return { ok: false, error: "key and content are required" };
      const tagsJson = JSON.stringify(tags);
      if (id) {
        const existing = stmts.getById.get(id);
        if (existing) {
          stmts.update.run({ id, content, tags: tagsJson });
          return { ok: true, id, updated: true };
        }
      }
      const newId = id || genId();
      stmts.insert.run({
        id: newId,
        type,
        key,
        content,
        tags: tagsJson,
        agent_id: agent_id || null,
        workspace: workspace || null,
        scope,
      });

      // Auto-update knowledge graph and vector store
      if (knowledgeGraph) {
        try {
          // Add node to graph
          knowledgeGraph.addNode(newId, { type, key, agent_id, workspace: workspace || null, scope });

          // Build and store TF-IDF vector
          const tokens = tokenize(`${key} ${content} ${(JSON.parse(tagsJson)).join(" ")}`);
          const vector = new Map();
          for (const tok of tokens) {
            vector.set(tok, (vector.get(tok) || 0) + 1);
          }
          // Normalize to TF
          for (const [tok, count] of vector) {
            vector.set(tok, count / tokens.length);
          }
          knowledgeGraph.storeVector(newId, vector);

          // Create temporal edges to 5 most recent memories of same type
          try {
            const recent = db.prepare(
              "SELECT id FROM memories WHERE type = ? AND id != ? ORDER BY created_at DESC LIMIT 5"
            ).all(type, newId);
            for (const r of recent) {
              knowledgeGraph.addEdge(newId, r.id, "temporal", 0.5);
            }
          } catch {}

          // Create similar edges using cosine similarity
          try {
            knowledgeGraph.createSimilarEdges(newId, 0.3, 5);
          } catch {}
        } catch {
          // Graph/vector errors should never block memory writes
        }
      }

      return { ok: true, id: newId, created: true };
    },

    /**
     * Read a memory by id or key.
     * @param {{ id?: string, key?: string, workspace?: string, scope?: 'project'|'local'|'user' }} opts
     */
    read({ id, key, workspace, scope }) {
      let row;
      if (id) {
        row = stmts.getById.get(id);
        if (scope && row && row.scope !== scope) {
            return { ok: false, error: "not found in specified scope" };
        }
      } else if (key) {
        // Simplified logic: getByKey is already workspace-aware which aligns with 'project' scope
        // For cross-scope reads, `search` is better. This keeps `read` targeted.
        const rows = stmts.getByKey.all(key, workspace || null);
        row = rows[0];
         if (scope && row && row.scope !== scope) {
            const allRows = stmts.getByKey.all(key, workspace || null);
            row = allRows.find(r => r.scope === scope);
        } else {
            row = rows[0];
        }
      } else {
        return { ok: false, error: "id or key is required" };
      }
      if (!row) return { ok: false, error: "not found" };
      stmts.incrementAccess.run(row.id);
      return { ok: true, memory: { ...row, tags: JSON.parse(row.tags || "[]") } };
    },

    /**
     * Search memories by keyword across content, key, and tags.
     * Exact key first, then whole-term AND search (FTS5/BM25 or SQLite token fallback).
     * Relative BM25 floor never removes an exact-key match. Tags are exact/all;
     * exclude_tags removes any matching tag. Automatic records are opt-in except
     * legacy explicit file-changed queries when include_auto is omitted.
     * When scope is NOT specified, searches across all scopes.
     * @param {{ query: string, type?: string, workspace?: string, limit?: number, scope?: 'project'|'local'|'user', tags?: string[], exclude_tags?: string[], include_auto?: boolean }} opts Limit is clamped to 1..100 (default 20).
     */
    search({ query, type, workspace, limit = 20, scope, tags = [], exclude_tags = [], include_auto } = {}) {
      if (typeof query !== "string" || !query.trim()) return { ok: false, error: "query is required" };
      query = query.trim();
      if (![tags, exclude_tags].every(list => Array.isArray(list) && list.length <= 64 && list.every(tag => typeof tag === "string" && tag.trim()))) {
        return { ok: false, error: "tags and exclude_tags must be arrays of non-empty strings (maximum 64)" };
      }
      if (include_auto !== undefined && typeof include_auto !== "boolean") {
        return { ok: false, error: "include_auto must be a boolean" };
      }
      limit = typeof limit === "number" && Number.isFinite(limit) ? Math.floor(limit) : 20;
      limit = Math.max(1, Math.min(limit, 100));
      const fetchLimit = Math.min(limit * 3, 300);
      const tokens = [...new Set(query.match(/[\p{L}\p{N}]+/gu) ?? [])];
      if (tokens.length > 64) return { ok: false, error: "query must contain at most 64 terms" };

      // Do not change list/read/digest or exclude all working/episodic entries.
      // Explicit file-change lookup is also used by the background security scan.
      // Omitted include_auto keeps that legacy path; explicit false always wins.
      const includeAuto = include_auto === true ||
        (include_auto === undefined && /^file-changed(?:$|[-/\\])/i.test(query));
      const conditions = [];
      const params = [];
      if (type) { conditions.push("m.type = ?"); params.push(type); }
      if (workspace) { conditions.push("m.workspace = ?"); params.push(workspace); }
      if (scope) { conditions.push("m.scope = ?"); params.push(scope); }
      const tagJson = "CASE WHEN json_valid(m.tags) THEN m.tags ELSE '[]' END";
      for (const tag of new Set(tags.map(tag => tag.trim()))) {
        conditions.push(`EXISTS (SELECT 1 FROM json_each(${tagJson}) t WHERE t.value = ?)`);
        params.push(tag);
      }
      for (const tag of new Set(exclude_tags.map(tag => tag.trim()))) {
        conditions.push(`NOT EXISTS (SELECT 1 FROM json_each(${tagJson}) t WHERE t.value = ?)`);
        params.push(tag);
      }
      if (!includeAuto) {
        conditions.push(`NOT EXISTS (SELECT 1 FROM json_each(${tagJson}) t
          WHERE lower(t.value) IN ('auto', 'hook', 'file-change'))`);
        conditions.push("NOT (m.type = 'working' AND (m.key LIKE 'file-changed-%' OR m.key LIKE 'hook-%'))");
      }
      const filters = conditions.length ? " AND " + conditions.join(" AND ") : "";
      const decode = row => {
        let parsed;
        try { parsed = JSON.parse(row.tags || "[]"); } catch { parsed = []; }
        return { ...row, tags: Array.isArray(parsed) ? parsed : [] };
      };

      // Query exact keys independently: BM25's floor/over-fetch or graph rank
      // must never bury an exact identifier, including punctuation-only keys.
      const exact = db.prepare(`
        SELECT m.* FROM memories m WHERE m.key = ? ${filters}
        ORDER BY m.updated_at DESC, m.rowid DESC LIMIT ?
      `).all(query, ...params, limit).map(decode);
      let results = tokens.length ? null : [];

      if (fts5Available && tokens.length) {
        // Literal Unicode terms, all required. FTS syntax from user input is data.
        const ftsQuery = tokens.map(token => '"' + token + '"').join(" AND ");
        try {
          const rows = db.prepare(`
            SELECT m.*, snippet(memory_fts, 1, '<<', '>>', '...', 32) AS _snippet,
                   bm25(memory_fts) AS _bm25_score
            FROM memory_fts JOIN memories m ON m.rowid = memory_fts.rowid
            WHERE memory_fts MATCH ? ${filters}
            ORDER BY bm25(memory_fts), m.updated_at DESC, m.rowid DESC LIMIT ?
          `).all(ftsQuery, ...params, fetchLimit);
          const mapped = rows.map(row => ({ ...decode(row), _score: -row._bm25_score }));
          const cutoff = (mapped[0]?._score ?? 0) * 0.15;
          results = mapped.filter((row, index) => index === 0 || row._score >= cutoff);
        } catch (error) {
          console.warn("[memory] FTS5 search failed, falling back to token search:", error.message);
        }
      }

      if (!results) {
        // SQLite fallback has the same whole-term AND semantics as FTS, not
        // LIKE '%ui%' (which matches 'build'). Apply filters before LIMIT.
        const normalize = text => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
        const wanted = tokens.map(normalize);
        db.function("cb_memory_search_all_terms", { deterministic: true }, (key, content, rowTags) => {
          const words = new Set(normalize([key, content, rowTags].join(" ")).match(/[\p{L}\p{N}]+/gu) ?? []);
          return wanted.every(token => words.has(token)) ? 1 : 0;
        });
        results = db.prepare(`
          SELECT m.* FROM memories m
          WHERE cb_memory_search_all_terms(m.key, m.content, m.tags) = 1 ${filters}
          ORDER BY m.updated_at DESC, m.rowid DESC LIMIT ?
        `).all(...params, fetchLimit).map(decode);

        // Retain the existing graph tie-breaker, but only among matching rows.
        if (knowledgeGraph && results.length > 1) {
          try {
            const ranks = knowledgeGraph.pageRank();
            let maxRank = 0;
            for (const score of ranks?.values() ?? []) maxRank = Math.max(maxRank, score);
            if (maxRank > 0) {
              results = results.map((row, index) => ({
                ...row, _combinedScore: Math.round((0.7 * (1 - index / results.length) +
                  0.3 * ((ranks.get(row.id) || 0) / maxRank)) * 1000) / 1000,
              })).sort((a, b) => b._combinedScore - a._combinedScore);
            }
          } catch {}
        }
      }
      const byId = new Map(results.map(row => [row.id, row]));
      const exactIds = new Set(exact.map(row => row.id));
      results = [...exact.map(row => byId.get(row.id) ?? row), ...results.filter(row => !exactIds.has(row.id))].slice(0, limit);
      return { ok: true, memories: results, count: results.length };
    },

    /**
     * List memories with optional filters.
     * When scope is NOT specified, lists across all scopes.
     * @param {{ type?: string, agent_id?: string, workspace?: string, limit?: number, offset?: number, scope?: 'project'|'local'|'user' }} opts
     */
    list({ type, agent_id, workspace, limit = 50, offset = 0, scope } = {}) {
      const rows = stmts.list.all({
        type: type || null,
        agent_id: agent_id || null,
        workspace: workspace || null,
        limit,
        offset,
        scope: scope || null,
      });
      return {
        ok: true,
        memories: rows.map((r) => ({ ...r, tags: JSON.parse(r.tags || "[]") })),
        count: rows.length,
      };
    },

    /**
     * Delete a memory by id or key.
     * @param {{ id?: string, key?: string, workspace?: string }} opts
     */
    delete({ id, key, workspace }) {
      if (id) {
        const result = stmts.deleteById.run(id);
        return { ok: true, deleted: result.changes > 0 };
      }
      if (key) {
        const result = stmts.deleteByKey.run(key, workspace || null);
        return { ok: true, deleted: result.changes > 0 };
      }
      return { ok: false, error: "id or key is required" };
    },

    /**
     * Moves a memory to a different scope.
     * @param {{ id: string, targetScope: 'project'|'local'|'user' }} opts
     */
    memoryTransfer({ id, targetScope }) {
        if (!id || !targetScope) return { ok: false, error: "id and targetScope are required" };
        const result = db.prepare("UPDATE memories SET scope = ? WHERE id = ?").run(targetScope, id);
        return { ok: true, updated: result.changes > 0 };
    },

    /**
     * Get memory statistics.
     * @param {{ workspace?: string }} opts
     */
    stats({ workspace } = {}) {
      const rows = stmts.stats.all({ workspace: workspace || null });
      const total = stmts.totalCount.get({ workspace: workspace || null });
      const byType = {};
      for (const r of rows) {
        byType[r.type] = { count: r.count, totalBytes: r.total_bytes };
      }
      const pageCount = db.pragma("page_count", { simple: true });
      const pageSize = db.pragma("page_size", { simple: true });
      const freelist = db.pragma("freelist_count", { simple: true });
      return {
        ok: true,
        total: total.total,
        byType,
        database: {
          schemaVersion: db.pragma("user_version", { simple: true }),
          sizeBytes: Number(pageCount) * Number(pageSize),
          reclaimableBytes: Number(freelist) * Number(pageSize),
          journalMode: db.pragma("journal_mode", { simple: true }),
          fts5: fts5Available,
        },
      };
    },

    maintain({ maxWorkingAgeDays = 7, maxWorkingCount = 500, optimize = true } = {}) {
      const days = Math.max(1, Math.min(Number(maxWorkingAgeDays) || 7, 365));
      const count = Math.max(50, Math.min(Number(maxWorkingCount) || 500, 10_000));
      const result = this.autoPrune({ maxWorkingAge: days * 86400, maxWorkingCount: count });
      if (!result.ok) return result;
      if (optimize) db.exec("PRAGMA optimize");
      return { ...result, policy: { maxWorkingAgeDays: days, maxWorkingCount: count } };
    },

    // ── Pattern Management ────────────────────────────────────────────────────

    /**
     * Save a learned pattern.
     * @param {{ pattern_type: string, description: string, source_trajectory?: string, quality_score?: number }} opts
     */
    writePattern({ pattern_type, description, source_trajectory, quality_score = 0.5 }) {
      if (!pattern_type || !description) return { ok: false, error: "pattern_type and description are required" };
      const id = genPatternId();
      stmts.insertPattern.run({
        id,
        pattern_type,
        description,
        source_trajectory: source_trajectory || null,
        quality_score,
      });
      return { ok: true, id };
    },

    /**
     * List patterns.
     * @param {{ pattern_type?: string, limit?: number }} opts
     */
    listPatterns({ pattern_type, limit = 20 } = {}) {
      const rows = stmts.listPatterns.all({ pattern_type: pattern_type || null, limit });
      return { ok: true, patterns: rows, count: rows.length };
    },

    /**
     * Update pattern quality score after a successful use.
     * @param {{ id: string, quality_score: number }} opts
     */
    updatePatternScore({ id, quality_score }) {
      stmts.updatePatternScore.run({ id, quality_score });
      return { ok: true };
    },

    /**
     * Delete a pattern.
     * @param {{ id: string }} opts
     */
    deletePattern({ id }) {
      stmts.deletePattern.run(id);
      return { ok: true };
    },

    // ── Short-term Pattern Management ─────────────────────────────────────────
    // Short-term patterns are session-level. When usage_count >= 3 && quality >= 0.6,
    // they get promoted to the long-term patterns table.

    /**
     * Write a short-term pattern (session-level).
     */
    writeShortTermPattern({ pattern_type, description, domain, session_id, trajectory_id, metadata }) {
      if (!pattern_type || !description) return { ok: false, error: "pattern_type and description required" };
      const id = `stp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      stmts.insertShortTermPattern.run({
        id,
        pattern_type,
        description,
        domain: domain || "general",
        embedding: null,
        quality: 0.5,
        usage_count: 0,
        success_count: 0,
        session_id: session_id || null,
        trajectory_id: trajectory_id || null,
        metadata: metadata ? JSON.stringify(metadata) : null,
      });
      return { ok: true, id };
    },

    /**
     * Record a successful use of a short-term pattern.
     */
    recordShortTermSuccess({ id }) {
      stmts.updateShortTermSuccess.run(id);
      return this._maybePromote(id);
    },

    /**
     * Record a failed use of a short-term pattern.
     */
    recordShortTermFailure({ id }) {
      stmts.updateShortTermFailure.run(id);
      return { ok: true };
    },

    /**
     * List short-term patterns.
     */
    listShortTermPatterns({ pattern_type, limit = 50 } = {}) {
      const rows = stmts.listShortTermPatterns.all({ pattern_type: pattern_type || null, limit });
      return { ok: true, patterns: rows, count: rows.length };
    },

    /**
     * Check if a short-term pattern qualifies for promotion, and promote if so.
     * Promotion criteria: usage_count >= 3 AND quality >= 0.6
     * @private
     */
    _maybePromote(stpId) {
      const row = db.prepare("SELECT * FROM short_term_patterns WHERE id = ?").get(stpId);
      if (!row) return { ok: false, error: "not found" };

      const PROMOTION_USAGE = 3;
      const PROMOTION_QUALITY = 0.6;

      if (row.usage_count >= PROMOTION_USAGE && row.quality >= PROMOTION_QUALITY) {
        // Promote to long-term patterns table
        const ltId = `lt_${row.id}`;
        this.writePattern({
          pattern_type: row.pattern_type,
          description: row.description,
          source_trajectory: row.trajectory_id || null,
          quality_score: row.quality,
        });
        // Remove from short-term
        stmts.deleteShortTermPattern.run(stpId);
        return { ok: true, promoted: true, longTermId: ltId, quality: row.quality };
      }
      return { ok: true, promoted: false, quality: row.quality, usage: row.usage_count };
    },

    /**
     * Promote all qualifying short-term patterns to long-term.
     * Called periodically (every 30 min via bridge).
     */
    promoteShortTermPatterns() {
      const promotable = stmts.getPromotableShortTerm.all();
      let promoted = 0;
      for (const row of promotable) {
        this.writePattern({
          pattern_type: row.pattern_type,
          description: row.description,
          source_trajectory: row.trajectory_id || null,
          quality_score: row.quality,
        });
        stmts.deleteShortTermPattern.run(row.id);
        promoted++;
      }
      return { ok: true, promoted, remaining: stmts.countShortTerm.get().count };
    },

    /**
     * Prune old short-term patterns that didn't qualify for promotion.
     */
    pruneShortTermPatterns() {
      const result = stmts.pruneOldShortTerm.run();
      return { ok: true, pruned: result.changes };
    },

    // ── Trajectory Tracking ──────────────────────────────────────────────────

    /**
     * Record a trajectory (sequence of actions for a task).
     * @param {{ session_id?: string, agent_id?: string, workspace?: string, task_type?: string, steps: Array, outcome: string, outcome_detail?: string, duration_ms?: number, tool_calls?: number }} opts
     */
    recordTrajectory({ session_id, agent_id, workspace, task_type, steps = [], outcome = "unknown", outcome_detail, duration_ms, tool_calls = 0 }) {
      const id = `traj_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      stmts.insertTrajectory.run({
        id,
        session_id: session_id || null,
        agent_id: agent_id || null,
        workspace: workspace || null,
        task_type: task_type || null,
        steps: JSON.stringify(steps),
        outcome,
        outcome_detail: outcome_detail || null,
        duration_ms: duration_ms || null,
        tool_calls,
      });
      return { ok: true, id };
    },

    /**
     * Add a step to an existing trajectory.
     * @param {{ id: string, step: object }} opts
     */
    addTrajectoryStep({ id, step }) {
      const row = stmts.getTrajectory.get(id);
      if (!row) return { ok: false, error: "trajectory not found" };
      const steps = JSON.parse(row.steps || "[]");
      steps.push({ ...step, timestamp: Date.now() });
      db.prepare("UPDATE trajectories SET steps = ?, tool_calls = tool_calls + 1 WHERE id = ?")
        .run(JSON.stringify(steps), id);
      return { ok: true, stepsCount: steps.length };
    },

    /**
     * Update trajectory outcome.
     * @param {{ id: string, outcome: string, outcome_detail?: string, duration_ms?: number }} opts
     */
    updateTrajectory({ id, outcome, outcome_detail, duration_ms }) {
      const sets = ["outcome = @outcome"];
      const params = { id, outcome };
      if (outcome_detail) { sets.push("outcome_detail = @outcome_detail"); params.outcome_detail = outcome_detail; }
      if (duration_ms !== undefined) { sets.push("duration_ms = @duration_ms"); params.duration_ms = duration_ms; }
      db.prepare(`UPDATE trajectories SET ${sets.join(", ")} WHERE id = @id`).run(params);
      return { ok: true };
    },

    /**
     * List trajectories with filters.
     */
    listTrajectories({ session_id, agent_id, workspace, outcome, task_type, limit = 20, offset = 0 } = {}) {
      const rows = stmts.listTrajectories.all({
        session_id: session_id || null,
        agent_id: agent_id || null,
        workspace: workspace || null,
        outcome: outcome || null,
        task_type: task_type || null,
        limit,
        offset,
      });
      return {
        ok: true,
        trajectories: rows.map((r) => ({ ...r, steps: JSON.parse(r.steps || "[]") })),
        count: rows.length,
      };
    },

    /**
     * Get a single trajectory by ID.
     */
    getTrajectory({ id }) {
      const row = stmts.getTrajectory.get(id);
      if (!row) return { ok: false, error: "not found" };
      return { ok: true, trajectory: { ...row, steps: JSON.parse(row.steps || "[]") } };
    },

    /**
     * Get trajectory statistics.
     */
    trajectoryStats({ workspace } = {}) {
      const rows = stmts.trajectoryStats.all({ workspace: workspace || null });
      const byOutcome = {};
      for (const r of rows) {
        byOutcome[r.outcome] = { count: r.count, avgDurationMs: Math.round(r.avg_duration || 0), avgToolCalls: Math.round(r.avg_tool_calls || 0) };
      }
      return { ok: true, byOutcome };
    },

    /**
     * Get successful trajectories for pattern extraction.
     */
    getSuccessfulTrajectories({ task_type, limit = 10 } = {}) {
      const rows = stmts.successfulByType.all({ task_type: task_type || null, limit });
      return {
        ok: true,
        trajectories: rows.map((r) => ({ ...r, steps: JSON.parse(r.steps || "[]") })),
        count: rows.length,
      };
    },

    /**
     * Extract patterns from successful trajectories.
     * Analyzes step sequences to find common action patterns.
     */
    extractPatterns({ task_type, minOccurrences = 2, workspace } = {}) {
      const rows = stmts.successfulByType.all({ task_type: task_type || null, limit: 50 });
      if (rows.length < minOccurrences) return { ok: true, patterns: [], message: `Need at least ${minOccurrences} successful trajectories, found ${rows.length}` };

      // Group by action sequence signature
      const signatures = new Map();
      for (const row of rows) {
        const steps = JSON.parse(row.steps || "[]");
        const actions = steps.map((s) => s.action || s.tool || "unknown").join(" → ");
        if (!actions) continue;
        const existing = signatures.get(actions) || { actions, count: 0, examples: [], avgDuration: 0, totalDuration: 0 };
        existing.count++;
        existing.examples.push(row.id);
        existing.totalDuration += row.duration_ms || 0;
        signatures.set(actions, existing);
      }

      const patterns = [];
      for (const [, sig] of signatures) {
        if (sig.count >= minOccurrences) {
          // Auto-save as a pattern
          const patternResult = this.writePattern({
            pattern_type: task_type || "general",
            description: `Action sequence (${sig.count} occurrences): ${sig.actions}`,
            source_trajectory: sig.examples.slice(0, 3).join(","),
            quality_score: Math.min(1, sig.count / 10),
          });
          patterns.push({
            actions: sig.actions,
            occurrences: sig.count,
            avgDurationMs: Math.round(sig.totalDuration / sig.count),
            patternId: patternResult.id,
          });
        }
      }

      patterns.sort((a, b) => b.occurrences - a.occurrences);
      return { ok: true, patterns, analyzed: rows.length };
    },

    /**
     * Delete a trajectory.
     */
    deleteTrajectory({ id }) {
      stmts.deleteTrajectory.run(id);
      return { ok: true };
    },

    // ── Event Sourcing ───────────────────────────────────────────────────────

    /**
     * Store an event and automatically create snapshots.
     * @param {{ aggregate_id: string, aggregate_type?: string, event_type: string, payload: object, metadata?: object }} opts
     */
    eventStore({ aggregate_id, aggregate_type = 'agent', event_type, payload, metadata = {} }) {
        if (!aggregate_id || !event_type || !payload) {
            return { ok: false, error: "aggregate_id, event_type, and payload are required" };
        }
        const runInTx = db.transaction(() => {
            const { count } = stmts.eventCount.get(aggregate_id) || { count: 0 };
            const sequence = count + 1;
            const id = genEventId();

            stmts.insertEvent.run({
                id,
                aggregate_id,
                aggregate_type,
                event_type,
                payload: JSON.stringify(payload),
                metadata: JSON.stringify(metadata),
                sequence
            });

            if (sequence % 100 === 0) {
                this.eventSnapshot({ aggregate_id });
            }
            return { ok: true, id, sequence };
        });
        return runInTx();
    },

    /**
     * Replay events for an aggregate to reconstruct its state.
     * @param {{ aggregate_id: string, from_sequence?: number }} opts
     */
    eventReplay({ aggregate_id, from_sequence = 0 }) {
        const snapshot = stmts.getLatestSnapshot.get(aggregate_id);
        let startSequence = from_sequence;
        if (snapshot && snapshot.sequence > startSequence) {
            startSequence = snapshot.sequence;
        }

        const events = stmts.getEventsByAggregate.all(aggregate_id, startSequence);

        return {
            ok: true,
            snapshot: snapshot ? { ...snapshot, state: JSON.parse(snapshot.state || '{}') } : null,
            events: events.map(e => ({
                ...e,
                payload: JSON.parse(e.payload || '{}'),
                metadata: JSON.parse(e.metadata || '{}')
            }))
        };
    },

    /**
     * List events with filters.
     * @param {{ aggregate_id?: string, event_type?: string, limit?: number }} opts
     */
    eventList({ aggregate_id, event_type, limit = 50 } = {}) {
        let rows;
        if (aggregate_id) {
            rows = db.prepare("SELECT * FROM events WHERE aggregate_id = ? ORDER BY sequence DESC LIMIT ?").all(aggregate_id, limit);
        } else if (event_type) {
            rows = stmts.getEventsByType.all(event_type, limit);
        } else {
            rows = db.prepare("SELECT * FROM events ORDER BY created_at DESC LIMIT ?").all(limit);
        }
        return {
            ok: true,
            events: rows.map(e => ({
                ...e,
                payload: JSON.parse(e.payload || '{}'),
                metadata: JSON.parse(e.metadata || '{}')
            })),
            count: rows.length
        };
    },

    /**
     * Force a snapshot of an aggregate's state.
     * @param {{ aggregate_id: string }} opts
     */
    eventSnapshot({ aggregate_id }) {
        const { snapshot, events } = this.eventReplay({ aggregate_id });
        if (!events.length && !snapshot) return { ok: false, error: "no events to snapshot" };

        let state = snapshot ? snapshot.state : {};
        let lastSequence = snapshot ? snapshot.sequence : 0;

        // Apply events to state
        for (const event of events) {
            state = { ...state, ...event.payload }; // Example reducer
            lastSequence = event.sequence;
        }

        const runInTx = db.transaction(() => {
            const id = genSnapshotId();
            const aggregate_type = events.length > 0 ? events[0].aggregate_type : (snapshot ? snapshot.aggregate_type : 'agent');
            stmts.insertSnapshot.run({
                id,
                aggregate_id,
                aggregate_type,
                state: JSON.stringify(state),
                sequence: lastSequence
            });
            stmts.pruneEvents.run(aggregate_id, lastSequence);
            return { ok: true, id, snapshotSequence: lastSequence };
        });

        return runInTx();
    },

    /**
     * Get event statistics.
     * @param {{ workspace?: string }} opts - Note: workspace is for potential future use.
     */
    eventStats({ workspace } = {}) {
        const total = db.prepare("SELECT COUNT(*) as count FROM events").get().count;
        const byAggregateType = db.prepare("SELECT aggregate_type, COUNT(*) as count FROM events GROUP BY aggregate_type").all();
        const byEventType = db.prepare("SELECT event_type, COUNT(*) as count FROM events GROUP BY event_type").all();
        return {
            ok: true,
            total,
            byAggregateType: byAggregateType.reduce((acc, row) => ({ ...acc, [row.aggregate_type]: row.count }), {}),
            byEventType: byEventType.reduce((acc, row) => ({ ...acc, [row.event_type]: row.count }), {})
        };
    },

    // ── Session History ─────────────────────────────────────────────────────

    /**
     * Save a session history entry.
     */
    saveSessionHistory({ pane_id, label, agent, model, provider_id, workspace, started_at, ended_at, duration_ms, exit_code, output_preview }) {
      const id = `sh_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      stmts.insertSessionHistory.run({
        id,
        pane_id: pane_id || null,
        label: label || null,
        agent: agent || null,
        model: model || null,
        provider_id: provider_id || null,
        workspace: workspace || null,
        started_at: started_at || null,
        ended_at: ended_at || Date.now(),
        duration_ms: duration_ms || null,
        exit_code: exit_code !== undefined ? exit_code : null,
        output_preview: output_preview || null,
      });
      return { ok: true, id };
    },

    /**
     * List session history entries.
     */
    listSessionHistory({ workspace, limit = 50, offset = 0 } = {}) {
      const rows = stmts.listSessionHistory.all({
        workspace: workspace || null,
        limit,
        offset,
      });
      return { ok: true, sessions: rows, count: rows.length };
    },

    /**
     * Get a single session history entry.
     */
    getSessionHistory({ id }) {
      const row = stmts.getSessionHistory.get(id);
      if (!row) return { ok: false, error: "not found" };
      return { ok: true, session: row };
    },

    /**
     * Delete a session history entry.
     */
    deleteSessionHistory({ id }) {
      stmts.deleteSessionHistory.run(id);
      return { ok: true };
    },

    /**
     * Clear session history.
     */
    clearSessionHistory({ workspace } = {}) {
      stmts.clearSessionHistory.run({ workspace: workspace || null });
      return { ok: true };
    },

    // ── Handoff Pattern ─────────────────────────────────────────────────────

    /**
     * Submit a handoff result from a worker pane.
     * @param {{ paneId: string, summary: string, status: string, artifacts?: string[], workspace?: string }} opts
     */
    submitHandoff({ paneId, summary, status, artifacts, workspace, evidence, output, contractStatus }) {
      if (!paneId || !summary || !status) return { ok: false, error: "paneId, summary, and status are required" };
      if (!["done", "blocked", "error"].includes(status)) return { ok: false, error: "status must be done|blocked|error" };
      const id = genHandoffId();
      stmts.insertHandoff.run({
        id,
        pane_id: paneId,
        summary,
        status,
        artifacts: JSON.stringify(artifacts || []),
        submitted_at: Date.now(),
        workspace: workspace || null,
        evidence: evidence ? JSON.stringify(evidence) : null,
        output: output === undefined ? null : JSON.stringify(output),
        contract_status: contractStatus || null,
      });
      return { ok: true, id };
    },

    /**
     * Get the latest handoff for a pane.
     * @param {{ paneId: string }} opts
     */
    getHandoff({ paneId }) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      const row = stmts.getHandoffByPane.get(paneId);
      if (!row) return { ok: false, error: "no handoff found" };
      return { ok: true, handoff: { ...row, artifacts: JSON.parse(row.artifacts || "[]"), evidence: row.evidence ? JSON.parse(row.evidence) : null } };
    },

    /**
     * List handoffs, optionally filtered by workspace.
     * @param {{ workspace?: string, limit?: number, paneIds?: string[] }} opts
     */
    listHandoffs({ workspace, limit = 50, paneIds } = {}) {
      let rows;
      if (paneIds && paneIds.length > 0) {
        // Get latest handoff for each requested paneId
        rows = [];
        for (const pid of paneIds) {
          const row = stmts.getHandoffByPane.get(pid);
          if (row) rows.push(row);
        }
      } else {
        rows = stmts.listHandoffs.all({ workspace: workspace || null, limit });
      }
      return {
        ok: true,
        handoffs: rows.map(r => ({ ...r, artifacts: JSON.parse(r.artifacts || "[]") })),
        count: rows.length,
      };
    },

    /**
     * Clear handoffs for a workspace (or all).
     * @param {{ workspace?: string }} opts
     */
    clearHandoffs({ workspace } = {}) {
      stmts.clearHandoffs.run({ workspace: workspace || null });
      return { ok: true };
    },

    // ── Agent Registry ───────────────────────────────────────────────────────

    /**
     * Upsert an agent record (insert or update on pane_id conflict).
     * @param {{ paneId: string, label?: string, role?: string, model?: string, providerId?: string, status?: string, workspace?: string }} opts
     */
    upsertAgent({ paneId, label, role, model, providerId, status = "active", workspace }) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      stmts.upsertAgent.run({
        id: genAgentId(),
        pane_id: paneId,
        label: label || null,
        role: role || "worker",
        model: model || null,
        provider_id: providerId || null,
        status,
        spawned_at: Date.now(),
        workspace: workspace || null,
      });
      return { ok: true };
    },

    /**
     * Update an agent's status (e.g. 'exited', 'active', 'busy').
     * @param {{ paneId: string, status: string }} opts
     */
    updateAgentStatus({ paneId, status }) {
      if (!paneId || !status) return { ok: false, error: "paneId and status are required" };
      const exitedAt = status === "exited" ? Date.now() : null;
      stmts.updateAgentStatus.run(status, exitedAt, paneId);
      return { ok: true };
    },

    /**
     * List agents, optionally filtered by workspace.
     * @param {{ workspace?: string, limit?: number }} opts
     */
    listAgents({ workspace, limit = 50 } = {}) {
      const rows = stmts.listAgents.all({ workspace: workspace || null, limit });
      return { ok: true, agents: rows, count: rows.length };
    },

    /**
     * Get an agent by pane ID.
     * @param {{ paneId: string }} opts
     */
    getAgent({ paneId }) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      const row = stmts.getAgentByPane.get(paneId);
      if (!row) return { ok: false, error: "not found" };
      return { ok: true, agent: row };
    },

    /**
     * Get last_seen_ts for an agent (0 if never set).
     * @param {{ paneId: string }} opts
     */
    getAgentLastSeenTs({ paneId }) {
      if (!paneId) return 0;
      try {
        const row = stmts.getAgentLastSeenTs.get(paneId);
        return row?.last_seen_ts || 0;
      } catch { return 0; }
    },

    /**
     * Update last_seen_ts for an agent (marks digest as consumed).
     * @param {{ paneId: string, ts?: number }} opts
     */
    updateAgentLastSeenTs({ paneId, ts }) {
      if (!paneId) return;
      try {
        stmts.updateAgentLastSeenTs.run(ts || Math.floor(Date.now() / 1000), paneId);
      } catch {}
    },

    /**
     * Digest: return memories + handoffs created since a timestamp.
     * Merges both sources, sorts by created_at ASC, returns max `limit` items.
     * @param {{ workspace?: string, since_ts?: number, limit?: number }} opts
     */
    digestSince({ workspace, since_ts, limit = 15 } = {}) {
      const ws = workspace || null;
      const ts = since_ts || 0;
      const memRows = stmts.digestMemories.all({ workspace: ws, since_ts: ts, limit });
      const hoffRows = stmts.digestHandoffs.all({ workspace: ws, since_ts: ts, limit });
      // Merge + sort by created_at ASC
      const merged = [...memRows, ...hoffRows].sort((a, b) => a.created_at - b.created_at).slice(0, limit);
      // Format concise digest lines
      const lines = merged.map(row => {
        if (row.source === "handoff") {
          const label = row.agent_id ? row.agent_id.slice(0, 8) : "?";
          const preview = (row.content || "").slice(0, 120);
          return `[handoff] ${label} → ${row.type}: ${preview}`;
        }
        // memory
        const agent = row.agent_id || "system";
        const tags = row.tags && row.tags !== "[]" ? ` (${row.tags})` : "";
        const isFileChange = (row.key || "").startsWith("file-changed-");
        if (isFileChange) {
          const filePath = row.key.replace("file-changed-", "");
          return `[file-change] ${filePath} mudou`;
        }
        const preview = (row.content || "").slice(0, 100);
        return `[${row.type}] ${agent} → ${row.key}${tags}: ${preview}`;
      });
      return { ok: true, items: merged, lines, count: merged.length, since_ts: ts };
    },

    // ── Agent Messages ───────────────────────────────────────────────────────

    /**
     * Save an agent message to the database.
     * @param {{ fromPane: string, toPane: string, content: string, type?: string, taskId?: string, parentId?: string, workspace?: string }} opts
     */
    saveAgentMessage({ fromPane, toPane, content, type, taskId, parentId, workspace }) {
      if (!fromPane || !toPane || !content) return { ok: false, error: "fromPane, toPane, and content are required" };
      const id = `amsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      stmts.insertAgentMessage.run({
        id,
        from_pane: fromPane,
        to_pane: toPane,
        content,
        type: type || "update",
        task_id: taskId || null,
        parent_id: parentId || null,
        workspace: workspace || null,
      });
      return { ok: true, id };
    },

    /**
     * Get messages for a pane.
     * @param {{ paneId: string, unreadOnly?: boolean, workspace?: string, limit?: number }} opts
     */
    getAgentMessages({ paneId, unreadOnly = false, workspace, limit = 50 } = {}) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      const rows = stmts.getAgentMessages.all({
        to_pane: paneId,
        workspace: workspace || null,
        unread_only: unreadOnly ? 1 : 0,
        limit,
      });
      return { ok: true, messages: rows, count: rows.length };
    },

    /** Return both sides of a durable conversation, oldest first. */
    getAgentConversation({ paneId, workspace, limit = 200 } = {}) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      const safeLimit = Math.max(1, Math.min(Number(limit) || 200, 500));
      const rows = db.prepare(`
        SELECT * FROM agent_messages WHERE rowid IN (
          SELECT rowid FROM agent_messages
          WHERE (from_pane = @pane_id OR to_pane = @pane_id)
            AND (@workspace IS NULL OR workspace = @workspace)
          ORDER BY created_at DESC, rowid DESC
          LIMIT @limit
        ) ORDER BY created_at ASC, rowid ASC
      `).all({ pane_id: paneId, workspace: workspace || null, limit: safeLimit });
      return { ok: true, messages: rows, count: rows.length };
    },

    /**
     * Return the durable communication stream for a workspace. The renderer
     * uses this as the operational timeline; unlike getAgentMessages it is not
     * tied to one recipient pane.
     */
    listAgentMessages({ workspace, limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
      const rows = db.prepare(`
        SELECT * FROM agent_messages
        WHERE (@workspace IS NULL OR workspace = @workspace)
        ORDER BY created_at DESC LIMIT @limit
      `).all({ workspace: workspace || null, limit: safeLimit });
      return { ok: true, messages: rows, count: rows.length };
    },

    /**
     * Mark a message as read.
     * @param {{ id: string }} opts
     */
    markMessageRead({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      stmts.markMessageRead.run(id);
      return { ok: true };
    },

    // ── Kanban Tasks ─────────────────────────────────────────────────────────

    /**
     * Create a kanban task.
     * @param {{ title: string, description?: string, column?: string, priority?: string, assigned_to?: string, workspace?: string, mission_id?: string, local_owner_pid?: number }} opts
     */
    createKanbanTask({ title, description = "", column = "inbox", priority = "normal", assigned_to, workspace, mission_id, local_owner_pid }) {
      if (!title) return { ok: false, error: "title is required" };
      const validColumns = ["inbox", "assigned", "in_progress", "review", "done"];
      if (!validColumns.includes(column)) return { ok: false, error: `column must be one of: ${validColumns.join(", ")}` };
      const id = `ktask_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      db.prepare(`
        INSERT INTO kanban_tasks (id, title, description, column_name, priority, assigned_to, workspace, mission_id, local_owner_pid)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, title, description, column, priority, assigned_to || null, workspace || null, mission_id || null, local_owner_pid ?? null);
      return { ok: true, id, column };
    },

    listUnfinishedLocalTaskOwners() {
      return db.prepare(`
        SELECT DISTINCT local_owner_pid AS pid FROM kanban_tasks
        WHERE local_owner_pid IS NOT NULL AND column_name IN ('assigned', 'in_progress')
      `).all().map(({ pid }) => pid);
    },

    interruptUnfinishedLocalTasks(pid, taskResult) {
      db.prepare(`
        UPDATE kanban_tasks
        SET column_name = 'done', result = ?, updated_at = unixepoch(), completed_at = unixepoch()
        WHERE local_owner_pid = ? AND column_name IN ('assigned', 'in_progress')
      `).run(taskResult, pid);
    },

    /**
     * Move a kanban task to a different column.
     * @param {{ id: string, column: string }} opts
     */
    moveKanbanTask({ id, column }) {
      if (!id || !column) return { ok: false, error: "id and column are required" };
      const validColumns = ["inbox", "assigned", "in_progress", "review", "done"];
      if (!validColumns.includes(column)) return { ok: false, error: `column must be one of: ${validColumns.join(", ")}` };
      const completedAt = column === "done" ? Math.floor(Date.now() / 1000) : null;
      const result = db.prepare(
        `UPDATE kanban_tasks SET column_name = ?, updated_at = unixepoch(), completed_at = ? WHERE id = ?`
      ).run(column, completedAt, id);
      if (result.changes === 0) return { ok: false, error: "task not found" };
      return { ok: true, column };
    },

    /**
     * List kanban tasks with optional filters.
     * @param {{ column?: string, assigned_to?: string, workspace?: string, limit?: number }} opts
     */
    listKanbanTasks({ column, assigned_to, workspace, limit = 50, mission_id } = {}) {
      let query = "SELECT * FROM kanban_tasks WHERE 1=1";
      const params = [];
      if (column) { query += " AND column_name = ?"; params.push(column); }
      if (assigned_to) { query += " AND assigned_to = ?"; params.push(assigned_to); }
      if (workspace) {
        // Windows workspace spellings share identity across drive/UNC slash
        // and ASCII case variants. POSIX paths remain byte-for-byte exact.
        // Keep filtering in SQL before ORDER/LIMIT; never fetch global tasks
        // and filter them in JavaScript (which can also truncate valid rows).
        const windowsPath = /^[a-z]:[\\/]/i.test(workspace) || /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(workspace);
        if (windowsPath) {
          query += ` AND (
            (substr(workspace, 2, 1) = ':' AND substr(workspace, 3, 1) IN ('/', char(92)))
            OR substr(workspace, 1, 2) IN ('//', char(92) || char(92))
          ) AND lower(rtrim(replace(workspace, char(92), '/'), '/')) = lower(?)`;
          params.push(workspace.replace(/\\/g, "/").replace(/\/+$/, ""));
        } else {
          query += " AND workspace = ?";
          params.push(workspace);
        }
      }
      if (mission_id) { query += " AND mission_id = ?"; params.push(mission_id); }
      query += " ORDER BY updated_at DESC LIMIT ?";
      params.push(limit);
      const rows = db.prepare(query).all(...params);
      return { ok: true, tasks: rows, count: rows.length };
    },

    /**
     * Complete a kanban task with optional result.
     * @param {{ id: string, result?: string }} opts
     */
    completeKanbanTask({ id, result: taskResult }) {
      if (!id) return { ok: false, error: "id is required" };
      const res = db.prepare(
        `UPDATE kanban_tasks SET column_name = 'done', result = ?, updated_at = unixepoch(), completed_at = unixepoch() WHERE id = ?`
      ).run(taskResult || null, id);
      if (res.changes === 0) return { ok: false, error: "task not found" };
      return { ok: true, column: "done" };
    },

    /**
     * Assign a kanban task to a pane/agent.
     * @param {{ id: string, paneId: string }} opts
     */
    assignKanbanTask({ id, paneId }) {
      if (!id || !paneId) return { ok: false, error: "id and paneId are required" };
      const res = db.prepare(
        `UPDATE kanban_tasks SET assigned_to = ?, column_name = 'assigned', updated_at = unixepoch() WHERE id = ?`
      ).run(paneId, id);
      if (res.changes === 0) return { ok: false, error: "task not found" };
      return { ok: true, assigned_to: paneId };
    },

    /**
     * Delete a kanban task.
     * @param {{ id: string }} opts
     */
    deleteKanbanTask({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      const res = db.prepare("DELETE FROM kanban_tasks WHERE id = ?").run(id);
      return { ok: true, deleted: res.changes > 0 };
    },

    // ── Mission Methods ───────────────────────────────────────────────────

    /**
     * Create a mission.
     * @param {{ title: string, summary?: string, worktreePath?: string, workspace?: string }} opts
     */
    createMission({ title, summary = "", worktreePath, workspace }) {
      if (!title) return { ok: false, error: "title is required" };
      const id = `mission_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      db.prepare(`
        INSERT INTO missions (id, title, summary, worktreePath, workspace)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, title, summary, worktreePath || null, workspace || null);
      return { ok: true, id };
    },

    /**
     * Get a mission by ID.
     * @param {{ id: string }} opts
     */
    getMission({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      const row = db.prepare("SELECT * FROM missions WHERE id = ?").get(id);
      if (!row) return { ok: false, error: "mission not found" };
      return { ok: true, mission: row };
    },

    /**
     * List missions with optional filters.
     * @param {{ status?: string, workspace?: string, limit?: number }} opts
     */
    listMissions({ status, workspace, limit = 50 } = {}) {
      let query = "SELECT * FROM missions WHERE 1=1";
      const params = [];
      if (status) { query += " AND status = ?"; params.push(status); }
      if (workspace) { query += " AND workspace = ?"; params.push(workspace); }
      query += " ORDER BY updated_at DESC LIMIT ?";
      params.push(limit);
      const rows = db.prepare(query).all(...params);
      return { ok: true, missions: rows, count: rows.length };
    },

    /**
     * Update a mission.
     * @param {{ id: string, updates: { title?: string, summary?: string, worktreePath?: string, status?: string, metadata?: string } }} opts
     */
    updateMission({ id, updates }) {
      if (!id) return { ok: false, error: "id is required" };
      if (!updates || Object.keys(updates).length === 0) return { ok: false, error: "updates required" };
      const validStatuses = ["active", "paused", "completed", "abandoned"];
      if (updates.status && !validStatuses.includes(updates.status)) {
        return { ok: false, error: `status must be one of: ${validStatuses.join(", ")}` };
      }
      const sets = [];
      const params = [];
      for (const [key, val] of Object.entries(updates)) {
        if (["title", "summary", "worktreePath", "status", "metadata"].includes(key)) {
          sets.push(`${key === "worktreePath" ? "worktreePath" : key} = ?`);
          params.push(val);
        }
      }
      if (sets.length === 0) return { ok: false, error: "no valid fields to update" };
      sets.push("updated_at = unixepoch()");
      params.push(id);
      const result = db.prepare(`UPDATE missions SET ${sets.join(", ")} WHERE id = ?`).run(...params);
      if (result.changes === 0) return { ok: false, error: "mission not found" };
      return { ok: true };
    },

    /**
     * Delete a mission.
     * @param {{ id: string }} opts
     */
    deleteMission({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      const res = db.prepare("DELETE FROM missions WHERE id = ?").run(id);
      return { ok: true, deleted: res.changes > 0 };
    },

    // ── Actor Role & Mission Methods ───────────────────────────────────────

    /**
     * Set or update actor role and mission association.
     * Does UPDATE first; if 0 rows changed, does INSERT (actor may not be registered yet).
     * @param {{ paneId: string, role: string, missionId?: string }} opts
     */
    setActorRole({ paneId, role, missionId }) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      if (!role) return { ok: false, error: "role is required" };
      try {
        const result = db.prepare(`
          UPDATE actor_registry
          SET role = ?, mission_id = COALESCE(?, mission_id), time_updated = unixepoch()
          WHERE pane_id = ?
        `).run(role, missionId || null, paneId);
        if (result.changes === 0) {
          // Actor not yet in registry — insert minimal row
          db.prepare(`
            INSERT INTO actor_registry (pane_id, role, mission_id, status)
            VALUES (?, ?, ?, 'idle')
          `).run(paneId, role, missionId || null);
        }
        return { ok: true, paneId, role, missionId: missionId || null };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * Get actor role and mission association.
     * @param {{ paneId: string }} opts
     */
    getActorRole({ paneId }) {
      if (!paneId) return { ok: false, error: "paneId is required" };
      try {
        const row = db.prepare(
          "SELECT role, mission_id, status FROM actor_registry WHERE pane_id = ?"
        ).get(paneId);
        if (!row) return { ok: false, error: "actor not found" };
        return { ok: true, role: row.role, missionId: row.mission_id, status: row.status };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * Find active orchestrator(s) for a mission or workspace.
     * @param {{ missionId?: string, workspace?: string }} opts
     */
    findOrchestrator({ missionId, workspace } = {}) {
      try {
        let query = "SELECT pane_id FROM actor_registry WHERE role = 'orchestrator' AND status IN ('pending', 'running', 'idle')";
        const params = [];
        if (missionId) {
          query += " AND mission_id = ?";
          params.push(missionId);
        } else if (workspace) {
          query += " AND workspace = ?";
          params.push(workspace);
        }
        const rows = db.prepare(query).all(...params);
        return { ok: true, orchestrators: rows.map(r => r.pane_id), count: rows.length };
      } catch (err) {
        return { ok: false, error: err.message, orchestrators: [], count: 0 };
      }
    },

    /**
     * Resolve the most recently updated active mission for a workspace.
     * @param {{ workspace?: string }} opts
     */
    resolveActiveMission({ workspace } = {}) {
      try {
        let query = "SELECT * FROM missions WHERE status = 'active'";
        const params = [];
        if (workspace) {
          query += " AND workspace = ?";
          params.push(workspace);
        }
        query += " ORDER BY updated_at DESC LIMIT 1";
        const row = db.prepare(query).get(...params);
        return { ok: true, mission: row || null };
      } catch (err) {
        return { ok: false, error: err.message, mission: null };
      }
    },

    // ── Notifications ─────────────────────────────────────────────────────────

    /**
     * Create a new notification.
     * @param {{ type: string, title: string, body?: string, level?: string, provider?: string }} opts
     * @returns {{ ok: boolean, id: string }}
     */
    createNotification({ type, title, body, level, provider }) {
      if (!type || !title) return { ok: false, error: "type and title are required" };
      const id = genId();
      stmts.insertNotification.run({
        id, type, title, body: body || null, level: level || "info",
        provider: provider || null,
      });
      return { ok: true, id };
    },

    /**
     * List notifications, most recent first.
     * @param {{ limit?: number }} opts
     */
    listNotifications({ limit = 50 } = {}) {
      const rows = stmts.listNotifications.all({ limit });
      return { ok: true, notifications: rows, count: rows.length };
    },

    /**
     * Get unread notification count.
     */
    unreadNotificationCount() {
      const row = stmts.unreadNotificationCount.get();
      return { ok: true, count: row ? row.count : 0 };
    },

    /**
     * Mark a notification as read.
     * @param {{ id: string }} opts
     */
    markNotificationRead({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      stmts.markNotificationRead.run(id);
      return { ok: true };
    },

    /**
     * Mark all notifications as read.
     */
    markAllNotificationsRead() {
      stmts.markAllNotificationsRead.run();
      return { ok: true };
    },

    /**
     * Delete a notification.
     * @param {{ id: string }} opts
     */
    deleteNotification({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      stmts.deleteNotification.run(id);
      return { ok: true };
    },

    /**
     * Clear all notifications.
     */
    clearNotifications() {
      stmts.clearNotifications.run();
      return { ok: true };
    },

    /**
     * Get the raw better-sqlite3 Database instance.
     * Used by services that need direct SQL access (e.g., OAuth token storage).
     */
    get db() { return db; },

    /**
     * Close the database connection.
     */
    close() {
      if (knowledgeGraph) {
        try { knowledgeGraph.close(); } catch {}
      }
      db.close();
    },

    // ── Knowledge Graph Methods ───────────────────────────────────────────

    /**
     * Get a memory node and its graph neighbors.
     * @param {{ id: string }} opts
     */
    memoryGraph({ id }) {
      if (!knowledgeGraph) return { ok: false, error: "knowledge graph not available" };
      if (!id) return { ok: false, error: "id is required" };
      try {
        const graph = knowledgeGraph.getMemoryGraph(id);
        return { ok: true, ...graph };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    /**
     * Get PageRank scores for all memories.
     * @param {{ workspace?: string }} opts
     */
    memoryRank({ workspace } = {}) {
      if (!knowledgeGraph) return { ok: false, error: "knowledge graph not available" };
      try {
        const ranks = knowledgeGraph.pageRank();
        const ranked = [];
        for (const [memoryId, score] of ranks) {
          // Optionally filter by workspace
          if (workspace) {
            try {
              const row = stmts.getById.get(memoryId);
              if (row && row.workspace && row.workspace !== workspace) continue;
            } catch {}
          }
          ranked.push({ id: memoryId, score: Math.round(score * 10000) / 10000 });
        }
        ranked.sort((a, b) => b.score - a.score);
        return { ok: true, ranks: ranked, count: ranked.length };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    /**
     * Find memories similar to a given memory using TF-IDF cosine similarity.
     * @param {{ id: string, limit?: number }} opts
     */
    memorySimilar({ id, limit = 10 }) {
      if (!knowledgeGraph) return { ok: false, error: "knowledge graph not available" };
      if (!id) return { ok: false, error: "id is required" };
      try {
        const similar = knowledgeGraph.findSimilar(id, limit);
        return { ok: true, similar, count: similar.length };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    // ── Actor Registry API (MiMo-inspired) ────────────────────────────────────

    /**
     * Register a pane in the actor registry. Called on pane spawn.
     */
    actorRegister({ paneId, parentPaneId, agent, label, description, workspace, cwd, providerId, model, role, missionId }) {
      try {
        const now = Date.now();
        db.prepare(`
          INSERT OR REPLACE INTO actor_registry
            (pane_id, parent_pane_id, agent, label, description, status, workspace, cwd, provider_id, model, role, mission_id, time_created, time_updated, last_turn_time)
          VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(paneId, parentPaneId || null, agent || null, label || null, description || null,
               workspace || null, cwd || null, providerId || null, model || null,
               role || 'worker', missionId || null, now, now, now);
        return { ok: true };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Update actor status. Called on pane state changes.
     */
    actorUpdateStatus({ paneId, status, lastOutcome, lastError }) {
      try {
        const now = Date.now();
        const isTerminal = status === 'idle' && lastOutcome !== undefined;
        db.prepare(`
          UPDATE actor_registry
          SET status = ?, last_outcome = ?, last_error = ?,
              time_updated = ?, time_completed = ?
          WHERE pane_id = ?
        `).run(status, lastOutcome || null, lastError || null,
               now, isTerminal ? now : null, paneId);
        return { ok: true };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Increment turn count + update last_turn_time. Called when pane produces output.
     */
    actorUpdateTurn({ paneId }) {
      try {
        const now = Date.now();
        db.prepare(`
          UPDATE actor_registry
          SET turn_count = turn_count + 1, last_turn_time = ?, status = 'running', time_updated = ?
          WHERE pane_id = ?
        `).run(now, now, paneId);
        return { ok: true };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Get actor metadata (JSON stored in metadata column).
     */
    actorGetMetadata({ paneId }) {
      try {
        const row = db.prepare("SELECT metadata FROM actor_registry WHERE pane_id = ?").get(paneId);
        if (!row) return { ok: false, error: "actor not found" };
        let meta = {};
        try { meta = JSON.parse(row.metadata || "{}"); } catch {}
        return { ok: true, metadata: meta };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Set (merge) actor metadata. Pass partial object to merge with existing.
     */
    actorSetMetadata({ paneId, metadata }) {
      try {
        const row = db.prepare("SELECT metadata FROM actor_registry WHERE pane_id = ?").get(paneId);
        let existing = {};
        try { existing = JSON.parse(row?.metadata || "{}"); } catch {}
        const merged = { ...existing, ...metadata };
        db.prepare("UPDATE actor_registry SET metadata = ?, time_updated = ? WHERE pane_id = ?")
          .run(JSON.stringify(merged), Date.now(), paneId);
        return { ok: true, metadata: merged };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Get a single actor by paneId.
     */
    actorGet({ paneId }) {
      try {
        const row = db.prepare(`SELECT * FROM actor_registry WHERE pane_id = ?`).get(paneId);
        return { ok: true, actor: row || null };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * List actors. Optionally filter by workspace, status, or parentPaneId.
     */
    actorList({ workspace, status, parentPaneId, includeTerminal = false } = {}) {
      try {
        const conds = [];
        const params = [];
        if (workspace) { conds.push('workspace = ?'); params.push(workspace); }
        if (status) { conds.push('status = ?'); params.push(status); }
        if (parentPaneId !== undefined) { conds.push('parent_pane_id = ?'); params.push(parentPaneId || null); }
        if (!includeTerminal) {
          conds.push("(status != 'idle' OR last_outcome IS NULL)");
        }
        const where = conds.length > 0 ? 'WHERE ' + conds.join(' AND ') : '';
        const rows = db.prepare(`SELECT * FROM actor_registry ${where} ORDER BY time_created DESC`).all(...params);
        return { ok: true, actors: rows };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Get children of a given pane (for cancel cascade).
     */
    actorListChildren({ parentPaneId }) {
      try {
        const rows = db.prepare(`SELECT * FROM actor_registry WHERE parent_pane_id = ?`).all(parentPaneId);
        return { ok: true, actors: rows };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Detect stuck actors (running but no turn for > thresholdMs).
     */
    actorDetectStuck({ thresholdMs = 5 * 60 * 1000 } = {}) {
      try {
        const cutoff = Date.now() - thresholdMs;
        const rows = db.prepare(`
          SELECT * FROM actor_registry
          WHERE status = 'running' AND last_turn_time <= ?
        `).all(cutoff);
        return { ok: true, stuck: rows };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Render a summary of active actors for agent system prompt injection.
     */
    actorRenderForAgent({ workspace } = {}) {
      try {
        const params = workspace ? [workspace] : [];
        const where = workspace ? "WHERE workspace = ? AND status IN ('pending','running')" : "WHERE status IN ('pending','running')";
        const rows = db.prepare(`SELECT * FROM actor_registry ${where} ORDER BY time_created DESC`).all(...params);
        if (rows.length === 0) return { ok: true, text: '' };
        const now = Date.now();
        const lines = ['## Active Workers'];
        lines.push('');
        lines.push(`You have ${rows.length} active worker(s) in this session.`);
        lines.push('');
        for (const r of rows) {
          const idleMs = now - r.last_turn_time;
          const idleStr = idleMs < 60000 ? `${Math.floor(idleMs/1000)}s` : `${Math.floor(idleMs/60000)}m`;
          const parentInfo = r.parent_pane_id ? ` (child of ${r.parent_pane_id.slice(0,8)})` : '';
          lines.push(`- pane_id: ${r.pane_id} — ${r.label || r.agent || 'worker'} [${r.status}, last activity ${idleStr} ago]${parentInfo}`);
          if (r.description) lines.push(`  task: ${r.description}`);
        }
        return { ok: true, text: lines.join('\n') };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    // ── Stuck Detection Scanner (MiMo-inspired) ─────────────────────────────
    // Periodically scans for actors stuck in 'running' state with no recent turns.
    // Threshold: 5 minutes (configurable). Marks stuck actors and fires callback.
    _stuckScanner: null,
    _onStuckDetected: null,

    /**
     * Start the stuck detection scanner. Runs every intervalMs.
     * @param {number} intervalMs - Scan interval (default: 60000 = 60s)
     * @param {function} onStuck - Callback when stuck actors found: (stuckActors) => void
     */
    actorStartStuckScanner(intervalMs = 60000, onStuck = null) {
      const STUCK_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes
      if (this._stuckScanner) clearInterval(this._stuckScanner);
      this._onStuckDetected = onStuck;
      this._stuckScanner = setInterval(() => {
        try {
          const cutoff = Date.now() - STUCK_THRESHOLD_MS;
          const stuckActors = db.prepare(`
            SELECT * FROM actor_registry
            WHERE status = 'running' AND last_turn_time <= ?
          `).all(cutoff);

          for (const actor of stuckActors) {
            const stuckDuration = Date.now() - actor.last_turn_time;
            const stuckSec = Math.floor(stuckDuration / 1000);
            db.prepare(`
              UPDATE actor_registry
              SET status = 'stuck', last_error = ?, time_updated = ?
              WHERE pane_id = ?
            `).run(`stuck: no activity for ${stuckSec}s`, Date.now(), actor.pane_id);
          }

          if (stuckActors.length > 0 && this._onStuckDetected) {
            this._onStuckDetected(stuckActors.map(a => ({
              ...a,
              stuckDuration: Date.now() - a.last_turn_time,
            })));
          }
        } catch (e) {
          // Scanner errors should never crash the app
        }
      }, intervalMs);
    },

    /**
     * Stop the stuck detection scanner.
     */
    actorStopStuckScanner() {
      if (this._stuckScanner) {
        clearInterval(this._stuckScanner);
        this._stuckScanner = null;
      }
    },

    // ── Repeated-Step Detection (MiMo-inspired) ──────────────────────────────
    // Tracks tool call signatures per pane. If 3 consecutive identical signatures
    // are detected, the agent is considered to be in a loop.
    _stepHistory: new Map(), // paneId → [{signature, timestamp}]

    /**
     * Record a tool call step and check for repeated patterns.
     * @param {{ paneId: string, toolName: string, toolInput: any }} opts
     * @returns {{ isLooping: boolean, signature?: string, count?: number }}
     */
    recordStep({ paneId, toolName, toolInput }) {
      if (!paneId || !toolName) return { isLooping: false };

      // Stable stringify with sorted keys for deterministic comparison
      function stableStringify(value) {
        if (value === null || typeof value !== 'object') return JSON.stringify(value);
        if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
        const keys = Object.keys(value).sort();
        return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
      }

      const sig = `tool:${toolName}:${stableStringify(toolInput || {})}`;
      const history = this._stepHistory.get(paneId) || [];
      history.push({ signature: sig, timestamp: Date.now() });
      if (history.length > 10) history.shift(); // Keep last 10 steps
      this._stepHistory.set(paneId, history);

      // Check for 3 consecutive identical signatures
      const REPEATED_THRESHOLD = 3;
      const recent = history.slice(-REPEATED_THRESHOLD);
      if (recent.length === REPEATED_THRESHOLD && recent.every(s => s.signature === recent[0].signature)) {
        return { isLooping: true, signature: toolName, count: REPEATED_THRESHOLD };
      }
      return { isLooping: false };
    },

    /**
     * Clear step history for a pane (called when pane exits).
     * @param {{ paneId: string }} opts
     */
    clearStepHistory({ paneId }) {
      if (paneId) this._stepHistory.delete(paneId);
    },

    // ── Task Tree CRUD (MiMo-inspired) ───────────────────────────────────────

    /**
     * Create a task in the tree. IDs follow hierarchical pattern: T1, T1.1, T1.2.
     * @param {{ id: string, description: string, parentId?: string, sessionId?: string, owner?: string, workspace?: string }} opts
     */
    taskTreeCreate({ id, description, parentId, sessionId, owner, workspace }) {
      if (!id || !description) return { ok: false, error: "id and description are required" };
      // Validate ID format: T followed by digits, optionally dot-separated
      if (!/^T\d+(\.\d+)*$/.test(id)) return { ok: false, error: "id must match pattern T1, T1.1, T1.2, etc." };
      // Validate parent exists if specified
      if (parentId) {
        const parent = db.prepare("SELECT id FROM task_tree WHERE id = ?").get(parentId);
        if (!parent) return { ok: false, error: `parent task ${parentId} not found` };
      }
      try {
        const now = Math.floor(Date.now() / 1000);
        db.prepare(`
          INSERT INTO task_tree (id, description, parent_id, session_id, owner, workspace, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, description, parentId || null, sessionId || null, owner || null, workspace || null, now, now);
        // Log event
        this._logTaskEvent(id, "created", { description, parentId, owner }, workspace);
        return { ok: true, id };
      } catch (e) {
        if (String(e.message).includes("UNIQUE")) return { ok: false, error: `task ${id} already exists` };
        return { ok: false, error: e.message };
      }
    },

    /**
     * Update task status with terminal state protection.
     * @param {{ id: string, status: string, owner?: string, workspace?: string }} opts
     */
    taskTreeUpdate({ id, status, owner, workspace }) {
      if (!id || !status) return { ok: false, error: "id and status are required" };
      const validStatuses = ["open", "in_progress", "blocked", "done", "abandoned"];
      if (!validStatuses.includes(status)) return { ok: false, error: `status must be one of: ${validStatuses.join(", ")}` };
      const row = db.prepare("SELECT * FROM task_tree WHERE id = ?").get(id);
      if (!row) return { ok: false, error: `task ${id} not found` };
      // Terminal state protection: can't restart done/abandoned tasks
      if ((row.status === "done" || row.status === "abandoned") && (status === "in_progress" || status === "open")) {
        return { ok: false, error: `cannot restart task ${id} — terminal state: ${row.status}` };
      }
      try {
        const now = Math.floor(Date.now() / 1000);
        const completedAt = (status === "done" || status === "abandoned") ? now : null;
        const sets = ["status = ?", "updated_at = ?"];
        const params = [status, now];
        if (owner !== undefined) { sets.push("owner = ?"); params.push(owner); }
        if (completedAt) { sets.push("completed_at = ?"); params.push(completedAt); }
        params.push(id);
        db.prepare(`UPDATE task_tree SET ${sets.join(", ")} WHERE id = ?`).run(...params);
        this._logTaskEvent(id, status === "done" ? "done" : status === "abandoned" ? "abandoned" : "updated", { status, owner }, workspace || row.workspace);
        return { ok: true, id, status };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * List tasks with optional filters. Returns flat list sorted by id.
     * @param {{ sessionId?: string, status?: string, workspace?: string, parentId?: string }} opts
     */
    taskTreeList({ sessionId, status, workspace, parentId } = {}) {
      try {
        const conds = [];
        const params = [];
        if (sessionId) { conds.push("session_id = ?"); params.push(sessionId); }
        if (status) { conds.push("status = ?"); params.push(status); }
        if (workspace) { conds.push("workspace = ?"); params.push(workspace); }
        if (parentId !== undefined) { conds.push("parent_id = ?"); params.push(parentId || null); }
        const where = conds.length > 0 ? "WHERE " + conds.join(" AND ") : "";
        const rows = db.prepare(`SELECT * FROM task_tree ${where} ORDER BY id ASC`).all(...params);
        return { ok: true, tasks: rows, count: rows.length };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Get a single task by ID.
     */
    taskTreeGet({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      const row = db.prepare("SELECT * FROM task_tree WHERE id = ?").get(id);
      if (!row) return { ok: false, error: "not found" };
      // Get children
      const children = db.prepare("SELECT id, status FROM task_tree WHERE parent_id = ? ORDER BY id").all(id);
      // Get events
      const events = db.prepare("SELECT * FROM task_events WHERE task_id = ? ORDER BY created_at DESC LIMIT 20").all(id);
      return { ok: true, task: row, children, events };
    },

    /**
     * Delete a task and its children (cascade).
     */
    taskTreeDelete({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      try {
        // Delete children first
        db.prepare("DELETE FROM task_events WHERE task_id IN (SELECT id FROM task_tree WHERE parent_id = ?)").run(id);
        db.prepare("DELETE FROM task_tree WHERE parent_id = ?").run(id);
        // Delete events for this task
        db.prepare("DELETE FROM task_events WHERE task_id = ?").run(id);
        // Delete task
        const result = db.prepare("DELETE FROM task_tree WHERE id = ?").run(id);
        return { ok: true, deleted: result.changes > 0 };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Get incomplete tasks for gate logic (warn before stopping).
     * Returns tasks that are not done/abandoned.
     * @param {{ workspace?: string }} opts
     */
    taskTreeGate({ workspace } = {}) {
      try {
        const conds = ["status NOT IN ('done', 'abandoned')"];
        const params = [];
        if (workspace) { conds.push("workspace = ?"); params.push(workspace); }
        const rows = db.prepare(`SELECT id, description, status, owner FROM task_tree WHERE ${conds.join(" AND ")} ORDER BY id`).all(...params);
        if (rows.length === 0) return { ok: true, hasIncomplete: false, tasks: [] };
        // Build re-entry text (MiMo pattern)
        const lines = [`You still have ${rows.length} incomplete task(s):`];
        for (const t of rows) {
          lines.push(`- ${t.id}: ${t.description} [${t.status}]${t.owner ? ` (${t.owner})` : ""}`);
        }
        return { ok: true, hasIncomplete: true, tasks: rows, reentryText: lines.join("\n") };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /** @private Log a task event */
    _logTaskEvent(taskId, kind, data, workspace) {
      try {
        db.prepare(`INSERT INTO task_events (task_id, kind, data, workspace) VALUES (?, ?, ?, ?)`)
          .run(taskId, kind, JSON.stringify(data || {}), workspace || null);
      } catch {}
    },

    // ── Auto-Dream / Auto-Distill (MiMo-inspired) ───────────────────────────

    /**
     * Auto-Dream: Consolidate scattered working memories into coherent semantic summaries.
     * Groups working memories by key prefix, creates consolidated semantic entries.
     * @param {{ workspace?: string, maxAge?: number }} opts
     */
    autoDream({ workspace, maxAge = 7 * 24 * 60 * 60 } = {}) {
      try {
        const cutoff = Math.floor(Date.now() / 1000) - maxAge;
        const ws = workspace || null;
        // Get working memories older than 1 day (ripe for consolidation)
        const dayCutoff = Math.floor(Date.now() / 1000) - (24 * 60 * 60);
        const conds = ["type = 'working'", "created_at < ?"];
        const params = [dayCutoff];
        if (ws) { conds.push("workspace = ?"); params.push(ws); }
        const working = db.prepare(`SELECT * FROM memories WHERE ${conds.join(" AND ")} ORDER BY key, created_at`).all(...params);
        if (working.length < 3) return { ok: true, consolidated: 0, message: "Not enough working memories to consolidate" };

        // Group by key prefix (before last dash)
        const groups = new Map();
        for (const mem of working) {
          const prefix = mem.key.replace(/-[^-]*$/, "") || mem.key;
          const group = groups.get(prefix) || [];
          group.push(mem);
          groups.set(prefix, group);
        }

        let consolidated = 0;
        for (const [prefix, memories] of groups) {
          if (memories.length < 2) continue;
          // Build consolidated content
          const summary = memories.map(m => `- [${m.key}] ${m.content.slice(0, 200)}`).join("\n");
          const allTags = new Set();
          for (const m of memories) {
            try { JSON.parse(m.tags || "[]").forEach(t => allTags.add(t)); } catch {}
          }
          allTags.add("auto-dream");
          allTags.add("consolidated");

          // Create semantic memory
          const id = `mem_dream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const now = Math.floor(Date.now() / 1000);
          db.prepare(`
            INSERT INTO memories (id, type, key, content, tags, agent_id, workspace, scope, created_at, updated_at)
            VALUES (?, 'semantic', ?, ?, ?, 'auto-dream', ?, 'project', ?, ?)
          `).run(id, `dream:${prefix}`, summary, JSON.stringify([...allTags]), ws, now, now);

          // Delete the original working memories
          for (const m of memories) {
            db.prepare("DELETE FROM memories WHERE id = ?").run(m.id);
          }
          consolidated++;
        }

        return { ok: true, consolidated, groupsAnalyzed: groups.size };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    /**
     * Auto-Distill: Extract repeated workflow patterns from successful trajectories.
     * Scans trajectories for common action sequences and creates pattern entries.
     * @param {{ minOccurrences?: number, workspace?: string }} opts
     */
    autoDistill({ minOccurrences = 2, workspace } = {}) {
      try {
        const ws = workspace || null;
        // Get successful trajectories
        const conds = ["outcome = 'success'"];
        const params = [];
        if (ws) { conds.push("workspace = ?"); params.push(ws); }
        params.push(50); // limit
        const rows = db.prepare(`SELECT * FROM trajectories WHERE ${conds.join(" AND ")} ORDER BY created_at DESC LIMIT ?`).all(...params);
        if (rows.length < minOccurrences) return { ok: true, distilled: 0, message: `Need ${minOccurrences}+ successful trajectories, found ${rows.length}` };

        // Extract action sequence signatures
        const signatures = new Map();
        for (const row of rows) {
          const steps = JSON.parse(row.steps || "[]");
          const actions = steps.map(s => s.action || s.tool || "unknown").join(" → ");
          if (!actions) continue;
          const sig = signatures.get(actions) || { actions, count: 0, taskTypes: new Set(), examples: [] };
          sig.count++;
          if (row.task_type) sig.taskTypes.add(row.task_type);
          sig.examples.push(row.id);
          signatures.set(actions, sig);
        }

        let distilled = 0;
        for (const [, sig] of signatures) {
          if (sig.count < minOccurrences) continue;
          // Check if pattern already exists
          const existing = db.prepare("SELECT id FROM patterns WHERE description LIKE ?").get(`%${sig.actions.slice(0, 50)}%`);
          if (existing) continue; // Already distilled

          const id = `pat_distill_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          db.prepare(`
            INSERT INTO patterns (id, pattern_type, description, source_trajectory, quality_score, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch())
          `).run(id, [...sig.taskTypes][0] || "general",
            `Distilled workflow (${sig.count} occurrences): ${sig.actions}`,
            sig.examples.slice(0, 3).join(","),
            Math.min(1, sig.count / 10));
          distilled++;
        }

        return { ok: true, distilled, trajectoriesAnalyzed: rows.length };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    // ── Intelligence Pipeline ─────────────────────────────────────────────────
    // RETRIEVE → JUDGE → DISTILL → CONSOLIDATE
    // A full intelligence pass that retrieves context, judges quality,
    // distills new patterns, and consolidates memory.

    /**
     * Run the full intelligence pipeline.
     * @param {{ query?: string, workspace?: string }} opts
     */
    intelligenceConsolidate({ query, workspace } = {}) {
      try {
        const report = { retrieve: null, judge: null, distill: null, consolidate: null };

        // RETRIEVE: Search for relevant memories and patterns
        if (query) {
          const memResults = this.search({ query, workspace, limit: 10 });
          const patResults = this.listPatterns({ limit: 10 });
          report.retrieve = {
            memories: memResults?.length || 0,
            patterns: patResults?.patterns?.length || 0,
            topMemory: memResults?.[0]?.key || null,
            topPattern: patResults?.patterns?.[0]?.description?.slice(0, 80) || null,
          };
        }

        // JUDGE: Evaluate pattern quality — count high/low quality patterns
        const allPatterns = this.listPatterns({ limit: 100 });
        const highQuality = (allPatterns?.patterns || []).filter(p => p.quality_score >= 0.7).length;
        const lowQuality = (allPatterns?.patterns || []).filter(p => p.quality_score < 0.3).length;
        report.judge = {
          totalPatterns: allPatterns?.patterns?.length || 0,
          highQuality,
          lowQuality,
          avgQuality: allPatterns?.patterns?.length > 0
            ? Math.round((allPatterns.patterns.reduce((s, p) => s + (p.quality_score || 0), 0) / allPatterns.patterns.length) * 100) / 100
            : 0,
        };

        // DISTILL: Extract new patterns from trajectories
        const distillResult = this.autoDistill({ workspace });
        report.distill = distillResult;

        // CONSOLIDATE: Promote short-term patterns + dream
        const promoted = this.promoteShortTermPatterns();
        const dream = this.autoDream({ workspace });
        report.consolidate = {
          promoted: promoted?.promoted || 0,
          consolidated: dream?.consolidated || 0,
        };

        // Prune low-quality patterns (quality < 0.1 with no successes)
        let pruned = 0;
        try {
          const stale = db.prepare(
            "SELECT id FROM patterns WHERE quality_score < 0.1 AND success_count = 0 AND created_at < unixepoch() - 604800"
          ).all();
          for (const row of stale) {
            this.deletePattern({ id: row.id });
            pruned++;
          }
        } catch {}
        report.pruned = pruned;

        return { ok: true, report };
      } catch (e) { return { ok: false, error: e.message }; }
    },

    // ── Context Pressure Levels (MiMo-inspired) ─────────────────────────────
    // Since Codebrain uses CLI agents (not direct API), we track proxy signals
    // to estimate context pressure: activity duration, output volume, tool calls.
    // Levels: 0=safe, 1=moderate, 2=high, 3=critical
    _paneActivity: new Map(), // paneId → { startTime, outputChars, toolCalls }

    /**
     * Record pane activity for pressure tracking.
     * Call this when a pane produces output or makes a tool call.
     * @param {{ paneId: string, outputChars?: number, toolCall?: boolean }} opts
     */
    recordActivity({ paneId, outputChars = 0, toolCall = false }) {
      if (!paneId) return;
      const now = Date.now();
      let activity = this._paneActivity.get(paneId);
      if (!activity) {
        activity = { startTime: now, outputChars: 0, toolCalls: 0 };
        this._paneActivity.set(paneId, activity);
      }
      activity.outputChars += outputChars;
      if (toolCall) activity.toolCalls++;
      activity.lastUpdate = now;
    },

    /**
     * Get context pressure level for a pane.
     * Uses proxy signals since CLI agents manage their own context windows.
     * @param {{ paneId: string }} opts
     * @returns {{ ok: boolean, level?: number, label?: string, details?: object }}
     */
    getPressureLevel({ paneId }) {
      if (!paneId) return { ok: false, error: "paneId required" };
      const activity = this._paneActivity.get(paneId);
      if (!activity) return { ok: true, level: 0, label: "safe", details: { duration: 0, outputChars: 0, toolCalls: 0 } };

      const durationMin = (Date.now() - activity.startTime) / 60000;
      const { outputChars, toolCalls } = activity;

      // Pressure heuristics based on activity signals
      let level = 0;
      if (durationMin > 10 || outputChars > 300000 || toolCalls > 50) {
        level = 3; // Critical
      } else if (durationMin > 5 || outputChars > 150000 || toolCalls > 25) {
        level = 2; // High
      } else if (durationMin > 2 || outputChars > 50000 || toolCalls > 10) {
        level = 1; // Moderate
      }

      const labels = ["safe", "moderate", "high", "critical"];
      return {
        ok: true,
        level,
        label: labels[level],
        details: {
          durationMin: Math.round(durationMin * 10) / 10,
          outputChars,
          toolCalls,
          startedAt: activity.startTime,
        },
      };
    },

    /**
     * Get pressure levels for all active panes.
     * @returns {{ ok: boolean, panes?: Array }}
     */
    getAllPressureLevels() {
      const panes = [];
      for (const [paneId, activity] of this._paneActivity) {
        const result = this.getPressureLevel({ paneId });
        if (result.ok) panes.push({ paneId, ...result });
      }
      panes.sort((a, b) => b.level - a.level); // Highest pressure first
      return { ok: true, panes, count: panes.length };
    },

    /**
     * Clear pressure tracking for a pane (call on pane exit).
     * @param {{ paneId: string }} opts
     */
    clearPressureTracking({ paneId }) {
      if (paneId) this._paneActivity.delete(paneId);
    },

    // ── Memory Auto-Pruning (MiMo-inspired) ─────────────────────────────────
    // Periodically prunes stale working memories to prevent unbounded growth.
    // Rules:
    //   1. Delete working memories older than 7 days
    //   2. Delete orphaned file-changed entries for files that no longer exist
    //   3. Cap total working memories at 500 (oldest first)

    /**
     * Run memory auto-pruning. Safe to call periodically (idempotent).
     * @param {{ maxWorkingAge?: number, maxWorkingCount?: number }} opts
     * @returns {{ ok: boolean, pruned?: number, details?: object }}
     */
    autoPrune({ maxWorkingAge = 7 * 24 * 60 * 60, maxWorkingCount = 500 } = {}) {
      try {
        let pruned = 0;
        const details = { stale: 0, excess: 0, orphans: 0 };
        const cutoff = Math.floor(Date.now() / 1000) - maxWorkingAge;

        // 1. Delete stale working memories (>7 days old)
        const staleResult = db.prepare(`
          DELETE FROM memories WHERE type = 'working' AND created_at < ?
        `).run(cutoff);
        details.stale = staleResult.changes;
        pruned += staleResult.changes;

        // 2. Delete orphaned file-changed entries
        try {
          const fileChanged = db.prepare(`
            SELECT id, key, content FROM memories
            WHERE key LIKE 'file-changed-%' AND type = 'working'
          `).all();
          for (const mem of fileChanged) {
            const relPath = mem.key.replace('file-changed-', '');
            const ws = mem.workspace;
            if (ws) {
              const absPath = path.join(ws, relPath);
              if (!fs.existsSync(absPath)) {
                db.prepare("DELETE FROM memories WHERE id = ?").run(mem.id);
                details.orphans++;
                pruned++;
              }
            }
          }
        } catch {}

        // 3. Cap working memories at maxWorkingCount
        const countRow = db.prepare(`SELECT COUNT(*) as c FROM memories WHERE type = 'working'`).get();
        if (countRow.c > maxWorkingCount) {
          const excess = countRow.c - maxWorkingCount;
          db.prepare(`
            DELETE FROM memories WHERE id IN (
              SELECT id FROM memories WHERE type = 'working'
              ORDER BY updated_at ASC LIMIT ?
            )
          `).run(excess);
          details.excess = excess;
          pruned += excess;
        }

        return { ok: true, pruned, details };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    // ══════════════════════════════════════════════════════════════════════════
    // MiMo-Code Features Phase 4-6: 25 new features ported 2026-06-16
    // ══════════════════════════════════════════════════════════════════════════

    // ── 1.1 Session Compaction State ────────────────────────────────────────
    _compactionState: new Map(), // paneId → { lastCompactionAt, messageCount, totalChars }

    getCompactionState(paneId) {
      return this._compactionState.get(paneId) || null;
    },

    updateCompactionState(paneId, state) {
      const prev = this._compactionState.get(paneId) || {};
      this._compactionState.set(paneId, { ...prev, ...state, updatedAt: Date.now() });
    },

    clearCompactionState(paneId) {
      this._compactionState.delete(paneId);
    },

    /**
     * Get compaction history for a session (persisted in memory).
     */
    getCompactionHistory({ sessionId, workspace, limit = 20 } = {}) {
      try {
        let sql = `SELECT * FROM memories WHERE key LIKE 'compaction-%' AND type = 'working'`;
        const params = [];
        if (workspace) { sql += ` AND workspace = ?`; params.push(workspace); }
        sql += ` ORDER BY created_at DESC LIMIT ?`;
        params.push(limit);
        const rows = db.prepare(sql).all(...params);
        return { ok: true, data: rows };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    // ── 1.2 Step Classification (pure function) ────────────────────────────
    /**
     * Classify an assistant step: final | continue | filtered | think-only | invalid | failed
     * @param {{ output: string, hasPendingTools?: boolean, hasError?: boolean }} params
     * @returns {{ classification: string, reason: string }}
     */
    classifyStep({ output, hasPendingTools = false, hasError = false } = {}) {
      if (hasError) return { classification: 'failed', reason: 'Step produced an error' };
      if (hasPendingTools) return { classification: 'continue', reason: 'Pending tool calls need execution' };
      if (!output || output.trim().length === 0) return { classification: 'invalid', reason: 'Empty output' };
      // Check for think-only (only reasoning blocks, no actionable text)
      const stripped = output.replace(/<thinking>[\s\S]*?<\/thinking>/g, '').replace(/<thinking>[\s\S]*?<\/antml:thinking>/g, '').trim();
      if (stripped.length === 0) return { classification: 'think-only', reason: 'Only reasoning, no actionable output' };
      // Check for content filter patterns
      if (/I (?:can't|cannot|am unable to) (?:assist|help|complete|fulfill)/i.test(output)) {
        return { classification: 'filtered', reason: 'Content filter detected' };
      }
      return { classification: 'final', reason: 'Normal completion' };
    },

    // ── 1.3 Text Loop Recovery ─────────────────────────────────────────────
    _textLoopBuffers: new Map(), // paneId → { outputs: string[], recoveryCount: number }

    /**
     * Track text output and detect repetition. Returns { isLooping, recoveryCount, suggestion }
     */
    recordTextOutput(paneId, output) {
      if (!output || typeof output !== 'string') return { isLooping: false };
      // Normalize: lowercase, strip whitespace, remove common prefixes, truncate
      let normalized = output.toLowerCase().trim();
      normalized = normalized.replace(/^(let me|i'll|okay|sure|alright|here'?s?|now|so)[,\s]+/i, '');
      // Use 400 chars for comparison — 200 was too short, causing false positives
      // when similar-but-not-identical outputs matched on the truncated prefix
      normalized = normalized.slice(0, 400);
      if (normalized.length < 30) return { isLooping: false };

      let buf = this._textLoopBuffers.get(paneId);
      if (!buf) { buf = { outputs: [], recoveryCount: 0 }; }
      buf.outputs.push(normalized);
      if (buf.outputs.length > 6) buf.outputs.shift();

      this._textLoopBuffers.set(paneId, buf);

      // Require 5 consecutive identical outputs before flagging (was 3 — too aggressive,
      // caused false positives during multi-step orchestration where outputs look similar)
      if (buf.outputs.length >= 5) {
        const last5 = buf.outputs.slice(-5);
        if (last5.every(o => o === last5[0])) {
          buf.recoveryCount++;
          this._textLoopBuffers.set(paneId, buf);
          const suggestion = buf.recoveryCount === 1
            ? 'MILD: Try a completely different approach. Your last 5 outputs were identical.'
            : 'STRONG: Abandon your current plan entirely and ask the user for guidance.';
          return { isLooping: true, recoveryCount: buf.recoveryCount, suggestion };
        }
      }
      return { isLooping: false };
    },

    clearTextLoopBuffer(paneId) {
      this._textLoopBuffers.delete(paneId);
    },

    // ── 1.4 Enhanced Loop Detection (stableStringify) ─────────────────────
    _stepSignatures: new Map(), // paneId → string[]

    /**
     * Deterministic JSON serialization with sorted keys.
     * Same logical object always produces the same string regardless of key order.
     */
    stableStringify(obj) {
      if (obj === null || obj === undefined) return String(obj);
      if (typeof obj !== 'object') return JSON.stringify(obj);
      if (Array.isArray(obj)) return '[' + obj.map(item => this.stableStringify(item)).join(',') + ']';
      const sortedKeys = Object.keys(obj).sort();
      return '{' + sortedKeys.map(k => JSON.stringify(k) + ':' + this.stableStringify(obj[k])).join(',') + '}';
    },

    /**
     * Record a step signature using stableStringify for key-order independence.
     * Returns { isLooping, count } if 3+ consecutive identical signatures.
     */
    recordStepSignature({ paneId, toolName, toolInput }) {
      const sig = 'tool:' + toolName + ':' + this.stableStringify(toolInput || {});
      let sigs = this._stepSignatures.get(paneId) || [];
      sigs.push(sig);
      if (sigs.length > 5) sigs.shift();
      this._stepSignatures.set(paneId, sigs);
      if (sigs.length >= 3) {
        const last3 = sigs.slice(-3);
        if (last3.every(s => s === last3[0])) {
          return { isLooping: true, count: 3 };
        }
      }
      return { isLooping: false, count: 0 };
    },

    clearStepSignatures(paneId) {
      this._stepSignatures.delete(paneId);
    },

    // ── 2.1 Goal / Stop Condition ──────────────────────────────────────────
    _goals: new Map(), // paneId → { goal, setAt, judgeVerdicts, reEntryCount }

    setGoal(paneId, goal) {
      this._goals.set(paneId, { goal, setAt: Date.now(), judgeVerdicts: [], reEntryCount: 0 });
      return { ok: true };
    },

    getGoal(paneId) {
      return this._goals.get(paneId) || null;
    },

    clearGoal(paneId) {
      this._goals.delete(paneId);
    },

    recordJudgeVerdict(paneId, verdict) {
      const goal = this._goals.get(paneId);
      if (!goal) return { ok: false, error: 'No goal set for this pane' };
      goal.judgeVerdicts.push({ ...verdict, timestamp: Date.now() });
      if (!verdict.satisfied) goal.reEntryCount++;
      this._goals.set(paneId, goal);
      return { ok: true, reEntryCount: goal.reEntryCount };
    },

    // ── 2.2 Task Gate (Pre-Stop Validation) ────────────────────────────────
    /**
     * Check for incomplete tasks before allowing agent to stop.
     * Returns { shouldStop, nudgeText?, incompleteTasks[] }
     */
    taskGateCheck({ sessionId, paneId, maxReEntries = 3 } = {}) {
      try {
        const incomplete = db.prepare(`
          SELECT id, description, status FROM task_tree
          WHERE status IN ('open', 'in_progress')
          ${sessionId ? 'AND session_id = ?' : ''}
          ORDER BY id
        `).all(...(sessionId ? [sessionId] : []));

        if (incomplete.length === 0) return { shouldStop: true };

        // Check re-entry count from goal state
        const goal = this._goals.get(paneId);
        const reEntryCount = goal?.reEntryCount || 0;
        if (reEntryCount >= maxReEntries) {
          return { shouldStop: true, reason: 'Max re-entries exceeded', incompleteTasks: incomplete };
        }

        const taskList = incomplete.map(t => `  ${t.id}: ${t.description} [${t.status}]`).join('\n');
        const nudgeText = `⚠️ You have ${incomplete.length} incomplete task(s):\n${taskList}\n\nComplete or explicitly abandon each task before stopping.`;
        return { shouldStop: false, nudgeText, incompleteTasks: incomplete };
      } catch (e) {
        return { shouldStop: true, error: e.message };
      }
    },

    // ── 2.3 Actor Return Header Parsing ────────────────────────────────────
    /**
     * Parse structured return header from subagent output.
     * Format: **Status**: success|partial|failed|blocked
     *         **Summary**: <one line>
     *         **Files touched**: <paths>
     *         **Findings worth promoting**: <bullets>
     */
    parseReturnHeader(text) {
      if (!text || typeof text !== 'string') return null;
      const statusMatch = text.match(/\*\*Status\*\*\s*:\s*(success|partial|failed|blocked)/i);
      if (!statusMatch) return null;
      const summaryMatch = text.match(/\*\*Summary\*\*\s*:\s*(.+)/i);
      const filesMatch = text.match(/\*\*Files touched\*\*\s*:\s*(.+)/i);
      const findingsMatch = text.match(/\*\*Findings worth promoting\*\*\s*:\s*([\s\S]*?)(?=\n\*\*|\n---|\n$)/i);
      return {
        status: statusMatch[1].toLowerCase(),
        summary: summaryMatch?.[1]?.trim() || '',
        filesTouched: filesMatch?.[1]?.split(',').map(f => f.trim()).filter(Boolean) || [],
        findings: findingsMatch?.[1]?.split('\n').map(f => f.replace(/^[-*]\s*/, '').trim()).filter(Boolean) || [],
      };
    },

    // ── 2.4 Actor Lifecycle (Persistent) ───────────────────────────────────
    // Already partially handled by actor registry. Add lifecycle field support.
    actorSetLifecycle({ paneId, lifecycle }) {
      try {
        db.prepare(`UPDATE actor_registry SET lifecycle = ? WHERE pane_id = ?`).run(lifecycle, paneId);
        return { ok: true };
      } catch {
        // Column may not exist yet — add it
        try {
          db.prepare(`ALTER TABLE actor_registry ADD COLUMN lifecycle TEXT DEFAULT 'ephemeral'`).run();
          db.prepare(`UPDATE actor_registry SET lifecycle = ? WHERE pane_id = ?`).run(lifecycle, paneId);
          return { ok: true };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      }
    },

    actorGetLifecycle(paneId) {
      try {
        const row = db.prepare(`SELECT lifecycle FROM actor_registry WHERE pane_id = ?`).get(paneId);
        return row?.lifecycle || 'ephemeral';
      } catch {
        return 'ephemeral';
      }
    },

    // ── 3.1 Session Revert / Snapshot Metadata ─────────────────────────────
    // Snapshot metadata stored in memory entries + dedicated SQLite table
    snapshotTrack({ sessionId, snapshotHash, filePaths, messageIndex }) {
      try {
        // Ensure snapshot_metadata table exists
        db.prepare(`
          CREATE TABLE IF NOT EXISTS snapshot_metadata (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            snapshot_hash TEXT NOT NULL,
            file_paths TEXT,
            message_index INTEGER,
            created_at INTEGER DEFAULT (strftime('%s','now'))
          )
        `).run();
        db.prepare(`
          INSERT INTO snapshot_metadata (session_id, snapshot_hash, file_paths, message_index)
          VALUES (?, ?, ?, ?)
        `).run(sessionId, snapshotHash, JSON.stringify(filePaths || []), messageIndex || 0);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    snapshotList({ sessionId, limit = 50 } = {}) {
      try {
        db.prepare(`
          CREATE TABLE IF NOT EXISTS snapshot_metadata (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            snapshot_hash TEXT NOT NULL,
            file_paths TEXT,
            message_index INTEGER,
            created_at INTEGER DEFAULT (strftime('%s','now'))
          )
        `).run();
        let sql = `SELECT * FROM snapshot_metadata`;
        const params = [];
        if (sessionId) { sql += ` WHERE session_id = ?`; params.push(sessionId); }
        sql += ` ORDER BY created_at DESC LIMIT ?`;
        params.push(limit);
        const rows = db.prepare(sql).all(...params);
        return { ok: true, data: rows.map(r => ({ ...r, file_paths: JSON.parse(r.file_paths || '[]') })) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    // ── 3.2 Checkpoint State ───────────────────────────────────────────────
    _checkpoints: new Map(), // sessionId → { lastCheckpointAt, path, sections }

    updateCheckpointState(sessionId, state) {
      const prev = this._checkpoints.get(sessionId) || {};
      this._checkpoints.set(sessionId, { ...prev, ...state, updatedAt: Date.now() });
    },

    getCheckpointState(sessionId) {
      return this._checkpoints.get(sessionId) || null;
    },

    // ── 3.3 Checkpoint Validation ──────────────────────────────────────────
    REQUIRED_CHECKPOINT_SECTIONS: [
      'Active Intent', 'Next Action', 'Directives', 'Task Tree',
      'Current Work', 'Files', 'Discovered Knowledge', 'Errors',
      'Live Resources', 'Design Decisions', 'Open Notes',
    ],

    SECTION_BUDGETS: {
      'Active Intent': 500,
      'Next Action': 500,
      'Directives': 800,
      'Task Tree': 1000,
      'Current Work': 2000,
      'Files': 1500,
      'Discovered Knowledge': 1500,
      'Errors': 800,
      'Live Resources': 500,
      'Design Decisions': 800,
      'Open Notes': 500,
    },

    TOTAL_CHECKPOINT_BUDGET: 8000,

    /**
     * Validate a checkpoint's quality and budget compliance.
     * Returns { valid, violations[], spilloverSections[] }
     */
    validateCheckpoint(checkpointText) {
      const violations = [];
      const spilloverSections = [];
      if (!checkpointText || typeof checkpointText !== 'string') {
        return { valid: false, violations: [{ type: 'error', message: 'Empty checkpoint' }], spilloverSections };
      }

      const lines = checkpointText.split('\n');
      const sectionsFound = new Set();
      let totalTokens = 0;

      // Parse sections
      let currentSection = null;
      let currentSectionTokens = 0;
      for (const line of lines) {
        const h2 = line.match(/^##\s+(.+)/);
        if (h2) {
          // Save previous section budget
          if (currentSection && this.SECTION_BUDGETS[currentSection]) {
            const budget = this.SECTION_BUDGETS[currentSection];
            if (currentSectionTokens > budget * 1.5) {
              spilloverSections.push(currentSection);
              violations.push({ type: 'extract-required', section: currentSection, tokens: currentSectionTokens, budget });
            } else if (currentSectionTokens > budget) {
              violations.push({ type: 'warn', section: currentSection, tokens: currentSectionTokens, budget });
            }
          }
          const sectionName = h2[1].trim();
          sectionsFound.add(sectionName);
          currentSection = sectionName;
          currentSectionTokens = 0;
          continue;
        }
        const approxTokens = Math.ceil(line.length / 4);
        currentSectionTokens += approxTokens;
        totalTokens += approxTokens;
      }

      // Check last section
      if (currentSection && this.SECTION_BUDGETS[currentSection]) {
        const budget = this.SECTION_BUDGETS[currentSection];
        if (currentSectionTokens > budget * 1.5) {
          spilloverSections.push(currentSection);
          violations.push({ type: 'extract-required', section: currentSection, tokens: currentSectionTokens, budget });
        }
      }

      // Check required sections
      for (const req of this.REQUIRED_CHECKPOINT_SECTIONS) {
        if (!sectionsFound.has(req)) {
          violations.push({ type: 'error', message: `Missing required section: ${req}` });
        }
      }

      // Check total budget
      if (totalTokens > this.TOTAL_CHECKPOINT_BUDGET) {
        violations.push({ type: 'warn', message: `Total ${totalTokens} tokens exceeds budget of ${this.TOTAL_CHECKPOINT_BUDGET}` });
      }

      const hasErrors = violations.some(v => v.type === 'error' || v.type === 'extract-required');
      return { valid: !hasErrors, violations, spilloverSections, totalTokens };
    },

    // ── 4.2 History Search (Cross-Session FTS) ─────────────────────────────
    // Store conversation messages for cross-session search

    /**
     * Initialize history_messages table + FTS5 index if not exists.
     */
    _initHistoryTable() {
      try {
        db.prepare(`
          CREATE TABLE IF NOT EXISTS history_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            workspace TEXT,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            kind TEXT DEFAULT 'text',
            tool_name TEXT,
            created_at INTEGER DEFAULT (strftime('%s','now'))
          )
        `).run();
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_history_session ON history_messages(session_id)`).run();
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_history_workspace ON history_messages(workspace)`).run();
        // Try FTS5
        try {
          db.prepare(`
            CREATE VIRTUAL TABLE IF NOT EXISTS history_fts USING fts5(
              content, session_id, role, kind, tool_name,
              content=history_messages, content_rowid=id
            )
          `).run();
          // Triggers for auto-sync
          db.prepare(`
            CREATE TRIGGER IF NOT EXISTS history_ai AFTER INSERT ON history_messages BEGIN
              INSERT INTO history_fts(rowid, content, session_id, role, kind, tool_name)
              VALUES (new.id, new.content, new.session_id, new.role, new.kind, new.tool_name);
            END
          `).run();
          db.prepare(`
            CREATE TRIGGER IF NOT EXISTS history_ad AFTER DELETE ON history_messages BEGIN
              INSERT INTO history_fts(history_fts, rowid, content, session_id, role, kind, tool_name)
              VALUES ('delete', old.id, old.content, old.session_id, old.role, old.kind, old.tool_name);
            END
          `).run();
        } catch {
          // FTS5 not available — history search will use LIKE fallback
        }
      } catch {}
    },

    /**
     * Record a conversation message for cross-session history search.
     */
    recordHistoryMessage({ sessionId, workspace, role, content, kind = 'text', toolName }) {
      try {
        this._initHistoryTable();
        db.prepare(`
          INSERT INTO history_messages (session_id, workspace, role, content, kind, tool_name)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(sessionId, workspace, role, content, kind, toolName || null);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    /**
     * Search cross-session history with FTS5 + BM25 or LIKE fallback.
     */
    searchHistory({ query, scope, sessionId, kind, toolName, since, limit = 20 } = {}) {
      try {
        this._initHistoryTable();
        // Try FTS5 first
        try {
          const ftsQuery = query.split(/\s+/).filter(Boolean).map(w => `"${w.replace(/"/g, '""')}"`).join(' OR ');
          let sql = `
            SELECT hm.*, rank
            FROM history_fts hf
            JOIN history_messages hm ON hf.rowid = hm.id
            WHERE history_fts MATCH ?
          `;
          const params = [ftsQuery];
          if (sessionId) { sql += ` AND hm.session_id = ?`; params.push(sessionId); }
          if (scope === 'project' && !sessionId) { /* filter by workspace */ }
          if (kind) { sql += ` AND hm.kind = ?`; params.push(kind); }
          if (toolName) { sql += ` AND hm.tool_name = ?`; params.push(toolName); }
          if (since) { sql += ` AND hm.created_at >= ?`; params.push(Math.floor(since / 1000)); }
          sql += ` ORDER BY rank LIMIT ?`;
          params.push(limit);
          const rows = db.prepare(sql).all(...params);
          return { ok: true, data: rows, method: 'fts5' };
        } catch {
          // Fallback to LIKE
          let sql = `SELECT * FROM history_messages WHERE content LIKE ?`;
          const params = [`%${query}%`];
          if (sessionId) { sql += ` AND session_id = ?`; params.push(sessionId); }
          if (kind) { sql += ` AND kind = ?`; params.push(kind); }
          if (toolName) { sql += ` AND tool_name = ?`; params.push(toolName); }
          if (since) { sql += ` AND created_at >= ?`; params.push(Math.floor(since / 1000)); }
          sql += ` ORDER BY created_at DESC LIMIT ?`;
          params.push(limit);
          const rows = db.prepare(sql).all(...params);
          return { ok: true, data: rows, method: 'like' };
        }
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    /**
     * Get messages around a specific message ID for context.
     */
    getHistoryAround({ messageId, before = 5, after = 5 } = {}) {
      try {
        this._initHistoryTable();
        const target = db.prepare(`SELECT * FROM history_messages WHERE id = ?`).get(messageId);
        if (!target) return { ok: false, error: 'Message not found' };
        const beforeRows = db.prepare(`
          SELECT * FROM history_messages WHERE session_id = ? AND id < ? ORDER BY id DESC LIMIT ?
        `).all(target.session_id, messageId, before);
        const afterRows = db.prepare(`
          SELECT * FROM history_messages WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT ?
        `).all(target.session_id, messageId, after);
        return {
          ok: true,
          data: [...beforeRows.reverse(), target, ...afterRows],
          sessionId: target.session_id,
        };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    // ── 3.6 Memory Path Guard ──────────────────────────────────────────────
    /**
     * Validate memory write paths against allowed scopes.
     * Scopes: global, project, session, checkpoint-writer
     */
    validateMemoryPath({ path: writePath, scope = 'project', agentRole = 'worker' }) {
      if (!writePath) return { valid: false, error: 'Path required' };
      const normalizedPath = writePath.replace(/\\/g, '/').replace(/\/+/g, '/');

      // Checkpoint-writer has strict allowlist
      if (agentRole === 'checkpoint-writer') {
        const allowed = ['checkpoint.md', 'MEMORY.md', 'notes.md'];
        const isTaskProgress = /^tasks\/[^/]+\/progress\.md$/.test(normalizedPath);
        const isAllowed = allowed.some(a => normalizedPath.endsWith(a)) || isTaskProgress;
        return { valid: isAllowed, error: isAllowed ? undefined : `Checkpoint-writer cannot write to "${writePath}". Allowed: checkpoint.md, MEMORY.md, notes.md, tasks/<id>/progress.md` };
      }

      // Main agents cannot write to task progress directories
      if (/^tasks\/[^/]+\/progress\.md$/.test(normalizedPath)) {
        return { valid: false, error: `Main agents cannot write to task progress files. Use checkpoint-writer role instead.` };
      }

      // Block reserved paths
      const reserved = ['checkpoint.invalid.md'];
      if (reserved.some(r => normalizedPath.endsWith(r))) {
        return { valid: false, error: `Path "${writePath}" is reserved` };
      }

      return { valid: true };
    },

    // ── 3.5 Subagent Progress Checker ──────────────────────────────────────
    REQUIRED_PROGRESS_SECTIONS: [
      'Task identity', 'Subagent intent', 'Files and code sections',
      'Verbatim commands', 'Outcome and discoveries',
    ],

    /**
     * Validate subagent progress file has required sections.
     */
    validateProgressFile(progressText) {
      if (!progressText || typeof progressText !== 'string') {
        return { valid: false, missing: this.REQUIRED_PROGRESS_SECTIONS };
      }
      const lower = progressText.toLowerCase();
      const missing = this.REQUIRED_PROGRESS_SECTIONS.filter(section => {
        const pattern = section.toLowerCase();
        return !lower.includes(pattern) && !lower.includes(`## ${pattern}`) && !lower.includes(`# ${pattern}`);
      });
      return { valid: missing.length === 0, missing };
    },

    // ── Cron Jobs ────────────────────────────────────────────────────────────
    /**
     * Create a new cron job.
     * @param {{ name: string, schedule: string, workspace?: string, task_prompt: string, agent?: string, model?: string, label?: string }} opts
     */
    createCronJob({ name, schedule, workspace, task_prompt, agent, model, label }) {
      if (!name || !schedule || !task_prompt) return { ok: false, error: "name, schedule, and task_prompt are required" };
      const { nextCronAfter } = require("../mcp/bridge/cron-utils.js");
      const id = `cron_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const now = Date.now();
      const nextFireAt = nextCronAfter(schedule, now);
      try {
        db.prepare(`
          INSERT INTO cron_jobs (id, name, schedule, status, workspace, task_prompt, agent, model, label, next_fire_at, created_at, updated_at)
          VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, name, schedule, workspace || null, task_prompt, agent || "openclaude", model || null, label || null, nextFireAt, now, now);
        return { ok: true, id, nextFireAt };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * List cron jobs, optionally filtered by workspace or status.
     * @param {{ workspace?: string, status?: string }} opts
     */
    listCronJobs({ workspace, status } = {}) {
      try {
        let sql = "SELECT * FROM cron_jobs WHERE 1=1";
        const params = [];
        if (workspace) {
          const windowsPath = /^[a-z]:[\\/]/i.test(workspace) || /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(workspace);
          if (windowsPath) {
            sql += ` AND (
              (substr(workspace, 2, 1) = ':' AND substr(workspace, 3, 1) IN ('/', char(92)))
              OR substr(workspace, 1, 2) IN ('//', char(92) || char(92))
            ) AND lower(rtrim(replace(workspace, char(92), '/'), '/')) = lower(?)`;
            params.push(workspace.replace(/\\/g, "/").replace(/\/+$/, ""));
          } else {
            sql += " AND workspace = ?";
            params.push(workspace);
          }
        }
        if (status) { sql += " AND status = ?"; params.push(status); }
        sql += " ORDER BY created_at DESC";
        const rows = db.prepare(sql).all(...params);
        return { ok: true, jobs: rows };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * Get a single cron job by ID.
     * @param {{ id: string }} opts
     */
    getCronJob({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      try {
        const row = db.prepare("SELECT * FROM cron_jobs WHERE id = ?").get(id);
        if (!row) return { ok: false, error: "cron job not found" };
        return { ok: true, job: row };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * Delete a cron job by ID.
     * @param {{ id: string }} opts
     */
    deleteCronJob({ id }) {
      if (!id) return { ok: false, error: "id is required" };
      try {
        const result = db.prepare("DELETE FROM cron_jobs WHERE id = ?").run(id);
        if (result.changes === 0) return { ok: false, error: "cron job not found" };
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * Update a cron job's fields.
     * @param {{ id: string, name?: string, schedule?: string, status?: string, task_prompt?: string, agent?: string, model?: string, label?: string }} opts
     */
    updateCronJob({ id, ...fields }) {
      if (!id) return { ok: false, error: "id is required" };
      const allowed = ["name", "schedule", "status", "task_prompt", "agent", "model", "label"];
      const updates = [];
      const params = [];
      for (const [key, val] of Object.entries(fields)) {
        if (allowed.includes(key) && val !== undefined) {
          updates.push(`${key} = ?`);
          params.push(val);
        }
      }
      if (updates.length === 0) return { ok: false, error: "no valid fields to update" };
      updates.push("updated_at = ?");
      params.push(Date.now());
      params.push(id);
      try {
        const result = db.prepare(`UPDATE cron_jobs SET ${updates.join(", ")} WHERE id = ?`).run(...params);
        if (result.changes === 0) return { ok: false, error: "cron job not found" };
        // Recalculate next_fire_at if schedule changed
        if (fields.schedule) {
          const { nextCronAfter } = require("../mcp/bridge/cron-utils.js");
          const nextFireAt = nextCronAfter(fields.schedule, Date.now());
          db.prepare("UPDATE cron_jobs SET next_fire_at = ? WHERE id = ?").run(nextFireAt, id);
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    /**
     * Get all active cron jobs that are due for firing.
     * Used by the tick loop.
     */
    getDueCronJobs(now = Date.now()) {
      try {
        const rows = db.prepare(
          "SELECT * FROM cron_jobs WHERE status = 'active' AND next_fire_at IS NOT NULL AND next_fire_at <= ?"
        ).all(now);
        return rows || [];
      } catch {
        return [];
      }
    },

    recordCronRun({ id, scheduledFor, nextFireAt, status }) {
      db.transaction(() => {
        const inserted = db.prepare(`
          INSERT INTO cron_job_runs (job_id, scheduled_for, status)
          SELECT id, ?, ? FROM cron_jobs WHERE id = ?
          ON CONFLICT (job_id, scheduled_for) DO NOTHING
        `).run(scheduledFor, status, id);
        if (!inserted.changes) return;

        const now = Date.now();
        if (status === "skipped") {
          db.prepare(`
            UPDATE cron_jobs SET next_fire_at = ?, updated_at = ? WHERE id = ? AND next_fire_at = ?
          `).run(nextFireAt, now, id, scheduledFor);
        } else {
          db.prepare(`
            UPDATE cron_jobs
            SET last_fired_at = ?, next_fire_at = ?, last_error = ?, updated_at = ?
            WHERE id = ? AND next_fire_at = ?
          `).run(now, nextFireAt, status === "failed" ? "spawn returned null" : null, now, id, scheduledFor);
        }
        db.prepare(`
          DELETE FROM cron_job_runs
          WHERE job_id = ? AND scheduled_for NOT IN (
            SELECT scheduled_for FROM cron_job_runs WHERE job_id = ? ORDER BY scheduled_for DESC LIMIT 50
          )
        `).run(id, id);
      })();
    },

    listRecentCronRuns(id) {
      return db.prepare(`
        SELECT scheduled_for, status FROM cron_job_runs WHERE job_id = ? ORDER BY scheduled_for DESC LIMIT 10
      `).all(id);
    },

    // ── 4.3 Instruction File Hierarchy ─────────────────────────────────────
    /**
     * Find instruction files walking up from a given directory.
     * Returns array of { path, content } for each instruction file found.
     */
    findInstructionFiles(fromDir, { maxDepth = 10, filenames = ['AGENTS.md', 'CLAUDE.md'] } = {}) {
      const results = [];
      let dir = fromDir;
      for (let i = 0; i < maxDepth && dir; i++) {
        for (const filename of filenames) {
          const filePath = path.join(dir, filename);
          try {
            if (fs.existsSync(filePath)) {
              const content = fs.readFileSync(filePath, 'utf-8').trim();
              if (content.length > 0) {
                results.push({ path: filePath, content, depth: i });
              }
            }
          } catch {}
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
      // Also check global instructions
      const globalPaths = [
        path.join(os.homedir(), '.codebrain', 'AGENTS.md'),
        path.join(os.homedir(), '.codebrain', 'CLAUDE.md'),
      ];
      for (const gPath of globalPaths) {
        try {
          if (fs.existsSync(gPath)) {
            const content = fs.readFileSync(gPath, 'utf-8').trim();
            if (content.length > 0) {
              results.push({ path: gPath, content, depth: -1, global: true });
            }
          }
        } catch {}
      }
      return results;
    },

    // ── Token Usage Recording (for transcript watchers) ─────────────────────
    /**
     * Record token usage from a CLI transcript message.
     * Upserts by (session_id, message_id) to deduplicate streaming rewrites.
     * @param {Object} usage - { model, session_id, task_id?, agent_name, message_id,
     *   input_tokens, output_tokens, cache_read_tokens, cache_write_5m_tokens?, cache_write_1h_tokens? }
     */
    recordTokenUsage(usage) {
      if (!usage || !usage.model || !usage.session_id) return;
      const msgId = usage.message_id || `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        db.prepare(`
          INSERT INTO token_usage (model, session_id, task_id, agent_name, message_id,
            input_tokens, output_tokens, cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(session_id, message_id) DO UPDATE SET
            input_tokens = excluded.input_tokens,
            output_tokens = excluded.output_tokens,
            cache_read_tokens = excluded.cache_read_tokens,
            cache_write_5m_tokens = excluded.cache_write_5m_tokens,
            cache_write_1h_tokens = excluded.cache_write_1h_tokens
        `).run(
          usage.model, usage.session_id, usage.task_id || null,
          usage.agent_name || null, msgId,
          usage.input_tokens || 0, usage.output_tokens || 0,
          usage.cache_read_tokens || 0,
          usage.cache_write_5m_tokens || 0,
          usage.cache_write_1h_tokens || 0,
        );
      } catch { /* ignore dup / schema mismatch */ }
    },

    /**
     * Get token usage summary for a session or agent.
     */
    getTokenUsageSummary({ sessionId, agentName, since } = {}) {
      try {
        let where = [];
        let params = [];
        if (sessionId) { where.push("session_id = ?"); params.push(sessionId); }
        if (agentName) { where.push("agent_name = ?"); params.push(agentName); }
        if (since) { where.push("created_at >= ?"); params.push(since); }
        const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
        const rows = db.prepare(`
          SELECT model, COUNT(*) as message_count,
            SUM(input_tokens) as total_input,
            SUM(output_tokens) as total_output,
            SUM(cache_read_tokens) as total_cache_read,
            SUM(cache_write_5m_tokens) as total_cache_write_5m,
            SUM(cache_write_1h_tokens) as total_cache_write_1h
          FROM token_usage ${clause}
          GROUP BY model
        `).all(...params);
        return { ok: true, data: rows };
      } catch (e) { return { ok: false, error: e.message }; }
    },
  };
}

module.exports = { createMemoryStore };
