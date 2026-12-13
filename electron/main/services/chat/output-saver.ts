const OUTPUT_GUIDANCE = "Keep replies under 80 words unless the task needs more. Preserve requested details, format, code, and evidence.";

export function usesOutputSaver(enabled: unknown, agent: string): boolean {
  // Other harnesses currently deliver additional instructions through a user message.
  return enabled === true && (agent === "claude" || agent === "codex");
}

export function withOutputSaverSystemPrompt(prompt: string): string {
  return `${prompt}\n\n${OUTPUT_GUIDANCE}`;
}
