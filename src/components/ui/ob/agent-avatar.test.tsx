import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentAvatar, AgentAvatarChoice } from "./AgentAvatar";
import { hasText, translateIn } from "../../../i18n/runtime";
import {
  ACTIVITY_FACE_LIFT,
  ALL_AVATAR_SILHOUETTES,
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  AVATAR_SILHOUETTES,
  avatarCandidateSeeds,
  avatarExpressionKey,
  avatarSilhouetteKey,
  avatarDefaultSeed,
  avatarMoodIsBusy,
  avatarMoodPresentation,
  avatarProfile,
  avatarSeedForFace,
  avatarStyleForSeed,
  avatarVisor,
  eyeLayout,
  silhouettePath,
  silhouettePoints,
} from "./agent-avatar";

/* O que estes testes provam: o avatar de uma semente é sempre o mesmo, a
   escolha manual de face sobrevive a uma volta pela semente, o sorteio mostra
   variedade, o humor muda a cara e os anéis, e a marcação é a que o CSS do
   shell do OpenBot espera. */

afterEach(cleanup);

describe("perfil por semente", () => {
  it("é estável e fica dentro do vocabulário", () => {
    const first = avatarProfile("agente-1");
    const again = avatarProfile("agente-1");
    expect(first).toEqual(again);
    expect(AVATAR_SILHOUETTES).toContain(first.silhouette);
    expect(AVATAR_EXPRESSIONS).toContain(first.expression);
    expect(AVATAR_COLOR_CHOICES.map((choice) => choice.id)).toContain(first.color.id);
    expect(first.style).toBe("plush");
  });

  it("sementes diferentes dão avatares diferentes", () => {
    const seeds = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const faces = new Set(seeds.map((seed) => {
      const profile = avatarProfile(seed);
      return `${profile.silhouette}|${profile.expression}`;
    }));
    expect(faces.size).toBeGreaterThan(5);
  });

  it("a cor escolhida vence o sorteio", () => {
    expect(avatarProfile("agente-1", "brand").color.id).toBe("brand");
    expect(avatarProfile("agente-1", "cyan").color.fallback).toBe("#58e6e6");
  });
});

describe("semente de uma face escolhida", () => {
  it("volta a mesma face, no estilo pedido", () => {
    for (const expression of ["heureux", "triste", "curieux"] as const) {
      const seed = avatarSeedForFace("agente-7", { silhouette: "hexagone", expression }, "plush");
      const profile = avatarProfile(seed);
      expect(profile.expression).toBe(expression);
      expect(profile.silhouette).toBe("hexagone");
      expect(avatarStyleForSeed(seed)).toBe("plush");
    }
  });

  it("toda combinação silhueta + expressão tem semente", () => {
    for (const silhouette of AVATAR_SILHOUETTES) {
      for (const expression of AVATAR_EXPRESSIONS) {
        const seed = avatarSeedForFace("agente-cobertura", { silhouette, expression });
        const profile = avatarProfile(seed);
        expect(`${profile.silhouette}|${profile.expression}`).toBe(`${silhouette}|${expression}`);
      }
    }
  });

  it("o estilo flat fica gravado na semente", () => {
    const seed = avatarDefaultSeed("agente-7", "flat");
    expect(avatarStyleForSeed(seed)).toBe("flat");
    expect(avatarStyleForSeed(avatarDefaultSeed("agente-7", "plush"))).toBe("plush");
  });

  it("silhueta nomeada sai só por escolha explícita", () => {
    const seed = avatarSeedForFace("agente-7", { silhouette: "fantome", expression: "attentif" });
    expect(avatarProfile(seed).silhouette).toBe("fantome");
    const sorteadas = new Set(
      Array.from({ length: 200 }, (_, index) => avatarProfile(`qualquer-${index}`).silhouette),
    );
    expect(sorteadas.has("fantome")).toBe(false);
  });
});

