/**
 * O que o chat pode oferecer para cada CLI (contrato C1.2). Vem do registro de
 * harnesses e do que o chat realmente implementa; a UI decide por aqui.
 */
import type { ChatCapabilities } from "../../../../src/types/chat";
import { getHarness } from "../spawn/cli-registry";
import { folderAccessSupport } from "../spawn/folder-access";

/** CLIs cuja sessão nativa o chat lê (turnos, passos e anexos de verdade). */
const NATIVE_TRANSCRIPT = new Set(["claude", "openclaude", "codex"]);
/** CLIs que param o turno com Esc sem sair da sessão. */
const ESC_INTERRUPT = new Set(["claude", "openclaude", "codex", "gemini", "gemini-cli", "kiro", "copilot"]);

export function chatCapabilities(agent: string | undefined): ChatCapabilities {
  const id = agent === "gemini-cli" ? "gemini" : agent ?? "";
  const entry = getHarness(id);
  const verified = Boolean(entry?.verified);
  return {
    // Um PTY por agente: o CLI processa um pedido por vez; o resto espera na fila.
    parallelTurns: false,
    queue: id !== "shell" && Boolean(entry),
    // O composer só envia texto ao PTY; colar imagem num TUI não é confiável.
    images: false,
    interrupt: ESC_INTERRUPT.has(id),
    resume: verified && Boolean(entry?.capabilities.resume),
    mcp: verified && Boolean(entry?.capabilities.mcp),
    // Fonte única: C5 (Backend Worker 1). "partial" também conta: o CLI restringe, com ressalvas.
    folderRestriction: folderAccessSupport(id).level !== "none",
    nativeTranscript: NATIVE_TRANSCRIPT.has(id),
    modelSwitch: verified && Boolean(entry?.capabilities.model),
  };
}

/** Teclas que interrompem o turno atual, ou null quando o CLI não tem um jeito seguro. */
export function interruptKeys(agent: string | undefined): string | null {
  return ESC_INTERRUPT.has(agent ?? "") ? "\x1b" : null;
}
