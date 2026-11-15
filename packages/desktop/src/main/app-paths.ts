import path from "node:path"
import { fileURLToPath } from "node:url"
import { app } from "electron"

// Adapted from x-pdf. Checks use a separate Chromium profile, never the real app data.
export function setUpUserData(): void {
  app.setPath("userData", process.env["X_HABIT_USER_DATA_DIR"] || path.join(app.getPath("appData"), "x-habit"))
}

export function appPaths() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  return {
    windowColorFile: path.join(app.getPath("userData"), "window-color.json"),
    // WHY two paths: a packaged app carries its own web build.
    appDir: app.isPackaged ? path.join(process.resourcesPath, "app") : path.resolve(app.getAppPath(), "..", "app", "dist"),
    preload: path.join(here, "..", "preload", "preload.cjs"),
    background: process.env["X_HABIT_BACKGROUND"] === "1",
    noFocusStart: process.argv.includes("--no-focus"),
  }
}
