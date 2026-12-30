/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createRoot } from "react-dom/client";
import "../../../index.css";
import type { ChatAgentState, ChatMessage } from "../../../types/chat";
import { RouterProvider } from "../../../lib/router";
import { useNavStore } from "../../../stores/nav-store";
import { usePanesStore } from "../../../stores/panes-store";
import { useShellStore } from "../../../stores/shell-store";
import { WorkspaceFrame, useNarrowWindow } from "../../shell/WorkspaceFrame";
import { WorkspacePageRail } from "../../shell/WorkspacePageRail";
import { WorkspaceSidebar } from "../../shell/WorkspaceSidebar";
import "../../shell/openbot-shell.css";
import { ChatView, type ChatPane } from "../ChatView";
import { SshTerminalPanel } from "../../terminal/SshTerminalPanel";
import { useChatViewStore } from "../chat-view-store";
import { ChatWindowView } from "../ChatWindowView";
import { useChatStatesStore } from "../chat-data";
import { AgentHeatTag } from "../../agents/HeatedAgentAvatar";
import { AgentAvatar } from "../../ui/ob/AgentAvatar";
import { AVATAR_HEATS } from "../../ui/ob/agent-avatar";

/* Vitrine do chat com dados de exemplo (todos fictícios), para o UI Tester
   comparar com os stories do OpenBot sem depender de um CLI logado. Cenas:
   conversa (várias mensagens e passos), fila (agente ocupado, fila e
   Aguardando respostas), login (LoginCard), escolha (CliPromptCard),
   liberada (login concluído e fila vazia), vazia (agente sem mensagens) e
   rica (código, tarefas, citação, anexos e o agente trabalhando) e
   calor (chamas e selo por nível de uso, em todos os tamanhos) e
   acoes (o agente encenando cada atividade). */

const params = new URLSearchParams(window.location.search);
if (params.get("theme") === "light") document.documentElement.classList.add("light");
if (params.has("animar")) document.documentElement.classList.add("agents-animated");
const scene = params.get("cena") ?? "conversa";
const now = Date.now();
const min = 60_000;
const WS = "C:/Projetos/loja-web";
const sshPanes: ChatPane[] = scene === "ssh" ? Array.from({ length: 18 }, (_, i) => ({
  id: `ssh-fixture-${i}`, agent: "shell", label: `SSH · Sessão ${i + 1} em servidor de testes com um nome comprido`,
})) : [];

const panes: ChatPane[] = [
  { id: "p-orq", agent: "claude", label: "Orquestrador", model: "claude-opus-4-5", cwd: WS, workspacePath: WS, status: "running" },
  { id: "p-ui", agent: "claude", label: "UI Tester", model: "claude-sonnet-4-5", cwd: WS, workspacePath: WS, status: "running" },
  { id: "p-be", agent: "codex", label: "Backend Worker 1", model: "gpt-5-codex", cwd: WS, workspacePath: WS, status: "running" },
  { id: "p-api", agent: "gemini", label: "Revisor de API", model: "gemini-2.5-pro", cwd: "C:/Projetos/api-pagamentos", workspacePath: "C:/Projetos/api-pagamentos", status: "idle" },
];

const CAPS = { parallelTurns: false, queue: true, images: true, interrupt: true, resume: true, mcp: true, folderRestriction: true, nativeTranscript: true, modelSwitch: false };

