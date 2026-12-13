/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { tokenize, type ShjLanguage, type ShjToken } from "@speed-highlight/core";
import { Check, Copy, WrapText } from "lucide-react";
import { useT } from "@/i18n";
import { useCopied } from "./copy-text";

interface CodeToken {
  text: string;
  type?: ShjToken;
}

type CodeLine = CodeToken[];

const LANGUAGE_ALIASES: Record<string, ShjLanguage> = {
  assembly: "asm",
  shell: "bash",
  sh: "bash",
  zsh: "bash",
  cpp: "c",
  cxx: "c",
  dockerfile: "docker",
  golang: "go",
  htaccess: "http",
  htm: "html",
  javascript: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  makefile: "make",
  markdown: "md",
  mts: "ts",
  cts: "ts",
  patch: "diff",
  perl: "pl",
  plaintext: "plain",
  text: "plain",
  txt: "plain",
  python: "py",
  rust: "rs",
  scss: "css",
  typescript: "ts",
  tsx: "ts",
  svg: "xml",
  yml: "yaml",
};

const SUPPORTED_LANGUAGES = new Set<string>([
  "asm",
  "bash",
  "bf",
  "c",
  "css",
  "csv",
  "diff",
  "docker",
  "git",
  "go",
  "html",
  "http",
  "ini",
  "java",
  "js",
  "jsdoc",
  "json",
  "leanpub-md",
  "log",
  "lua",
  "make",
  "md",
  "pl",
  "plain",
  "py",
  "regex",
  "rs",
  "sql",
  "todo",
  "toml",
  "ts",
  "uri",
  "xml",
  "yaml",
]);

const LANGUAGE_TEXT_KEYS: Partial<Record<ShjLanguage, string>> = {
  asm: "chat.code.language.assembly",
  bash: "chat.code.language.shell",
  diff: "chat.code.language.diff",
  plain: "chat.code.language.plain",
  regex: "chat.code.language.regex",
};

const PLAIN_LANGUAGE_LABELS: Record<string, string> = { mermaid: "Mermaid", mmd: "Mermaid" };

const LANGUAGE_LABELS: Partial<Record<ShjLanguage, string>> = {
  c: "C",
  css: "CSS",
  csv: "CSV",
  docker: "Dockerfile",
  go: "Go",
  html: "HTML",
  http: "HTTP",
  ini: "INI",
  java: "Java",
  js: "JavaScript",
  jsdoc: "JSDoc",
  json: "JSON",
  lua: "Lua",
  make: "Makefile",
  md: "Markdown",
  py: "Python",
  rs: "Rust",
  sql: "SQL",
  toml: "TOML",
  ts: "TypeScript",
  xml: "XML",
  yaml: "YAML",
};

export function codeLanguage(language: string): ShjLanguage {
  const normalized = language.trim().toLowerCase();
  const alias = Object.hasOwn(LANGUAGE_ALIASES, normalized) ? LANGUAGE_ALIASES[normalized] : undefined;
  return alias ?? (SUPPORTED_LANGUAGES.has(normalized) ? (normalized as ShjLanguage) : "plain");
}

function languageLabel(language: string, t: ReturnType<typeof useT>): string {
  const normalized = codeLanguage(language);
  const key = LANGUAGE_TEXT_KEYS[normalized];
  if (normalized !== "plain") return key ? t(key) : LANGUAGE_LABELS[normalized] ?? normalized.toUpperCase();
  const original = language.trim().toLowerCase();
  return (Object.hasOwn(PLAIN_LANGUAGE_LABELS, original) ? PLAIN_LANGUAGE_LABELS[original] : original.toUpperCase()) || t("chat.code.language.plain");
}

const plainLines = (code: string): CodeLine[] => code.split("\n").map((text) => [{ text }]);
const lineText = (line: CodeLine | undefined) => line?.map((token) => token.text).join("");

async function tokenizedLines(code: string, language: ShjLanguage): Promise<CodeLine[] | null> {
  const lines: CodeLine[] = [[]];
  try {
    await tokenize(code, language, (text, type) => {
      text.split("\n").forEach((fragment, index) => {
        if (index > 0) lines.push([]);
        if (fragment) lines[lines.length - 1].push({ text: fragment, type });
      });
    });
    return lines;
  } catch {
    return null;
  }
}

/** Cores de sintaxe; enquanto o texto chega, as linhas já coloridas continuam assim. */
function useCodeLines(code: string, language: ShjLanguage): CodeLine[] {
  const [highlighted, setHighlighted] = React.useState<{ language: ShjLanguage; lines: CodeLine[] } | null>(null);
  React.useEffect(() => {
    if (language === "plain") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void tokenizedLines(code, language).then((lines) => {
        if (lines && !cancelled) setHighlighted({ language, lines });
      });
    }, highlighted ? 120 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // `highlighted` só decide a espera; mudar ele não pede outra leitura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, language]);
  return React.useMemo(() => {
    const colored = highlighted?.language === language ? highlighted.lines : [];
    return plainLines(code).map((line, index) => (colored[index]?.length && lineText(colored[index]) === line[0].text ? colored[index] : line));
  }, [code, highlighted, language]);
}

export function CodeBlock({ code, language }: { code: string; language: string }) {
  const t = useT();
  const [copied, copy] = useCopied();
  const [wrapped, setWrapped] = React.useState(true);
  const lines = useCodeLines(code, codeLanguage(language));
  const label = languageLabel(language, t);
  const button = "ui-button ui-button-variant-ghost ui-button-size-xs message-code-copy";
  return (
    <section className="message-code-block" data-wrap={wrapped ? "true" : undefined} aria-label={t("chat.code.blockLabel", { language: label })}>
      <header className="message-code-header">
        <div className="message-code-heading"><span className="message-code-language">{label}</span></div>
        <div className="message-code-actions">
          <button type="button" className={`${button} message-code-wrap`} aria-label={t("chat.code.wrapLines")} title={t("chat.code.wrapLines")} aria-pressed={wrapped} onClick={() => setWrapped((value) => !value)}>
            <WrapText aria-hidden />
          </button>
          <button type="button" className={button} aria-label={copied ? t("chat.code.copied") : t("chat.code.copy")} onClick={() => void copy(code)}>
            <span className="message-code-copy-icons" aria-hidden>
              <span data-visible={copied ? undefined : "true"}><Copy /></span>
              <span data-visible={copied ? "true" : undefined}><Check /></span>
            </span>
            <span>{copied ? t("chat.code.done") : t("chat.code.copyShort")}</span>
          </button>
        </div>
      </header>
      <div className="message-code-frame" dir="ltr">
        <div className="message-code-scroll" tabIndex={0}>
          <pre className="message-code-pre">
            <code>
              {lines.map((line, index) => (
                <span key={index} className="message-code-line">
                  <span className="message-code-line-number" aria-hidden>{index + 1}</span>
                  <span className="message-code-line-source">
                    {line.map((token, at) => <span key={at} data-code-token={token.type}>{token.text}</span>)}
                  </span>
                </span>
              ))}
            </code>
          </pre>
        </div>
      </div>
    </section>
  );
}
