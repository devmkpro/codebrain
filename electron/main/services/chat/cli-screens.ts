/**
 * Telas do CLI que nunca viram mensagem de chat (contrato C1): banner de
 * inicialização, menus de login e "Press Enter to continue". Funções puras.
 */
import type { ChatCliPromptKind, ChatLoginReason, ChatLoginRequired } from "../../../../src/types/chat";
import { isAllowedLoginUrl } from "./cli-login";
import { cleanTerminalReply } from "../conversation-turns";

const LOGIN_PATTERNS: [RegExp, ChatLoginReason][] = [
  [/select login method/i, "select-method"],
  [/choose (an )?(authentication|login) method|how would you like to authenticate|login with google|sign in with chatgpt|sign in with your chatgpt/i, "select-method"],
  [/invalid api key|api key (is )?(invalid|not valid)|incorrect api key/i, "invalid-key"],
  [/oauth token (has )?expired|token (has )?expired|session (has )?expired|credentials? (have|has) expired/i, "expired"],
  [/paste code here|use the url below to sign in|browser didn'?t open|browser did not open|opening authentication page in your browser|navigate to this url to authenticate|opening browser to sign in|waiting for (the )?(browser|authentication|login)|finish (signing|logging) in in your browser/i, "in-progress"],
  [/please run \/login|run \/login to|not logged in|you are not logged in|login required|please log ?in|sign in to continue|authentication required/i, "not-logged-in"],
];

/** Motivo da tela de login visível no texto, ou null. */
export function detectLoginScreen(text: string): ChatLoginReason | null {
  for (const [pattern, reason] of LOGIN_PATTERNS) if (pattern.test(text)) return reason;
  return null;
}

const OPTION_LINE = /^(?:([❯>●◉])\s*)?(?:✔\s*)?(\d+)[.)]\s+(.+?)\s*$/;

/** Último menu numerado da tela (1, 2, 3… seguidos), sem bordas de caixa; e onde está o cursor. */
export function menuOptions(text: string): { options: string[]; cursor: number } {
  const lines = text.slice(-3_000).split("\n").map((line) => line.replace(/^[\s│┃|]+|[\s│┃|]+$/g, ""));
  let group: { label: string; marked: boolean }[] = [];
  let current: { label: string; marked: boolean }[] = [];
  let expected = 1;
  for (const line of lines) {
    const match = OPTION_LINE.exec(line);
    if (match && Number(match[2]) === expected) {
      current.push({ label: match[3].replace(/\s+/g, " "), marked: Boolean(match[1]) });
      expected += 1;
      continue;
    }
    if (match && Number(match[2]) === 1) {
      current = [{ label: match[3].replace(/\s+/g, " "), marked: Boolean(match[1]) }];
      expected = 2;
      continue;
    }
    if (current.length) { group = current; current = []; expected = 1; }
  }
  if (current.length) group = current;
  const cursor = group.findIndex((entry) => entry.marked);
  return { options: group.map((entry) => entry.label).slice(0, 8), cursor: cursor < 0 ? 0 : cursor };
}

