#!/usr/bin/env node
// Adapted from x-pdf scripts/check-desktop.mjs (Q-A 6.4).
// The working tree runs with a temp profile and hub, never the live app data.
import { execFile, execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { _electron, chromium } from "playwright"
import { startHubServer } from "../packages/hub/src/hub-server.ts"
import { deviceName } from "../packages/app/src/data/prefs.ts"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const DESKTOP = path.join(ROOT, "packages", "desktop")
const LOG_DIR = path.join(ROOT, "check-logs")
const HTTP_PORT = 17097
const HTTPS_PORT = 17098
const BASE = `http://127.0.0.1:${HTTP_PORT}`
const tmp = mkdtempSync(path.join(process.env.X_HABIT_TMP_DIR || os.tmpdir(), "x-habit-desktop-"))
const failures = []
const skips = []
const errors = []
const pages = []
const appPids = new Set()
const focusSamples = []
let hub
let desktop
let browser
let watching = false
let focusWatch
let hubStopped = false

function report(status, name, detail = "") {
  console.log(`${status.padEnd(5)} ${name}${detail ? ` - ${detail}` : ""}`)
  if (status === "FAIL") failures.push(name)
  if (status === "SKIP") skips.push(name)
}
const expect = (value, name, detail = "") => report(value ? "PASS" : "FAIL", name, detail)
const firstLine = (error) => error instanceof Error ? error.message.split("\n")[0] : String(error)

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)))
  })
}

// WHY lsappinfo: it reads focus without a permission prompt or a focus change.
const exec = promisify(execFile)
async function watchFocus() {
  watching = true
  const tick = async () => {
    try {
      const asn = (await exec("lsappinfo", ["front"])).stdout.trim()
      const info = (await exec("lsappinfo", ["info", "-only", "pid", asn])).stdout
      const pid = Number(/"pid"=(\d+)/.exec(info)?.[1] ?? 0)
      if (pid) focusSamples.push(pid)
    } catch { /* A missing sample cannot prove the no-focus check. */ }
    if (watching) focusWatch = setTimeout(tick, 150)
  }
  await tick()
}

function attachErrors(page, label) {
  if (pages.includes(page)) return
  pages.push(page)
  page.on("pageerror", (error) => errors.push(`${label} page error: ${error.message}`))
  page.on("console", (message) => {
    if (message.type() !== "error") return
    // WHY: a stopped hub reports a failed socket. This is expected network output.
    if (hubStopped && /^WebSocket connection to 'ws:\/\/127\.0\.0\.1:17097\/sync\/x-habit' failed/.test(message.text())) return
    errors.push(`${label} console error: ${message.text()}`)
  })
}

async function startDesktop() {
  const require = createRequire(path.join(DESKTOP, "package.json"))
  desktop = await _electron.launch({
    executablePath: require("electron"),
    args: [DESKTOP],
    cwd: ROOT,
    env: { ...process.env, X_HABIT_USER_DATA_DIR: path.join(tmp, "app-data"), X_HABIT_HTTP_PORT: String(HTTP_PORT), X_HABIT_BACKGROUND: "1" },
    timeout: 60_000,
  })
  appPids.add(desktop.process().pid)
  desktop.context().on("page", (page) => attachErrors(page, "desktop"))
  await desktop.context().tracing.start({ screenshots: true, snapshots: true })
  const page = await desktop.firstWindow()
  attachErrors(page, "desktop")
  page.setDefaultTimeout(10_000)
  await page.getByTestId("tab-main").waitFor()
  return page
}

async function closeDesktop(trace) {
  if (!desktop) return
  await desktop.context().tracing.stop({ path: path.join(LOG_DIR, `desktop-${trace}.zip`) })
  const app = desktop
  desktop = null
  await app.close()
}

const tab = async (page, name) => {
  if (await page.getByTestId("settings-window").isVisible()) await page.locator('[data-act="settings-close"]').click()
  await page.getByTestId(`tab-${name}`).click()
}
async function settings(page, section = "display") {
  if (!await page.getByTestId("settings-window").isVisible()) await page.locator('[data-act="settings"]:visible').click()
  await page.locator(`[data-act="settings-section"][data-v="${section}"]`).click()
}
const shot = (page, step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-${step}.png`) })
const p19Shot = (page, step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p19-${step}.png`) })
async function waitTotal(page, total) {
  await tab(page, "main")
  await page.waitForFunction((value) => document.querySelector('[data-testid="total"]')?.textContent?.trim() === value, total)
  return page.getByTestId("total").textContent()
}
async function sync(page, state) {
  await settings(page, "sync")
  await page.locator(`[data-testid="sync-state"][data-state="${state}"]`).waitFor()
}

