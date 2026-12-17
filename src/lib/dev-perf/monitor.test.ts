import { describe, expect, it } from "vitest";
import { overlaps, percentile, perfTask, scriptLabel, summarizeFrames, type SecondSample } from "./monitor";

const sample = (fps: number, stutters = 0, freezes = 0, blockedMs = 0): SecondSample => ({
  at: 0, fps, worstFrameMs: 0, stutters, freezes, blockedMs, heapMB: null, ipcCalls: 0, incomingMsgs: 0, mainP99: null, mainUtil: null,
});

describe("dev-perf monitor helpers", () => {
  it("calcula percentis pelo método nearest-rank", () => {
    expect(percentile([], 99)).toBe(0);
    expect(percentile([5, 1, 3], 50)).toBe(3);
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 99)).toBe(99);
  });

  it("resume FPS, 1% low e travamentos da janela pedida", () => {
    const frames = [...Array(99).fill(16), 100];
    const summary = summarizeFrames(frames, [sample(10, 9), sample(60, 1, 1, 40), sample(50, 2, 0, 10)], 2);
    expect(summary).toMatchObject({ fpsNow: 50, fpsAvg: 55, fps1Low: 63, worstFrameMs: 100, stutters: 3, freezes: 1, blockedMs: 50 });
  });

  it("devolve nulos sem dados", () => {
    expect(summarizeFrames([], [], 60)).toMatchObject({ fpsNow: null, fpsAvg: null, fps1Low: null, worstFrameMs: 0 });
  });

  it("rotula scripts do Long Animation Frames com função, arquivo e duração", () => {
    expect(scriptLabel({ sourceFunctionName: "render", sourceURL: "http://localhost:5173/src/components/chat/ChatView.tsx?t=1", sourceCharPosition: 42, duration: 120.4 }))
      .toBe("render (chat/ChatView.tsx:42) 120ms");
    expect(scriptLabel({ invoker: "TimerHandler:setTimeout", duration: 60 })).toBe("TimerHandler:setTimeout 60ms");
  });

  it("detecta sobreposição de intervalos", () => {
    expect(overlaps(0, 10, 5, 15)).toBe(true);
    expect(overlaps(0, 10, 10, 20)).toBe(false);
  });

  it("perfTask é no-op quando o monitor não foi iniciado", () => {
    expect(() => perfTask("x")()).not.toThrow();
  });
});
