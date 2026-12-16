/* Menu do aplicativo. O menu padrão do Electron traz atalhos que brigam com o
   Codebrain: fechar a janela (Ctrl/Cmd+W), recarregar (Ctrl/Cmd+R) e zoom. */
import { Menu, app, type MenuItemConstructorOptions } from "electron";
import { is } from "./platform";

/** No Mac o menu é obrigatório: é ele que dá Cmd+C, Cmd+V, Cmd+Q e Cmd+H. */
export function macMenuTemplate(name: string, dev: boolean): MenuItemConstructorOptions[] {
  return [
    { label: name, role: "appMenu" },
    { role: "editMenu" },
    {
      role: "window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "close", accelerator: "Shift+Cmd+W" },
        { role: "front" },
        ...(dev ? [{ type: "separator" as const }, { role: "toggleDevTools" as const }] : []),
      ],
    },
  ];
}

export function installAppMenu(platform: NodeJS.Platform = process.platform): void {
  // No Windows e no Linux copiar e colar já funcionam sem menu.
  Menu.setApplicationMenu(platform === "darwin" ? Menu.buildFromTemplate(macMenuTemplate(app.name, is.dev)) : null);
}