try {
  mkdirSync(LOG_DIR, { recursive: true })
  for (const port of [HTTP_PORT, HTTPS_PORT]) if (!await portIsFree(port)) throw new Error(`Port ${port} is in use.`)
  execFileSync("pnpm", ["-s", "run", "build"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] })
  report("PASS", "build", "App and desktop build from the working tree.")
  // WHY tls null: this local check needs no certificate and never opens .tls.
  hub = await startHubServer({ httpPort: HTTP_PORT, httpsPort: HTTPS_PORT, dataDir: path.join(tmp, "hub"), staticDir: path.join(ROOT, "packages", "app", "dist"), tls: null })
  report("PASS", "test hub", `HTTP ${HTTP_PORT}, HTTPS ${HTTPS_PORT} reserved and off, temp data`)
  await watchFocus()
  let page = await startDesktop()
  expect(page.url() === "x-habit://app/" && await page.getByTestId("total").isVisible(), "opens Main at x-habit://app", page.url())
  const security = await desktop.evaluate(({ BrowserWindow, app }) => {
    const window = BrowserWindow.getAllWindows()[0]
    const prefs = window.webContents.getLastWebPreferences()
    return { isolated: prefs.contextIsolation, sandbox: prefs.sandbox, node: prefs.nodeIntegration, data: app.getPath("userData"), focused: window.isFocused() }
  })
  expect(security.isolated && security.sandbox && !security.node && security.data === path.join(tmp, "app-data") && !security.focused, "sandbox and isolated profile", JSON.stringify(security))
  const minimum = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize())
  expect(minimum[0] === 1060 && minimum[1] === 640, "window minimum fits the desktop sidebar layout", JSON.stringify(minimum))
  expect(await page.locator(".tabs").evaluate((el) => getComputedStyle(el).flexDirection === "column" && el.getBoundingClientRect().width === 200), "Electron uses the 200px desktop sidebar")
  const device = deviceName(await page.evaluate(() => navigator.userAgent))
  expect(device === "Mac", "desktop device name is Mac", device)
  await shot(page, "main-empty")

  await sync(page, "synced")
  const line = await page.getByTestId("sync-row").locator("small").textContent()
  expect(line.trim() === `Synced with 127.0.0.1:${HTTP_PORT}`, "Sync row shows Synced with the test hub", line.trim())
  await shot(page, "setting-synced")
  expect(await page.getByTestId("tab-setting").count() === 0 && await page.locator('.tabs [data-act="tab"]').count() === 5 && (await page.locator('.tabs [data-act="tab"]').evaluateAll((els) => els.map((el) => el.dataset.v).join())) === "main,day,tasks,calendar,stats", "desktop has five tabs in order Main, Day, Tasks, Calendar, Stats and no Setting tab")
  await page.keyboard.press("Escape")
  expect(!await page.getByTestId("settings-window").isVisible(), "Esc closes Settings in Electron")
  await page.keyboard.press("Meta+,")
  expect(await page.getByTestId("settings-window").isVisible() && await page.getByRole("searchbox", { name: "Search settings" }).evaluate((el) => el === document.activeElement), "Cmd+, opens Settings with search focused in Electron")
  await page.getByRole("searchbox", { name: "Search settings" }).fill("font")
  expect(await page.locator('.settings-content [data-setting="text"]').count() === 1 && await page.locator(".settings-content [data-setting]").count() === 1, "desktop Settings search finds the Text size synonym")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await shot(page, "settings-display-light")
  const beforeSize = await page.getByTestId("size-preview").locator(".vb").evaluate((el) => el.getBoundingClientRect().height)
  await page.locator('[data-act="row-size"][data-v="large"]').click()
  expect(await page.getByTestId("size-preview").locator(".vb").evaluate((el) => el.getBoundingClientRect().height) > beforeSize, "desktop size preview updates with row size")
  await page.locator('[data-act="sizes-reset"]').click()
  expect(await page.getByTestId("ui-scale").textContent() === "100%" && await page.getByTestId("size-preview").locator(".vb").evaluate((el) => el.getBoundingClientRect().height) === beforeSize, "desktop Reset restores display sizes")
  await page.keyboard.press("Escape")
  for (const [index, view] of ["main", "day", "tasks", "calendar", "stats"].entries()) {
    await page.keyboard.press(`Meta+${index + 1}`)
    expect(await page.getByTestId(`tab-${view}`).getAttribute("aria-current") === "page", `Electron Cmd+${index + 1} switches to ${view}`)
  }
  await page.keyboard.press("Meta+2")
  await p19Shot(page, "sidebar-day")
  await tab(page, "tasks")
  await page.locator('.th [data-act="addtask"]').click()
  const field = page.locator('[data-f="name"]')
  await field.fill("Push-ups")
  await field.press("Meta+5")
  expect(await page.getByTestId("tab-tasks").getAttribute("aria-current") === "page" && await field.inputValue() === "Push-ups", "view shortcuts do not steal task editor keys")
  await field.press("Enter")
  const sheet = page.getByTestId("sheet")
  await sheet.locator('[data-act="quick"][data-v="20"]').click()
  await sheet.locator('[data-act="close"]').click()
  await shot(page, "desktop-tasks-light")
  await tab(page, "main")
  const row = page.locator('.row[data-name="Push-ups"]')
  expect(await page.locator(".main-table-head").isVisible() && await row.locator(".row-subtotal").isVisible() && await row.locator(".desktop-streak").isVisible(), "desktop task columns show value, subtotal and streak")
  const headerCenters = await page.locator(".header-line").evaluate((el) => [".rd", ".tot", ".header-progress", ".fl", ".header-actions"].map((s) => { const b = el.querySelector(s).getBoundingClientRect(); return b.y + b.height / 2 }))
  expect(Math.max(...headerCenters) - Math.min(...headerCenters) < 2 && await page.locator(".bar .tick").count() === 9, "Electron header holds one line and nine ten-percent markers")
  await row.hover()
  expect(await row.locator(".row-actions").evaluate((el) => getComputedStyle(el).opacity) === "1", "Electron hover reveals row actions")
  await row.getByRole("button", { name: "Actions for Push-ups" }).focus()
  await page.keyboard.press("Enter")
  expect(await page.getByRole("menuitem").count() === 5, "Electron keyboard row menu keeps all existing actions and adds Start focus")
  await page.keyboard.press("Escape")
  await row.locator(".nm b").click({ button: "right" })
  expect(await page.getByTestId("row-menu").isVisible(), "Electron right-click opens task actions")
  await shot(page, "desktop-context-light")
  await page.keyboard.press("Escape")
  const normalHeight = await row.evaluate((el) => el.getBoundingClientRect().height)
  await settings(page)
  await page.locator('[data-act="row-size"][data-v="compact"]').click()
  await tab(page, "main")
  const compactHeight = await row.evaluate((el) => el.getBoundingClientRect().height)
  await shot(page, "desktop-main-compact-light")
  await settings(page)
  await page.locator('[data-act="row-size"][data-v="large"]').click()
  await tab(page, "main")
  const largeHeight = await row.evaluate((el) => el.getBoundingClientRect().height)
  expect(compactHeight < normalHeight && normalHeight < largeHeight, "Electron Compact and Large apply to real task rows", JSON.stringify({ compactHeight, normalHeight, largeHeight }))
  await shot(page, "desktop-main-large-light")
  await settings(page)
  await page.locator('[data-act="sizes-reset"]').click()
  await tab(page, "main")
  await page.locator('.row[data-name="Push-ups"] .vb').click()
  expect((await waitTotal(page, "20")).trim() === "20", "one +20 tap gives total 20")
  await page.locator(".hd .tot").click()
  await page.keyboard.press("Meta+z")
  expect((await waitTotal(page, "0")).trim() === "0", "Cmd+Z undoes the tap")
  await page.keyboard.press("Shift+Meta+z")
  expect((await waitTotal(page, "20")).trim() === "20", "Shift+Cmd+Z redoes the tap")
  await shot(page, "main-redo")
  await shot(page, "desktop-main-light")

  // Click the native menu without opening it on the user's screen.
  await desktop.evaluate(({ Menu }) => {
    const edit = Menu.getApplicationMenu().items.find((item) => item.label === "Edit")
    const undo = edit.submenu.items.find((item) => item.label === "Undo")
    undo.click()
  })
  expect((await waitTotal(page, "0")).trim() === "0", "native Undo menu reaches app history")
  await desktop.evaluate(({ Menu }) => {
    const edit = Menu.getApplicationMenu().items.find((item) => item.label === "Edit")
    edit.submenu.items.find((item) => item.label === "Redo").click()
  })
  await waitTotal(page, "20")

  await tab(page, "stats")
  expect((await page.getByTestId("stats-today").textContent()).trim() === "+20", "Stats shows the desktop tap")
  expect(await page.locator('.log-row[data-kind="tap"]').count() === 1 && await page.locator('.log-row[data-kind="undo"]').count() === 2 && await page.locator('.log-row[data-kind="redo"]').count() === 2, "desktop log retains tap, keyboard actions and native menu actions")
  await shot(page, "stats-light")
  await shot(page, "desktop-stats-light")
  await tab(page, "calendar")
  expect((await page.getByTestId("calendar-net").textContent()).trim() === "+20" && await page.getByTestId("calendar-tap").count() === 1, "Calendar Month shows the effective desktop tap")
  await shot(page, "calendar-month-light")
  await shot(page, "desktop-calendar-light")
  await page.locator('[data-act="calendar-view"][data-v="week"]').click()
  expect(await page.locator(".cal-day").count() === 7 && await page.locator(".cal-day small").first().textContent() === "Mon", "Calendar Week starts Monday in Electron")
  await shot(page, "calendar-week-light")
  expect(await page.locator('[data-act="calendar-view"]').evaluateAll((els) => els.map((el) => el.dataset.v).join()) === "month,week" && await page.locator('[data-act="calendar-view"][data-v="day"]').count() === 0, "P19: Electron Calendar has Month and Week and no Day switch")
  await page.locator('[data-act="calendar-view"][data-v="month"]').click()
  await page.locator(".cal-day[aria-current='date']").click()
  await p19Shot(page, "calendar-open-day")
  await page.getByTestId("calendar-open").click()
  expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && (await page.getByTestId("day-label").textContent()).trim().length > 0 && await page.locator(".calendar-grid").count() === 0, "P19: Open day in Electron opens the Day tab on the selected date")
  expect(await page.locator(".day-hour").count() >= 24 && await page.getByTestId("day-event").count() === 1 && await page.getByTestId("day-now").isVisible(), "Day tab has hourly spacing and a Now entry in Electron")
  await shot(page, "calendar-day-light")
  await page.getByTestId("day-now").click()
  await page.locator("#day-query").fill("Push")
  await page.getByRole("option").click()
  expect((await page.getByTestId("day-selection").textContent()).includes("+20 Push-ups"), "Electron autocomplete previews the existing task value")
  await shot(page, "calendar-day-autocomplete-light")
  await page.getByTestId("day-submit").click()
  expect((await waitTotal(page, "40")).trim() === "40", "Day submission uses the normal desktop tap action")
  await page.locator(".hd .tot").click()
  await page.keyboard.press("Meta+z")
  expect((await waitTotal(page, "20")).trim() === "20", "Cmd+Z undoes a Day tap")
  await page.keyboard.press("Shift+Meta+z")
  expect((await waitTotal(page, "40")).trim() === "40", "Shift+Cmd+Z redoes a Day tap")
  await page.keyboard.press("Meta+z")
  await waitTotal(page, "20")

  // The preload follows the existing page theme, without changing the web UI.
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark")
  const color = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor())
  expect(color.toLowerCase() === "#09090b", "window background follows the page theme", color)
  await shot(page, "setting-dark")
  await shot(page, "settings-display-dark")
  for (const view of ["main", "day", "tasks", "calendar", "stats"]) {
    await tab(page, view)
    await shot(page, `desktop-${view}-dark`)
  }
  await tab(page, "day")
  await shot(page, "calendar-day-dark")
  await p19Shot(page, "day-tab-dark")
  await page.getByTestId("day-now").click()
  await page.locator("#day-query").fill("Push")
  await shot(page, "calendar-day-autocomplete-dark")
  await page.locator('[data-act="day-cancel"]').click()
  await tab(page, "calendar")
  await page.locator('[data-act="calendar-view"][data-v="week"]').click()
  await shot(page, "calendar-week-dark")
  await page.locator('[data-act="calendar-view"][data-v="month"]').click()
  await shot(page, "calendar-month-dark")
  await tab(page, "stats")
  await shot(page, "stats-dark")

  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const second = await context.newPage()
  attachErrors(second, "chromium")
  await second.goto(`${BASE}/index.html`)
  expect((await waitTotal(second, "20")).trim() === "20", "second Chromium client sees total 20")
  await shot(second, "chromium-synced")
  await tab(second, "stats")
  expect(await second.locator('.log-row[data-kind="tap"]').count() === 2, "second client retains the original Day tap row after Undo")
  await tab(page, "tasks")
  await page.locator('.th [data-act="addtask"]').click()
  await page.locator('[data-f="name"]').fill("Planned reading")
  await page.locator('[data-f="name"]').press("Enter")
  await page.getByTestId("sheet").locator('[data-act="quick"][data-v="20"]').click()
  await page.getByTestId("sheet").locator('[data-act="close"]').click()
  await tab(page, "main")
  await page.locator('[data-act="pending-toggle"]').click()
  expect(await page.locator(".pending-panel.is-open").isVisible(), "Electron opens the right pending panel on Main")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "main")
  await shot(page, "pending-main-light")
  await page.locator('.pending-panel .pending-row').filter({ hasText: "Planned reading" }).locator('[data-act="plan-menu"]').click()
  await page.locator('.pending-panel [data-act="plan-target"][data-v="evening"]').click()
  const plan = page.getByTestId("day-plan")
  expect(await plan.isVisible() && (await plan.textContent()).includes("Evening") && await page.getByTestId("calendar-net").textContent() === "+20", "Electron plans one dashed evening slot with no points")
  await shot(page, "pending-day-light")
  await tab(second, "day")
  await second.getByTestId("day-plan").waitFor()
  expect((await second.getByTestId("day-plan").textContent()).includes("Planned reading"), "Electron plan syncs to the second browser")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "day")
  await shot(page, "pending-day-dark")
  await plan.getByRole("button", { name: "Done", exact: true }).click()
  expect((await waitTotal(page, "40")).trim() === "40", "Electron planned Done adds one normal +20 tap")
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, "20")).trim() === "20" && (await page.locator(".pending-panel").textContent()).includes("Planned reading"), "Undo Done restores the plan and the existing total 20")
  // ---- P9: the Pomodoro strip and the Focus column in Electron (Q-A 15.1, Q-A 15.2) ----
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "main")
  const focusRow = page.locator('.row[data-name="Planned reading"]')
  await focusRow.getByTestId("timer-button").click()
  const strip = page.getByTestId("focus-strip")
  await strip.waitFor()
  expect(await strip.getAttribute("data-status") === "running" && (await strip.textContent()).includes("Planned reading") && await page.getByTestId("focus-skip").isVisible(), "Electron shows the focus strip with Pause, Skip and Stop")
  const fit = await page.locator(".main-table-scroll").evaluate((el) => ({ width: innerWidth, pending: !!document.querySelector(".pending-panel.is-open"), fits: el.scrollWidth <= el.clientWidth + 1 }))
  expect((await page.locator(".main-table-head").textContent()).endsWith("Focus") && await focusRow.getByTestId("focus-min").isVisible() && fit.pending && fit.fits, "Electron Main shows the Focus column beside the open pending panel", JSON.stringify(fit))
  await tab(second, "main")
  await second.getByTestId("focus-strip").waitFor()
  expect(await second.getByTestId("focus-strip").getAttribute("data-status") === "running", "Electron timer syncs to the second browser")
  await shot(page, "pomodoro-strip-light")
  await page.getByTestId("focus-pause").click()
  await second.waitForFunction(() => document.querySelector('[data-testid="focus-strip"]')?.dataset.status === "paused")
  report("PASS", "Pause in Electron pauses the second browser")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "main")
  await shot(page, "pomodoro-strip-dark")
  await page.getByTestId("focus-stop").click()
  expect(await second.getByTestId("focus-strip").waitFor({ state: "detached" }).then(() => true, () => false) && (await waitTotal(page, "20")).trim() === "20", "Electron Stop ends the timer on both clients and adds no points")
  await browser.close()
  browser = null
  await closeDesktop("online-trace")

  hubStopped = true
  await hub.close()
  hub = null
  page = await startDesktop()
  expect((await waitTotal(page, "20")).trim() === "20", "opens offline with its saved total 20")
  await sync(page, "offline")
  report("PASS", "Sync row shows Offline with the hub stopped")
  await shot(page, "setting-offline")
  expect(errors.length === 0, "no page error and no unexpected console error", errors.join(" | "))
  await closeDesktop("offline-trace")
  expect(focusSamples.length > 0 && !focusSamples.some((pid) => appPids.has(pid)), "check never takes focus", `${focusSamples.length} samples, ${focusSamples.filter((pid) => appPids.has(pid)).length} test app hits`)
} catch (error) {
  report("FAIL", "the check could not finish", firstLine(error))
  for (const page of pages) if (!page.isClosed()) await shot(page, "failure").catch(() => {})
} finally {
  watching = false
  if (focusWatch) clearTimeout(focusWatch)
  if (browser) await browser.close().catch(() => {})
  if (desktop) await closeDesktop("failure-trace").catch(() => desktop?.process().kill("SIGKILL"))
  if (hub) await hub.close().catch(() => {})
  rmSync(tmp, { recursive: true, force: true })
}

if (failures.length + skips.length > 0) {
  console.log(`FAIL: ${failures.length + skips.length} step(s) failed: ${[...failures, ...skips].join("; ")}`)
  process.exitCode = 1
} else console.log("PASS")
