import { app, BrowserWindow, ipcMain } from "electron"
import { setAppMenu } from "./app-menu"
import { appPaths, setUpUserData } from "./app-paths"
import { isAppPage, registerAppScheme, serveAppFiles } from "./app-protocol"
import { enterBackgroundMode } from "./background-mode"
import { createWindow } from "./create-window"
import { hubHost, hubPort } from "./hub-address"
import { registerNotify } from "./notify"
import { isWindowColor, loadWindowColor, saveWindowColor } from "./window-color"

setUpUserData()
registerAppScheme()
// WHY one instance: two apps must not write the same Chromium profile.
if (!app.requestSingleInstanceLock()) app.exit(0)

const paths = appPaths()
const port = hubPort()
if (paths.background) enterBackgroundMode()
let mainWindow: BrowserWindow | null = null
let firstWindow = true

function openWindow(): void {
  const inactive = paths.background || (firstWindow && paths.noFocusStart)
  firstWindow = false
  mainWindow = createWindow(paths.preload, paths.background, inactive, loadWindowColor(paths.windowColorFile), port)
  mainWindow.on("closed", () => { mainWindow = null })
}

app.on("second-instance", () => {
  if (!mainWindow) return openWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!paths.background) mainWindow.focus()
})
app.on("activate", () => {
  if (app.isReady() && !mainWindow) openWindow()
})
// WHY quit: the app has no login item and no tray (Q-A 6.4, Q-A 5.3). A quit Mac app shows no alerts. The hub pushes only to the phone.
app.on("window-all-closed", () => app.quit())

void app.whenReady().then(() => {
  serveAppFiles(paths.appDir, hubHost(port))
  ipcMain.on("x-habit:window-color", (event, color: unknown) => {
    if (event.sender !== mainWindow?.webContents || !isAppPage(event.senderFrame?.url ?? "") || !isWindowColor(color)) return
    mainWindow.setBackgroundColor(color)
    saveWindowColor(paths.windowColorFile, color)
  })
  registerNotify(() => mainWindow, process.env["X_HABIT_TEST_NOTIFY"] === "1")
  setAppMenu((command) => mainWindow?.webContents.send("x-habit:command", command))
  openWindow()
})
