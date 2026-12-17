/**
 * Teste de carga do Codebrain, somente em modo dev.
 *
 * Com `CODEBRAIN_STRESS="agents=8,terminals=6,interval=12"`, abre panes de
 * agente que usam um agente ACP falso (scripts/dev-stress/fake-acp-agent.mjs)
 * e terminais com saída contínua (scripts/dev-stress/terminal-flood.mjs). Os
 * agentes recebem um prompt novo a cada `interval` segundos, então o histórico
 * cresce como numa sessão real. O agente falso não chama modelo nem rede.
 *
 * Com `cli=codex,model=gpt-6-luna` os agentes são Codex reais (gastam cota),
 * presos à pasta `CODEBRAIN_STRESS_CWD`. Veja scripts/dev-stress/run.ps1.
 */
import { app } from "electron";
import log from "electron-log/main.js";
import * as fs from "node:fs";
import * as path from "node:path";
import type { AppContext } from "../context";
import { listCustomAcpAgents, saveCustomAcpAgent } from "./custom-acp-store";
import { spawnPaneInternal } from "./pane-spawn";

export interface StressSpec {
  agents: number;
  terminals: number;
  /** Segundos entre prompts de continuação; 0 manda só o primeiro. */
  intervalSec: number;
  /** "fake" usa o agente ACP falso; outro valor é o CLI real (ex.: "codex"). */
  cli: string;
  model?: string;
}

/** Tarefas só de leitura para agentes reais, em rodízio. */
const REAL_PROMPTS = [
  "Somente leitura: não altere nenhum arquivo. Leia src/components/chat e explique em detalhes como o streaming de mensagens chega à tela, citando arquivos e funções.",
  "Somente leitura: não altere nenhum arquivo. Analise electron/main/services e liste possíveis gargalos de desempenho, com os trechos de código.",
  "Somente leitura: não altere nenhum arquivo. Explique como os terminais (pty-manager e TerminalPane) transmitem saída ao renderer e onde pode haver custo alto.",
  "Somente leitura: não altere nenhum arquivo. Mapeie os stores em src/stores e diga quais re-renderizam a interface com mais frequência.",
];
const REAL_FOLLOW_UP = "Somente leitura: continue a análise em outra pasta do projeto e mostre os trechos mais relevantes.";

const STRESS_AGENT_NAME = "Stress (ACP falso)";
const LIMIT = 40;

export function parseStressSpec(raw: string | undefined): StressSpec | null {
  if (!raw?.trim()) return null;
  const values = new Map<string, number>();
  for (const part of raw.split(",")) {
    const [key, value] = part.split("=").map(s => s.trim());
    const n = Number(value);
    if (key && Number.isFinite(n)) values.set(key, n);
  }
  const clamp = (n: number | undefined, fallback: number, max: number) => Math.min(max, Math.max(0, Math.floor(n ?? fallback)));
  const text = new Map(raw.split(",").map(part => part.split("=").map(s => s.trim()) as [string, string]));
  const cli = /^[a-z0-9-]{1,40}$/i.test(text.get("cli") ?? "") ? text.get("cli")! : "fake";
  const model = /^[\w.:-]{1,80}$/.test(text.get("model") ?? "") ? text.get("model") : undefined;
  const interval = clamp(values.get("interval"), cli === "fake" ? 12 : 120, 3600);
  const spec: StressSpec = {
    agents: clamp(values.get("agents"), 6, LIMIT),
    terminals: clamp(values.get("terminals"), 4, LIMIT),
    intervalSec: interval === 0 ? 0 : Math.max(3, interval),
    cli,
    ...(model ? { model } : {}),
  };
  return spec.agents + spec.terminals > 0 ? spec : null;
}

function scriptPath(name: string): string {
  return path.join(app.getAppPath(), "scripts", "dev-stress", name);
}

function ensureFakeAgent(dataDir: string): string {
  const command = process.execPath.toLowerCase().includes("electron") ? "node" : process.execPath;
  const args = [scriptPath("fake-acp-agent.mjs")];
  const existing = listCustomAcpAgents(dataDir).find(agent => agent.name === STRESS_AGENT_NAME);
  return saveCustomAcpAgent(dataDir, { id: existing?.id, name: STRESS_AGENT_NAME, command, args }).id;
}

export async function startDevStress(ctx: AppContext, spec: StressSpec): Promise<() => void> {
  const cwd = process.env.CODEBRAIN_STRESS_CWD ? path.resolve(process.env.CODEBRAIN_STRESS_CWD) : path.join(ctx.DATA_DIR, "stress-workspace");
  fs.mkdirSync(cwd, { recursive: true });
  const fake = spec.cli === "fake";
  const agentId = fake ? ensureFakeAgent(ctx.DATA_DIR) : spec.cli;
  const timers: Array<ReturnType<typeof setInterval>> = [];
  log.info(`[dev-stress] abrindo ${spec.agents} agentes ${spec.cli}${spec.model ? ` (${spec.model})` : ""} e ${spec.terminals} terminais em ${cwd}; continuação a cada ${spec.intervalSec || "-"}s`);

  for (let i = 0; i < spec.terminals; i++) {
    const result = await spawnPaneInternal(ctx, {
      agent: "shell",
      cwd,
      label: `stress-terminal-${i + 1}`,
      args: ["/d", "/c", "node", scriptPath("terminal-flood.mjs")],
      transport: "pty",
    });
    if (!result.ok) log.warn(`[dev-stress] terminal ${i + 1} falhou: ${result.error}`);
  }

  for (let i = 0; i < spec.agents; i++) {
    const result = await spawnPaneInternal(ctx, {
      agent: agentId,
      ...(fake ? {} : { providerId: `${spec.cli}-oauth`, permissionMode: "default" }),
      ...(spec.model ? { model: spec.model } : {}),
      cwd,
      label: `stress-agente-${i + 1}`,
      // Agentes reais ficam presos à pasta de teste (cópia do projeto).
      ...(fake ? {} : { folderAccess: { mode: "workspace" as const, folders: [] } }),
      initialPrompt: fake ? "Analise o módulo e continue." : REAL_PROMPTS[i % REAL_PROMPTS.length],
    });
    if (!result.ok || !result.paneId) {
      log.warn(`[dev-stress] agente ${i + 1} falhou: ${result.error}`);
      continue;
    }
    const paneId = result.paneId;
    // Espalha os prompts para os agentes não falarem todos ao mesmo tempo.
    const offset = Math.round((spec.intervalSec * 1000 * i) / Math.max(1, spec.agents));
    if (!spec.intervalSec) continue;
    const followUp = fake ? "Continue para o próximo passo." : REAL_FOLLOW_UP;
    setTimeout(() => {
      timers.push(setInterval(() => {
        try { ctx.chat?.send(paneId, followUp); } catch (error) { log.warn(`[dev-stress] envio falhou: ${String(error)}`); }
      }, spec.intervalSec * 1000));
    }, offset);
  }

  return () => timers.forEach(clearInterval);
}
