import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../i18n/runtime";
import { AccessApprovalHost } from "./AccessApprovalHost";
import { AgentAccessPage } from "./AgentAccessPage";

let app: any;
let push: ((request: unknown) => void) | null;

beforeEach(() => {
  setLocale("pt-BR");
  push = null;
  app = {
    access: {
      approvals: vi.fn(async () => []),
      respondApproval: vi.fn(async () => ({ ok: true })),
      audit: vi.fn(async () => [{ at: Date.now(), hostId: "h1", hostLabel: "Prod", action: "ssh", result: "approved", reason: "once", agentName: "Backend" }]),
      onApproval: vi.fn((cb: (request: unknown) => void) => {
        push = cb;
        return () => {};
      }),
    },
    accessVault: {
      list: vi.fn(async () => ({
        ok: true,
        hosts: [
          { id: "h1", label: "Prod", hostname: "10.0.0.5", port: 22, username: "deploy", allowAgentAccess: true },
          { id: "h2", label: "Bloqueado", hostname: "x", port: 22, username: "root", allowAgentAccess: false },
        ],
      })),
    },
  };
  (window as any).codeBrainApp = app;
});

afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

describe("AccessApprovalHost", () => {
  it("mostra o pedido do agente e responde Permitir sempre", async () => {
    render(<AccessApprovalHost />);
    await waitFor(() => expect(push).toBeTruthy());
    act(() => push!({ id: "r1", agentId: "a1", agentName: "Backend", paneId: "p1", hostId: "h1", hostLabel: "Prod", target: "deploy@10.0.0.5", tunnel: false, at: 1 }));
    const dialog = await screen.findByRole("alertdialog", { name: "Backend quer abrir um SSH" });
    expect(within(dialog).getByText("deploy@10.0.0.5")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Permitir sempre" }));
    await waitFor(() => expect(app.access.respondApproval).toHaveBeenCalledWith({ id: "r1", decision: "always" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("AgentAccessPage", () => {
  it("concede de uma vez as máquinas permitidas sem alterar as bloqueadas", async () => {
    const save = vi.fn();
    render(<AgentAccessPage agent={{ id: "a1", name: "Backend", accessHostIds: ["antiga"] }} save={save} />);
    const button = await screen.findByRole("button", { name: "Conceder todas as máquinas permitidas" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(save).toHaveBeenCalledWith({ accessHostIds: ["antiga", "h1"] });
    expect(screen.getByText("Máquinas desligadas para agentes em Acessos não são incluídas.")).toBeTruthy();
  });
  it("um interruptor por máquina; host desligado no cofre não pode ser concedido", async () => {
    const save = vi.fn();
    render(<AgentAccessPage agent={{ id: "a1", name: "Backend", accessHostIds: [] }} save={save} />);
    const prod = await screen.findByRole("switch", { name: "Deixar Backend usar Prod" }).catch(() => screen.getByRole("checkbox", { name: "Deixar Backend usar Prod" }));
    fireEvent.click(prod);
    expect(save).toHaveBeenCalledWith({ accessHostIds: ["h1"] });
    const blocked = screen.queryByRole("switch", { name: "Deixar Backend usar Bloqueado" }) ?? screen.getByRole("checkbox", { name: "Deixar Backend usar Bloqueado" });
    expect((blocked as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Desligado para agentes em Acessos")).toBeTruthy();
    expect(await screen.findByText(/Backend · SSH conectou com sua aprovação/)).toBeTruthy();
  });
});
