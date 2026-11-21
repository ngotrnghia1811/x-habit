import { ipcMain, Notification, type BrowserWindow } from "electron"
import { isAppPage } from "./app-protocol"
import { cleanAlert, type AlertPayload } from "./alert-payload"

// The alerts of the Mac app (Q-A 5.3). The page decides when to alert. The main process only shows the alert.
// It never takes the focus. A click on the alert brings the window to the front.

// WHY a test list: check:desktop must not raise a real alert on the desk of the user. With X_HABIT_TEST_NOTIFY=1 the alert goes to this list.
declare global {
  // eslint-disable-next-line no-var
  var __xhabitNotes: AlertPayload[] | undefined
}

const shown = new Map<string, Notification>()

export function registerNotify(getWindow: () => BrowserWindow | null, testMode: boolean): void {
  ipcMain.handle("x-habit:can-notify", (event) => {
    if (!isAppPage(event.senderFrame?.url ?? "")) return false
    return testMode || Notification.isSupported()
  })
  ipcMain.on("x-habit:notify", (event, value: unknown) => {
    const window = getWindow()
    const alert = cleanAlert(value)
    if (!window || event.sender !== window.webContents || !isAppPage(event.senderFrame?.url ?? "") || !alert) return
    if (testMode) {
      ;(globalThis.__xhabitNotes ??= []).push(alert)
      return
    }
    if (!Notification.isSupported()) return
    const note = new Notification({ title: alert.title, body: alert.body })
    // WHY the tag: the same alert replaces itself and never shows twice.
    shown.get(alert.tag)?.close()
    shown.set(alert.tag, note)
    note.on("click", () => {
      const open = getWindow()
      if (!open) return
      if (open.isMinimized()) open.restore()
      open.show()
      open.focus()
    })
    note.on("close", () => { if (shown.get(alert.tag) === note) shown.delete(alert.tag) })
    note.show()
  })
}
