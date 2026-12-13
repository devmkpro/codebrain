// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { ProcessSpawner } from "./chat/transports/shared/process";
import { antigravityHasUsage, parseAntigravityUsage, parseCodexLiveLimits, readAntigravityQuota, readCodexLiveLimits } from "./live-quota";

const NOW = Date.parse("2026-12-13T18:00:00Z");
const ANSWER = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.75, reset_time: "2026-12-20T15:55:01Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.5, reset_time: "2026-12-13T20:55:01Z" },
          ],
        },
        { name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 1 }] },
        { name: "Desligado", buckets: [{ id: "x", window: "5h", remaining_fraction: 1, disabled: true }] },
      ],
    },
  },
});

/** CLI falso: cada comando responde com linhas e um código de saída. */
function fakeCli(answer: (args: string[]) => { lines: string[]; code: number }) {
  const spawn = vi.fn<ProcessSpawner>((_command, args) => ({
    streams: {
      write: () => {},
      onLine: (listener) => queueMicrotask(() => answer(args).lines.forEach(listener)),
      onClose: (listener) => void setTimeout(() => listener(answer(args).code), 0),
    },
    kill: () => {},
    stderrTail: () => "",
  }));
  return spawn;
}

describe("Antigravity", () => {
  it("lê os dois limites de cada família de modelos", () => {
    const groups = parseAntigravityUsage(`aviso\n${ANSWER}\n`);
    expect(groups.map((group) => group.name)).toEqual(["Gemini Models", "Claude and GPT models"]);
    expect(groups[0].windows.map((window) => [window.id, window.usedPct, window.resetsAt])).toEqual([
      ["5h", 50, Date.parse("2026-12-13T20:55:01Z")],
      ["7d", 25, Date.parse("2026-12-20T15:55:01Z")],
    ]);
    expect(groups[1].windows[0]).toMatchObject({ usedPct: 0, resetsAt: null });
  });

  it("não inventa cota em resposta de erro ou texto solto", () => {
    expect(parseAntigravityUsage("Error: Please sign in to view account usage.")).toEqual([]);
    expect(parseAntigravityUsage(JSON.stringify({ status: "ERROR" }))).toEqual([]);
  });

  it("só chama `usage` nas versões que têm o comando", async () => {
    expect(["1.5.21", "1.5.22", "1.6.0", "2.0.0", "?"].map(antigravityHasUsage)).toEqual([false, true, true, true, false]);
    const old = fakeCli(() => ({ lines: ["1.5.3"], code: 0 }));
    expect(await readAntigravityQuota(old)).toEqual([]);
    expect(old).toHaveBeenCalledTimes(1);
    const current = fakeCli((args) => ({ lines: [args[0] === "usage" ? ANSWER : "1.5.30"], code: 0 }));
    expect(await readAntigravityQuota(current)).toHaveLength(2);
  });

  it("falha quando o CLI sai com erro", async () => {
    await expect(readAntigravityQuota(fakeCli(() => ({ lines: [], code: 1 })))).rejects.toThrow();
  });
});

describe("Codex", () => {
  const limits = { rateLimits: { primary: { usedPercent: 16, windowDurationMins: 10080, resetsAt: 1797732365 }, secondary: null } };

  it("classifica a janela pela duração", () => {
    expect(parseCodexLiveLimits(limits, NOW)).toEqual([expect.objectContaining({ id: "7d", usedPct: 16, resetsAt: 1797732365000 })]);
    expect(parseCodexLiveLimits({}, NOW)).toEqual([]);
  });

  it("pergunta ao app-server na pasta da conta e encerra o processo", async () => {
    const kill = vi.fn();
    let listen: (line: string) => void = () => {};
    const spawn = vi.fn<ProcessSpawner>(() => ({
      streams: {
        write: (line) => {
          const request = JSON.parse(line);
          if (request.id === undefined) return;
          queueMicrotask(() => listen(JSON.stringify({ id: request.id, result: request.method === "account/rateLimits/read" ? { rateLimits: { primary: { usedPercent: 16, windowDurationMins: 10080, resetsAt: null } } } : {} })));
        },
        onLine: (listener) => { listen = listener; },
        onClose: () => {},
      },
      kill,
      stderrTail: () => "",
    }));
    expect((await readCodexLiveLimits("/conta", spawn))[0]).toMatchObject({ id: "7d", usedPct: 16 });
    expect(spawn.mock.calls[0][2].env.CODEX_HOME).toBe("/conta");
    expect(kill).toHaveBeenCalledTimes(1);
  });
});
