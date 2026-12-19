import React from "react";
import { t } from "@/i18n";
import { CodeBlock } from "./CodeBlock";
import { askWhereToOpen } from "./LinkMenu";
import { MARKDOWN_LINK, linkTarget, parseFileLink } from "@/lib/file-link";
import { FileLink } from "./FileLink";

/* Markdown das mensagens, renderizado como elementos React (nada de
   innerHTML: o texto vem do agente e é tratado como dado). Cobre o que os
   CLIs escrevem de fato: títulos, listas, citações, blocos de código, código
   inline, negrito, itálico, riscado, listas de tarefas, links http(s) e links de arquivo. */

export interface ListItem {
  text: string;
  /** Item de tarefa: `- [x]`. */
  checked?: boolean;
  children?: Block[];
}

type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; start?: number; items: ListItem[] }
  | { kind: "quote"; text: string }
  | { kind: "rule" }
  | { kind: "table"; header: string[]; align: Array<"left" | "center" | "right" | null>; rows: string[][] }
  | { kind: "paragraph"; text: string };

/** Divide uma linha de tabela GFM em células, respeitando `\|` escapado. */
function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

const TABLE_DIVIDER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function isTableStart(lines: string[], index: number): boolean {
  return index + 1 < lines.length && lines[index].includes("|") && TABLE_DIVIDER.test(lines[index + 1]) && lines[index + 1].includes("-");
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

const indentOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, "    ").length;

/** Uma lista e o que está recuado dentro de cada item (sublistas, código, parágrafos). */
function parseList(lines: string[], from: number): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[from])!;
  const base = indentOf(lines[from]);
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let index = from;
  while (index < lines.length) {
    const match = LIST_ITEM.exec(lines[index]);
    if (!match || indentOf(lines[index]) > base + 1 || indentOf(lines[index]) < base || /\d/.test(match[2]) !== ordered) break;
    const task = /^\[([ xX])\]\s+(.*)$/.exec(match[3]);
    const item: ListItem = { text: task ? task[2] : match[3], ...(task ? { checked: task[1] !== " " } : {}) };
    index += 1;
    const nested: string[] = [];
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) {
        const after = lines[index + 1];
        // Linha em branco só continua o item quando o que vem depois ainda está recuado nele.
        if (after === undefined || !after.trim() || indentOf(after) < base + 2) break;
        nested.push("");
      } else if (indentOf(line) >= base + 2) nested.push(line);
      else break;
      index += 1;
    }
    const opens = nested.findIndex((line) => !line.trim() || LIST_ITEM.test(line) || /^\s*(```|~~~|>)/.test(line));
    const continued = opens < 0 ? nested : nested.slice(0, opens);
    if (continued.length) item.text = [item.text, ...continued.map((line) => line.trim())].join(" ");
    const inner = opens < 0 ? [] : nested.slice(opens);
    if (inner.some((line) => line.trim())) {
      const indent = Math.min(...inner.filter((line) => line.trim()).map(indentOf));
      item.children = parseBlocks(inner.map((line) => line.replace(/\t/g, "    ").slice(indent)).join("\n"));
    }
    items.push(item);
    // "1.\n\n2." continua sendo a mesma lista.
    if (index + 1 < lines.length && !lines[index]?.trim() && LIST_ITEM.test(lines[index + 1]) && indentOf(lines[index + 1]) === base) index += 1;
  }
  const start = ordered ? Number.parseInt(first[2], 10) : undefined;
  return { block: { kind: "list", ordered, ...(start !== undefined && start !== 1 ? { start } : {}), items }, next: index };
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) body.push(lines[index++]);
      index += 1;
      blocks.push({ kind: "code", lang: fence[2], text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }
    if (isTableStart(lines, index)) {
      const header = tableCells(lines[index]);
      const align = tableCells(lines[index + 1]).map((cell) => {
        const left = cell.startsWith(":");
        const right = cell.endsWith(":");
        return left && right ? "center" : right ? "right" : left ? "left" : null;
      });
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) rows.push(tableCells(lines[index++]));
      blocks.push({ kind: "table", header, align, rows });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ kind: "rule" });
      index += 1;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const list = parseList(lines, index);
      blocks.push(list.block);
      index = list.next;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) body.push(lines[index++].replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", text: body.join("\n") });
      continue;
    }
    const body: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !isTableStart(lines, index) &&
      !/^(#{1,6})\s|^\s*(```|~~~)|^\s*([-*+]|\d+[.)])\s+|^\s*>/.test(lines[index])
    ) {
      body.push(lines[index++]);
    }
    blocks.push({ kind: "paragraph", text: body.join("\n") });
  }
  return blocks;
}

// `_` no meio de palavra é nome (TOM_DEPLOY_KEY), não itálico.
const INLINE = new RegExp(/(`[^`\n]+`)|(\*\*[^*\n]+\*\*|(?<!\w)__[^_\n]+__(?!\w))|(\*[^*\n]+\*|(?<!\w)_[^_\n]+_(?!\w))|/.source + `(${MARKDOWN_LINK})` + /|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(~~[^~\n]+~~)/.source, "g");

/** Rótulo de link: código, negrito e texto, sem link dentro de link. */
function renderLabel(label: string): React.ReactNode[] {
  return label.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part, index) => {
    if (index % 2 === 0) return part;
    return part.startsWith("`") ? <code key={index}>{part.slice(1, -1)}</code> : <strong key={index}>{renderLabel(part.slice(2, -2))}</strong>;
  });
}

