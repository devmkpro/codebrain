import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import type { NativeSession } from "../../../src/types/native-session";
import { resumeHarnessId, validateSessionId } from "./spawn/session-resume";

export interface SavedConversationPane {
  id: string;
  paneIds?: string[];
  paneCapturedAt?: Record<string, number>;
  agent: string;
  cwd: string;
  workspacePath: string;
  providerId?: string;
  model?: string;
  role?: string;
  accountId?: string;
  accountLabel?: string;
  permissionMode?: string;
  allowedSkills?: string[];
  agentName?: string;
  session: NativeSession;
}

interface ConversationRow {
  id: string;
  workspacePath: string;
  savedAt: number;
  panes: SavedConversationPane[];
}

export function sessionScope(agent: string, cwd: string, accountId?: string, env: NodeJS.ProcessEnv = process.env): string {
  const rootVars: Record<string, string> = { codex: "CODEX_HOME", claude: "CLAUDE_CONFIG_DIR", openclaude: "OPENCLAUDE_CONFIG_DIR", gemini: "GEMINI_CLI_HOME", kimi: "KIMI_CODE_HOME", copilot: "COPILOT_HOME", kiro: "KIRO_HOME", grok: "GROK_HOME", hermes: "HERMES_HOME" };
  const harness = resumeHarnessId(agent);
  const normalized = path.resolve(cwd);
  return createHash("sha256").update(JSON.stringify([
    os.hostname(), os.homedir(), harness, process.platform === "win32" ? normalized.toLowerCase() : normalized,
    accountId ?? "", env[rootVars[harness]] ?? "",
  ])).digest("hex");
}

/** Local metadata only. The harness remains the owner of the full transcript.
 * One atomic file per conversation: no migration of the user's memory database,
 * no env, auth keys, command line arguments or terminal contents are serialized.
 */
export class NativeSessionStore {
  private readonly files = new Map<string, { mtimeMs: number; size: number; pane: SavedConversationPane | null }>();
  private rows: ConversationRow[] = [];
  private byPane = new Map<string, SavedConversationPane>();
  private directoryMtime: number | null = null;

  constructor(private readonly directory: string) {}

  save(pane: SavedConversationPane): SavedConversationPane {
    validateSessionId(pane.session.id);
    const key = createHash("sha256").update(JSON.stringify([pane.agent, pane.session.scopeKey, pane.session.id])).digest("hex");
    const target = path.join(this.directory, `${key}.json`);
    const paneTimes = new Map<string, number>();
    if (fs.existsSync(target)) {
      const previous = JSON.parse(fs.readFileSync(target, "utf8")) as SavedConversationPane;
      if (Array.isArray(previous.paneIds)) {
        for (const id of previous.paneIds) {
          if (typeof id === "string") paneTimes.set(id, captureTime(previous, id));
        }
      }
    }
    paneTimes.set(pane.id, pane.session.capturedAt);
    const saved: SavedConversationPane = {
      id: key, agent: pane.agent, cwd: pane.cwd, workspacePath: pane.workspacePath,
      paneIds: [...paneTimes.keys()],
      paneCapturedAt: Object.fromEntries(paneTimes),
      providerId: pane.providerId, model: pane.model, role: pane.role,
      accountId: pane.accountId, accountLabel: pane.accountLabel, permissionMode: pane.permissionMode,
      allowedSkills: pane.allowedSkills?.filter(name => /^[a-zA-Z0-9_.-]+$/.test(name)), agentName: pane.agentName,
      session: { provider: pane.agent, harnessId: pane.agent, id: pane.session.id,
        capturedAt: pane.session.capturedAt, confidence: pane.session.confidence,
        source: pane.session.source, scopeKey: pane.session.scopeKey, conversationId: key },
    };
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(saved), { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, target);
    } finally {
      this.directoryMtime = null;
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    return saved;
  }

  forPane(paneId: string): SavedConversationPane | null {
    this.refresh();
    return this.byPane.get(paneId) ?? null;
  }

  list(workspace?: string): ConversationRow[] {
    this.refresh();
    const wanted = workspace && path.resolve(workspace);
    return this.rows
      .filter(row => !wanted || path.resolve(row.workspacePath) === wanted)
      .map(row => ({ ...row, panes: [...row.panes] }));
  }

  /**
   * O chat consulta a conversa salva várias vezes por mensagem. Todo arquivo entra por
   * rename, o que muda a data da pasta: sem mudança nela, a memória basta; com mudança,
   * só os arquivos novos ou alterados são lidos.
   */
  private refresh(): void {
    let directoryMtime: number;
    let entries: string[];
    try {
      directoryMtime = fs.statSync(this.directory).mtimeMs;
      if (directoryMtime === this.directoryMtime) return;
      entries = fs.readdirSync(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      directoryMtime = 0;
      entries = [];
    }
    const present = new Set(entries.filter(entry => /^[a-f0-9]{64}\.json$/.test(entry)));
    for (const entry of this.files.keys()) if (!present.has(entry)) this.files.delete(entry);
    for (const entry of present) {
      const file = path.join(this.directory, entry);
      try {
        const { mtimeMs, size } = fs.statSync(file);
        const known = this.files.get(entry);
        if (known && known.mtimeMs === mtimeMs && known.size === size) continue;
        this.files.delete(entry);
        this.files.set(entry, { mtimeMs, size, pane: readPane(file, entry.slice(0, -5)) });
      } catch { this.files.delete(entry); }
    }
    this.rows = [...this.files.values()]
      .flatMap(({ pane }) => pane ? [{ id: pane.id, workspacePath: pane.workspacePath, savedAt: pane.session.capturedAt, panes: [pane] }] : [])
      .sort((a, b) => b.savedAt - a.savedAt);
    this.byPane = new Map();
    for (const { panes: [pane] } of this.rows) {
      if (!Array.isArray(pane.paneIds)) continue;
      for (const id of pane.paneIds) {
        const latest = this.byPane.get(id);
        if (!latest || captureTime(pane, id) > captureTime(latest, id)) this.byPane.set(id, pane);
      }
    }
    // Uma gravação no mesmo instante desta leitura teria a mesma data: a próxima consulta confere de novo.
    this.directoryMtime = Date.now() - directoryMtime > 50 ? directoryMtime : null;
  }

  delete(id: string, workspace?: string): void {
    if (!/^[a-f0-9]{64}$/.test(id)) return;
    if (workspace && !this.list(workspace).some(row => row.id === id)) return;
    const file = path.join(this.directory, `${id}.json`);
    this.directoryMtime = null;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }

  clear(workspace?: string): void {
    for (const row of this.list(workspace)) this.delete(row.id, workspace);
  }
}

/** A damaged metadata file must not hide the other conversations. */
function readPane(file: string, id: string): SavedConversationPane | null {
  try {
    const pane = JSON.parse(fs.readFileSync(file, "utf8")) as SavedConversationPane;
    if (!pane.session?.id || pane.id !== id || typeof pane.workspacePath !== "string") return null;
    validateSessionId(pane.session.id);
    return pane;
  } catch { return null; }
}

function captureTime(pane: SavedConversationPane, paneId: string): number {
  const timestamp = pane.paneCapturedAt?.[paneId];
  return typeof timestamp === "number" && Number.isFinite(timestamp) ? timestamp : pane.session.capturedAt;
}
