import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProtocolFailureCard } from "./ProtocolFailureCard";

afterEach(() => cleanup());

it("explains why the protocol did not open and offers retry without a terminal", async () => {
  const retry = vi.fn().mockResolvedValueOnce({ ok: false, error: "Ainda sem ACP." }).mockResolvedValueOnce({ ok: true });
  render(<ProtocolFailureCard paneId="p" failure={{ agent: "kiro", kind: "acp", reason: "esta versão do CLI não tem modo ACP", at: 1 }} retry={retry} />);
  expect(screen.getByRole("heading", { name: "Não consegui abrir o Kiro CLI pelo protocolo" })).toBeTruthy();
  expect(screen.getByText("Motivo: esta versão do CLI não tem modo ACP")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reconectar Kiro CLI" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Ainda sem ACP.");
  fireEvent.click(screen.getByRole("button", { name: "Reconectar Kiro CLI" }));
  await waitFor(() => expect(retry).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("button", { name: "Abrir terminal" })).toBeNull();
});
