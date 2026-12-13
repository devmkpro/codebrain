import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentBrowserPanel } from "./AgentBrowserPanel";

afterEach(cleanup);

it("troca a dimensão sem reiniciar a página e descarta leituras de uma navegação anterior", async () => {
  const { container } = render(<AgentBrowserPanel paneId="agent-viewport" />);
  const address = screen.getByRole<HTMLInputElement>("textbox");
  fireEvent.change(address, { target: { value: "https://example.com/" } });
  fireEvent.submit(address.form!);
  const webview = container.querySelector("webview");
  const executeJavaScript = vi.fn(async () => "[button] Confirmar");
  Object.assign(webview, { executeJavaScript });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "1280x720" } });
  expect(container.querySelector("webview")).toBe(webview);
  fireEvent.click(screen.getByRole("button", { name: "DOM" }));
  expect(await screen.findByText("[button] Confirmar")).toBeTruthy();
  fireEvent(webview, new Event("did-start-loading"));
  expect(screen.queryByText("[button] Confirmar")).toBeNull();
  expect(container.querySelector("webview")).toBe(webview);
});

it("reabre um endereço anterior na mesma aba e recupera a URL de cada agente", () => {
  const { container, rerender } = render(<AgentBrowserPanel paneId="agent-a" />);
  const address = () => screen.getByRole<HTMLInputElement>("textbox");
  const enter = (url: string) => {
    fireEvent.change(address(), { target: { value: url } });
    fireEvent.submit(address().form!);
  };
  const original = "https://example.com/";
  const followed = "https://example.com/next";
  enter(original);
  const webview = container.querySelector("webview")!;
  const loadURL = vi.fn(async () => {});
  Object.assign(webview, { loadURL });
  fireEvent(webview, Object.assign(new Event("did-navigate"), { url: followed }));
  fireEvent(webview, Object.assign(new Event("did-navigate-in-page"), { url: "https://example.com/frame", isMainFrame: false }));
  expect(address().value).toBe(followed);

  enter(original);
  expect(loadURL).toHaveBeenCalledWith(original);
  expect(container.querySelector("webview")).toBe(webview);
  fireEvent(webview, Object.assign(new Event("did-navigate"), { url: original }));

  rerender(<AgentBrowserPanel paneId="agent-b" />);
  expect(address().value).toBe("");
  rerender(<AgentBrowserPanel paneId="agent-a" />);
  expect(address().value).toBe(original);
});