const conversation: ChatMessage[] = [
  { id: "m0", paneId: "p-orq", role: "system", text: "", createdAt: now - 42 * min, source: "mailbox", event: { kind: "cli-started", agent: "claude" } } as ChatMessage,
  { id: "m1", paneId: "p-orq", role: "user", text: "Revise o shell novo e diga o que ainda não está no padrão do OpenBot.", createdAt: now - 40 * min, source: "native" },
  {
    id: "m2",
    paneId: "p-orq",
    role: "agent",
    text: "Comparei as capturas com a referência. **O que já está no padrão:** cores, fonte, barra lateral e o trilho de páginas.\n\n**O que falta:**\n- O rodapé da barra lateral corta o texto.\n- O seletor de modelo não tem chevron.\n- O estado vazio ainda não oferece modelos prontos.\n\nVou pedir as correções ao `Frontend Worker 1`.",
    createdAt: now - 38 * min,
    source: "native",
    steps: [
      { id: "s1", name: "Read", summary: "LAYOUT.md", status: "done" },
      { id: "s2", name: "Bash", summary: "node cdp-shot.mjs 9320 02-conversa.png", status: "done" },
      { id: "s3", name: "Edit", summary: "reviews/ui-findings.md", status: "done" },
    ],
  },
  { id: "m3", paneId: "p-orq", role: "peer", authorPaneId: "p-ui", text: "Reprovei o rodapé e o seletor de modelo. O restante passou em 1440 e 1024.", createdAt: now - 20 * min, source: "mailbox" },
  { id: "m3a", paneId: "p-orq", role: "user", text: "Distribua as correções.", createdAt: now - 18 * min, source: "native" },
  { id: "o1", paneId: "p-orq", role: "peer", direction: "outgoing", toPaneId: "p-ui", toName: "UI Tester", text: "Confira o **rodapé** depois da correção.", createdAt: now - 16 * min, source: "mailbox" },
  { id: "o2", paneId: "p-orq", role: "peer", direction: "outgoing", toPaneId: "p-be", toName: "Backend Worker 1", text: "Corrija o contrato do C1.", createdAt: now - 15 * min, source: "mailbox" },
  { id: "o3", paneId: "p-orq", role: "peer", authorPaneId: "p-be", text: "Contrato corrigido, com teste.", createdAt: now - 12 * min, source: "mailbox" },
  { id: "o4", paneId: "p-orq", role: "peer", authorPaneId: "p-api", text: "Revisão sem pendências.", createdAt: now - 10 * min, source: "mailbox" },
  { id: "m4", paneId: "p-orq", role: "user", text: "Ótimo. Peça também a revisão do tema claro.", createdAt: now - 6 * min, source: "native" },
  { id: "m5", paneId: "p-orq", role: "agent", text: "Pedido enviado. Assim que o UI Tester responder, eu junto tudo num relatório.", createdAt: now - 5 * min, source: "native" },
];

function stateFor(): ChatAgentState {
  const base: ChatAgentState = { paneId: "p-orq", agent: "claude", status: "idle", queued: [], awaiting: [], transcript: "native", capabilities: CAPS, preview: "Pedido enviado. Assim que o UI Tester responder…", lastActivityAt: now - 5 * min } as ChatAgentState;
  const queued = [{ id: "q1", paneId: "p-orq", text: "Depois rode os testes de interface.", createdAt: now - min }];
  if (scene === "fila") {
    return {
      ...base,
      status: "working",
      queued,
      awaiting: [
        { id: "w1", toPaneId: "p-ui", toName: "UI Tester", question: "Revise o tema claro", askedAt: now - 4 * min, status: "answered", answerPreview: "Tema claro aprovado, com um contraste a corrigir." },
        { id: "w2", toPaneId: "p-be", toName: "Backend Worker 1", question: "Avatares com a marca", askedAt: now - 4 * min, status: "working" },
        { id: "w3", toPaneId: "p-api", toName: "Revisor de API", question: "Contrato do C1", askedAt: now - 3 * min, status: "requested" },
      ],
    };
  }
  if (scene === "login") return { ...base, status: "waiting", queued, login: { paneId: "p-orq", agent: "claude", reason: "select-method", detectedAt: now } } as ChatAgentState;
  if (scene === "escolha")
    return {
      ...base,
      status: "waiting",
      queued,
      cliPrompt: { paneId: "p-orq", agent: "claude", kind: "trust-folder", detectedAt: now, prompt: "Do you trust the files in this folder?", options: params.has("sem-opcoes") ? undefined : ["Yes, proceed", "No, exit"] },
      ...(params.has("falha") ? { protocolFailure: { agent: "claude", kind: "claude-sdk", reason: "não encontrei o executável do claude", at: now } } : {}),
    } as ChatAgentState;
  if (scene === "rica" || scene === "terminais") return { ...base, status: "working", lastActivityAt: now };
  if (scene === "ferramentas" || scene === "pergunta") return { ...base, status: "working", lastActivityAt: now };
  if (scene === "vazia") return { ...base, preview: undefined, lastActivityAt: undefined };
  return base;
}

