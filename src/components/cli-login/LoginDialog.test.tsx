import React from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LoginDialog } from "./LoginDialog";

vi.mock("./use-cli-login", () => ({ refreshCliLogin: vi.fn().mockResolvedValue(undefined) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("fecha o modal quando a sessão confirma o login", async () => {
  let notify: (session: any) => void = () => {};
  const onClose = vi.fn();
  const startLogin = vi.fn().mockResolvedValue({ id: "login-test", agent: "gemini", status: "running" });
  vi.stubGlobal("codeBrainApp", { chat: { startLogin, stopLogin: vi.fn().mockResolvedValue({ ok: true }), onLoginSession: (callback: typeof notify) => { notify = callback; return () => {}; } } });
  render(<LoginDialog agent="gemini" open onClose={onClose} />);
  await waitFor(() => expect(startLogin).toHaveBeenCalled());
  await waitFor(() => notify({ id: "login-test", agent: "gemini", status: "done" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});
