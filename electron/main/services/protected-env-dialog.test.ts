// @vitest-environment node
import { describe, expect, it } from "vitest";
import { secretDialogHtml } from "./protected-env-dialog";

describe("janela de credencial", () => {
  const html = secretDialogHtml("FINDER_DB_PASSWORD", false);

  it("mostra a variável, esconde o valor e não acessa a rede", () => {
    expect(html).toContain("FINDER_DB_PASSWORD");
    expect(html).toContain("default-src 'none'");
    expect(html).toMatch(/id="secret" type="password" autocomplete="off"/);
    expect(html).not.toMatch(/https?:|access\.secretDialog/);
  });

  it("escapa o nome e segue o tema", () => {
    expect(secretDialogHtml("<img>", true)).not.toContain("<img>");
    expect(secretDialogHtml("A", true)).toContain('data-theme="light"');
  });
});
