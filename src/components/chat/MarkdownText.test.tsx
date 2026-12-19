import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { MarkdownText, parseBlocks } from "./MarkdownText";
import { useNotificationsStore } from "../../stores/notifications-store";
import { MessagePaneContext } from "./FileLink";
import { parseFileLink, withoutLinkTargets } from "@/lib/file-link";

describe("MarkdownText · tabelas", () => {
  const md = "O servidor tem **11 GiB** de RAM:\n\n| | GiB |\n|---|---:|\n| Em uso | 3,2 |\n| Livre | 6,1 |\n\nTem também swap.";

  it("reconhece a tabela GFM com alinhamento", () => {
    const blocks = parseBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "table", "paragraph"]);
    const table = blocks[1] as Extract<ReturnType<typeof parseBlocks>[number], { kind: "table" }>;
    expect(table.header).toEqual(["", "GiB"]);
    expect(table.align).toEqual([null, "right"]);
    expect(table.rows).toEqual([["Em uso", "3,2"], ["Livre", "6,1"]]);
  });

  it("renderiza table/th/td e não deixa pipes soltos", () => {
    const { container } = render(<MarkdownText text={md} />);
    expect(container.querySelectorAll("table th")).toHaveLength(2);
    expect(container.querySelectorAll("table tbody tr")).toHaveLength(2);
    expect(container.textContent).not.toContain("|---");
    expect(container.querySelector("td[data-align='right']")?.textContent).toBe("3,2");
  });

  it("linha com pipe sem divisória continua parágrafo", () => {
    expect(parseBlocks("a | b").map((b) => b.kind)).toEqual(["paragraph"]);
  });
});

describe("MarkdownText · links de arquivo", () => {
  afterEach(() => { delete (window as { codeBrainApp?: unknown }).codeBrainApp; });

  it("mostra só o nome dos arquivos citados, sem o caminho", () => {
    const { container } = render(<MarkdownText text={"- **Cancelamento.** O `ChatService` checa. [Chat.tsx](/C:/Projetos/autoai/resources/js/pages/Chat.tsx:1613) · [ChatController::cancelTask()](/C:/Projetos/autoai/app/ChatController.php:441) · [`KiroCliGateway::runAgent()`](</C:/Meus Projetos/KiroCliGateway.php:189>) · [site](https://exemplo.com/a_(b))"} />);
    expect(container.textContent).toBe("Cancelamento. O ChatService checa. Chat.tsx · ChatController::cancelTask() · KiroCliGateway::runAgent() · site");
    const links = [...container.querySelectorAll(".cb-file-link")];
    expect(links.map((link) => link.getAttribute("title"))).toEqual([
      "C:/Projetos/autoai/resources/js/pages/Chat.tsx:1613",
      "C:/Projetos/autoai/app/ChatController.php:441",
      "C:/Meus Projetos/KiroCliGateway.php:189",
    ]);
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://exemplo.com/a_(b)");
  });

  it("o clique pede o arquivo na linha citada, com o pane da mensagem", () => {
    const openFileLink = vi.fn(async () => ({ ok: true }));
    (window as { codeBrainApp?: unknown }).codeBrainApp = { chat: { history: vi.fn(), openFileLink } };
    const { getByText } = render(<MessagePaneContext.Provider value="p1"><MarkdownText text="[catalog.ts](electron/main/catalog.ts#L12-L20)" /></MessagePaneContext.Provider>);
    fireEvent.click(getByText("catalog.ts"));
    expect(openFileLink).toHaveBeenCalledWith({ paneId: "p1", path: "electron/main/catalog.ts", line: 12 });
  });

  it("avisa quando o arquivo citado não existe mais", async () => {
    (window as { codeBrainApp?: unknown }).codeBrainApp = { chat: { history: vi.fn(), openFileLink: vi.fn(async () => ({ ok: false, error: "missing" })) } };
    const { getByText } = render(<MarkdownText text="[a.ts](C:/x/a.ts)" />);
    fireEvent.click(getByText("a.ts"));
    await waitFor(() => expect(JSON.stringify(useNotificationsStore.getState())).toContain("C:/x/a.ts"));
  });

  it("entende os formatos dos CLIs e recusa o que não é arquivo local", () => {
    expect(parseFileLink("C:\\Users\\a\\x.ts:10:5")).toEqual({ path: "C:\\Users\\a\\x.ts", line: 10 });
    expect(parseFileLink("file:///C:/Meus%20docs/a.md")).toEqual({ path: "C:/Meus docs/a.md" });
    expect(parseFileLink("/home/a/app.py:3")).toEqual({ path: "/home/a/app.py", line: 3 });
    expect(parseFileLink("src/components/")).toEqual({ path: "src/components/" });
    expect(["//servidor/x.txt", "\\\\servidor\\x.txt", "javascript:alert(1)", "mailto:a@b.co", "#titulo", "valor"].map(parseFileLink)).toEqual([null, null, null, null, null, null]);
  });

  it("a prévia e a leitura em voz alta ficam sem o caminho", () => {
    expect(withoutLinkTargets("Veja [a.ts](/C:/x/a.ts:1) e lista[0](valor)")).toBe("Veja a.ts e lista[0](valor)");
  });
});
