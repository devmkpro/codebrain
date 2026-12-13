/**
 * Feature 8: Per-pane token tracking with SQLite persistence.
 * Stores token usage per pane so costs survive app restarts.
 */

import Database from "better-sqlite3";
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";
import log from "electron-log/main.js";

export interface TokenRow {
  paneId: string;
  workspacePath: string;
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
  firstSeen: number;
  lastSeen: number;
}

export interface UsageAmounts { input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number }
export interface UsageDay extends UsageAmounts { date: string; costStatus?: "available" | "partial" | "unavailable" }
export interface UsagePane extends UsageAmounts { paneId: string; workspacePath: string; lastSeen: number }
export interface UsageWorkspace extends UsageAmounts { workspacePath: string; agents: number }
export interface UsageReport { totals: UsageAmounts; daily: UsageDay[]; panes: UsagePane[]; workspaces: UsageWorkspace[]; firstSeen: number; lastSeen: number }

/** De onde veio a medição (colunas acrescentadas depois; vazias nos registros antigos). */
export interface UsageMeta { cli?: string; providerId?: string; model?: string; costSource?: "reported" | "estimated" | "unavailable"; agentId?: string }
export interface UsageSourceRow extends UsageAmounts { paneId: string; cli: string; providerId: string; costSource: string; lastSeen: number }
/** Respostas de um pane num dia de idade (0 = últimas 24 h), para o calor do avatar. */
export interface UsageHeatRow { paneId: string; agentId: string; age: number; turns: number }

const DB_PATH = path.join(os.homedir(), ".codebrain", "token-tracker.db");

export class TokenTracker {
  private db: Database.Database;
  private insertStmt!: Database.Statement;
  private aggByPaneStmt!: Database.Statement;
  private aggByWorkspaceStmt!: Database.Statement;

  constructor(dbPath = DB_PATH) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pane_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pane_id TEXT NOT NULL,
        workspace_path TEXT NOT NULL DEFAULT '',
        ts INTEGER NOT NULL,
        input INTEGER NOT NULL DEFAULT 0,
        output INTEGER NOT NULL DEFAULT 0,
        cache_read INTEGER NOT NULL DEFAULT 0,
        cache_write INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_pane_tokens_pane_id ON pane_tokens(pane_id);
      CREATE INDEX IF NOT EXISTS idx_pane_tokens_workspace ON pane_tokens(workspace_path, ts);
    `);

    // Migração só aditiva.
    const columns = new Set((this.db.prepare("PRAGMA table_info(pane_tokens)").all() as { name: string }[]).map((column) => column.name));
    for (const column of ["cli", "provider_id", "model", "cost_source", "agent_id"]) {
      if (!columns.has(column)) this.db.exec(`ALTER TABLE pane_tokens ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_pane_tokens_ts ON pane_tokens(ts)");

    this.insertStmt = this.db.prepare(`
      INSERT INTO pane_tokens (pane_id, workspace_path, ts, input, output, cache_read, cache_write, cost_usd, cli, provider_id, model, cost_source, agent_id)
      VALUES (@paneId, @workspacePath, @ts, @input, @output, @cacheRead, @cacheWrite, @costUsd, @cli, @providerId, @model, @costSource, @agentId)
    `);

    this.aggByPaneStmt = this.db.prepare(`
      SELECT
        pane_id,
        workspace_path,
        SUM(input) as inputTokens,
        SUM(output) as outputTokens,
        SUM(cache_read) as cacheRead,
        SUM(cache_write) as cacheWrite,
        SUM(cost_usd) as costUsd,
        MIN(ts) as firstSeen,
        MAX(ts) as lastSeen
      FROM pane_tokens
      WHERE pane_id = @paneId
      GROUP BY pane_id
    `);

    this.aggByWorkspaceStmt = this.db.prepare(`
      SELECT
        pane_id,
        workspace_path,
        SUM(input) as inputTokens,
        SUM(output) as outputTokens,
        SUM(cache_read) as cacheRead,
        SUM(cache_write) as cacheWrite,
        SUM(cost_usd) as costUsd,
        MIN(ts) as firstSeen,
        MAX(ts) as lastSeen
      FROM pane_tokens
      WHERE workspace_path = @workspacePath AND ts >= @sinceMs
      GROUP BY pane_id
    `);

