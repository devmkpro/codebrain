import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentAvatar } from "../ui/ob/AgentAvatar";
import { AgentActivityIndicator, useTurnFinished } from "./AgentActivity";
import { activityForStep } from "./agent-activity-kind";
import { ChatMessageRow } from "./ChatView";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("atividade do agente", () => {
  it("encena o passo em andamento", () => {
    expect(["Bash", "Read", "Grep", "Edit", "WebFetch", "Agent", "mcp__x__browser_click", "ferramenta"].map((name) => activityForStep({ name })))
      .toEqual(["run", "read", "search", "write", "web", "delegate", "web", "run"]);
    expect(activityForStep(undefined)).toBe("think");
  });

  it("mantém a prévia do comando ao lado do agente", () => {
    const { container } = render(<AgentActivityIndicator name="Davi" steps={[{ id: "1", name: "Bash", summary: "npm test", status: "running" }]}
      avatar={(activity) => <AgentAvatar seed="davi" activity={activity} />} />);
    expect(container.querySelector(".cb-activity-preview")?.textContent).toBe("npm test");
    expect(container.querySelector(".agent-avatar")?.getAttribute("data-activity")).toBe("run");
    expect(container.querySelector(".agent-avatar-scene")).toBeTruthy();
  });

  it("sem atividade o avatar não desenha cena", () => {
    const { container } = render(<AgentAvatar seed="davi" />);
    expect(container.querySelector(".agent-avatar-scene")).toBeNull();
  });

  it("comemora só o turno que viu terminar, e some depois", () => {
    vi.useFakeTimers();
    const Probe = ({ pane, working }: { pane: string; working: boolean }) => <output>{String(useTurnFinished(pane, working, !working))}</output>;
    const { rerender } = render(<Probe pane="a" working={false} />);
    const phase = () => screen.getByRole("status").textContent;
    expect(phase()).toBe("null");
    rerender(<Probe pane="a" working />);
    rerender(<Probe pane="b" working={false} />);
    expect(phase()).toBe("null");
    rerender(<Probe pane="b" working />);
    rerender(<Probe pane="b" working={false} />);
    expect(phase()).toBe("active");
    act(() => { vi.advanceTimersByTime(3_600); });
    expect(phase()).toBe("exiting");
    act(() => { vi.advanceTimersByTime(300); });
    expect(phase()).toBe("null");
  });
});

describe("mensagem longa do usuário", () => {
  const row = (text: string) => render(<ChatMessageRow authorName="Davi" authorSeed="davi" message={{ id: "1", paneId: "p", role: "user", text, createdAt: 0, source: "native" }} />);

  it("recolhe a saída colada, preserva os caracteres e abre com um clique", () => {
    const log = [...Array.from({ length: 12 }, (_, i) => `Setting up pacote-${i} ...`), "Load key TOM_DEPLOY_SSH_KEY"].join("\n");
    const { container } = row(log);
    expect(container.querySelector("pre")?.textContent).toBe(log);
    expect(container.querySelector("[data-collapsed]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar tudo" }));
    expect(container.querySelector("[data-collapsed]")).toBeNull();
  });

  it("texto curto fica inteiro e nome com sublinhado não vira itálico", () => {
    const { container } = row("use TOM_DEPLOY_SSH_KEY e _isto_");
    expect(screen.queryByRole("button", { name: "Mostrar tudo" })).toBeNull();
    expect([...container.querySelectorAll("em")].map((item) => item.textContent)).toEqual(["isto"]);
  });
});
