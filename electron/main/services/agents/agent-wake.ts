import { randomUUID } from "node:crypto";
import { ipcMain } from "electron";
import type { AppContext } from "../../context";
import type { Agent } from "../../../../src/types/agents";
import { isUpdateInstalling } from "../update-state";

/* Agente salvo que está parado: aparece para os outros agentes e abre quando
   recebe uma mensagem. Quem abre é a janela, pelo mesmo caminho do clique. */

const WAKE_TIMEOUT_MS = 45_000;

export interface WakeResult { ok: boolean; paneId?: string; error?: string }
interface AgentSource { list(): Agent[] }
type Send = (channel: string, payload: { requestId: string; agentId: string; paneId?: string }) => void;

/** Id que os outros agentes usam: a conversa mais recente ou, sem conversa, o do próprio agente. */
const addressOf = (agent: Agent) => agent.conversations?.[0]?.paneId ?? agent.id;
const canOpen = (agent: Agent) => agent.cli !== "shell" && Boolean(agent.conversations?.[0]?.workspacePath || agent.workspacePath);

export function stoppedAgents(agents: readonly Agent[], isOpen: (paneId: string) => boolean) {
  return agents.filter((agent) => canOpen(agent) && !agent.paneIds.some(isOpen)).map((agent) => ({
    paneId: addressOf(agent), label: agent.name, agent: agent.cli,
    cwd: agent.conversations?.[0]?.workspacePath || agent.workspacePath, status: "stopped" as const,
  }));
}

export class AgentWaker {
  private readonly opening = new Map<string, Promise<WakeResult>>();
  private readonly waiting = new Map<string, (result: WakeResult) => void>();

  constructor(private readonly agents: AgentSource, private readonly isOpen: (paneId: string) => boolean, private readonly send: Send, private readonly timeoutMs = WAKE_TIMEOUT_MS) {}

  wake(target: string): Promise<WakeResult> {
    if (this.isOpen(target)) return Promise.resolve({ ok: true, paneId: target });
    const agent = this.agents.list().find((item) => item.id === target || item.conversations?.some((chat) => chat.paneId === target));
    if (!agent || !canOpen(agent) || isUpdateInstalling()) return Promise.resolve({ ok: false, error: "pane not found" });
    const open = agent.id === target ? agent.paneIds.find(this.isOpen) : undefined;
    if (open) return Promise.resolve({ ok: true, paneId: open });
    const paneId = agent.id === target ? agent.conversations?.[0]?.paneId : target;
    const key = paneId ?? agent.id;
    const running = this.opening.get(key);
    if (running) return running;
    const result = this.request(agent.id, paneId).finally(() => this.opening.delete(key));
    this.opening.set(key, result);
    return result;
  }

  answer(requestId: string, result: WakeResult): void {
    this.waiting.get(requestId)?.(result);
  }

  private request(agentId: string, paneId?: string): Promise<WakeResult> {
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const finish = (result: WakeResult) => {
        clearTimeout(timer);
        this.waiting.delete(requestId);
        const opened = result.ok && result.paneId && this.isOpen(result.paneId);
        resolve(opened ? { ok: true, paneId: result.paneId } : { ok: false, error: result.error || "O agente está parado e não abriu." });
      };
      const timer = setTimeout(() => finish({ ok: false, error: "O agente está parado e não abriu a tempo." }), this.timeoutMs);
      this.waiting.set(requestId, finish);
      this.send("agents:wake", { requestId, agentId, paneId });
    });
  }
}

const wakers = new WeakMap<AppContext, AgentWaker>();

/** Um só por app: dois pedidos para o mesmo agente não abrem duas sessões. */
export function getAgentWaker(ctx: AppContext, agents: AgentSource, send: Send): AgentWaker {
  let waker = wakers.get(ctx);
  if (!waker) wakers.set(ctx, waker = createAgentWaker(ctx, agents, send));
  return waker;
}

function createAgentWaker(ctx: AppContext, agents: AgentSource, send: Send): AgentWaker {
  const waker = new AgentWaker(agents, (paneId) => ctx.ptyManager.hasPane(paneId), send);
  ipcMain.on("agents:woken", (event, args: { requestId?: unknown; ok?: unknown; paneId?: unknown; error?: unknown }) => {
    if (event.sender !== ctx.mainWindow?.webContents) return;
    waker.answer(String(args?.requestId ?? ""), {
      ok: args?.ok === true,
      ...(typeof args?.paneId === "string" ? { paneId: args.paneId } : {}),
      ...(typeof args?.error === "string" ? { error: args.error.slice(0, 300) } : {}),
    });
  });
  return waker;
}
