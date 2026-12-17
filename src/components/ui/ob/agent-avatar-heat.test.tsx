import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentAvatar } from "./AgentAvatar";
import { AVATAR_HEATS, avatarFlames } from "./agent-avatar";
import { AgentHeatTag } from "../../agents/HeatedAgentAvatar";
import { heatFor } from "../../../stores/agent-heat-store";

/* Calor do avatar (coroa de chamas): frio não desenha fogo, cada nível
   esquenta mais que o anterior, o desenho é estável por semente e a foto
   também pega fogo. */

afterEach(cleanup);

describe("avatarFlames", () => {
  it("frio não tem fogo", () => {
    expect(avatarFlames(0, "agente-1")).toBeNull();
  });

  it("cada nível acrescenta chama ou faísca", () => {
    const levels = AVATAR_HEATS.slice(1).map((heat) => avatarFlames(heat, "agente-1")!);
    expect(levels[0]!.tongues).toHaveLength(0);
    expect(levels[0]!.sparks.length).toBeGreaterThan(0);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index]!.tongues.length).toBeGreaterThan(levels[index - 1]!.tongues.length);
    }
    expect(levels[3]!.tongues.some((tongue) => tongue.layer === "core")).toBe(true);
  });

  it("é estável por semente e mais baixo no modo compacto", () => {
    expect(avatarFlames(3, "agente-1")).toEqual(avatarFlames(3, "agente-1"));
    const full = Math.max(...avatarFlames(4, "agente-1")!.tongues.map((tongue) => tongue.height));
    const compact = Math.max(...avatarFlames(4, "agente-1", true)!.tongues.map((tongue) => tongue.height));
    expect(compact).toBeLessThan(full);
  });
});

describe("AgentAvatar com calor", () => {
  it("sem calor, não marca nem desenha fogo", () => {
    const { container } = render(<AgentAvatar seed="agente-1" />);
    expect((container.querySelector(".agent-avatar") as HTMLElement).dataset.heat).toBeUndefined();
    expect(container.querySelector(".agent-avatar-flame")).toBeNull();
  });

  it("desenha o fogo atrás do corpo e as faíscas na frente", () => {
    const { container } = render(<AgentAvatar seed="agente-1" size={72} heat={4} />);
    const root = container.querySelector(".agent-avatar") as HTMLElement;
    expect(root.dataset.heat).toBe("4");
    // Fogo em HTML, fora do SVG (animação na GPU): camada de trás antes do desenho, faíscas depois.
    const layers = Array.from(root.children).map((child) => child.getAttribute("class") ?? "");
    const back = layers.findIndex((name) => name.includes("agent-avatar-fire-back"));
    const svg = layers.findIndex((name) => name.includes("bloub-avatar-svg"));
    const front = layers.findIndex((name) => name.includes("agent-avatar-fire-front"));
    expect(back).toBeGreaterThanOrEqual(0);
    expect(back).toBeLessThan(svg);
    expect(front).toBeGreaterThan(svg);
    expect(root.querySelector("svg.bloub-avatar-svg .agent-avatar-flame, svg.bloub-avatar-svg .agent-avatar-spark")).toBeNull();
    const flames = root.querySelectorAll(".agent-avatar-fire-back .agent-avatar-flame");
    expect(flames.length).toBe(avatarFlames(4, "agente-1")!.tongues.length);
    expect(root.querySelectorAll(".agent-avatar-fire-front .agent-avatar-spark").length).toBe(avatarFlames(4, "agente-1")!.sparks.length);
    // Cada língua tem gradiente com id próprio.
    const ids = Array.from(root.querySelectorAll(".agent-avatar-flame linearGradient")).map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("a foto também pega fogo", () => {
    const { container } = render(<AgentAvatar seed="agente-1" url="http://localhost/a.png" heat={3} />);
    const root = container.querySelector(".agent-avatar") as HTMLElement;
    expect(root.dataset.avatar).toBe("image");
    expect(container.querySelector(".agent-avatar-fire-layer-back .agent-avatar-flame")).not.toBeNull();
    expect(container.querySelector(".agent-avatar-fire-layer-front")).not.toBeNull();
  });

  it("parado, avisa o CSS para congelar a chama", () => {
    const { container } = render(<AgentAvatar seed="agente-1" heat={2} paused />);
    expect((container.querySelector(".agent-avatar") as HTMLElement).dataset.firePaused).toBe("");
  });
});

describe("selo do nível", () => {
  it("frio não mostra selo; os outros níveis mostram o nome", () => {
    const { container } = render(<AgentHeatTag heat={0} />);
    expect(container.querySelector(".agent-heat-tag")).toBeNull();
    cleanup();
    render(<AgentHeatTag heat={3} />);
    const tag = screen.getByRole("img");
    expect(tag.dataset.heat).toBe("3");
    expect(tag.textContent).not.toBe("");
  });

  it("o nível do pane ou do agente salvo, o maior dos dois", () => {
    const state = { agents: { agt_a: 3 as const }, panes: { p1: 1 as const } };
    expect(heatFor(state, { paneId: "p1", agentId: "agt_a" })).toBe(3);
    expect(heatFor(state, { paneId: "p1" })).toBe(1);
    expect(heatFor(state, { agentId: "agt_x" })).toBe(0);
  });
});
