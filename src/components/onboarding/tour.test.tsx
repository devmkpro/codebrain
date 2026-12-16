import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tour } from "./Tour";
import { startupTour, useTourStore } from "../../stores/tour-store";
import { applyDensity, useShellStore } from "../../stores/shell-store";
import { useAgentsStore } from "../../stores/agents-store";

describe("Apresentação do Codebrain", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) });
    useAgentsStore.setState({ agents: [] });
    useShellStore.setState({ density: "normal" });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("apresenta o app na instalação nova, as novidades na atualização, e só uma vez", () => {
    expect(startupTour(false)).toBe("welcome");
    expect(startupTour(true)).toBe("news");
    useTourStore.getState().show("welcome");
    useTourStore.getState().finish();
    expect(useTourStore.getState().mode).toBeNull();
    expect(startupTour(false)).toBeNull();
    expect(startupTour(true)).toBeNull();
  });

  it("percorre as cenas e termina criando o primeiro agente", async () => {
    render(<Tour mode="welcome" onFinish={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Seu time de agentes mora aqui" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Começar" }));
    for (let scene = 0; scene < 4; scene++) fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("button", { name: "Criar meu primeiro agente" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pular" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "compacta" }));
    expect(useShellStore.getState().density).toBe("compact");
  });

  it("dá para pular no botão ou no Esc", () => {
    const onFinish = vi.fn();
    const { unmount } = render(<Tour mode="news" onFinish={onFinish} />);
    fireEvent.click(screen.getByRole("button", { name: "Pular" }));
    act(() => { vi.advanceTimersByTime(300); });
    expect(onFinish).toHaveBeenCalledTimes(1);
    unmount();
    render(<Tour mode="news" onFinish={onFinish} />);
    fireEvent.keyDown(window, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(300); });
    expect(onFinish).toHaveBeenCalledTimes(2);
  });

  it("a densidade marca o elemento raiz e a normal não deixa marca", () => {
    applyDensity("comfortable");
    expect(document.documentElement.dataset.density).toBe("comfortable");
    applyDensity("normal");
    expect(document.documentElement.hasAttribute("data-density")).toBe(false);
  });
});
