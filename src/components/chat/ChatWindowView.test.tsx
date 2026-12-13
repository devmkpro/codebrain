import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { ChatWindowView } from "./ChatWindowView";
vi.mock("./ChatView", () => ({ ChatView: ({ pane, state }: any) => <div>{pane.id}:{state?.status}</div> }));
afterEach(() => { cleanup(); delete (window as any).codeBrainApp; });
describe("chat window view", () => {
  it("loads the existing pane and ignores state events from other panes", async () => {
    let listener: (s: any) => void = () => {};
    const off = vi.fn();
    (window as any).codeBrainApp = { chat: { windowInfo: vi.fn(async () => ({ id: "one", agent: "claude" })), state: vi.fn(async () => ({ paneId: "one", status: "ready" })), onState: (cb: typeof listener) => { listener = cb; return off; } } };
    const view = render(<ChatWindowView paneId="one" />);
    await waitFor(() => expect(screen.getByText("one:ready")).toBeTruthy());
    listener({ paneId: "two", status: "working" });
    expect(screen.getByText("one:ready")).toBeTruthy();
    view.unmount(); expect(off).toHaveBeenCalledOnce();
  });
});
