// @vitest-environment node
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";

const { createNativeAutomation, googleChromePath } = createRequire(import.meta.url)("./native-automation.js");

it("reuses one visible browser when an agent sends simultaneous start requests", async () => {
  const live = new Set();
  const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  const run = vi.fn(async (_tool, [_, session, _format, action, ...args]) => {
    if (action === "session") return { ok: true, data: { active: live.has(session) } };
    if (action === "--headed" && args.includes("open")) live.add(session);
    return { ok: true };
  });
  const { nativeBrowser } = createNativeAutomation({ run, findChrome: () => chrome });
  const results = await Promise.all([nativeBrowser({ action: "start" }, "a"), nativeBrowser({ action: "start" }, "a")]);
  expect(results).toEqual([{ ok: true, reused: false, session: "cb-chrome-a" }, { ok: true, reused: true, session: "cb-chrome-a" }]);
  expect(run.mock.calls.filter(([, args]) => args.includes("about:blank"))).toHaveLength(1);
  expect(run).toHaveBeenCalledWith("browser", ["--session", "cb-chrome-a", "--json", "--headed", "--executable-path", chrome, "open", "about:blank"]);
  await nativeBrowser({ action: "start" }, "b");
  expect(live).toEqual(new Set(["cb-chrome-a", "cb-chrome-b"]));
  expect(await nativeBrowser({ action: "open", url: "file:///private" }, "b")).toMatchObject({ ok: false });
});

it("only considers Google Chrome paths and fails without launching any other browser", async () => {
  const installed = new Set(["C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"]);
  expect(googleChromePath("win32", { ProgramFiles: "C:\\Program Files" }, file => installed.has(file))).toBeUndefined();
  const run = vi.fn();
  const { nativeBrowser } = createNativeAutomation({ run, findChrome: () => undefined });
  expect(await nativeBrowser({ action: "start" }, "pane")).toMatchObject({ ok: false, code: "google_chrome_not_found" });
  expect(run).not.toHaveBeenCalled();
});

it("asks before native desktop access and scopes refs to the requesting agent", async () => {
  const run = vi.fn(async () => ({ ok: true }));
  const approveDesktop = vi.fn(async pane => pane === "pane-1");
  const { nativeDesktop } = createNativeAutomation({ run, approveDesktop });
  expect(await nativeDesktop({ action: "apps" })).toMatchObject({ ok: false });
  expect(await nativeDesktop({ action: "apps" }, "pane-2")).toMatchObject({ ok: false });
  expect(run).not.toHaveBeenCalled();
  await nativeDesktop({ action: "launch", target: "notepad.exe" }, "pane-1");
  await nativeDesktop({ action: "snapshot", target: "notepad.exe" }, "pane-1");
  await nativeDesktop({ action: "type", target: "@s123:e1", text: "--session other", headed: true }, "pane-1");
  await nativeDesktop({ action: "value", target: "@s123:e1" }, "pane-1");
  expect(run.mock.calls.map(([, args]) => args)).toEqual([
    ["launch", "--session", "cb-pane-1", "--app", "notepad.exe", "--headed", "--activate"],
    ["snapshot", "--session", "cb-pane-1", "--app", "notepad.exe", "-i", "--compact"],
    ["type", "--session", "cb-pane-1", "@s123:e1", "--headed", "--", "--session other"],
    ["get", "--session", "cb-pane-1", "@s123:e1", "--property", "value"],
  ]);
});

it("replaces desktop text once and refuses to verify duplicated content", async () => {
  const text = "Teste Codebrain";
  const output = value => ({ ok: true, data: { post_state: { value }, disposition: { delivery: "delivered_verified" } } });
  const run = vi.fn().mockResolvedValueOnce(output("Teste nnnnnnnnn" + text)).mockResolvedValueOnce(output(text));
  const { nativeDesktop } = createNativeAutomation({ run, approveDesktop: async () => true });
  const action = { action: "fill", target: "@s123:e1", text };
  expect(await nativeDesktop(action, "pane-1")).toMatchObject({ ok: false, verified: false, code: "value_not_verified" });
  expect(run).toHaveBeenCalledExactlyOnceWith("desktop", ["set-value", "--session", "cb-pane-1", "@s123:e1", "--", text]);
  expect(await nativeDesktop(action, "pane-1")).toMatchObject({ ok: true, verified: true });
});
