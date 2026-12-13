// @vitest-environment node
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

/* Os botões nativos da janela (titleBarOverlay) são desenhados por cima da
   página e não aparecem em captura CDP. A proteção é do shell: este teste
   impede que alguém tire a faixa reservada ou o import dela. A verificação ao
   vivo, rota por rota, é Shared/codebrain-ui-openbot/check-window-controls.mjs. */

const SRC = path.resolve(__dirname, "../..");
const css = fs.readFileSync(path.join(SRC, "styles/window-controls-overlay.css"), "utf8");

describe("área dos botões da janela", () => {
  it("é importada uma vez pelo index.css", () => {
    const index = fs.readFileSync(path.join(SRC, "index.css"), "utf8");
    expect(index.match(/window-controls-overlay\.css/g)).toHaveLength(1);
  });

  it("mede a área pelo env() do titleBarOverlay", () => {
    expect(css).toMatch(/--cb-window-controls-height:\s*env\(titlebar-area-height/);
    expect(css).toMatch(/--cb-window-controls-inset:[^;]*env\(titlebar-area-x/);
  });

  it("reserva a faixa em toda página, afasta as barras do topo e baixa os painéis da direita", () => {
    expect(css).toMatch(/\.cb-shell-main > \.cb-shell-layer > \.cb-window-page \{\s*padding-top: var\(--cb-window-controls-height\)/);
    expect(css).toMatch(/\.conversation-header[^{]*\{\s*padding-inline-end: calc\(var\(--cb-window-controls-inset\)/);
    expect(css).toMatch(/\.cb-shell-main > :not\(\.cb-shell-layer\) \{\s*top: var\(--cb-window-controls-height\)/);
  });

  it("painéis laterais da área principal têm fundo opaco, acima do scrim", () => {
    const shellCss = fs.readFileSync(path.join(SRC, "components/shell/openbot-shell.css"), "utf8");
    // O window.css do OpenBot deixa o painel transparente no modo vidro; o shell vence com fundo sólido.
    expect(shellCss).toMatch(/\.app-window > \.app-frame-edge \.cb-shell-main :is\(\.settings-panel, \.browser-panel, \.cb-side-panel\) \{\s*background: var\(--openbot-bg-sidebar\)/);
    expect(shellCss).toMatch(/\.cb-shell-main > \.cb-global-scrim \{[^}]*z-index: 14/);
    expect(shellCss).toMatch(/\.cb-shell-main > :is\(\.settings-panel, \.cb-side-panel\) \{\s*z-index: 16/);
  });

  it("toda página é renderizada dentro de .cb-window-page", () => {
    const shell = fs.readFileSync(path.join(SRC, "components/shell/ShellV2.tsx"), "utf8");
    const pages = shell.slice(shell.indexOf("function HomePages"), shell.indexOf("export function chatPaneFor"));
    expect(pages).toContain('className="cb-window-page"');
    expect(pages).toContain("<PageRoutes");
  });
});
