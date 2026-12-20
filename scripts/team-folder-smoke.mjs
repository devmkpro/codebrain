import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React from "react";
import { TeamLayoutService } from "../electron/main/services/teams/team-layout";
const dom = new JSDOM("<!DOCTYPE html>", { url: "https://localhost" });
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
])
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
const { fireEvent, render, screen, cleanup, waitFor } = await import("@testing-library/react");
const { useTeamsStore } = await import("../src/stores/teams-store");
const { TeamContextMenu, ProjectSectionMenu } =
  await import("../src/components/shell/TeamContextMenu");
const { folderDestinations } = await import("../src/components/shell/folder-destinations");
const canMoveTeam = (layout, id, parentId) =>
  layout.sections.find((s) => s.id === id)?.parentId !== parentId &&
  folderDestinations(layout, id).some((option) => option.id === parentId);
const { t } = await import("../src/i18n");
mkdirSync("local", { recursive: true });
const dir = mkdtempSync("local/folder-check-");
const agents = () => [{ id: "a" }, { id: "b" }];
const service = new TeamLayoutService(dir, agents);
const reread = () => new TeamLayoutService(dir, agents).get();
const parent = service.mutate({ type: "create", name: "Projects", parentId: null }).sections[0];
const sibling = service.mutate({ type: "create", name: "Project", parentId: parent.id })
  .sections[1];
window.codeBrainApp = {
  teams: {
    get: async () => service.get(),
    onChanged: () => () => {},
    mutate: async (action) => ({ ok: true, layout: service.mutate(action) }),
  },
};
const load = () => useTeamsStore.getState().load();
await load();
let closed = false;
const ctx = {
  x: 1,
  y: 1,
  onClose: () => {
    closed = true;
  },
};
const submit = async (button, destination) => {
  closed = false;
  fireEvent.change(screen.getByRole("combobox"), { target: { value: destination ?? "" } });
  fireEvent.click(screen.getByRole("button", { name: t(button) }));
  await waitFor(() => assert.ok(closed));
  cleanup();
};
render(React.createElement(ProjectSectionMenu, { ...ctx, name: "Delivery", agentIds: ["a"] }));
fireEvent.click(screen.getByRole("menuitem", { name: t("sidebar.team.createFromProject") }));
await submit("sidebar.team.create", parent.id);
const moving = reread().sections.find((s) => s.name === "Delivery");
assert.equal(moving.parentId, parent.id);
const state = service.mutate({
  type: "create-with-agents",
  parentId: moving.id,
  name: "Mobile",
  agentIds: ["b"],
});
const child = state.sections.at(-1);
await load();
const move = async (destination) => {
  const layout = reread();
  assert(!canMoveTeam(layout, moving.id, moving.id));
  assert(!canMoveTeam(layout, moving.id, child.id));
  assert(!canMoveTeam(layout, moving.id, sibling.id));
  assert(canMoveTeam(layout, moving.id, destination));
  render(
    React.createElement(TeamContextMenu, {
      ...ctx,
      section: layout.sections.find((s) => s.id === moving.id),
    })
  );
  fireEvent.click(screen.getByRole("menuitem", { name: t("sidebar.team.moveTo") }));
  await submit("sidebar.team.move", destination);
  const after = reread();
  assert.equal(after.sections.find((s) => s.id === moving.id).parentId, destination);
  assert.equal(after.sections.find((s) => s.id === child.id).parentId, moving.id);
  assert.deepEqual(after.agentAssignments, { a: moving.id, b: child.id });
};
await move(null);
await move(parent.id);
assert.throws(() =>
  service.mutate({ type: "move", id: moving.id, parentId: child.id, beforeId: null })
);
assert.throws(() =>
  service.mutate({ type: "move", id: moving.id, parentId: sibling.id, beforeId: null })
);
assert.deepEqual(reread().agentAssignments, state.agentAssignments);
writeFileSync(dir + "/report.json", JSON.stringify({ passed: true, state: reread() }));
console.log("PASS", dir);
dom.window.close();
