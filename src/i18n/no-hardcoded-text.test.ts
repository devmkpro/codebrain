// @vitest-environment node
/**
 * Varredura "sem texto fixo" (I18N.md, garantia 2).
 *
 * Lê o JSX de src/ com o parser do Babel (não com regex: comentários, strings
 * de código e atributos técnicos enganariam uma busca por texto) e acusa:
 *   - texto visível entre tags: <span>Salvar</span>
 *   - string literal como filho: <span>{"Salvar"}</span>
 *   - atributo de texto literal: aria-label="Fechar", title, placeholder, alt,
 *     label, tooltip, description, confirmLabel e outros do mesmo tipo
 *
 * Não acusa: nomes de marca e de produto (BRAND_TEXT), pontuação e números,
 * atributos técnicos (className, role, type, data-*), testes e a vitrine de dev.
 *
 * Duas camadas, como pedido: pastas em STRICT_DIRS falham o teste; as demais
 * entram no relatório de progresso (src/i18n/progress.json e a tabela do
 * I18N.md). Quando um dono termina uma pasta, ela entra em STRICT_DIRS.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import { describe, expect, it } from "vitest";

const traverse = ((_traverse as unknown as { default?: typeof _traverse }).default ?? _traverse) as typeof _traverse;

const SRC = path.resolve(__dirname, "..");

/** Pastas já migradas: um texto fixo novo aqui quebra o teste. Caminhos relativos a src/. */
export const STRICT_DIRS = ["components/ui/ob", "i18n", "squads", "components/agents", "components/chat", "components/shell", "pages", "components/projects"];

/** Nunca varridas: testes, vitrine de dev, build e tipos. */
const SKIP = [/\.test\.tsx?$/, /\.stories\.tsx?$/, /[\\/]gallery[\\/]/, /^out[\\/]/, /\.d\.ts$/];

/** Marcas e produtos: aparecem iguais em qualquer idioma. */
export const BRAND_TEXT = new Set([
  "Codebrain",
  "CODEBRAIN",
  "OpenBot",
  "Claude",
  "Claude Code",
  "OpenClaude",
  "Codex",
  "Gemini",
  "Gemini CLI",
  "Kimi",
  "Kimi Code",
  "Cursor",
  "Cursor CLI",
  "GitHub",
  "GitHub Copilot",
  "Copilot",
  "Kiro",
  "Kiro CLI",
  "OpenCode",
  "Grok",
  "Antigravity",
  "Hermes",
  "Muse",
  "Command Code",
  "MCP",
  "CLI",
  "API",
  "SSH",
  "URL",
  "JSON",
  "Git",
  "Discord",
  "OpenRouter",
  "Ollama",
  "Anthropic",
  "OpenAI",
  "Google",
  "Moonshot",
  "xAI",
  "Ctrl",
  "Shift",
  "Alt",
  "Enter",
  "Esc",
  "Tab",
]);

/** Atributos cujo valor é lido ou mostrado ao usuário. */
const TEXT_ATTRIBUTES = new Set([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "title",
  "placeholder",
  "alt",
  "label",
  "tooltip",
  "description",
  "confirmLabel",
  "cancelLabel",
  "pendingLabel",
  "loadingLabel",
  "secondaryLabel",
  "closeLabel",
  "backLabel",
  "emptyText",
  "emptyLabel",
  "helperText",
  "subtitle",
  "heading",
  "caption",
  "message",
  "hint",
  "indicatorLabel",
]);

export interface Finding {
  file: string;
  line: number;
  kind: "text" | "attribute";
  name?: string;
  text: string;
}

/** Tem ao menos uma letra e não é só marca, código, atalho ou símbolo. */
export function isHumanText(raw: string): boolean {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (!/\p{L}/u.test(text)) return false; // só números, pontuação, emoji
  if (BRAND_TEXT.has(text)) return false;
  // Uma palavra técnica: identificador, caminho, tecla, unidade (px, ms, kB).
  if (/^[\w./:@#\\-]+$/.test(text) && !/[À-ÿ]/.test(text) && (/[a-z][A-Z]|[_/\\.:@#]|\d/.test(text) || text.length <= 2)) {
    return false;
  }
  // Composições só de marcas e símbolos: "Codebrain · MCP", "Claude Code / Codex".
  const pieces = text.split(/\s*[·/|,+()–—]\s*|\s+-\s+/).map((piece) => piece.trim()).filter(Boolean);
  if (pieces.length > 1 && pieces.every((piece) => BRAND_TEXT.has(piece) || !/\p{L}/u.test(piece))) return false;
  const words = text.split(/[\s·/|,+()–—-]+/).filter(Boolean);
  if (words.length > 0 && words.every((word) => BRAND_TEXT.has(word) || !/\p{L}/u.test(word))) return false;
  return true;
}

function literalAttributeValue(node: any): string | null {
  if (!node) return null;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "JSXExpressionContainer") {
    const expr = node.expression;
    if (expr?.type === "StringLiteral") return expr.value;
    if (expr?.type === "TemplateLiteral" && expr.expressions.length === 0) return expr.quasis.map((q: any) => q.value.cooked).join("");
  }
  return null;
}

