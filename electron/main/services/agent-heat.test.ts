import { describe, expect, it } from "vitest";
import { buildHeatReport, heatAgentResolver, heatLevel, heatScore } from "./agent-heat";

describe("agent-heat", () => {
  it("esfria pela metade a cada 2 dias", () => {
    expect(heatScore(100, 0)).toBe(100);
    expect(heatScore(100, 2)).toBeCloseTo(50);
    expect(heatScore(100, 4)).toBeCloseTo(25);
    expect(heatScore(0, 0)).toBe(0);
  });

  it("converte pontuação em nível", () => {
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(1)).toBe(1);
    expect(heatLevel(8)).toBe(2);
    expect(heatLevel(40)).toBe(3);
    expect(heatLevel(120)).toBe(4);
  });

  it("soma os panes de um agente e repete o nível dele em cada pane", () => {
    const report = buildHeatReport(
      [
        { paneId: "p1", agentId: "agt_a", age: 0, turns: 30 },
        { paneId: "p2", agentId: "agt_a", age: 0, turns: 20 },
        { paneId: "p3", agentId: "", age: 0, turns: 3 },
      ],
      () => null,
      1,
    );
    expect(report.agents).toEqual({ agt_a: 4 });
    expect(report.panes).toEqual({ p1: 4, p2: 4, p3: 1 });
  });

  it("só promove o mais usado quando ele já está em Chama", () => {
    const report = buildHeatReport(
      [
        { paneId: "p1", agentId: "agt_a", age: 0, turns: 10 },
        { paneId: "p2", agentId: "agt_b", age: 0, turns: 2 },
      ],
      () => null,
    );
    expect(report.agents).toEqual({ agt_a: 2, agt_b: 1 });
  });

  it("ignora o que passou da janela e usa o vínculo vivo para registros antigos", () => {
    const report = buildHeatReport(
      [
        { paneId: "old", agentId: "", age: 9, turns: 500 },
        { paneId: "live", agentId: "", age: 1, turns: 12 },
      ],
      (paneId) => (paneId === "live" ? "agt_live" : null),
    );
    expect(report.agents).toEqual({ agt_live: 2 });
    expect(report.panes).toEqual({ live: 2 });
  });

  it("atribui registro antigo só quando um único agente tem o mesmo CLI e projeto", () => {
    const agents = [
      { id: "agt_a", cli: "claude", workspacePath: "C:\\Repo\\App" },
      { id: "agt_b", cli: "codex", workspacePath: "C:\\Repo\\App" },
      { id: "agt_c", cli: "codex", workspacePath: "c:/repo/app/" },
    ];
    const actors: Record<string, { agent: string; workspace: string }> = {
      claude: { agent: "claude", workspace: "c:/repo/app" },
      codex: { agent: "codex", workspace: "C:\\Repo\\App" },
    };
    const resolve = heatAgentResolver(() => null, agents, (paneId) => actors[paneId] ?? null);
    expect(resolve("claude")).toBe("agt_a");
    expect(resolve("codex")).toBeNull();
    expect(resolve("missing")).toBeNull();
    expect(heatAgentResolver(() => "agt_live", agents, () => null)("claude")).toBe("agt_live");
  });
});
