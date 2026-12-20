import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React from "react";

const dom = new JSDOM("<!DOCTYPE html>", { url: "https://localhost", pretendToBeVisual: true });
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "navigator",
  "MutationObserver",
  "Node",
  "Element",
  "CustomEvent",
  "Event",
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
const { render, fireEvent, screen, cleanup, waitFor } = await import("@testing-library/react");
const { LocalImportSettings, LocalImportNotice } =
  await import("../src/components/settings/LocalImports");
const { useLocalImports } = await import("../src/stores/local-imports-store");
const { getLocation } = await import("../src/lib/router");
const { t } = await import("../src/i18n");
const rows = [
  ["claude", "agent", "Reviewer", "available"],
  ["codex", "agent", "reviewer", "available"],
  ["codex", "agent", "Designer", "available"],
  ["claude", "mcp", "orders", "available"],
  ["codex", "skill", "sync", "conflict"],
  ["codex", "skill", "messages", "unsupported"],
  ["codex", "skill", "audit", "existing"],
];
let scans = 0;
const imports = [];
window.codeBrainApp = {
  localImports: {
    scan: async () => {
      scans++;
      return {
        ok: true,
        items: rows.map(([source, kind, name, status], i) => ({
          id: scans + "-" + i,
          source,
          kind,
          name,
          status,
          detail: "private detail",
        })),
      };
    },
    apply: async (ids) => {
      imports.push(ids);
      for (const id of ids) rows[Number(id.split("-")[1])][3] = "existing";
      return { ok: true, imported: ids, skipped: [] };
    },
  },
};
render(React.createElement(LocalImportNotice));
fireEvent.click(await screen.findByRole("button", { name: t("imports.dismiss") }));
cleanup();
useLocalImports.setState(useLocalImports.getInitialState());
await useLocalImports.getState().scan(true);
assert.equal(useLocalImports.getState().notice, 0);
rows.push(["codex", "skill", "search", "available"]);
useLocalImports.setState(useLocalImports.getInitialState());
render(React.createElement(LocalImportNotice));
await screen.findByText(t("imports.notice", { count: 1 }));
fireEvent.click(screen.getByRole("button", { name: t("imports.review") }));
assert.equal(getLocation().query.s, "localImports");
render(React.createElement(LocalImportSettings));
assert(!document.body.textContent.includes("private detail"));
assert(screen.getAllByRole("checkbox").every((item) => !item.checked));
const tab = (kind) => fireEvent.click(screen.getByRole("tab", { name: new RegExp("^" + t("imports.kind." + kind)) }));
assert.equal(screen.queryByRole("checkbox", { name: /sync/ }), null);
fireEvent.click(screen.getByRole("button", { name: t("imports.showOthers", { count: 3 }) }));
for (const name of [/sync/, /messages/, /audit/])
  assert(screen.getByRole("checkbox", { name }).disabled);
tab("agent");
assert.equal(screen.getAllByRole("checkbox", { name: /Reviewer/i }).length, 1);
fireEvent.click(screen.getByRole("checkbox", { name: t("imports.selectAll", { count: 2 }) }));
const origins = screen.getByRole("group", { name: t("imports.chooseSource", { name: "Reviewer" }) });
fireEvent.click(origins.querySelector('[aria-label="Codex"]'));
const submit = () => screen.getByRole("button", { name: t("imports.apply", { count: 3 }) });
tab("mcp");
fireEvent.click(screen.getByRole("checkbox", { name: /orders/ }));
assert(submit().disabled);
fireEvent.click(screen.getByRole("checkbox", { name: t("imports.confirmServers") }));
assert(!submit().disabled);
fireEvent.click(submit());
await waitFor(() => assert.equal(scans, 4));
assert.deepEqual(imports, [["3-1", "3-2", "3-3"]]);
await screen.findByText(t("imports.result", { imported: 3, skipped: 0 }));
cleanup();
dom.window.close();
mkdirSync("local", { recursive: true });
writeFileSync("local/local-import-ui.json", JSON.stringify({ scans, imports, passed: true }));
console.log("PASS local imports, dismissal, conflict handling and MCP approval");