/** Resposta com tudo que o chat desenha: código, tarefas, sublista, citação, imagem e o passo ao vivo. */
const rich: ChatMessage[] = [
  { id: "r0", paneId: "p-orq", role: "user", text: "A soma do carrinho está errada. Segue a tela.", createdAt: now - 26 * 60 * min, source: "native", attachments: [{ kind: "image", name: "carrinho.png", path: "C:/t/carrinho.png" }, { kind: "file", name: "pedido.json", path: "C:/t/pedido.json" }] },
  { id: "r1", paneId: "p-orq", role: "agent", text: "## Causa\n\nO desconto entra **antes** do frete. Em `total.ts`:\n\n```ts\n// soma os itens e aplica o desconto\nexport function total(items: Item[], off = 0) {\n  const sum = items.reduce((acc, item) => acc + item.price * item.qty, 0);\n  return sum - off;\n}\n```\n\n### O que falta\n\n- [x] Reproduzir com o pedido anexado\n- [ ] Corrigir a ordem\n  - desconto\n  - frete\n- [ ] ~~Trocar a biblioteca~~", createdAt: now - 26 * 60 * min + 60_000, source: "native", steps: [{ id: "x1", name: "Read", summary: "src/total.ts", status: "done" }] },
  { id: "r2", paneId: "p-orq", role: "user", text: "Corrija e rode os testes.", createdAt: now - 70_000, source: "native", replyTo: "r1", quote: { author: "agent", text: "## Causa\n\nO desconto entra **antes** do frete. Em `total.ts`:" } },
  { id: "live:r3", paneId: "p-orq", role: "agent", text: "Troquei a ordem e estou rodando os testes agora.", createdAt: now - 20_000, source: "native", streaming: true, steps: [{ id: "x2", name: "Edit", summary: "src/total.ts", status: "done" }, { id: "x3", name: "Bash", summary: "npx vitest run total", status: "running" }] },
];
const PREVIEW = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#c9d7c4"/><rect x="60" y="60" width="520" height="280" rx="16" fill="#fff"/><rect x="90" y="100" width="300" height="18" fill="#8aa383"/><rect x="90" y="150" width="440" height="12" fill="#dfe7dc"/><rect x="90" y="280" width="140" height="30" rx="8" fill="#47613f"/></svg>')}`;

const sceneMessages: ChatMessage[] =
  scene === "pergunta"
    ? [{ id: "pergunta", paneId: "p-orq", role: "agent", source: "native", createdAt: now, streaming: true, text: "Posso criar a branch a partir da main?\n\n- Usar main (Recomendado)\n- Informar outra branch de base" }]
    : scene === "terminais"
    ? [...conversation, { id: "log", paneId: "p-orq", role: "user", text: ["...", ...Array.from({ length: 14 }, (_, i) => `Setting up pacote-${i}:amd64 (1.${i}) ...`), 'Load key "/builds/app.tmp/TOM_DEPLOY_SSH_KEY": error in libcrypto', "ERROR: Job failed: exit code 255"].join("\n"), createdAt: now - 60_000, source: "native" }, { ...rich[3], id: "live:log" }]
    : scene === "ferramentas"
    ? [...conversation, {
      id: "tool-results", paneId: "p-orq", role: "agent", text: "Verificação concluída.", createdAt: now - 30_000, source: "native",
      steps: Array.from({ length: 24 }, (_, index) => ({
        id: `tool-${index}`, name: "codebrain.pane_read", status: index === 23 ? "error" : "done",
        summary: `Consulta ${index + 1} · ${"Argumento de exemplo ".repeat(20)}`,
        output: Array.from({ length: 300 }, (_, line) => `Linha ${line + 1} do resultado ${index + 1}`).join("\n"),
      })),
    }, {
      id: "live:tools", paneId: "p-orq", role: "agent", text: "", createdAt: now, source: "native", streaming: true,
      steps: [{ id: "live-tool", name: "Bash", summary: "npm test", status: "running", output: "Testes em andamento." }],
    }]
    : scene === "rica"
    ? rich
    : scene === "vazia"
    ? []
    : scene === "liberada"
      ? [...conversation, { id: "m6", paneId: "p-orq", role: "user", text: "Depois rode os testes de interface.", createdAt: now - min, source: "native", status: "sent" }, { id: "m7", paneId: "p-orq", role: "agent", text: "Rodei os testes: **1.591 passaram**, nenhum falhou.", createdAt: now - 20_000, source: "native", steps: [{ id: "s9", name: "Bash", summary: "npx vitest run", status: "done" }] }]
      : conversation;

