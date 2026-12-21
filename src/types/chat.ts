/** Contrato C1 do chat com o agente. Ver contracts.md (dono: Backend Worker 2). */

export type ChatRole = "user" | "agent" | "peer" | "system";
export type ChatSource = "native" | "terminal" | "mailbox";
export type ChatSendStatus = "queued" | "sent" | "failed";

export interface ChatStep {
  id: string;
  name: string;
  summary: string;
  status: "running" | "done" | "error";
  output?: string;
}

export interface ChatAttachment {
  kind: "image" | "file";
  name: string;
  path?: string;
  mediaType?: string;
}

/** Mensagem citada por uma resposta do usuário. */
export interface ChatQuote {
  author: "agent" | "user" | "peer";
  text: string;
}

export interface ChatMessage {
  id: string;
  paneId: string;
  role: ChatRole;
  authorPaneId?: string;
  authorName?: string;
  /** Em role "peer": "outgoing" = este agente mandou para `toPaneId`. Ausente = recebida. */
  direction?: "outgoing";
  toPaneId?: string;
  toName?: string;
  /** Em role "peer": o que o agente mandou (aviso, pergunta, tarefa ou resultado). */
  peerType?: "update" | "question" | "task" | "result";
  text: string;
  createdAt: number;
  source: ChatSource;
  steps?: ChatStep[];
  attachments?: ChatAttachment[];
  replyTo?: string;
  quote?: ChatQuote;
  status?: ChatSendStatus;
  thinking?: boolean;
  /** C1.6: texto ainda chegando do transporte estruturado (some quando o turno termina). */
  streaming?: boolean;
  /** Em role "system": evento do Codebrain para a UI traduzir; `text` é o texto pt-BR de reserva. */
  event?: { kind: "cli-started" | "cli-exited" | "topic-started" | "goal"; reminder?: number; agent?: string; exitCode?: number; byPaneId?: string; byName?: string };
}

export type ChatAgentStatus = "starting" | "idle" | "working" | "waiting" | "exited";

export interface ChatQueuedMessage {
  id: string;
  paneId: string;
  text: string;
  createdAt: number;
  replyTo?: string;
  quote?: ChatQuote;
}

export interface ChatAwaitingReply {
  id: string;
  toPaneId: string;
  toName?: string;
  question: string;
  askedAt: number;
  status: "requested" | "working" | "answered";
  answerPreview?: string;
}

export type ChatTranscriptKind = "native" | "terminal" | "none";

/** Tela de login do CLI vista no PTY. O cartão de login (contrato C4) consome isto. */
export type ChatLoginReason = "select-method" | "not-logged-in" | "expired" | "invalid-key" | "in-progress";

/** Tela do CLI esperando uma escolha que não é login (tema, confiar na pasta, atualização). */
export type ChatCliPromptKind = "theme" | "trust-folder" | "terms" | "update" | "permission" | "confirm";

export interface ChatCliPrompt {
  paneId: string;
  agent: string;
  kind: ChatCliPromptKind;
  /** Texto limpo da tela (sem ANSI), no máximo 600 caracteres. */
  prompt: string;
  /** Opções numeradas ou listadas visíveis, quando houver. */
  options?: string[];
  detectedAt: number;
  /** Tema: o Enter automático não passou (duas tentativas, 5 s cada); a escolha volta para o usuário. */
  stuck?: boolean;
}

export interface ChatLoginRequired {
  paneId: string;
  agent: string;
  reason: ChatLoginReason;
  detectedAt: number;
  /** Opções do menu de login do CLI, na ordem da tela (texto original). */
  options?: string[];
  /** Link de login que o CLI mostrou, já validado (domínio conhecido). */
  url?: string;
  /** Código que o usuário digita na página (login por código de dispositivo). */
  userCode?: string;
  /** O CLI espera que o usuário cole aqui o código mostrado pela página. */
  needsCode?: boolean;
  /** O CLI aceita chave de API, salva pelo Codebrain (C4 saveApiKey). */
  acceptsApiKey?: boolean;
}

/** C4: login de cada CLI, só pela presença da credencial. */
export type CliLoginState = "signed-in" | "signed-out" | "unknown";

export interface CliLoginStatus {
  agent: string;
  state: CliLoginState;
  /** Como o login foi detectado. */
  via?: "file" | "env" | "codebrain" | "cli";
}

