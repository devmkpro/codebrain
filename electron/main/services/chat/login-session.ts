/**
 * Login de um CLI a partir das Configurações (contrato C4.2). Roda o comando de
 * login do CLI num terminal privado — fora da lista de agentes, numa pasta do
 * próprio Codebrain — e expõe a mesma tela de login do chat (opções, link,
 * código). Código e chave nunca vão para log.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { ChatLoginAction, ChatLoginRequired, CliLoginSession } from "../../../../src/types/chat";
import { appendScreenTail, cursorOptionIndex, describeLoginScreen, detectCliPrompt, detectLoginScreen, menuOptions } from "./cli-screens";
import { isAllowedLoginUrl } from "./cli-login";

export interface LoginPty {
  write: (data: string) => void;
  kill: () => void;
  onData: (callback: (data: string) => void) => void;
  onExit: (callback: (exitCode: number) => void) => void;
}

export interface LoginSessionDeps {
  /** Comando de login do registro de CLIs, ex.: "claude auth login". */
  loginCommand: (agent: string) => string | null;
  spawn: (agent: string, args: string[], cwd: string) => Promise<LoginPty | null>;
  cwd: string;
  isSignedIn: (agent: string) => Promise<boolean>;
  reuseExisting?: (agent: string) => boolean;
  openExternal: (url: string) => void;
  saveApiKey: (agent: string, apiKey: string) => { ok: boolean; error?: string };
  emit: (session: CliLoginSession) => void;
  now?: () => number;
  keyDelayMs?: number;
  /** Metadados da credencial OAuth, sem ler tokens. */
  credentialVersion?: (agent: string) => string | null;
  credentialPollMs?: number;
}

interface Running {
  session: CliLoginSession;
  pty: LoginPty | null;
  screen: string;
  answeredAt: number;
  credentialTimer?: ReturnType<typeof setInterval>;
  checkingCredential?: boolean;
}

let counter = 0;

export class LoginSessions {
  private sessions = new Map<string, Running>();

  constructor(private readonly deps: LoginSessionDeps) {}

  get(id: string): CliLoginSession | undefined {
    const running = this.sessions.get(id);
    return running ? { ...running.session } : undefined;
  }

  private publish(running: Running): void {
    try { this.deps.emit({ ...running.session }); } catch { /* janela fechada */ }
  }

