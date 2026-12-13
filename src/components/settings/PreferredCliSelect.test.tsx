import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { currentPreferredValue, preferenceFor, preferredChoices, PreferredCliSelect } from "./PreferredCliSelect";
import { useInstallWithAdmin } from "./useInstallWithAdmin";
import { resetCliLoginCache } from "../cli-login/use-cli-login";

const REGISTRY = [
  { id: "claude", label: "Claude Code", found: true },
  { id: "kiro", label: "Kiro CLI", found: true },
  { id: "kimi", label: "Kimi Code", found: false },
  { id: "codex", label: "Codex", found: true },
];
const PROVIDERS = [
  { id: "claude-oauth", label: "Claude (assinatura)", host: "claude", type: "oauth" },
  { id: "meu-vllm", label: "Meu vLLM", host: "openclaude", type: "openai-compat" },
  { id: "proxy-anthropic", label: "Proxy Anthropic", host: "claude", type: "anthropic-compat" },
];

afterEach(() => { vi.unstubAllGlobals(); resetCliLoginCache(); });

describe("CLI padrão", () => {
  it("lista todos os CLIs do registro, instalados primeiro, e só os providers próprios", () => {
    const choices = preferredChoices(REGISTRY, PROVIDERS);
    expect(choices.map((choice) => choice.value)).toEqual(["cli:claude", "cli:kiro", "cli:codex", "cli:kimi", "provider:meu-vllm", "provider:proxy-anthropic"]);
    expect(choices.find((choice) => choice.id === "kimi")?.installed).toBe(false);
    // openclaude não está no registro deste teste: não dá para afirmar que falta.
    expect(choices.find((choice) => choice.id === "meu-vllm")?.installed).toBe(true);
  });

  it("provider próprio grava o CLI dele e o id; CLI grava só o CLI", () => {
    const choices = preferredChoices(REGISTRY, PROVIDERS);
    expect(preferenceFor("provider:proxy-anthropic", choices)).toEqual({ agent: "claude", providerId: "proxy-anthropic" });
    expect(preferenceFor("cli:kiro", choices)).toEqual({ agent: "kiro", providerId: null });
    expect(preferenceFor("", choices)).toEqual({ agent: null, providerId: null });
    expect(currentPreferredValue("claude", "proxy-anthropic", choices)).toBe("provider:proxy-anthropic");
    expect(currentPreferredValue("kiro", "sumiu", choices)).toBe("cli:kiro");
  });

  it("mostra Kiro, CLI não instalado com motivo e provider próprio no seletor", async () => {
    vi.stubGlobal("codeBrainApp", {
      cli: { registry: vi.fn().mockResolvedValue(REGISTRY) },
      chat: { loginStatus: vi.fn().mockResolvedValue([{ agent: "kiro", state: "signed-in", via: "file" }]), onLoginStatus: vi.fn() },
    });
    const onChange = vi.fn();
    render(<I18nProvider><PreferredCliSelect providers={PROVIDERS} agent={null} providerId={null} onChange={onChange} /></I18nProvider>);
    await waitFor(() => expect(window.codeBrainApp.cli.registry).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /CLI padrão|Automático/ }));
    const kiro = await screen.findByRole("option", { name: /Kiro CLI/ });
    expect(kiro.textContent).toContain("Conectado");
    const kimi = screen.getByRole("option", { name: /Kimi Code/ });
    expect(kimi.getAttribute("aria-disabled") ?? kimi.getAttribute("data-disabled")).not.toBeNull();
    expect(kimi.textContent).toContain("Não instalado");
    expect(screen.getByRole("option", { name: /Meu vLLM/ }).textContent).toContain("Provider próprio");
    fireEvent.click(kiro);
    expect(onChange).toHaveBeenCalledWith({ agent: "kiro", providerId: null });
  });
});

function InstallHarness({ run }: { run: (options: { elevated?: boolean }) => Promise<any> }) {
  const installer = useInstallWithAdmin();
  return (
    <>
      <button type="button" onClick={() => void installer.install("Kimi Code", run)}>Instalar</button>
      {installer.error && <p role="alert">{installer.error}</p>}
      {installer.notice && <p role="status">{installer.notice}</p>}
      {installer.dialog}
    </>
  );
}

describe("instalação com administrador", () => {
  it("só eleva depois da confirmação, com o texto pedido", async () => {
    const run = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: "accessDenied", needsAdmin: true, error: "negado" })
      .mockResolvedValueOnce({ ok: true, elevated: true });
    render(<I18nProvider><InstallHarness run={run} /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Instalar" }));
    expect(await screen.findByText("O Windows vai pedir permissão de administrador para instalar Kimi Code.")).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({});
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continuar" })); });
    expect(run).toHaveBeenLastCalledWith({ elevated: true });
    expect((await screen.findByRole("status")).textContent).toContain("Kimi Code foi instalado com permissão de administrador.");
  });

  it("recusar mostra mensagem humana e não eleva", async () => {
    const run = vi.fn().mockResolvedValue({ ok: false, code: "accessDenied", needsAdmin: true });
    render(<I18nProvider><InstallHarness run={run} /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Instalar" }));
    await screen.findByText(/vai pedir permissão de administrador/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancelar" })); });
    expect(run).toHaveBeenCalledTimes(1);
    expect((await screen.findByRole("alert")).textContent).toContain("A instalação de Kimi Code foi cancelada porque a permissão de administrador não foi concedida.");
  });
});