describe("sortear outro", () => {
  it("abre com a semente atual e mostra todas as silhuetas", () => {
    const candidates = avatarCandidateSeeds("agente-9", "agente-9", 0);
    expect(candidates[0]).toBe("agente-9");
    expect(candidates.length).toBeGreaterThanOrEqual(12);
    expect(new Set(candidates).size).toBe(candidates.length);
    const silhouettes = new Set(candidates.map((seed) => avatarProfile(seed).silhouette));
    for (const silhouette of AVATAR_SILHOUETTES) expect(silhouettes).toContain(silhouette);
  });

  it("outra rodada traz outras sementes", () => {
    const first = avatarCandidateSeeds("agente-9", "agente-9", 0);
    const second = avatarCandidateSeeds("agente-9", "agente-9", 1);
    expect(second.slice(1)).not.toEqual(first.slice(1));
  });
});

describe("humor", () => {
  it("toda silhueta e expressão tem nome nos catálogos de pt-BR e en", () => {
    for (const locale of ["pt-BR", "en"]) {
      for (const silhouette of ALL_AVATAR_SILHOUETTES) expect(hasText(avatarSilhouetteKey(silhouette), locale)).toBe(true);
      for (const expression of AVATAR_EXPRESSIONS) expect(hasText(avatarExpressionKey(expression), locale)).toBe(true);
    }
    expect(translateIn("pt-BR", avatarSilhouetteKey("hexagone"))).toBe("Chip");
    expect(translateIn("en", avatarSilhouetteKey("cercle"))).toBe("Brain");
  });

  it("trabalhando respira e ganha anéis; parado, não", () => {
    expect(avatarMoodPresentation("working")).toEqual({
      expression: "attentif",
      rings: true,
      breathe: 0.03,
      asleep: false,
    });
    expect(avatarMoodIsBusy("working")).toBe(true);
    expect(avatarMoodIsBusy("idle")).toBe(false);
    expect(avatarMoodPresentation("asleep").asleep).toBe(true);
  });
});

