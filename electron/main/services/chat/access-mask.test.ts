// @vitest-environment node
import { describe, expect, it } from "vitest";
import { maskSecrets } from "../access-grants";
import { hideTerminalPreview, maskTerminalMessages } from "./access-mask";
import type { ChatAgentState, ChatMessage } from "../../../../src/types/chat";

const message = (text: string, source: ChatMessage["source"] = "terminal"): ChatMessage => ({
  id: "m", paneId: "p", role: "agent", text, createdAt: 1, source,
});

describe("limite de saída do terminal no chat", () => {
  it("mascara segredos do cofre, inclusive curtos, e tokens conhecidos antes de retornar o histórico", async () => {
    const [result] = await maskTerminalMessages([message("senha XY e ghp_abcdefghijklmnopqrstuvwxyz0123456789")], async (text) => maskSecrets(text, ["XY"]));
    expect(result!.text).not.toContain("XY");
    expect(result!.text).not.toContain("ghp_");
  });

  it("não expõe a saída nem etapas se o cofre não puder ser lido", async () => {
    const input = { ...message("senha"), steps: [{ id: "s", name: "senha", summary: "senha", status: "done" as const, output: "senha" }] };
    const [result] = await maskTerminalMessages([input], async () => { throw new Error("cofre bloqueado"); });
    expect(JSON.stringify(result)).not.toContain("senha");
    expect(result!.text).toBe("[•••]");
  });

  it("preserva mensagens de outras origens e não mostra prévia de terminal truncada no meio de segredo", async () => {
    const input = message("normal", "native");
    expect((await maskTerminalMessages([input], async () => { throw new Error(); }))[0]).toBe(input);
    const state = { paneId: "p", transcript: "terminal", preview: "prefixo-do-seg", status: "idle", queued: [], awaiting: [] } as unknown as ChatAgentState;
    expect(hideTerminalPreview(state).preview).toBeUndefined();
    expect(hideTerminalPreview({ ...state, transcript: "native" }).preview).toBe(state.preview);
  });
});
