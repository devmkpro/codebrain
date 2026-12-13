import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createScrapingHandlers } from "../packages/mcp/bridge/scraping-handlers.js";
import { getRequestLogger } from "../packages/mcp/bridge/request-logger.js";

getRequestLogger(":memory:");
const api = createScrapingHandlers();
const started = await api.scrapingSessionStart({ headless: false });
if (!started.ok) throw Error(started.details?.join(" / ") || started.error);
const session_id = started.session_id;
try {
  const status = await api.scrapingStatus({ session_id });
  assert.equal(status.ok, true);
  assert.equal(status.session_id, session_id);
  const { intercept, cdp } = api.scrapingSessionManager.getCdpSession(session_id);
  const evaluate = async script => (await api.scrapingEvaluate({ session_id, script, await_promise: false })).value;
  const { windowId, bounds } = await cdp.send("Browser.getWindowForTarget");
  assert.equal(started.responsive, true);
  if (process.platform === "win32") assert.equal(bounds.windowState, "maximized");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<label for="cb:name">Razão social</label><input id="cb:name"><input type="hidden"><textarea aria-label="Notas"></textarea><div contenteditable="true" aria-label="Editor"></div><button hidden>Oculto</button>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await api.scrapingNavigate({ session_id, url: "http://127.0.0.1:" + server.address().port });
  } finally {
    server.close();
  }
  await evaluate(`
    const input = document.querySelector("input");
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(input, "value", { get: native.get, set() { throw Error("Controlled value"); } });
    input.addEventListener("input", () => window.seen = input.value);`);
  const { tree } = await intercept.getA11yTree();
  const field = tree.children.find(node => node.label === "Razão social" && node.ref);
  assert.ok(field);
  assert.ok(!JSON.stringify(tree).includes("Oculto"));
  const found = await intercept.findByText("Razão social", "input", true);
  const text = "Ação · café Ç ã É @ # & + ~ \\ ' 🚀";
  await intercept.fill(found.elements[0].selector, text);
  assert.equal(await evaluate("return window.seen"), text);
  await intercept.shortcut("Ctrl+A");
  await intercept.type("João 🧪");
  assert.equal(await evaluate("return window.seen"), "João 🧪");
  assert.equal((await intercept.formInput({ ref: field.ref, value: text })).ok, true);
  const extracted = await api.scrapingExtract({session_id, fields: [{name: "current", selector: "input", attribute: "value"}]});
  assert.equal(extracted.data[0].current, text);
  await intercept.fill("textarea", text + "\nlinha 2");
  await intercept.shortcut("Ctrl+A");
  await intercept.type("ação");
  await intercept.key("Enter");
  await intercept.type("çã🚀");
  assert.equal(await evaluate('return document.querySelector("textarea").value'), "ação\nçã🚀");
  await intercept.fill("[contenteditable]", text);
  assert.equal(await evaluate('return document.querySelector("div").textContent'), text);
  await cdp.send("Browser.setWindowBounds", {windowId, bounds: {windowState: "normal"}});
  const widths = [];
  for (const width of [820, 1080]) {
    await cdp.send("Browser.setWindowBounds", {windowId, bounds: {width, height: 640}});
    const result = await api.scrapingEvaluate({session_id, script: `return await new Promise(resolve => {
      const end = performance.now() + 3000;
      function check() {
        if (Math.abs(innerWidth - ${width}) < 50 || performance.now() > end) resolve(innerWidth);
        else requestAnimationFrame(check);
      }
      check();
    })`});
    widths.push(result.value);
  }
  assert.ok(widths[1] > widths[0], JSON.stringify(widths));
  const report = {platform: process.platform, browser: started.browser_version, state: bounds.windowState, viewport: started.viewport, widths, labels: true, unicode: true, controlledInput: true, shortcut: true, extraction: true};
  mkdirSync("local", {recursive: true});
  writeFileSync("local/browser-smoke.json", JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  await api.scrapingSessionStop({session_id});
}
