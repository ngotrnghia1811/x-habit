import { BrowserWindow, shell } from "electron"
import { APP_URL, isAppPage } from "./app-protocol"

// Adapted from x-pdf. The sandbox gets no Node access or general IPC bridge.
export function createWindow(preload: string, background: boolean, inactive: boolean, color: string, port: number): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 860,
    minWidth: 1060,
    minHeight: 640,
    title: "x-habit",
    show: false,
    backgroundColor: color,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: !background,
      additionalArguments: [`--x-habit-hub-port=${port}`],
    },
  })
  // WHY showInactive: open -g alone does not stop show() from taking focus.
  window.once("ready-to-show", () => (inactive ? window.showInactive() : window.show()))
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAppPage(url)) event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/.test(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  void window.loadURL(APP_URL)
  return window
}