function attributeName(node: any): string | null {
  if (node.name?.type === "JSXIdentifier") return node.name.name;
  if (node.name?.type === "JSXNamespacedName") return `${node.name.namespace.name}:${node.name.name.name}`;
  return null;
}

/** Achados de um arquivo. Exportado para o teste do próprio scanner. */
export function scanSource(source: string, file: string): Finding[] {
  let ast;
  try {
    ast = parse(source, { sourceType: "module", plugins: ["jsx", "typescript"], errorRecovery: true });
  } catch {
    return [];
  }
  const findings: Finding[] = [];
  traverse(ast, {
    JSXText(nodePath) {
      if (isHumanText(nodePath.node.value)) {
        findings.push({ file, line: nodePath.node.loc?.start.line ?? 0, kind: "text", text: nodePath.node.value.trim() });
      }
    },
    JSXExpressionContainer(nodePath) {
      // Só filhos de elemento: `{"Salvar"}`. Valor de atributo é tratado abaixo.
      if (nodePath.parent.type === "JSXAttribute") return;
      const expr = nodePath.node.expression as any;
      const value =
        expr?.type === "StringLiteral"
          ? expr.value
          : expr?.type === "TemplateLiteral" && expr.expressions.length === 0
            ? expr.quasis.map((q: any) => q.value.cooked).join("")
            : null;
      if (value !== null && isHumanText(value)) {
        findings.push({ file, line: expr.loc?.start.line ?? 0, kind: "text", text: value.trim() });
      }
    },
    JSXAttribute(nodePath) {
      const name = attributeName(nodePath.node);
      if (!name || !TEXT_ATTRIBUTES.has(name)) return;
      const value = literalAttributeValue(nodePath.node.value);
      if (value !== null && isHumanText(value)) {
        findings.push({ file, line: nodePath.node.loc?.start.line ?? 0, kind: "attribute", name, text: value.trim() });
      }
    },
  });
  return findings;
}

function listFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(SRC, full);
    if (SKIP.some((pattern) => pattern.test(rel))) continue;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "out") continue;
      listFiles(full, out);
    } else if (entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

/** Pasta de relatório: components/<feature> ou o primeiro nível de src/. */
export function areaOf(relative: string): string {
  const parts = relative.split(/[\\/]/);
  if (parts[0] === "components" && parts.length > 2) {
    return parts[1] === "ui" && parts[2] === "ob" ? "components/ui/ob" : `components/${parts[1]}`;
  }
  return parts.length > 1 ? parts[0]! : "(raiz)";
}

export function scanAll(): Finding[] {
  return listFiles(SRC).flatMap((file) =>
    scanSource(fs.readFileSync(file, "utf8"), path.relative(SRC, file).replace(/\\/g, "/")),
  );
}

const isStrict = (file: string): boolean => STRICT_DIRS.some((dir) => file === dir || file.startsWith(`${dir}/`));

describe("varredura sem texto fixo", () => {
  it("o scanner acusa texto e atributo literais e ignora marca, código e t()", () => {
    const source = `
      export const A = () => (
        <div className="x" role="dialog" data-id="abc">
          Salvar alterações
          <span>{"Fechar"}</span>
          <button aria-label="Excluir agente" title={t("common.close")} />
          <input placeholder={\`Buscar\`} type="text" />
          <b>Codebrain</b> <i>Claude Code / Codex</i> <i>12px</i> <i>{count}</i> <i>…</i>
        </div>
      );`;
    const found = scanSource(source, "fixture.tsx").map((item) => item.text);
    expect(found).toEqual(["Salvar alterações", "Fechar", "Excluir agente", "Buscar"]);
  });

  it("pastas migradas não têm texto fixo (modo estrito)", () => {
    const strict = scanAll().filter((finding) => isStrict(finding.file));
    expect(strict.map((f) => `${f.file}:${f.line} ${f.name ? `${f.name}=` : ""}"${f.text}"`)).toEqual([]);
  });

  it("gera o relatório de progresso por pasta (modo relatório)", () => {
    const findings = scanAll();
    const files = listFiles(SRC).map((file) => path.relative(SRC, file).replace(/\\/g, "/"));
    const areas = new Map<string, { files: number; findings: number; strict: boolean }>();
    for (const file of files) {
      const area = areaOf(file);
      const row = areas.get(area) ?? { files: 0, findings: 0, strict: isStrict(file) };
      row.files += 1;
      areas.set(area, row);
    }
    for (const finding of findings) {
      const row = areas.get(areaOf(finding.file));
      if (row) row.findings += 1;
    }
    const report = {
      generatedBy: "src/i18n/no-hardcoded-text.test.ts",
      totalFindings: findings.length,
      strictDirs: STRICT_DIRS,
      areas: [...areas.entries()]
        .map(([area, row]) => ({ area, ...row }))
        .sort((a, b) => b.findings - a.findings || a.area.localeCompare(b.area)),
    };
    fs.writeFileSync(path.join(__dirname, "progress.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    expect(report.areas.length).toBeGreaterThan(0);
  });
});
