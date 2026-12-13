import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LoginCard, loginOptionKey } from "./LoginCard";
import { LoginIndicator } from "./LoginIndicator";

afterEach(() => cleanup());

const base = { paneId: "p1", agent: "claude", detectedAt: 1 } as const;

it("shows the CLI login menu translated and answers it by index", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: true });
  render(
    <LoginCard
      runAction={runAction}
      login={{ ...base, reason: "select-method", acceptsApiKey: true, options: ["Claude account with subscription · Pro, Max, Team, or Enterprise", "Anthropic Console account · API usage billing", "3rd-party platform · Amazon Bedrock"] }}
    />,
  );
  expect(screen.getByRole("heading", { name: "Entrar em Claude Code" })).toBeTruthy();
  expect(screen.queryByText(/Select login method/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Conta do Anthropic Console (cobrança por uso da API)" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "chooseOption", index: 1 }));
  expect(loginOptionKey("Something else")).toBeNull();
});

it("opens the link, pastes the code and saves an API key without showing it", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: true, restartRequired: true });
  const { rerender } = render(
    <LoginCard runAction={runAction} login={{ ...base, reason: "in-progress", url: "https://claude.ai/oauth/authorize?x=1", needsCode: true }} />,
  );
  fireEvent.click(screen.getByRole("button", { name: /claude\.ai\/oauth\/authorize/ }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "openUrl" }));
  fireEvent.change(screen.getByLabelText("Código exibido na página"), { target: { value: "abc#123" } });
  fireEvent.click(screen.getByRole("button", { name: "Prosseguir" }));
  await waitFor(() => expect(runAction).toHaveBeenCalledWith({ kind: "submitCode", code: "abc#123" }));

  rerender(<LoginCard runAction={runAction} login={{ ...base, reason: "select-method", acceptsApiKey: true, options: [] }} />);
  fireEvent.click(screen.getByRole("button", { name: "Usar uma chave de API" }));
  const input = screen.getByLabelText("Chave de API") as HTMLInputElement;
  expect(input.type).toBe("password");
  fireEvent.change(input, { target: { value: "sk-ant-qa" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar chave" }));
  await screen.findByText("Chave salva. Reabra o agente para usá-la.");
  expect(screen.queryByText("sk-ant-qa")).toBeNull();
});

it("shows the device code and reports a failed step", async () => {
  const runAction = vi.fn().mockResolvedValue({ ok: false, error: "O agente não está pedindo login agora." });
  render(<LoginCard runAction={runAction} login={{ ...base, agent: "codex", reason: "in-progress", userCode: "ABCD-12345", url: "https://auth.openai.com/codex/device" }} />);
  expect(screen.getByText("ABCD-12345")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Abrir terminal" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar login" }));
  expect((await screen.findByRole("alert")).textContent).toContain("não está pedindo login");
});

it("renders the login indicator only when the state is known", () => {
  const { container, rerender } = render(<LoginIndicator status={{ agent: "codex", state: "unknown" }} />);
  expect(container.textContent).toBe("");
  rerender(<LoginIndicator status={{ agent: "codex", state: "signed-in", via: "file" }} />);
  expect(screen.getByText("Conectado")).toBeTruthy();
  rerender(<LoginIndicator status={{ agent: "codex", state: "signed-out" }} />);
  expect(screen.getByText("Entrar")).toBeTruthy();
  rerender(<LoginIndicator variant="dot" status={{ agent: "codex", state: "signed-out" }} />);
  expect(screen.getByRole("img", { name: "Codex precisa de login" })).toBeTruthy();
});

it("never waits without a link: after the stall time it offers retry and an API key", async () => {
  vi.useFakeTimers();
  try {
    const runAction = vi.fn().mockResolvedValue({ ok: true });
    const { act: flush } = await import("react");
    render(<LoginCard runAction={runAction} stallMs={10_000} login={{ paneId: "p", agent: "gemini", reason: "in-progress", detectedAt: 1, acceptsApiKey: true }} />);
    expect(screen.getByText("Preparando o link de login…")).toBeTruthy();
    flush(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByRole("alert").textContent).toContain("Gemini CLI não mostrou o link de login");
    expect(screen.getByRole("button", { name: "Usar uma chave de API" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(runAction).toHaveBeenCalledWith({ kind: "cancel" });
  } finally {
    vi.useRealTimers();
  }
});

it("shows open and copy for a sign-in link", () => {
  render(<LoginCard runAction={vi.fn().mockResolvedValue({ ok: true })} login={{ paneId: "p", agent: "gemini", reason: "in-progress", detectedAt: 1, url: "https://accounts.google.com/o/oauth2/auth?x=1" }} />);
  expect(screen.getByRole("button", { name: /Abrir no navegador/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copiar link" })).toBeTruthy();
});