function inside(outline: ReadonlyArray<{ x: number; y: number }>, x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const a = outline[i]!;
    const b = outline[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

describe("desenho", () => {
  it("toda silhueta gera um caminho fechado", () => {
    for (const silhouette of ALL_AVATAR_SILHOUETTES) {
      const path = silhouettePath(silhouette);
      expect(path.startsWith("M")).toBe(true);
      expect(path.endsWith("Z")).toBe(true);
      expect(path).not.toContain("NaN");
      expect(path.length).toBeGreaterThan(200);
    }
  });

  it("toda expressão desenha dois olhos", () => {
    for (const expression of AVATAR_EXPRESSIONS) {
      const eyes = eyeLayout(expression, avatarVisor("cercle"));
      expect(eyes).toHaveLength(2);
      for (const eye of eyes) {
        expect(eye.path).not.toContain("NaN");
        expect(eye.transform).toMatch(/^translate\(-?[\d.]+ -?[\d.]+\)$/);
      }
    }
  });

  it("nada do rosto sai da cabeça, em nenhuma forma ou expressão", () => {
    for (const silhouette of ALL_AVATAR_SILHOUETTES) {
      const outline = silhouettePoints(silhouette);
      const visor = avatarVisor(silhouette);
      const radius = visor.h * 0.42;
      for (const lift of [0, ACTIVITY_FACE_LIFT]) {
        for (let step = 0; step < 48; step += 1) {
          const angle = (step / 48) * Math.PI * 2;
          const x = visor.x + Math.sign(Math.cos(angle)) * (visor.w / 2 - radius) + Math.cos(angle) * radius;
          const y = visor.y - lift + Math.sign(Math.sin(angle)) * (visor.h / 2 - radius) + Math.sin(angle) * radius;
          expect(inside(outline, x, y), `${silhouette} tela (${Math.round(x)}, ${Math.round(y)}) subida ${lift}`).toBe(true);
        }
      }
      for (const expression of AVATAR_EXPRESSIONS) {
        for (const eye of eyeLayout(expression, visor)) {
          expect(Math.abs(eye.x - visor.x) + eye.reach[0], `${silhouette} ${expression}`).toBeLessThanOrEqual(visor.w / 2);
          expect(Math.abs(eye.y - visor.y) + eye.reach[1], `${silhouette} ${expression}`).toBeLessThanOrEqual(visor.h / 2);
        }
      }
    }
  });

  it("cada expressão é um par de sinais diferente", () => {
    const drawn = AVATAR_EXPRESSIONS.map((expression) => eyeLayout(expression, avatarVisor("cercle")).map((eye) => eye.path).join("|"));
    expect(new Set(drawn).size).toBe(AVATAR_EXPRESSIONS.length);
  });

  it("dormindo, os olhos fecham", () => {
    const open = eyeLayout("neutre", avatarVisor("cercle"));
    const closed = eyeLayout("neutre", avatarVisor("cercle"), { closed: true });
    expect(closed[0]?.path).not.toBe(open[0]?.path);
  });
});

describe("AgentAvatar", () => {
  it("desenha o avatar com a marcação que o shell do OpenBot espera", () => {
    const { container } = render(<AgentAvatar seed="agente-1" size={40} />);
    const root = container.querySelector(".agent-avatar") as HTMLElement;
    expect(root.className).toContain("agent-avatar-motion-hover");
    expect(root.className).toContain("agent-avatar-bloub");
    expect(root.dataset.avatar).toBe("generated");
    expect(root.dataset.mood).toBe("idle");
    expect(root.style.width).toBe("40px");
    expect(container.querySelector("svg.bloub-avatar-svg")).not.toBeNull();
    expect(container.querySelectorAll(".bloub-avatar-face path")).toHaveLength(2);
  });

  it("trabalhando, respira e pede os anéis", () => {
    const { container } = render(<AgentAvatar seed="agente-1" mood="working" />);
    const root = container.querySelector(".agent-avatar") as HTMLElement;
    expect(root.dataset.breathe).toBe("0.03");
    expect(root.dataset.rings).toBe("");
  });

  it("a foto vence o desenho e volta ao desenho se falhar", () => {
    const { container } = render(<AgentAvatar seed="agente-1" url="http://localhost/a.png" />);
    const image = container.querySelector("img") as HTMLImageElement;
    expect((container.querySelector(".agent-avatar") as HTMLElement).dataset.avatar).toBe("image");
    fireEvent.error(image);
    expect((container.querySelector(".agent-avatar") as HTMLElement).dataset.avatar).toBe("generated");
  });

  it("o ponteiro troca a expressão e volta ao sair", () => {
    const { container } = render(<AgentAvatar seed="agente-1" />);
    const root = container.querySelector(".agent-avatar") as HTMLElement;
    const resting = container.querySelector(".bloub-avatar-face path")?.getAttribute("d");
    fireEvent.pointerEnter(root);
    const hoveredEye = container.querySelector(".bloub-avatar-face path")?.getAttribute("d");
    expect(hoveredEye).not.toBe(resting);
    fireEvent.pointerLeave(root);
    expect(container.querySelector(".bloub-avatar-face path")?.getAttribute("d")).toBe(resting);
  });

  it("o selo de estado aparece no canto e pode ter nome acessível", () => {
    const { container } = render(<AgentAvatar seed="agente-1" indicator="working" />);
    const dots = container.querySelector(".agent-avatar-indicator") as HTMLElement;
    expect(dots.dataset.indicator).toBe("working");
    expect(dots.querySelectorAll("span")).toHaveLength(3);
    expect((container.querySelector(".agent-avatar") as HTMLElement).getAttribute("aria-hidden")).toBe("true");
    cleanup();
    render(<AgentAvatar seed="agente-1" indicator="waiting" indicatorLabel="Aguardando você" />);
    expect(screen.getByRole("img", { name: "Aguardando você" }).dataset.indicator).toBe("waiting");
  });

  it("a galeria devolve a semente escolhida", () => {
    const onSelect = vi.fn();
    render(<AgentAvatarChoice seed="agente-1:avatar:0:3" onSelect={onSelect} selected />);
    const button = screen.getByRole("button", { name: "Usar este avatar" });
    expect(button.dataset.selected).toBe("");
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledWith("agente-1:avatar:0:3");
  });
});
