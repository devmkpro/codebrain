import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { avatarProfile } from "../components/ui/ob/agent-avatar";
import { catalogSkills, SQUAD_CATALOG } from "./catalog";
import ptBR from "./locales/pt-BR.json";
import en from "./locales/en.json";
import { textApi, translate } from "./i18n";
import { catalogViews, missingCatalogKeys, resolveTier, squadAvatarSeed } from "./views";

const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("catálogo de squads", () => {
  it("tem os seis squads pedidos, com os papéis do VISION.md", () => {
    const roster = Object.fromEntries(catalogViews(textApi("pt-BR")).map((squad) => [squad.id, squad.agents.map((agent) => agent.name)]));
    expect(roster).toEqual({
      fullstack: ["Orquestrador", "Backend", "Frontend", "QA de UI", "Revisor"],
      bugfix: ["Investigador", "Implementador", "Verificador"],
      review: ["Revisor", "Auditor de segurança", "Verificador"],
      research: ["Pesquisador", "Redator", "Revisor"],
      release: ["Release manager", "Verificador de produção"],
      design: ["Designer", "Frontend", "QA visual"],
    });
  });

  it("cada squad tem exatamente um líder e ligações só para colegas do mesmo squad", () => {
    for (const squad of SQUAD_CATALOG) {
      expect(squad.agents.filter((agent) => agent.lead)).toHaveLength(1);
      const ids = new Set(squad.agents.map((agent) => agent.id));
      expect(ids.size).toBe(squad.agents.length);
      for (const agent of squad.agents) {
        expect(agent.talksTo.length).toBeGreaterThan(0);
        for (const peer of agent.talksTo) {
          expect(ids.has(peer), `${squad.id}.${agent.id} → ${peer}`).toBe(true);
          expect(peer).not.toBe(agent.id);
        }
        // O líder fala com todos, e todos alcançam o líder.
        const lead = squad.agents.find((item) => item.lead)!;
        if (agent !== lead) expect(agent.talksTo).toContain(lead.id);
      }
    }
  });

  it("usa só skills cb-* que existem em resources/role-skills", () => {
    const dir = path.resolve(__dirname, "../../resources/role-skills");
    const bundled = new Set(fs.readdirSync(dir));
    for (const skill of catalogSkills()) expect(bundled.has(skill), skill).toBe(true);
  });

  it("todo texto do catálogo existe em pt-BR e en, sem cair na chave", () => {
    expect(missingCatalogKeys("pt-BR")).toEqual([]);
    expect(missingCatalogKeys("en")).toEqual([]);
    for (const squad of catalogViews(textApi("en"))) {
      expect(squad.name).not.toMatch(/^squads\./);
      for (const agent of squad.agents) expect(agent.instructions.length).toBeGreaterThan(120);
    }
  });

  it("pt-BR e en têm as mesmas chaves e os mesmos {placeholders}", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ptBR).sort());
    for (const [key, value] of Object.entries(ptBR)) {
      expect(placeholders((en as Record<string, string>)[key]!), key).toEqual(placeholders(value));
    }
  });

  it("plural usa Intl.PluralRules", () => {
    expect(translate("pt-BR", "squads.card.agents", { count: 1 })).toBe("1 agente");
    expect(translate("pt-BR", "squads.card.agents", { count: 5 })).toBe("5 agentes");
    expect(translate("en", "squads.card.agents", { count: 1 })).toBe("1 agent");
  });

  it("cada agente tem o avatar pedido (silhueta, expressão e cor) só pela semente", () => {
    for (const squad of catalogViews(textApi("pt-BR"))) {
      for (const agent of squad.agents) {
        const profile = avatarProfile(agent.avatarSeed);
        expect(profile.silhouette, `${squad.id}.${agent.id}`).toBe(agent.avatar.silhouette);
        expect(profile.expression, `${squad.id}.${agent.id}`).toBe(agent.avatar.expression);
        expect(profile.color.id, `${squad.id}.${agent.id}`).toBe(agent.avatar.color);
      }
    }
  });

  it("a semente do avatar é estável", () => {
    const face = { silhouette: "hexagone", expression: "fier", color: "brand" } as const;
    expect(squadAvatarSeed("x", face)).toBe(squadAvatarSeed("x", face));
  });
});

describe("resolveTier", () => {
  const providers = [
    { id: "claude-oauth", host: "claude", models: ["claude-sonnet-4-6", "claude-opus-4-8"] },
    { id: "codex-oauth", host: "codex", models: ["gpt-5.6-terra", "gpt-5.6-sol"] },
  ];

  it("planejamento vai para Opus, execução para Codex", () => {
    expect(resolveTier("plan", providers)).toEqual({ providerId: "claude-oauth", model: "claude-opus-4-8", fallback: false });
    expect(resolveTier("build", providers)).toEqual({ providerId: "codex-oauth", model: "gpt-5.6-terra", fallback: false });
  });

  it("sem o provider preferido, usa o que houver e avisa", () => {
    const only = [{ id: "gemini-x", models: ["gemini-3.8-flash-high"] }];
    expect(resolveTier("plan", only)).toEqual({ providerId: "gemini-x", model: "gemini-3.8-flash-high", fallback: true });
  });

  it("sem nenhum modelo, devolve null", () => {
    expect(resolveTier("build", [{ id: "vazio", models: [] }])).toBeNull();
  });
});