const states: Record<string, ChatAgentState> = {
  "p-orq": stateFor(),
  "p-ui": { paneId: "p-ui", agent: "claude", status: "working", queued: [], awaiting: [], transcript: "native", capabilities: CAPS, preview: "Comparando o tema claro com o story", lastActivityAt: now - 2 * min } as ChatAgentState,
  "p-be": { paneId: "p-be", agent: "codex", status: "waiting", queued: [], awaiting: [], transcript: "native", capabilities: CAPS, preview: "Posso substituir os avatares antigos?", lastActivityAt: now - 9 * min } as ChatAgentState,
  "p-api": { paneId: "p-api", agent: "gemini", status: "idle", queued: [], awaiting: [], transcript: "terminal", capabilities: { ...CAPS, nativeTranscript: false }, preview: "Contrato revisado, sem pendências.", lastActivityAt: now - 26 * 60 * min } as ChatAgentState,
};

(window as any).__codebrainChatFixture = {
    history: async ({ paneId }: { paneId: string }) => ({ ok: true, messages: paneId === "p-orq" ? sceneMessages : [], transcript: "native" }),
    send: async () => ({ ok: true, queued: true }),
    cancelQueued: async () => ({ ok: true }),
    interrupt: async () => ({ ok: true }),
    state: async ({ paneId }: { paneId: string }) => states[paneId],
    windowInfo: async ({ paneId }: { paneId: string }) => panes.find((pane) => pane.id === paneId),
    states: async () => Object.values(states),
    onUpdated: () => () => {},
    onState: () => () => {},
    loginStatus: async () => [],
    onLoginStatus: () => () => {},
    loginAction: async () => ({ ok: true }),
    promptAction: async () => ({ ok: true }),
    attachmentPreview: async () => ({ ok: true, dataUrl: PREVIEW }),
    attachmentAction: async () => ({ ok: true }),
};

const quota = (session: number | null, week: number | null) => [
  { id: "5h", usedPct: session, resetsAt: now + 130 * min },
  { id: "7d", usedPct: week, resetsAt: now + 4 * 24 * 60 * min },
];
(window as any).codeBrainApp = new Proxy((window as any).codeBrainApp ?? {}, {
  get: (target, key) =>
    key === "chat" && params.has("destacado")
      ? (window as any).__codebrainChatFixture
      : key === "gitBranches" && scene === "ssh"
      ? { run: async () => ({ ok: true, data: { name: "feature/branch-com-nome-comprido", repository: "fixture", revision: "1", detached: false } }) }
      : key === "agents" || key === "customAcp"
      ? undefined
      : key === "usage"
      ? { heat: async () => ({ ok: true, data: { agents: {}, panes: { "p-orq": 4, "p-ui": 3, "p-be": 2, "p-api": 1 } } }) }
      : key === "accounts"
      ? {
          list: async () => ({
            ok: true,
            accounts: [
              { id: "c1", cli: "claude", label: "Pessoal", locked: true, loggedIn: true, usedPct: 35, windows: quota(12, 35) },
              { id: "c2", cli: "claude", label: "Equipe", locked: false, loggedIn: true, usedPct: 93, windows: quota(93, 60) },
              { id: "x1", cli: "codex", label: "Pessoal", locked: false, loggedIn: true, usedPct: 78, windows: quota(40, 78) },
            ],
          }),
        }
      : target[key],
});