    log.info("[token-tracker] initialized at", dbPath);
  }

  private agentResolver: ((paneId: string) => string | null) | null = null;

  /**
   * Quem diz de qual agente salvo é um pane. O vínculo pane → agente só
   * existe em memória enquanto o pane vive, então ele é gravado junto de cada
   * registro: é o que deixa o calor do avatar sobreviver ao fechamento do pane.
   */
  setAgentResolver(resolver: ((paneId: string) => string | null) | null): void {
    this.agentResolver = resolver;
  }

  private agentOf(paneId: string, meta: UsageMeta): string {
    if (meta.agentId) return meta.agentId;
    try {
      return this.agentResolver?.(paneId) ?? "";
    } catch {
      return "";
    }
  }

  recordTokens(
    paneId: string,
    input: number,
    output: number,
    cacheRead = 0,
    cacheWrite = 0,
    costUsd = 0,
    workspacePath = "",
    meta: UsageMeta = {}
  ): void {
    try {
      this.insertStmt.run({ paneId, workspacePath, ts: Date.now(), input, output, cacheRead, cacheWrite, costUsd, cli: meta.cli ?? "", providerId: meta.providerId ?? "", model: meta.model ?? "", costSource: meta.costSource ?? "", agentId: this.agentOf(paneId, meta) });
    } catch (e: any) {
      log.warn("[token-tracker] recordTokens error:", e.message);
    }
  }

  aggregateByPane(paneId: string): TokenRow | null {
    try {
      const row = this.aggByPaneStmt.get({ paneId }) as any;
      if (!row) return null;
      return {
        paneId: row.pane_id,
        workspacePath: row.workspace_path,
        inputTokens: row.inputTokens ?? 0,
        outputTokens: row.outputTokens ?? 0,
        cacheRead: row.cacheRead ?? 0,
        cacheWrite: row.cacheWrite ?? 0,
        costUsd: row.costUsd ?? 0,
        firstSeen: row.firstSeen ?? 0,
        lastSeen: row.lastSeen ?? 0,
      };
    } catch (e: any) {
      log.warn("[token-tracker] aggregateByPane error:", e.message);
      return null;
    }
  }

  aggregateByWorkspace(workspacePath: string, sinceMs = 0): TokenRow[] {
    try {
      const rows = this.aggByWorkspaceStmt.all({ workspacePath, sinceMs }) as any[];
      return rows.map((row) => ({
        paneId: row.pane_id,
        workspacePath: row.workspace_path,
        inputTokens: row.inputTokens ?? 0,
        outputTokens: row.outputTokens ?? 0,
        cacheRead: row.cacheRead ?? 0,
        cacheWrite: row.cacheWrite ?? 0,
        costUsd: row.costUsd ?? 0,
        firstSeen: row.firstSeen ?? 0,
        lastSeen: row.lastSeen ?? 0,
      }));
    } catch (e: any) {
      log.warn("[token-tracker] aggregateByWorkspace error:", e.message);
      return [];
    }
  }

  /** Relatório da página Uso: totais, um ponto por dia e somas por agente e por projeto. */
  usageReport(sinceMs = 0): UsageReport {
    const empty: UsageReport = { totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, daily: [], panes: [], workspaces: [], firstSeen: 0, lastSeen: 0 };
    try {
      const totals = this.db.prepare(`
        SELECT COALESCE(SUM(input),0) AS input, COALESCE(SUM(output),0) AS output, COALESCE(SUM(cache_read),0) AS cacheRead,
               COALESCE(SUM(cache_write),0) AS cacheWrite, COALESCE(SUM(cost_usd),0) AS costUsd, MIN(ts) AS firstSeen, MAX(ts) AS lastSeen
        FROM pane_tokens WHERE ts >= @sinceMs`).get({ sinceMs }) as any;
      const daily = this.db.prepare(`
        SELECT date(ts / 1000, 'unixepoch', 'localtime') AS date, SUM(input) AS input, SUM(output) AS output,
               SUM(cache_read) AS cacheRead, SUM(cache_write) AS cacheWrite, SUM(cost_usd) AS costUsd,
               CASE WHEN SUM(CASE WHEN cost_source = 'unavailable' THEN 1 ELSE 0 END) = 0 THEN 'available'
                    WHEN SUM(CASE WHEN cost_source != 'unavailable' THEN 1 ELSE 0 END) = 0 THEN 'unavailable'
                    ELSE 'partial' END AS costStatus
        FROM pane_tokens WHERE ts >= @sinceMs GROUP BY date ORDER BY date`).all({ sinceMs }) as UsageDay[];
      const panes = this.db.prepare(`
        SELECT pane_id AS paneId, workspace_path AS workspacePath, SUM(input) AS input, SUM(output) AS output,
               SUM(cache_read) AS cacheRead, SUM(cache_write) AS cacheWrite, SUM(cost_usd) AS costUsd, MAX(ts) AS lastSeen
        FROM pane_tokens WHERE ts >= @sinceMs GROUP BY pane_id ORDER BY (SUM(input) + SUM(output)) DESC LIMIT 200`).all({ sinceMs }) as UsagePane[];
      const workspaces = this.db.prepare(`
        SELECT workspace_path AS workspacePath, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead,
               SUM(cache_write) AS cacheWrite, SUM(cost_usd) AS costUsd, COUNT(DISTINCT pane_id) AS agents
        FROM pane_tokens WHERE ts >= @sinceMs GROUP BY workspace_path ORDER BY (SUM(input) + SUM(output)) DESC LIMIT 100`).all({ sinceMs }) as UsageWorkspace[];
      return {
        totals: { input: totals.input, output: totals.output, cacheRead: totals.cacheRead, cacheWrite: totals.cacheWrite, costUsd: totals.costUsd },
        daily, panes, workspaces, firstSeen: totals.firstSeen ?? 0, lastSeen: totals.lastSeen ?? 0,
      };
    } catch (e: any) {
      log.warn("[token-tracker] usageReport error:", e.message);
      return empty;
    }
  }

  /** Somas por agente, CLI, provedor e origem do custo: cada registro cai em uma linha só. */
  usageSources(sinceMs = 0): UsageSourceRow[] {
    try {
      return this.db.prepare(`
        SELECT pane_id AS paneId, cli, provider_id AS providerId, cost_source AS costSource,
               SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead,
               SUM(cache_write) AS cacheWrite, SUM(cost_usd) AS costUsd, MAX(ts) AS lastSeen
        FROM pane_tokens WHERE ts >= @sinceMs GROUP BY pane_id, cli, provider_id, cost_source`).all({ sinceMs }) as UsageSourceRow[];
    } catch (e: any) {
      log.warn("[token-tracker] usageSources error:", e.message);
      return [];
    }
  }

  /** Respostas por pane, agente e dia de idade desde `sinceMs`. Um registro é uma resposta do CLI. */
  heatRows(sinceMs: number, now = Date.now()): UsageHeatRow[] {
    try {
      return this.db.prepare(`
        SELECT pane_id AS paneId, agent_id AS agentId, CAST((@now - ts) / 86400000 AS INTEGER) AS age, COUNT(*) AS turns
        FROM pane_tokens WHERE ts >= @sinceMs GROUP BY pane_id, agent_id, age`).all({ sinceMs, now }) as UsageHeatRow[];
    } catch (e: any) {
      log.warn("[token-tracker] heatRows error:", e.message);
      return [];
    }
  }

  close(): void {
    try {
      this.db.close();
    } catch { /* ignore */ }
  }
}

// Singleton
let _instance: TokenTracker | null = null;
export function getTokenTracker(): TokenTracker {
  if (!_instance) _instance = new TokenTracker();
  return _instance;
}