export type ChatLoginAction =
  | { kind: "chooseOption"; index: number }
  | { kind: "submitCode"; code: string }
  | { kind: "openUrl" }
  | { kind: "saveApiKey"; apiKey: string }
  | { kind: "cancel" };

/** C4.2: login iniciado pelas Configurações, num terminal privado do Codebrain. */
export interface CliLoginSession {
  id: string;
  agent: string;
  status: "running" | "done" | "failed" | "cancelled";
  /** Tela de login atual, no mesmo formato do chat (paneId = id da sessão). */
  login?: ChatLoginRequired;
  /** Últimas linhas legíveis do terminal de login (sem ANSI), para quando a tela não é reconhecida. */
  screen?: string;
  error?: string;
}

/** Resposta a uma tela de escolha do CLI (cliPrompt): opção pelo índice ou Esc. */
export type ChatPromptAction = { kind: "chooseOption"; index: number } | { kind: "cancel" };

/** O que a UI pode oferecer para este CLI (contrato C1.2). */
export interface ChatCapabilities {
  /** false: um turno por vez; mensagens novas esperam na fila. */
  parallelTurns: boolean;
  queue: boolean;
  images: boolean;
  /** Botão parar: chat.interrupt manda a tecla do CLI. */
  interrupt: boolean;
  steer?: boolean;
  sendQueuedNow?: boolean;
  resume: boolean;
  mcp: boolean;
  /** Restrição de pastas aplicada pelo próprio CLI. */
  folderRestriction: boolean;
  /** Turnos lidos da sessão nativa; false = texto do terminal. */
  nativeTranscript: boolean;
  modelSwitch: boolean;
}

/** C1.6: como o chat fala com o CLI. "pty" = tela do terminal (fallback). */
export type ChatTransportKind = "claude-sdk" | "codex-app-server" | "acp" | "pty";

export type ChatApprovalKind = "command" | "file-change" | "permission" | "tool" | "question";

export interface ChatApprovalOption {
  id: string;
  kind: "allow-once" | "allow-always" | "reject-once" | "reject-always";
  /** pt-BR de reserva; a UI traduz por `kind`. */
  label: string;
}

/** C1.6: pedido de aprovação de uma ferramenta, para o ApprovalCard. */
export interface ChatApprovalRequest {
  id: string;
  paneId: string;
  kind: ChatApprovalKind;
  /** Uma linha: o comando, o arquivo ou a ferramenta. */
  title: string;
  detail?: string;
  cwd?: string;
  stepId?: string;
  options: ChatApprovalOption[];
  createdAt: number;
}

export interface ChatAgentState {
  paneId: string;
  status: ChatAgentStatus;
  queued: ChatQueuedMessage[];
  lastActivityAt?: number;
  lastReplyAt?: number;
  preview?: string;
  awaiting: ChatAwaitingReply[];
  transcript: ChatTranscriptKind;
  /** Presente enquanto o CLI mostra uma tela de login; a fila espera. */
  login?: ChatLoginRequired;
  /** Presente enquanto o CLI espera uma escolha no terminal; a fila espera. */
  cliPrompt?: ChatCliPrompt;
  agent: string;
  capabilities: ChatCapabilities;
  /** C1.6: transporte em uso. Ausente = "pty". */
  transport?: ChatTransportKind;
  /**
   * C1.6: o CLI tem protocolo, mas ele não abriu. O pane fica no terminal só
   * para o painel Terminal; o chat não manda mensagens ao TUI e mostra o aviso
   * com "Tentar de novo" (chat.retryProtocol) e "Abrir terminal".
   */
  protocolFailure?: ChatProtocolFailure;
  /** C1.6: ferramentas esperando a decisão do usuário; o turno espera. */
  approvals?: ChatApprovalRequest[];
}

export interface ChatProtocolFailure {
  agent: string;
  /** Transporte que falhou ("acp", "codex-app-server", "claude-sdk"). */
  kind: ChatTransportKind;
  /** Motivo curto em pt-BR, para o aviso e o log (sem segredos). */
  reason: string;
  at: number;
}

export interface ChatHistoryResult {
  liveOnly?: boolean;
  ok: boolean;
  messages: ChatMessage[];
  transcript: ChatTranscriptKind;
  error?: string;
}

export interface ChatSendResult {
  ok: boolean;
  message?: ChatMessage;
  queued?: boolean;
  error?: string;
}