export function renderInline(text: string, keyPrefix = "i"): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let count = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${keyPrefix}-${count++}`;
    const [whole, code, bold, italic, link, label, target, bare, struck] = match;
    if (code) out.push(<code key={key}>{code.slice(1, -1)}</code>);
    else if (bold) out.push(<strong key={key}>{renderInline(bold.slice(2, -2), key)}</strong>);
    else if (italic) out.push(<em key={key}>{renderInline(italic.slice(1, -1), key)}</em>);
    else if (link) {
      const linkUrl = linkTarget(target);
      const file = /^https?:\/\//i.test(linkUrl) ? null : parseFileLink(target);
      if (file) out.push(<FileLink key={key} target={file}>{renderLabel(label)}</FileLink>);
      else if (!/^https?:\/\//i.test(linkUrl)) out.push(whole);
      else out.push(<a key={key} href={linkUrl} target="_blank" rel="noreferrer noopener" onClick={(event) => askWhereToOpen(event, linkUrl)}>{renderLabel(label)}</a>);
    } else if (bare) out.push(<a key={key} href={bare} target="_blank" rel="noreferrer noopener" onClick={(event) => askWhereToOpen(event, bare)}>{bare}</a>);
    else if (struck) out.push(<del key={key}>{renderInline(struck.slice(2, -2), key)}</del>);
    else out.push(whole);
    last = at + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function withBreaks(text: string, key: string): React.ReactNode[] {
  return text.split("\n").flatMap((line, index) => (index === 0 ? renderInline(line, `${key}-${index}`) : [<br key={`${key}-br-${index}`} />, ...renderInline(line, `${key}-${index}`)]));
}

/** `excerpt`: citação curta, com o código como texto em vez do bloco com botões. */
export function MarkdownText({ text, excerpt = false }: { text: string; excerpt?: boolean }) {
  const blocks = React.useMemo(() => parseBlocks(text), [text]);
  return <div className="message-content-blocks message-markdown">{renderBlocks(blocks, "b", excerpt)}</div>;
}

function ListItemView({ item, itemKey, excerpt }: { item: ListItem; itemKey: string; excerpt: boolean }) {
  const body = (
    <>
      {renderInline(item.text, itemKey)}
      {item.children && renderBlocks(item.children, `${itemKey}-`, excerpt)}
    </>
  );
  if (item.checked === undefined) return <li>{body}</li>;
  return (
    <li className="message-markdown-task">
      <input type="checkbox" className="message-markdown-checkbox" checked={item.checked} disabled readOnly aria-label={t(item.checked ? "chat.markdown.taskDone" : "chat.markdown.taskOpen")} />
      <div className="message-markdown-task-body">{body}</div>
    </li>
  );
}

function renderBlocks(blocks: Block[], prefix: string, excerpt: boolean): React.ReactNode {
  return (
    <>
      {blocks.map((block, index) => {
        const key = `${prefix}${index}`;
        switch (block.kind) {
          case "code":
            return excerpt ? <p key={key} className="message-markdown-excerpt-code">{block.text}</p> : <CodeBlock key={key} code={block.text} language={block.lang} />;
          case "heading": {
            const Tag = `h${Math.min(6, block.level + 2)}` as "h3";
            return <Tag key={key} className="message-markdown-heading" data-level={block.level}>{renderInline(block.text, key)}</Tag>;
          }
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag key={key} {...(block.start !== undefined ? { start: block.start } : {})}>
                {block.items.map((item, itemIndex) => (
                  <ListItemView key={`${key}-${itemIndex}`} item={item} itemKey={`${key}-${itemIndex}`} excerpt={excerpt} />
                ))}
              </Tag>
            );
          }
          case "quote":
            return <blockquote key={key}>{withBreaks(block.text, key)}</blockquote>;
          case "rule":
            return <hr key={key} />;
          case "table":
            return (
              <div key={key} className="message-markdown-table-frame" style={{ ["--message-markdown-table-columns" as string]: String(block.header.length) } as React.CSSProperties}>
                <div className="message-markdown-table-scroll">
                <table className="message-markdown-table">
                  <thead>
                    <tr>
                      {block.header.map((cell, cellIndex) => (
                        <th key={`${key}-h${cellIndex}`} data-align={block.align[cellIndex] ?? undefined}>
                          {renderInline(cell, `${key}-h${cellIndex}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={`${key}-r${rowIndex}`}>
                        {block.header.map((_, cellIndex) => (
                          <td key={`${key}-r${rowIndex}-${cellIndex}`} data-align={block.align[cellIndex] ?? undefined}>
                            {renderInline(row[cellIndex] ?? "", `${key}-r${rowIndex}-${cellIndex}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            );
          default:
            return <p key={key} dir="auto">{withBreaks(block.text, key)}</p>;
        }
      })}
    </>
  );
}
