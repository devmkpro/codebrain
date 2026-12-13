import type { ChatAgentState, ChatMessage } from "../../../../src/types/chat";

type Mask = (text: string) => Promise<string>;

/** Only terminal-origin content needs this boundary; never return it if masking fails. */
export async function maskTerminalMessages(messages: ChatMessage[], mask: Mask): Promise<ChatMessage[]> {
  return Promise.all(messages.map(async (message) => {
    if (message.source !== "terminal") return message;
    try {
      return {
        ...message,
        text: await mask(message.text),
        ...(message.steps ? { steps: await Promise.all(message.steps.map(async (step) => ({
          ...step, name: await mask(step.name), summary: await mask(step.summary),
          ...(step.output !== undefined ? { output: await mask(step.output) } : {}),
        }))) } : {}),
      };
    } catch {
      return { ...message, text: "[•••]", steps: undefined };
    }
  }));
}

/** A preview is already truncated, possibly in the middle of a secret. */
export function hideTerminalPreview(state: ChatAgentState): ChatAgentState {
  if (state.transcript !== "terminal" || !state.preview) return state;
  const { preview: _preview, ...safe } = state;
  return safe;
}