export interface ChatRuntimeChange {
  paneId: string;
  agent: string;
  providerId: string;
  model: string;
}

export type ChatRuntimeChangeResult = { ok: true; pending: boolean } | { ok: false; error: string };

export interface ImportedChatHistory { id: string; provider: "claude" | "openclaude" | "codex"; importedAt: number; messages: ChatMessage[] }
export type ImportedChatHistorySummary = Pick<ImportedChatHistory, "id" | "provider" | "importedAt"> & { messageCount: number };

export interface ChatBridge {
  listImportedHistory: () => Promise<ImportedChatHistorySummary[]>;
  readImportedHistory: (args: { id: string }) => Promise<ImportedChatHistory | null>;
  chooseClaudeHistory: (args: { provider: "claude" | "openclaude" | "codex" }) => Promise<{ cancelled: true } | { cancelled: false; conversation: ImportedChatHistory }>;
  requestRuntimeChange: (args: ChatRuntimeChange) => Promise<ChatRuntimeChangeResult>;
  openWindow: (args: { paneId: string }) => Promise<{ ok: boolean; error?: string }>;
  windowInfo: (args: { paneId: string }) => Promise<{ id: string; agent?: string; label?: string; cwd?: string; workspacePath?: string; providerId?: string; model?: string } | null>;
  history: (args: { paneId: string; limit?: number; liveOnly?: boolean }) => Promise<ChatHistoryResult>;
  send: (args: { paneId: string; text: string; replyTo?: string }) => Promise<ChatSendResult>;
  cancelQueued: (args: { paneId: string; id: string }) => Promise<{ ok: boolean; error?: string }>;
  /** Anexos da conversa: só caminhos que aparecem no histórico do pane. */
  attachmentPreview?: (args: { paneId: string; path: string }) => Promise<{ ok: boolean; dataUrl?: string; size?: number; error?: string }>;
  attachmentAction?: (args: { paneId: string; path: string; action: "open" | "reveal" }) => Promise<{ ok: boolean; error?: string }>;
  /** Arquivo citado numa mensagem: abre no editor, no programa padrão ou mostra na pasta. */
  openFileLink?: (args: { paneId: string; path: string; line?: number }) => Promise<{ ok: boolean; error?: string }>;
  sendQueuedNow?: (args: { paneId: string; id: string; action: "steer" | "interrupt" }) => Promise<{ ok: boolean; error?: string }>;
  interrupt: (args: { paneId: string }) => Promise<{ ok: boolean; error?: string }>;
  state: (args: { paneId: string }) => Promise<ChatAgentState>;
  states: () => Promise<ChatAgentState[]>;
  onUpdated: (callback: (paneId: string, liveOnly?: boolean) => void) => () => void;
  onState: (callback: (state: ChatAgentState) => void) => () => void;
  onLoginRequired: (callback: (login: ChatLoginRequired) => void) => () => void;
  /** C4: executa uma ação do cartão de login no PTY do agente. */
  loginAction: (args: { paneId: string; action: ChatLoginAction }) => Promise<{ ok: boolean; error?: string; restartRequired?: boolean }>;
  /** C4: responde a uma tela de escolha do CLI (confiar na pasta, atualização…). */
  promptAction: (args: { paneId: string; action: ChatPromptAction }) => Promise<{ ok: boolean; error?: string }>;
  /** C1.6: responde a um pedido de aprovação (ApprovalCard) com o id da opção. */
  respondApproval: (args: { paneId: string; id: string; optionId: string }) => Promise<{ ok: boolean; error?: string }>;
  /** C1.6: reabre pelo protocolo um agente com `state.protocolFailure`. */
  retryProtocol: (args: { paneId: string }) => Promise<{ ok: boolean; paneId?: string; error?: string }>;
  /** C4.2: inicia o login de um CLI fora de qualquer agente. */
  startLogin: (args: { agent: string }) => Promise<CliLoginSession>;
  loginSessionAction: (args: { id: string; action: ChatLoginAction }) => Promise<{ ok: boolean; error?: string; restartRequired?: boolean }>;
  stopLogin: (args: { id: string }) => Promise<{ ok: boolean }>;
  onLoginSession: (callback: (session: CliLoginSession) => void) => () => void;
  /** C4: estado de login de cada CLI detectado. */
  loginStatus: () => Promise<CliLoginStatus[]>;
  onLoginStatus: (callback: (statuses: CliLoginStatus[]) => void) => () => void;
}