usePanesStore.setState({ panes, activePaneId: "p-orq" } as any);
useNavStore.setState({ tabs: [{ workspacePath: WS, view: { kind: "workspace" } }], activeTabIndex: 0, onHome: false } as any);
useChatStatesStore.setState({ states, started: true });
if (params.has("recolhido")) useShellStore.getState().setRailCollapsed(true);

const terminalPanes = ["AWS SSM - loja-dev", "Servidor A - SSH direto", "Servidor B - SSH direto"].map((name, i) => ({ id: `ssh-${i}`, agent: "shell", label: `SSH · ${name}`, ssh: true, status: "idle", cwd: "C:/x" }) as ChatPane);
if (scene === "terminais") useChatViewStore.setState({ sidePanel: "ssh", sshPaneId: "ssh-0", sshPaneIds: terminalPanes.map((pane) => pane.id) } as any);

function Gallery() {
  const compact = useNarrowWindow();
  const sidebarClosed = useShellStore((state) => state.railCollapsed);
  return (
    <RouterProvider>
      <div className="app-window cb-app-window" style={{ height: "100vh" }}>
        <WorkspacePageRail appVersion="2.1.0" />
        <WorkspaceFrame sidebar={<WorkspaceSidebar appVersion="2.1.0" compact={compact} />} sidebarClosed={sidebarClosed} compact={compact} pageKind="agents">
          <main className="cb-shell-main">
            <div className="cb-shell-layer" style={{ display: "flex" }}>
              <ChatView pane={panes[0]} state={states["p-orq"]} panes={panes} sshPanes={scene === "terminais" ? terminalPanes : sshPanes} />
            </div>
            {scene === "terminais" && <SshTerminalPanel panes={terminalPanes} onOpenAccesses={() => {}} />}
          </main>
        </WorkspaceFrame>
      </div>
    </RouterProvider>
  );
}

/** ?cena=calor: todos os níveis de uso, nos tamanhos em que o avatar aparece. */
function HeatGallery() {
  return (
    <main style={{ display: "grid", gap: 44, padding: "64px 40px", background: "var(--openbot-bg-sidebar)", color: "var(--openbot-text-primary)", minHeight: "100vh", alignContent: "start" }}>
      {AVATAR_HEATS.map((heat) => (
        <div key={heat} style={{ display: "flex", alignItems: "center", gap: 48 }}>
          <span style={{ width: 90 }}>{heat === 0 ? "Frio" : <AgentHeatTag heat={heat} />}</span>
          {[88, 72, 56, 40, 36, 28].map((size, index) => (
            <AgentAvatar key={size} seed={panes[index % panes.length].id} size={size} heat={heat} motion="idle" />
          ))}
          <AgentAvatar seed="foto" url={PHOTO} size={56} heat={heat} />
          <AgentAvatar seed="foto" url={PHOTO} size={40} heat={heat} indicator="working" />
        </div>
      ))}
    </main>
  );
}

/** ?cena=acoes: o agente em cada atividade, grande e no tamanho do chat. */
function ActivityGallery() {
  const activities = ["think", "read", "search", "run", "write", "web", "delegate", "wait", "done"] as const;
  return (
    <main style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 56, padding: 72, background: "var(--openbot-bg-canvas)", color: "var(--openbot-text-primary)", minHeight: "100vh", alignContent: "start" }}>
      {activities.map((activity, index) => (
        <div key={activity} style={{ display: "flex", alignItems: "end", gap: 32 }}>
          <AgentAvatar seed={panes[index % panes.length].id} size={120} heat={(index % 5) as 0 | 1 | 2 | 3 | 4} activity={activity} />
          <span><AgentAvatar seed={panes[index % panes.length].id} size={60} activity={activity} /><br />{activity}</span>
        </div>
      ))}
    </main>
  );
}

const PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#3b6e8f"/><circle cx="40" cy="30" r="14" fill="#f1d3b8"/><path d="M12 80c0-22 12-32 28-32s28 10 28 32z" fill="#f4f4f4"/></svg>')}`;

createRoot(document.getElementById("root")!).render(
  scene === "acoes" ? <ActivityGallery /> : scene === "calor" ? <HeatGallery /> : params.has("destacado") ? <RouterProvider><ChatWindowView paneId="p-orq" /></RouterProvider> : <Gallery />,
);
