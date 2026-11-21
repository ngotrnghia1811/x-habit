import { contextBridge, ipcRenderer } from "electron"

// WHY only an address: the page needs no filesystem or general IPC access.
const port = process.argv.find((value) => value.startsWith("--x-habit-hub-port="))?.split("=")[1] ?? "17037"
contextBridge.exposeInMainWorld("xHabitDesktop", {
  hubHost: `127.0.0.1:${port}`,
  // The alerts of the Mac app (Q-A 5.3): the page sends a title, a body and a tag. The main process shows it.
  notify: (item: { title: string; body: string; tag: string }): void => ipcRenderer.send("x-habit:notify", item),
  canNotify: (): Promise<boolean> => ipcRenderer.invoke("x-habit:can-notify") as Promise<boolean>,
})

// Use the existing page shortcuts, including its text-field guard.
ipcRenderer.on("x-habit:command", (_event, command: unknown) => {
  if (command !== "undo" && command !== "redo") return
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: command === "redo", bubbles: true }))
})

window.addEventListener("DOMContentLoaded", () => {
  const root = document.documentElement
  const sendColor = (): void => {
    ipcRenderer.send("x-habit:window-color", getComputedStyle(root).getPropertyValue("--bg").trim())
  }
  new MutationObserver(sendColor).observe(root, { attributes: true, attributeFilter: ["data-theme"] })
  sendColor()
})