  private refreshLogin(running: Running): void {
    const agent = running.session.agent;
    const reason = detectLoginScreen(running.screen.slice(-2_000)) ?? "in-progress";
    const login: ChatLoginRequired = { paneId: running.session.id, agent, reason, detectedAt: running.session.login?.detectedAt ?? (this.deps.now?.() ?? Date.now()), ...describeLoginScreen(running.screen, agent) };
    const screen = agent === "antigravity" ? undefined : running.screen.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim()).slice(-10).join("\n").slice(-800);
    const before = JSON.stringify({ ...(running.session.login ?? {}), detectedAt: 0, screen: running.session.screen });
    if (before !== JSON.stringify({ ...login, detectedAt: 0, screen })) {
      running.session.login = login;
      running.session.screen = screen;
      this.publish(running);
    }
  }

  async start(agent: string): Promise<CliLoginSession> {
    for (const running of this.sessions.values()) {
      if (running.session.agent === agent && running.session.status === "running") return { ...running.session };
    }
    const id = `login_${(this.deps.now?.() ?? Date.now()).toString(36)}_${(counter += 1)}`;
    const command = this.deps.loginCommand(agent);
    const session: CliLoginSession = { id, agent, status: "running" };
    const running: Running = { session, pty: null, screen: "", answeredAt: 0 };
    this.sessions.set(id, running);
    if (!command) {
      session.status = "failed";
      session.error = "Este CLI não tem um comando de login conhecido.";
      return { ...session };
    }
    try {
      if ((this.deps.reuseExisting?.(agent) ?? agent === "kiro") && await this.deps.isSignedIn(agent).catch(() => false)) {
        this.complete(running);
        return { ...session };
      }
      if (session.status !== "running") return { ...session };
      const initialCredential = this.deps.credentialVersion?.(agent) ?? null;
      fs.mkdirSync(this.deps.cwd, { recursive: true });
      const pty = await this.deps.spawn(agent, command.split(/\s+/).slice(1), this.deps.cwd);
      if (!pty) throw new Error("O CLI não foi encontrado neste computador.");
      running.pty = pty;
      if ((agent === "gemini" || agent === "gemini-cli") && this.deps.credentialVersion) {
        running.credentialTimer = setInterval(() => {
          if (running.session.status !== "running" || running.checkingCredential || !running.session.login || (!running.session.login.url && !running.session.login.needsCode)) return;
          let current: string | null;
          try { current = this.deps.credentialVersion?.(agent) ?? null; } catch { return; }
          if (!current || current === initialCredential) return;
          running.checkingCredential = true;
          void this.deps.isSignedIn(agent).then((signedIn) => {
            if (signedIn && running.session.status === "running") this.complete(running);
          }).catch(() => {}).finally(() => { running.checkingCredential = false; });
        }, this.deps.credentialPollMs ?? 1000);
        running.credentialTimer.unref?.();
      }
      pty.onData((data) => {
        running.screen = appendScreenTail(running.screen, data, 6_000);
        if (/login successful|logged in successfully|successfully logged in|authenticated successfully|login complete/i.test(running.screen.slice(-800))) {
          void this.finish(running);
          return;
        }
        // A pasta do login é do próprio Codebrain e vazia: confiar nela é seguro, e
        // o tema só muda cores. As duas telas recebem a primeira opção, sozinhas.
        const prompt = detectCliPrompt(running.screen.slice(-1_500));
        const now = this.deps.now?.() ?? Date.now();
        // Só quando o menu atual (o último da tela) é o de confiar na pasta ou de tema.
        const current = menuOptions(running.screen.slice(-1_500)).options;
        const trustsOnlyLoginFolder = /^trust folder \(/i.test(current[0] ?? "") && current.some((option) => /^don.t trust$/i.test(option));
        const isCurrent = prompt === "theme" || trustsOnlyLoginFolder || (prompt === "trust-folder" && current.some((option) => /trust/i.test(option)));
        if (isCurrent && now - running.answeredAt > 2_000) {
          running.answeredAt = now;
          const { cursor } = menuOptions(running.screen);
          const keys = [...Array(cursor).fill("\x1b[A"), "\r"];
          keys.forEach((key, index) => setTimeout(() => { try { running.pty?.write(key); } catch { /* saiu */ } }, (this.deps.keyDelayMs ?? 60) * index));
          running.screen = "";
          return;
        }
        this.refreshLogin(running);
      });
      pty.onExit(() => { void this.finish(running); });
      this.refreshLogin(running);
    } catch (error) {
      session.status = "failed";
      session.error = error instanceof Error ? error.message : String(error);
      this.publish(running);
    }
    return { ...session };
  }

  private async finish(running: Running): Promise<void> {
    if (running.session.status !== "running") return;
    const signedIn = await this.deps.isSignedIn(running.session.agent).catch(() => false);
    if (running.session.status !== "running") return;
    if (signedIn) { this.complete(running); return; }
    running.session.status = "failed";
    running.session.error = "O login não foi concluído. Tente de novo.";
    this.cleanup(running);
  }

  private complete(running: Running): void {
    if (running.session.status !== "running") return;
    running.session.status = "done";
    this.cleanup(running);
  }

  private cleanup(running: Running): void {
    if (running.credentialTimer) clearInterval(running.credentialTimer);
    running.credentialTimer = undefined;
    running.session.login = undefined;
    try { running.pty?.kill(); } catch { /* já saiu */ }
    running.pty = null;
    this.publish(running);
  }

  action(id: string, action: ChatLoginAction): { ok: boolean; error?: string; restartRequired?: boolean } {
    const running = this.sessions.get(id);
    if (!running || running.session.status !== "running") return { ok: false, error: "Este login já terminou." };
    const pty = running.pty;
    const login = running.session.login;
    try {
      switch (action.kind) {
        case "chooseOption": {
          const count = login?.options?.length ?? 0;
          if (!pty || !Number.isInteger(action.index) || action.index < 0 || action.index >= count) return { ok: false, error: "Opção de login inválida." };
          const from = cursorOptionIndex(running.screen);
          const step = action.index > from ? "\x1b[B" : "\x1b[A";
          const keys = [...Array(Math.abs(action.index - from)).fill(step), "\r"];
          const delay = this.deps.keyDelayMs ?? 60;
          keys.forEach((key, position) => {
            if (!delay || position === 0) pty.write(key);
            else setTimeout(() => { try { pty.write(key); } catch { /* saiu */ } }, delay * position);
          });
          return { ok: true };
        }
        case "submitCode": {
          const code = typeof action.code === "string" ? action.code.trim() : "";
          if (!pty || !code || code.length > 2_000 || /[\r\n]/.test(code)) return { ok: false, error: "Cole o código exibido na página." };
          if (running.session.agent === "antigravity") {
            if (!login?.needsCode || !/^[\x21-\x7e]+$/.test(code)) return { ok: false, error: "Cole o código exibido na página." };
            pty.write(`${code}\n`);
            return { ok: true };
          }
          pty.write(`\x1b[200~${code}\x1b[201~`);
          setTimeout(() => { try { pty.write("\r"); } catch { /* saiu */ } }, this.deps.keyDelayMs ?? 150);
          return { ok: true };
        }
        case "openUrl":
          if (!login?.url || !isAllowedLoginUrl(login.url)) return { ok: false, error: "O CLI ainda não mostrou um link de login." };
          this.deps.openExternal(login.url);
          return { ok: true };
        case "saveApiKey": {
          const apiKey = typeof action.apiKey === "string" ? action.apiKey.trim() : "";
          if (!apiKey || apiKey.length > 500 || /\s/.test(apiKey)) return { ok: false, error: "Cole uma chave de API válida." };
          const saved = this.deps.saveApiKey(running.session.agent, apiKey);
          if (!saved.ok) return saved;
          void this.finish(running);
          return { ok: true };
        }
        case "cancel":
          this.stop(id);
          return { ok: true };
        default:
          return { ok: false, error: "Ação de login desconhecida." };
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  stop(id: string): void {
    const running = this.sessions.get(id);
    if (!running) return;
    if (running.credentialTimer) clearInterval(running.credentialTimer);
    running.credentialTimer = undefined;
    try { running.pty?.kill(); } catch { /* já saiu */ }
    running.pty = null;
    if (running.session.status === "running") {
      running.session.status = "cancelled";
      running.session.login = undefined;
      this.publish(running);
    }
  }

  stopAll(): void {
    for (const id of this.sessions.keys()) this.stop(id);
  }
}

export function loginWorkspace(userData: string): string {
  return path.join(userData, "cli-login");
}
