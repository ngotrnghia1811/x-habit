import { Menu, type MenuItemConstructorOptions } from "electron"

// Adapted from x-pdf. Native text undo must not take the page shortcuts.
export function setAppMenu(command: (value: "undo" | "redo") => void): void {
  const template: MenuItemConstructorOptions[] = [
    { label: "x-habit", submenu: [
      { role: "about" }, { type: "separator" },
      { role: "hide" }, { role: "hideOthers" }, { role: "unhide" },
      { type: "separator" }, { role: "quit" },
    ] },
    { label: "Edit", submenu: [
      { label: "Undo", accelerator: "CmdOrCtrl+Z", registerAccelerator: false, click: () => command("undo") },
      { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", registerAccelerator: false, click: () => command("redo") },
      { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
    ] },
    { label: "View", submenu: [{ role: "togglefullscreen" }] },
    { role: "windowMenu" },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
