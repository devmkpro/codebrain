import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { MarkdownText, parseBlocks } from "./MarkdownText";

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
