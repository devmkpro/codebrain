import { describe, expect, it } from "vitest";
import { parseProcessMemory, summarizeProcessMemory } from "./process-memory";

describe("process memory diagnostics", () => {
  it("counts Electron and mixed harness subtrees once and ignores unrelated processes", () => {
    const electron = new Map([[10, 1024], [11, 2048]]);
    const rows = parseProcessMemory("10 1 1024\r\n11 10 2048\r\n20 10 3072\r\n21 20 1024\r\n30 10 5120\r\n31 30 2048\r\n40 10 4096\r\n50 11 1024\r\n99 1 65536");
    const panes = [
      { paneId: "c", agent: "codex", pid: 20 },
      { paneId: "a", agent: "claude", pid: 30 },
      { paneId: "g", agent: "antigravity", pid: 40 },
      { paneId: "sleeping", agent: "codex", pid: null },
    ];
    const totals = summarizeProcessMemory(10, electron, rows, panes);
    expect(totals).toMatchObject({ electronRssMB: 3, panesRssMB: 15, otherRssMB: 1, totalRssMB: 19, processTreeAvailable: true });
    expect(totals.panes.map(pane => pane.rssMB)).toEqual([4, 7, 4, null]);
  });

  it("labels totals as partial when OS process enumeration fails", () => {
    expect(summarizeProcessMemory(10, new Map([[10, 1024]]), null, [])).toMatchObject({
      totalRssMB: 1, processTreeAvailable: false,
    });
  });
});