/** Junta um link que o TUI quebrou em várias linhas. */
function extractUrl(text: string): string | undefined {
  const start = text.lastIndexOf("https://") >= 0 ? text.lastIndexOf("https://") : text.lastIndexOf("http://localhost");
  if (start < 0) return undefined;
  let url = "";
  for (const line of text.slice(start).split("\n")) {
    const piece = line.trim();
    if (!url) { url = piece.split(/\s/)[0]; if (/\s/.test(piece)) break; continue; }
    if (!piece || /\s/.test(piece) || !/^[\w\-._~:/?#[\]@!$&'()*+,;=%]+$/.test(piece)) break;
    url += piece;
  }
  return url.replace(/[)>.,]+$/, "") || undefined;
}

/** Detalhes do menu de login para o cartão: opções, link, código e se o CLI espera um código colado. */
export function describeLoginScreen(text: string, agent: string): Pick<ChatLoginRequired, "options" | "url" | "userCode" | "needsCode" | "acceptsApiKey"> {
  const recent = text.slice(-2_500);
  const { options } = menuOptions(recent);
  const candidate = extractUrl(recent);
  const url = isAllowedLoginUrl(candidate) ? candidate : undefined;
  const userCode = agent === "antigravity" ? undefined : /(?:code|código)[^\n]{0,40}?\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/i.exec(recent)?.[1];
  const needsCode = (agent === "antigravity" && Boolean(url)) || /paste (the )?code|enter (the )?(authorization )?code|cole o código/i.test(recent.slice(-600));
  // Só onde o Codebrain sabe guardar a chave (API_KEY_TEMPLATE); nos outros, a opção do próprio CLI basta.
  const acceptsApiKey = agent === "claude" || agent === "openclaude" || agent === "codex";
  return {
    ...(options.length ? { options } : {}),
    ...(url ? { url } : {}),
    ...(userCode ? { userCode } : {}),
    ...(needsCode ? { needsCode } : {}),
    ...(acceptsApiKey ? { acceptsApiKey } : {}),
  };
}

const PROMPT_PATTERNS: [RegExp, ChatCliPromptKind][] = [
  [/choose the text style|let'?s get started/i, "theme"],
  [/do you trust the files in this folder|do you trust this folder|\d\.\s+trust (this |parent )?folder|trust this folder|is this a project you (created|trust)/i, "trust-folder"],
  [/accept (the )?terms|terms of (service|use)|privacy policy.*(accept|agree)|do you (accept|agree)/i, "terms"],
  [/update available|new version (is )?available|would you like to update|upgrade now/i, "update"],
  [/do you want to (proceed|make this edit|create|run|allow)|allow (this|the following) (command|tool|edit)|requires (your )?(approval|permission)/i, "permission"],
  [/\[y\/n\]|\(y\/n\)|are you sure\?|press y to confirm/i, "confirm"],
];

/** Texto e opções da tela de escolha atual, para o cartão da UI. */
export function describeCliPrompt(tail: string): { prompt: string; options?: string[] } {
  const lines = tail.split("\n").map((line) => line.replace(/^[\s│┃|]+|[\s│┃|]+$/g, "").replace(/\s+/g, " ").trim()).filter(Boolean).filter((line) => !/^[─━╌═╭╮╰╯-]{6,}$/.test(line));
  const { options } = menuOptions(tail);
  const prompt = lines.slice(-14).join("\n").slice(-600);
  return options.length ? { prompt, options } : { prompt };
}

/** Tela do CLI que espera uma escolha do usuário (fora login). O chat não responde por ele. */
export function detectCliPrompt(text: string): ChatCliPromptKind | null {
  // Permissão e confirmação só contam no fim da tela: uma resposta que cite "(y/n)" não é pergunta.
  const end = text.slice(-400);
  for (const [pattern, kind] of PROMPT_PATTERNS) if (pattern.test(kind === "permission" || kind === "confirm" || kind === "terms" ? end : text)) return kind;
  return null;
}

/** Tela que só pede Enter para seguir, sem decisão nenhuma. Atualização, confirmação,
 *  permissão ou escolha numerada nunca recebem Enter automático. */
/** Posição do cursor (❯) entre as opções numeradas visíveis, a partir de 0. */
export function cursorOptionIndex(text: string): number {
  return menuOptions(text).cursor;
}

export function isPressEnterPrompt(text: string): boolean {
  if (!/press enter to continue/i.test(text)) return false;
  return !DECISION_SCREEN.test(text);
}

// Escolha com cursor (❯), sim/não, atualização ou pedido de permissão. A tela de avisos de
// segurança do Claude Code tem lista numerada sem cursor e continua recebendo Enter.
const DECISION_SCREEN = /update|upgrade|install|new version|nova versão|\[y\/n\]|\(y\/n\)|❯|^\s*>\s*\d+[.)]\s|yes, proceed|allow this|approve|do you want to/im;

const NOISE_LINES = [
  /^\s*[─━│┃╭╮╰╯┌┐└┘├┤┬┴┼═║╔╗╚╝▐▛▜▙▟█▀▄░▒▓\s*·•✻✳✶✽-]+\s*$/u,
  /welcome to (claude code|codex|gemini|openclaude|kiro|copilot|kimi)/i,
  /tips for getting started/i,
  /\/help for help|\/status for your current setup|for shortcuts|\? for shortcuts/i,
  /^\s*cwd\s*:/i,
  /press enter to continue/i,
  /^\s*(❯|>)?\s*\d\.\s.*(subscription|console account|api usage billing|3rd-party platform|bedrock|vertex|foundry)/i,
  /claude code can be used with your claude subscription/i,
  /select login method|browser didn't open|paste code here|use the url below to sign in/i,
  /^\s*(bypass permissions|accept edits|plan mode) (on|off)\b/i,
  /^\s*(⏵⏵|⏸)/u,
  /^\s*context left until auto-compact/i,
];

/** Remove do texto do PTY o que é tela do CLI, não resposta. */
export function stripCliNoise(text: string): string {
  // Uma tela inteira de login ou de escolha some; uma resposta longa que só cita
  // essas palavras fica, sem as linhas de ruído.
  if ((detectLoginScreen(text) || detectCliPrompt(text)) && text.length < 1_500) return "";
  return text
    .split("\n")
    .filter((line) => !NOISE_LINES.some((pattern) => pattern.test(line)))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Mantém só o final legível da saída, para detectar a tela atual. */
export function appendScreenTail(tail: string, chunk: string, max = 4_000): string {
  return cleanTerminalReply(`${tail}\n${chunk}`).slice(-max);
}

/** Opções da tela de tema do Claude Code ("Dark mode", "Light mode"...) e a marcada pelo cursor. */
export function themeMenu(text: string): { options: string[]; cursor: number } {
  const options: string[] = [];
  let cursor = -1;
  let checked = -1;
  for (const raw of text.split("\n")) {
    if (!/\b(dark|light) mode\b|match terminal|colou?r ?blind|ansi colou?rs/i.test(raw)) continue;
    const label = raw.replace(/^[\s\u276f>\u2714\u2713\d.)]+/, "").replace(/[\s\u2714\u2713]+$/, "").replace(/\s+/g, " ").trim();
    if (!label || options.includes(label)) continue;
    if (/^\s*[\u276f>]/.test(raw)) cursor = options.length;
    if (/[\u2714\u2713]/.test(raw)) checked = options.length;
    options.push(label);
  }
  return { options, cursor: cursor >= 0 ? cursor : checked >= 0 ? checked : 0 };
}
