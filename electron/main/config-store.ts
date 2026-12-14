import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { app, safeStorage } from "electron";

export interface NotificationSettings { onTaskComplete?: boolean; onMessage?: boolean; onBuildResult?: boolean }
export interface AppConfig {
  theme?: "dark" | "light";
  outputSaver?: boolean;
  autoRestore?: boolean;
  agentCommandApproval?: "always" | "ask";
  agentFullSystemAccess?: boolean;
  globalEnv?: Record<string, string>;
  notifications?: NotificationSettings;
  [key: string]: unknown;
}
const MASK = "********";
const SAFE_LINUX = new Set(["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]);

/** Environment values are encrypted with the OS account key, never sent back to renderer. */
export class ConfigStore {
  private config: AppConfig = {};
  private readonly filePath: string;
  private unreadable = false;
  private globalEnvProtected = true;
  private storedEnvNames: string[] | null = null;
  private envRevision = randomUUID();
  constructor() { this.filePath = path.join(app.getPath("userData"), "app-config.json"); this.load(); }

  private encryptionReady(): boolean {
    try { return safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || SAFE_LINUX.has(safeStorage.getSelectedStorageBackend())); }
    catch { return false; }
  }
  private load(): void {
    let parsed: AppConfig;
    try { parsed = JSON.parse(fs.readFileSync(this.filePath, "utf-8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.unreadable = true; return; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { this.unreadable = true; return; }
    if (Array.isArray(parsed.globalEnvNames) && parsed.globalEnvNames.length > 0 &&
      parsed.globalEnvNames.every(name => typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))) {
      this.storedEnvNames = [...parsed.globalEnvNames];
    }
    delete parsed.globalEnvNames;
    const encrypted = parsed.globalEnvEncrypted;
    if (encrypted !== undefined) {
      try {
        if (typeof encrypted !== "string" || !this.encryptionReady()) throw new Error("encryption unavailable");
        const value = JSON.parse(safeStorage.decryptString(Buffer.from(encrypted, "base64")));
        if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some(v => typeof v !== "string")) throw new Error("invalid encrypted environment");
        parsed.globalEnv = value;
      } catch { this.unreadable = true; this.globalEnvProtected = false; }
      delete parsed.globalEnvEncrypted;
    }
    this.config = parsed;
    // Legacy plaintext stays untouched if encryption or the atomic write fails.
    if (encrypted === undefined && parsed.globalEnv && Object.keys(parsed.globalEnv).length) {
      try { this.persist(parsed); } catch { this.globalEnvProtected = false; /* legacy file is preserved */ }
    }
  }
  private persist(config: AppConfig): void {
    if (this.unreadable) throw new Error("Não foi possível acessar as variáveis protegidas.");
    const disk: AppConfig = { ...config };
    const env = disk.globalEnv;
    delete disk.globalEnv;
    delete disk.globalEnvEncrypted;
    delete disk.globalEnvNames;
    if (env && Object.keys(env).length) {
      if (!this.encryptionReady()) throw new Error("A criptografia do sistema não está disponível; as variáveis não foram salvas.");
      disk.globalEnvEncrypted = safeStorage.encryptString(JSON.stringify(env)).toString("base64");
      disk.globalEnvNames = Object.keys(env);
    }
    const temp = `${this.filePath}.${randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, JSON.stringify(disk, null, 2), { encoding: "utf8", flag: "wx" }); fs.renameSync(temp, this.filePath); }
    finally { try { fs.unlinkSync(temp); } catch {} }
  }
  get(): AppConfig {
    return {
      ...this.config,
      outputSaver: this.config.outputSaver !== false,
      ...(this.config.globalEnv ? { globalEnv: { ...this.config.globalEnv } } : {}),
    };
  }
  getGlobalEnvironment(): Record<string, string> {
    if (this.unreadable) throw new Error("Unable to access protected environment variables.");
    return { ...(this.config.globalEnv ?? {}) };
  }
  getProtectedEnvironmentNames(): string[] | null {
    if (!this.unreadable) return Object.keys(this.config.globalEnv ?? {});
    return this.storedEnvNames && [...this.storedEnvNames];
  }
  createProtectedEnvironment(name: string, value: string): void {
    if (this.unreadable || !this.globalEnvProtected) throw new Error("Protected environment unavailable");
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || typeof value !== "string" || value.includes("\0") || Object.prototype.hasOwnProperty.call(this.config.globalEnv ?? {}, name)) throw new Error("Invalid or existing variable");
    const next = { ...this.config, globalEnv: { ...this.config.globalEnv, [name]: value } };
    this.persist(next);
    this.config = next;
    this.envRevision = randomUUID();
  }
  /** Copy inside the encrypted store only if both names still match the approved state. */
  copyProtectedEnvironment(source: string, destination: string, expectedSource: string): void {
    if (this.unreadable || !this.globalEnvProtected) throw new Error("Protected environment unavailable");
    const current = this.config.globalEnv ?? {};
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(source) || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(destination) || source === destination || !Object.prototype.hasOwnProperty.call(current, source) || Object.prototype.hasOwnProperty.call(current, destination) || current[source] !== expectedSource) throw new Error("Protected environment changed or invalid");
    const next = { ...this.config, globalEnv: { ...current, [destination]: current[source] } };
    this.persist(next);
    this.config = next;
    this.envRevision = randomUUID();
  }
  getPublic(): AppConfig {
    const result = this.get();
    if (result.globalEnv) result.globalEnv = Object.fromEntries(Object.keys(result.globalEnv).map(key => [key, MASK]));
    result.globalEnvProtected = this.globalEnvProtected;
    result.globalEnvRevision = this.envRevision;
    return result;
  }
  setWithExpectedEnvironmentRevision(patch: Partial<AppConfig>, revision: unknown): void {
    if (patch.globalEnv !== undefined && (typeof revision !== "string" || revision !== this.envRevision)) throw new Error("Environment variables changed; reload before saving");
    this.set(patch);
  }
  set(patch: Partial<AppConfig>): void {
    if (this.unreadable) throw new Error("Não foi possível acessar as variáveis protegidas.");
    const next = { ...this.config, ...patch };
    delete next.globalEnvEncrypted;
    delete next.globalEnvProtected;
    delete next.globalEnvNames;
    delete next.globalEnvRevision;
    if (patch.globalEnv !== undefined) {
      if (!patch.globalEnv || typeof patch.globalEnv !== "object" || Array.isArray(patch.globalEnv)) throw new Error("Variáveis inválidas.");
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(patch.globalEnv)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== "string" || value.includes("\0")) throw new Error("Variável inválida.");
        env[key] = value === MASK && this.config.globalEnv?.[key] !== undefined ? this.config.globalEnv[key] : value;
      }
      next.globalEnv = env;
    }
    this.persist(next);
    this.config = next;
    if (patch.globalEnv !== undefined) this.envRevision = randomUUID();
    this.globalEnvProtected = true;
  }
}
