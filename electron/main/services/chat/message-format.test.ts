import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../../../../src/types/chat";
import { conversationFile, imagePreview, opensSafely } from "./chat-attachments";
import { ChatService } from "./chat-service";
import { quoteOf, readUserMessage, withQuote } from "./message-format";

const user = (text: string): ChatMessage => ({ id: "u", paneId: "p", role: "user", text, createdAt: 1, source: "native" });

describe("citação e anexos da mensagem", () => {
  it("a citação vai no texto do CLI e volta separada", () => {
    const quote = quoteOf({ ...user("linha 1\n\n> já citada"), role: "agent" })!;
    const wire = withQuote("e o prazo?", quote);
    expect(wire).toBe("[In reply to your message]\n> linha 1\n> \n> > já citada\n\ne o prazo?");
    expect(readUserMessage(user(wire))).toMatchObject({ text: "e o prazo?", quote: { author: "agent", text: "linha 1\n\n> já citada" } });
  });

  it("os caminhos do fim viram anexos; um @ no meio da frase não", () => {
    expect(readUserMessage(user("veja\n\n@C:\\tmp\\tela 1.png\n@/home/a/log.txt"))).toMatchObject({
      text: "veja",
      attachments: [{ kind: "image", name: "tela 1.png", path: "C:\\tmp\\tela 1.png" }, { kind: "file", name: "log.txt", path: "/home/a/log.txt" }],
    });
    const plain = user("fale com @Revisor");
    expect(readUserMessage(plain)).toBe(plain);
  });
});

describe("responder citando pelo ChatService", () => {
  function service(alive = true) {
    const submit = vi.fn();
    const entries = [
      { type: "assistant", uuid: "a1", timestamp: "2026-12-13T10:00:00Z", message: { id: "m1", content: [{ type: "text", text: "Prefiro a opção B." }] } },
    ];
    const chat = new ChatService({
      submit,
      isAlive: () => alive,
      pane: () => ({ agent: "claude", cwd: "/w", name: "Ana" }),
      livePaneIds: () => ["p"],
      transcriptFile: () => "x.jsonl",
      readEntries: () => entries,
      emitUpdated: () => {}, emitState: () => {}, emitLogin: () => {},
    } as never);
    return { chat, submit, entries };
  }

  it("manda a citação ao agente e mostra só o texto novo", () => {
    const { chat, submit, entries } = service();
    chat.onIdle("p");
    const id = chat.history("p").messages[0].id;
    expect(chat.send("p", "Por quê?", id)).toMatchObject({ ok: true, message: { text: "Por quê?", quote: { author: "agent", text: "Prefiro a opção B." } } });
    const wire = submit.mock.calls[0][1];
    expect(wire).toBe("[In reply to your message]\n> Prefiro a opção B.\n\nPor quê?");
    entries.push({ type: "user", uuid: "u1", timestamp: new Date().toISOString(), message: { content: wire } } as never);
    const mine = chat.history("p").messages.filter((message) => message.role === "user");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ text: "Por quê?", quote: { text: "Prefiro a opção B." } });
  });

  it("guarda a citação na fila até o agente ficar livre", () => {
    const { chat, submit } = service();
    chat.onIdle("p");
    const id = chat.history("p").messages[0].id;
    chat.send("p", "primeira");
    chat.send("p", "segunda", id);
    expect(chat.history("p").messages.at(-1)).toMatchObject({ status: "queued", text: "segunda", quote: { text: "Prefiro a opção B." } });
    chat.onIdle("p");
    expect(submit.mock.calls[1][1]).toContain("> Prefiro a opção B.\n\nsegunda");
  });
});

describe("arquivos da conversa", () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-anexo-")); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("só libera o que a conversa anexou", async () => {
    const image = path.join(dir, "a.png");
    const secret = path.join(dir, "segredo.txt");
    fs.writeFileSync(image, Buffer.from([1, 2, 3]));
    fs.writeFileSync(secret, "x");
    const messages = [{ ...user("veja"), attachments: [{ kind: "image" as const, name: "a.png", path: image }] }];
    expect(conversationFile(messages, image)).toBe(image);
    expect(conversationFile(messages, secret)).toBeNull();
    expect(conversationFile(messages, "a.png")).toBeNull();
    await expect(imagePreview(image)).resolves.toMatchObject({ ok: true, dataUrl: "data:image/png;base64,AQID" });
    await expect(imagePreview(secret)).resolves.toMatchObject({ ok: false, error: "unsupported" });
  });

  it("não executa programas ao abrir", () => {
    expect(opensSafely("C:\\x\\relatorio.PDF")).toBe(true);
    expect(["a.exe", "a.BAT", "a.ps1", "a.lnk", "a.py"].some(opensSafely)).toBe(false);
  });
});
