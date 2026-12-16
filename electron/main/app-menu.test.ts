// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const menu = vi.hoisted(() => ({ setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn((items: unknown) => ({ items })) }));
vi.mock("electron", () => ({ app: { name: "Codebrain" }, Menu: menu }));
vi.mock("./platform", () => ({ is: { dev: false } }));
import { installAppMenu, macMenuTemplate } from "./app-menu";

beforeEach(() => vi.clearAllMocks());

it.each(["win32", "linux"] as const)("%s fica sem menu, então Ctrl+W e Ctrl+R chegam à interface", (platform) => {
  installAppMenu(platform);
  expect(menu.setApplicationMenu).toHaveBeenCalledWith(null);
});

it("no Mac mantém edição e sair, sem roubar Cmd+W, Cmd+R nem o zoom", () => {
  installAppMenu("darwin");
  expect(menu.setApplicationMenu).not.toHaveBeenCalledWith(null);
  const template = macMenuTemplate("Codebrain", false);
  expect(template.map((item) => item.role)).toEqual(["appMenu", "editMenu", "window"]);
  const text = JSON.stringify(template);
  expect(text).toContain('"role":"close","accelerator":"Shift+Cmd+W"');
  expect(text).not.toMatch(/reload|zoomIn|zoomOut|resetZoom/);
});
