import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GoalView } from "../../types/goals";
import { useGoalsStore } from "../../stores/goals-store";
import { GoalBar } from "./GoalBar";
import { GoalDialog } from "./GoalDialog";
import { GoalMark } from "./GoalMark";

const goal = (patch: Partial<GoalView> = {}): GoalView => ({ id: "g", paneId: "p1", text: "Fazer o SaaS", intervalMinutes: 5, status: "active", createdAt: 1, updatedAt: 1, pendingStart: false, reminders: 2, stalls: 0, phase: "idle", nextAt: Date.now() + 170_000, ...patch });
let bridge: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  const ok = () => vi.fn(async () => ({ ok: true }));
  bridge = { list: vi.fn(async () => []), set: ok(), pause: ok(), resume: ok(), clear: ok(), onChanged: vi.fn(() => () => {}) };
  (window as any).codeBrainApp = { goals: bridge };
  useGoalsStore.setState({ goals: {} });
});
afterEach(cleanup);

describe("barra da meta", () => {
  it("mostra o próximo lembrete e deixa a pessoa pausar", async () => {
    render(<GoalBar goal={goal()} onEdit={() => {}} />);
    expect(screen.getByText("Parado · lembrete em 3 min")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByLabelText("Pausar a meta")); });
    expect(bridge.pause).toHaveBeenCalledWith({ paneId: "p1" });
  });

  it("só encerra depois de confirmar", async () => {
    render(<GoalBar goal={goal({ phase: "working", nextAt: undefined })} onEdit={() => {}} />);
    expect(screen.getByText("Trabalhando")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Encerrar a meta"));
    expect(bridge.clear).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText("Encerrar")); });
    expect(bridge.clear).toHaveBeenCalledWith({ paneId: "p1" });
  });

  it("destaca o que depende da pessoa e a prova da meta atingida", async () => {
    const view = render(<GoalBar goal={goal({ blocked: true, missing: "chave do gateway" })} onEdit={() => {}} />);
    expect(screen.getByRole("status").textContent).toContain("chave do gateway");
    view.rerender(<GoalBar goal={goal({ status: "achieved", evidence: "testes passaram" })} onEdit={() => {}} />);
    fireEvent.click(screen.getByText("Meta atingida"));
    expect(screen.getByText("testes passaram", { exact: false })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByLabelText("Não ficou pronto: retomar a meta")); });
    expect(bridge.resume).toHaveBeenCalled();
  });
});

describe("diálogo da meta", () => {
  it("aproveita o rascunho, salva e devolve o texto", async () => {
    const onClose = vi.fn();
    render(<GoalDialog open paneId="p1" agentName="Orquestra" initialText="Fazer o SaaS" onClose={onClose} />);
    await act(async () => { fireEvent.click(screen.getByText("Começar")); });
    expect(bridge.set).toHaveBeenCalledWith({ paneId: "p1", text: "Fazer o SaaS", intervalMinutes: 5 });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("Fazer o SaaS"));
  });

  it("escolhe o tempo: a lista abre acima do diálogo e Esc fecha só a lista", async () => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = ".ui-dialog-overlay { z-index: 100; }";
    const onClose = vi.fn();
    render(<GoalDialog open paneId="p1" agentName="O" initialText="Meta" onClose={onClose} />);
    const trigger = screen.getByRole("button", { name: "Lembrar depois de parado por" });
    fireEvent.click(trigger);
    expect(Number((screen.getByRole("listbox").closest(".ob-floating-anchor") as HTMLElement).style.zIndex)).toBeGreaterThan(100);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "30 min" }));
    await act(async () => { fireEvent.click(screen.getByText("Começar")); });
    expect(bridge.set).toHaveBeenCalledWith({ paneId: "p1", text: "Meta", intervalMinutes: 30 });
    style.remove();
  });

  it("mantém o que foi escrito quando chega um lembrete e quando falha", async () => {
    bridge.set.mockResolvedValue({ ok: false, error: "falhou" });
    const onClose = vi.fn();
    const view = render(<GoalDialog open paneId="p1" agentName="O" goal={goal()} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Texto da meta"), { target: { value: "Nova" } });
    view.rerender(<GoalDialog open paneId="p1" agentName="O" goal={goal({ reminders: 3 })} onClose={onClose} />);
    await act(async () => { fireEvent.click(screen.getByText("Salvar")); });
    expect((screen.getByLabelText("Texto da meta") as HTMLTextAreaElement).value).toBe("Nova");
    expect(screen.getByRole("alert").textContent).toBe("falhou");
    expect(onClose).not.toHaveBeenCalled();
  });
});

it("a marca da barra lateral aparece só com meta ativa", () => {
  useGoalsStore.setState({ goals: { p1: goal({ status: "paused" }) } });
  render(<GoalMark paneIds={["p1", "p2"]} />);
  expect(screen.queryByRole("img")).toBeNull();
  act(() => useGoalsStore.setState({ goals: { p1: goal() } }));
  expect(screen.getByLabelText("Meta ativa")).toBeTruthy();
});
