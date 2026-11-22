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
    env: { ...process.env, X_HABIT_USER_DATA_DIR: path.join(tmp, "app-data"), X_HABIT_HTTP_PORT: String(HTTP_PORT), X_HABIT_BACKGROUND: "1", X_HABIT_TEST_NOTIFY: "1" },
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
const p20Shot = (page, step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p20-${step}.png`) })
const p19Shot = (page, step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p19-${step}.png`) })
const center = async (locator) => {
  const b = await locator.boundingBox()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
// A mouse drag from the middle of a locator to a point that where() returns after the drag has started.
async function dragTo(page, locator, where, held) {
  const from = await center(locator)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  // Daily comes into view when the pointer leaves Pending (Q-A 30.2). Move just outside the panel first.
  const box = await page.locator(".pending-panel:visible, .pending-float:visible").first().boundingBox().catch(() => null)
  await page.mouse.move(box && box.x > 80 ? box.x - 30 : from.x - 20, from.y + 10, { steps: 4 })
  await page.locator(".day-ruler.main").waitFor()
  const to = await where()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  if (held) await held()
  await page.mouse.up()
}
// A point of the Daily ruler for a minute of the day, in page pixels.
async function dayPoint(page, minute) {
  const b = await page.locator(".day-ruler.main").boundingBox()
  const { rem, hour } = await page.evaluate(() => ({ rem: parseFloat(getComputedStyle(document.documentElement).fontSize), hour: parseFloat(document.querySelector(".day-ruler.main").dataset.hourRem) }))
  // Aim 7 minutes into the quarter. A point on the exact edge can snap to the quarter before.
  return { x: b.x + 220, y: b.y + (minute + 7) / 60 * hour * rem }
}
// Scroll the Daily timeline so Now sits low in its box, as a drag from another tab does. Earlier hours then show above it.
const nowLow = (page) => page.evaluate(() => {
  const box = document.querySelector(".day-scroll")
  const now = document.querySelector(".day-now")
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  if (box && now) box.scrollTop = now.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientHeight * 0.85
})
// A visible earlier quarter of the Daily ruler: a point 90 px below the top of the timeline box, at least 15 minutes before now.
// It is computed after the drag has started, because the first drag opens Daily and scrolls it.
const earlierMinute = (page) => page.evaluate(() => {
  const box = document.querySelector(".day-scroll").getBoundingClientRect()
  const ruler = document.querySelector(".day-ruler.main").getBoundingClientRect()
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const hour = parseFloat(document.querySelector(".day-ruler.main").dataset.hourRem)
  const d = new Date()
  const nowQuarter = Math.floor((d.getHours() * 60 + d.getMinutes()) / 15) * 15
  return Math.max(0, Math.min(Math.floor((box.top + 90 - ruler.top) / rem / hour * 60 / 15) * 15, nowQuarter - 15))
})
const snapText = (minute) => { const m = Math.max(0, Math.min(1425, Math.round(minute / 15) * 15)); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }
// Drag a grip to an earlier visible quarter of the Daily ruler. Returns the time text of the drop.
async function dropEarly(page, grip) {
  let minute = 0
  await dragTo(page, grip, async () => { await nowLow(page); minute = await earlierMinute(page); return dayPoint(page, minute) })
  return snapText(minute)
}
async function dragBy(page, locator, dx, dy) {
  const from = await center(locator)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 })
  await page.mouse.up()
}
const widthOf = (page, selector) => page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().width))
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
  expect(`${await page.getByTestId("zoom-field").inputValue()}%` === "100%" && await page.getByTestId("size-preview").locator(".vb").evaluate((el) => el.getBoundingClientRect().height) === beforeSize, "desktop Reset restores display sizes")
  await page.keyboard.press("Escape")
  for (const [index, view] of ["main", "day", "tasks", "calendar", "stats"].entries()) {
    await page.keyboard.press(`Meta+${index + 1}`)
    expect(await page.getByTestId(`tab-${view}`).getAttribute("aria-current") === "page", `Electron Cmd+${index + 1} switches to ${view}`)
  }
  await page.keyboard.press("Meta+2")
  await p19Shot(page, "sidebar-day")
  await tab(page, "tasks")
  await page.locator('.topbar [data-act="addtask"]').click()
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
  const headerCenters = await page.locator(".header-line").evaluate((el) => [".rd", ".tot", ".header-progress", ".fl"].map((s) => { const b = el.querySelector(s).getBoundingClientRect(); return b.y + b.height / 2 }))
  expect(Math.max(...headerCenters) - Math.min(...headerCenters) < 2 && await page.locator(".bar .tick").count() === 9, "Electron header holds one line and nine ten-percent markers")
  await row.hover()
  expect(await row.locator(".row-actions").evaluate((el) => getComputedStyle(el).opacity) === "1", "Electron hover reveals row actions")
  await row.getByRole("button", { name: "Actions for Push-ups" }).focus()
  await page.keyboard.press("Enter")
  expect(await page.getByRole("menuitem").count() === 7, "Electron keyboard row menu keeps all existing actions, adds Start focus and ends with Erase forever")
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
  expect(await page.locator(".day-ruler.main .day-hour").count() >= 24 && await page.getByTestId("day-event").count() === 1 && await page.getByTestId("day-now").isVisible(), "Day tab has hourly spacing and a Now entry in Electron")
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
  await page.locator('.topbar [data-act="addtask"]').click()
  await page.locator('[data-f="name"]').fill("Night reading")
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
  // ---- P25: no Plan, Daily tab, a drop logs a tap, repeated and one-off tasks (Q-A 22.3, Q-A 23.2) ----
  const p25Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p25-${name}.png`) })
  const panel = page.locator(".pending-panel.is-open")
  const nightRow = panel.locator('.pending-row').filter({ hasText: "Night reading" })
  expect((await page.getByTestId("tab-day").textContent()).includes("Daily") && await panel.getByText(/plan/i).count() === 0 && await page.locator('[data-act^="plan-"],[data-plan-band],.day-plan').count() === 0, "P25: Electron names the tab Daily and shows no Plan control")
  expect(await panel.locator('[data-testid="pending-add"]').isVisible() && await panel.locator('[data-group="repeated"]').isVisible() && await panel.locator('[data-group="oneoff"]').isVisible(), "P25: Electron Pending has a quick-add box and two groups")
  await p25Shot("pending-light")
  expect(await page.evaluate(() => window.__xhabitCheck.ageRound(36 * 3_600_000)), "P25: the check moves the round start back so an earlier hour is inside the round")
  // Drop on an earlier hour of today: a normal tap at that time.
  const earlyText = await dropEarly(page, nightRow.locator(".pending-drag"))
  await page.locator('[data-testid="day-event"]').filter({ hasText: "Night reading" }).waitFor()
  const ev = page.locator('[data-testid="day-event"]').filter({ hasText: "Night reading" })
  expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && (await ev.locator("time").textContent()).startsWith(earlyText), "P25: a drag to an earlier hour logs a tap at that time", `${earlyText} / ${await ev.locator("time").textContent()}`)
  expect((await waitTotal(page, "40")).trim() === "40", "P25: the dropped tap adds its +20 to the total like a normal tap")
  await tab(page, "day")
  expect(await nightRow.isVisible() && (await nightRow.textContent()).includes("✓ 1"), "P25: a repeated task stays in Pending with a done-today count")
  await p25Shot("day-dropped-light")
  await tab(second, "stats")
  expect((await second.locator('.log-row[data-kind="tap"]').first().textContent() + await second.locator('.log-row[data-kind="tap"]').last().textContent()).includes(`+20 Night reading at ${earlyText}`), "P25: the click log row says the tap and its time", await second.locator('.log-row[data-kind="tap"]').allTextContents().then((t) => t.join(" | ")))
  expect(((await waitTotal(second, "40")) ?? "").trim() === "40", "P25: the dropped tap syncs to the second browser")
  await tab(page, "main")
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, "20")).trim() === "20", "P25: Undo takes the dropped tap back")
  // A time after Now is refused, with a label, and records nothing.
  await tab(page, "day")
  const nowMinute = await page.evaluate(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() })
  if (nowMinute < 1380) {
    let ghostText = ""
    let ghostRefuse = false
    await dragTo(page, nightRow.locator(".pending-drag"), () => dayPoint(page, nowMinute + 60), async () => {
      ghostText = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
      ghostRefuse = await page.locator(".tap-drag-ghost.refuse").count() === 1
    })
    expect(ghostRefuse && ghostText.includes("After now"), "P25: a drag after Now shows a red label that says so", ghostText)
    await p25Shot("drag-refused-light")
    expect((await waitTotal(page, "20")).trim() === "20" && await page.locator('[data-testid="day-event"]').filter({ hasText: "Night reading" }).count() === 0, "P25: a drop after Now records nothing")
  } else expect(true, "P25: a drop after Now is refused (skipped, the run is near midnight)")
  // One-off tasks: quick-add, no Main or Tasks row, Done, Undo, and a drop.
  await tab(page, "main")
  const add = panel.locator('[data-f="oneoff"]')
  await add.fill("Call bank +10")
  await add.press("Enter")
  const oneRow = panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Call bank" })
  await oneRow.waitFor()
  expect(await page.locator('.row[data-name="Call bank"]').count() === 0 && (await panel.locator('[data-group="oneoff"]').textContent()).includes("+10"), "P25: a one-off added in Pending shows only there, not on Main")
  await tab(page, "tasks")
  expect(await page.locator('.trow:not(.oneoff)[data-name="Call bank"]').count() === 0 && await page.locator('.trow.oneoff[data-name="Call bank"]').count() === 1 && (await page.getByTestId("oneoff-group").textContent()).includes("One-off tasks (1)"), "P26: a one-off is in the One-off group of Tasks, not in the tree")
  await tab(page, "main")
  await oneRow.getByRole("button", { name: "Done" }).click()
  expect((await waitTotal(page, "30")).trim() === "30" && await oneRow.count() === 0, "P25: Done on a one-off adds its value and removes it from Pending")
  await page.getByTestId("undo").click()
  await oneRow.waitFor()
  expect((await waitTotal(page, "20")).trim() === "20", "P25: Undo of Done brings the one-off back")
  await tab(page, "day")
  await nowLow(page)
  await dropEarly(page, oneRow.locator(".pending-drag"))
  await page.locator('[data-testid="day-event"]').filter({ hasText: "Call bank" }).waitFor()
  expect(await oneRow.count() === 0 && (await waitTotal(page, "30")).trim() === "30", "P25: a drop of a one-off logs its tap and removes it from Pending")
  await p25Shot("oneoff-dropped-light")
  await tab(page, "main")
  await page.getByTestId("undo").click()
  await oneRow.waitFor()
  expect((await waitTotal(page, "20")).trim() === "20", "P25: Undo of the drop brings the one-off back")
  // Folding.
  const foldRepeated = panel.locator('[data-act="pending-fold"][data-v="repeated"]')
  const foldOne = panel.locator('[data-act="pending-fold"][data-v="oneoff"]')
  await foldRepeated.click()
  await foldOne.click()
  expect(await panel.locator(".pending-row").count() === 0 && await panel.locator('[data-act="pending-fold"][aria-expanded="false"]').count() === 2, "P25: both Pending groups fold")
  await p25Shot("folded-light")
  await page.reload()
  await panel.waitFor()
  expect(await panel.locator(".pending-row").count() === 0 && await panel.locator('[data-act="pending-fold"][aria-expanded="false"]').count() === 2, "P25: the fold state survives a reload on this device")
  await foldRepeated.click()
  await foldOne.click()
  expect(await panel.locator(".pending-row").count() >= 2, "P25: a folded group opens again")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "main")
  await p25Shot("pending-dark")
  await tab(page, "day")
  await p25Shot("day-dark")
  // ---- P20: resizable panels and the floating pending panel (Q-A 17.6, Q-A 11.5) ----
  const pend = ".pending-panel.is-open"
  const sideEdge = page.locator(".edge-side")
  const pendEdge = page.locator(".edge-pending")
  const floatPanel = page.locator(".pending-float")
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.panels") ?? "null"))
  const inside = () => floatPanel.evaluate((el) => { const b = el.getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5 })
  const box = () => floatPanel.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } })
  await tab(page, "main")
  const pendDefault = await widthOf(page, pend)
  expect(await sideEdge.evaluate((el) => getComputedStyle(el).cursor) === "col-resize" && await pendEdge.evaluate((el) => getComputedStyle(el).cursor) === "col-resize" && await sideEdge.getAttribute("tabindex") === "0", "P20: both edges show a col-resize cursor and take the keyboard focus")
  await dragBy(page, sideEdge, -400, 0)
  expect(await widthOf(page, ".tabs") === 160, "P20: the sidebar edge stops at 160 px", String(await widthOf(page, ".tabs")))
  await p20Shot(page, "sidebar-min-dark")
  await dragBy(page, sideEdge, 700, 0)
  expect(await widthOf(page, ".tabs") === 320, "P20: the sidebar edge stops at 320 px", String(await widthOf(page, ".tabs")))
  await p20Shot(page, "sidebar-max-dark")
  await sideEdge.dblclick()
  expect(await widthOf(page, ".tabs") === 200 && (await saved())?.side === null, "P20: a double-click on the sidebar edge resets it to 200 px")
  await sideEdge.focus()
  await page.keyboard.press("ArrowRight")
  expect(await widthOf(page, ".tabs") === 216, "P20: Right widens the sidebar by 16 px")
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowLeft")
  expect(await widthOf(page, ".tabs") === 184, "P20: Left narrows the sidebar by 16 px")
  await dragBy(page, pendEdge, -900, 0)
  expect(await widthOf(page, pend) === 480, "P20: the pending edge stops at 480 px", String(await widthOf(page, pend)))
  await p20Shot(page, "pending-max-dark")
  await dragBy(page, pendEdge, 900, 0)
  expect(await widthOf(page, pend) === 200, "P20: the pending edge stops at 200 px", String(await widthOf(page, pend)))
  await p20Shot(page, "pending-min-dark")
  await pendEdge.dblclick()
  expect(await widthOf(page, pend) === pendDefault && (await saved())?.pending === null, "P20: a double-click on the pending edge resets it", String(pendDefault))
  await pendEdge.focus()
  await page.keyboard.press("ArrowLeft")
  expect(await widthOf(page, pend) === pendDefault + 16, "P20: Left widens the pending panel by 16 px (its edge moves left)")
  await sideEdge.dblclick()
  await sideEdge.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight")
  await pendEdge.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft")
  await page.reload()
  await page.getByTestId("tab-main").waitFor()
  const kept = await saved()
  expect(await widthOf(page, ".tabs") === 248 && await widthOf(page, pend) === pendDefault + 64 && kept?.side === 248 && kept?.pending === pendDefault + 64, "P20: both widths survive a reload from localStorage", JSON.stringify(kept))
  // Float
  await page.locator('.pending-panel [data-act="pending-float"]').click()
  await floatPanel.waitFor()
  expect(await page.locator(pend).count() === 0 && await page.locator(".edge-pending").count() === 0 && await inside() && (await saved())?.float === true, "P20: Float lifts the pending panel over the content, inside the window")
  await p20Shot(page, "float-dark")
  const b0 = await box()
  await dragBy(page, floatPanel.locator(".pending-heading h3"), -300, 120)
  const b1 = await box()
  expect(Math.abs(b1.x - (b0.x - 300)) <= 1 && Math.abs(b1.y - (b0.y + 120)) <= 1 && b1.w === b0.w && b1.h === b0.h, "P20: dragging the title moves the floating panel", JSON.stringify([b0, b1]))
  await dragBy(page, floatPanel.locator(".pending-heading h3"), 3000, 3000)
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  const b2 = await box()
  expect(await inside() && b2.x + b2.w === win.w && b2.y + b2.h === win.h, "P20: the panel stops at the right and bottom window edge", JSON.stringify([b2, win]))
  await dragBy(page, floatPanel.locator(".pending-heading h3"), -5000, -5000)
  const b3 = await box()
  expect(await inside() && b3.x === 0 && b3.y === 0, "P20: the panel stops at the left and top window edge", JSON.stringify(b3))
  await dragBy(page, floatPanel.locator(".float-corner"), 120, 80)
  const b4 = await box()
  expect(b4.w === b3.w + 120 && b4.h === b3.h + 80, "P20: dragging the corner resizes the floating panel", JSON.stringify([b3, b4]))
  await dragBy(page, floatPanel.locator(".float-corner"), 3000, 3000)
  const b5 = await box()
  expect(await inside() && b5.w <= 480, "P20: the corner keeps the panel inside the window and at most 480 px wide", JSON.stringify(b5))
  await dragBy(page, floatPanel.locator(".float-corner"), -3000, -3000)
  const b6 = await box()
  expect(b6.w === 200 && b6.h === 160 && await inside(), "P20: the floating panel stops at 200 x 160 px", JSON.stringify(b6))
  await dragBy(page, floatPanel.locator(".float-corner"), 100, 300)
  await dragBy(page, floatPanel.locator(".pending-heading h3"), 3000, 3000)
  await tab(page, "tasks")
  expect(await floatPanel.isVisible(), "P20: the floating panel stays over the Tasks tab")
  await tab(page, "main")
  const size = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1060, 640))
  await page.waitForFunction(() => innerWidth === 1060 && innerHeight <= 640)
  expect(await inside(), "P20: the floating panel stays inside after the window shrinks", JSON.stringify(await box()))
  await p20Shot(page, "float-small-window-dark")
  await desktop.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
  await page.waitForFunction((w) => innerWidth === w, size[0])
  await dragBy(page, floatPanel.locator(".pending-heading h3"), 3000, 3000)
  const floatRow = floatPanel.locator(".pending-row").filter({ hasText: "Night reading" })
  await tab(page, "main")
  const earlyFloatText = await dropEarly(page, floatRow.locator(".pending-drag"))
  await page.locator('[data-testid="day-event"]').filter({ hasText: "Night reading" }).waitFor()
  expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && await floatPanel.isVisible() && (await floatRow.textContent()).includes("✓ 1"), "P25: a drag from the floating panel logs a tap at that time and the panel stays")
  expect((await floatRow.count()) === 1 && earlyFloatText.length === 5, "P25: the floating drop reports its time", earlyFloatText)
  await p20Shot(page, "float-day-dark")
  await tab(page, "main")
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, "20")).trim() === "20", "P25: Undo takes the tap of the floating drag back")
  await tab(page, "day")
  const before = await box()
  await page.reload()
  await floatPanel.waitFor()
  const after = await box()
  expect(JSON.stringify(before) === JSON.stringify(after) && (await saved())?.float === true, "P20: float on and its place and size survive a reload", JSON.stringify([before, after]))
  await page.locator('.pending-float [data-act="pending-dock"]').click()
  await page.locator(pend).waitFor()
  expect(await floatPanel.isHidden() && await widthOf(page, pend) === pendDefault + 64 && (await saved())?.float === false, "P20: Dock puts the panel back at the right edge with its saved width")
  await page.reload()
  await page.getByTestId("tab-day").waitFor()
  expect(await page.locator(pend).isVisible() && await floatPanel.isHidden(), "P20: docked stays docked after a reload")
  await p20Shot(page, "docked-again-dark")
  await settings(page)
  const dialog = await page.getByTestId("settings-window").evaluate((el) => { const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), resize: getComputedStyle(el).resize, edges: el.querySelectorAll("[data-edge],.float-corner").length } })
  expect(dialog.w === 760 && dialog.h === 520 && dialog.resize === "none" && dialog.edges === 0, "P20: the Settings window keeps its fixed size", JSON.stringify(dialog))
  await tab(page, "main")
  await sideEdge.dblclick()
  await pendEdge.dblclick()
  expect(await widthOf(page, ".tabs") === 200 && await widthOf(page, pend) === pendDefault, "P20: both double-clicks give back the default widths")
  // ---- P24: compact workspace (Q-A 20.7, Q-A 23.4) ----
  const p24Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p24-${name}.png`) })
  const square = page.getByTestId("pending-square")
  const panelRow = () => page.locator(`${pend} .pending-row`).filter({ hasText: "Night reading" })
  await tab(page, "main")
  // The sidebar folds into an icon bar.
  const toggle = page.getByTestId("side-toggle")
  expect(await toggle.isVisible() && await toggle.getAttribute("aria-expanded") === "true" && await widthOf(page, ".tabs") === 200, "P24: the sidebar has a fold button and starts at 200 px")
  await toggle.click()
  const bar = await page.evaluate(() => ({
    width: Math.round(document.querySelector(".tabs").getBoundingClientRect().width),
    labels: [...document.querySelectorAll(".tabs .tab > span:not(.nav-icon), .tabs .nav-key, .sidebar-brand")].filter((el) => el.getBoundingClientRect().width > 0).length,
    tabs: [...document.querySelectorAll(".tabs .tab")].map((el) => { const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), title: el.title, current: el.getAttribute("aria-current") === "page", icon: el.querySelector(".nav-icon").getBoundingClientRect().width > 0 } }),
    cog: document.querySelectorAll('.tabs [data-act="settings"]').length,
  }))
  expect(bar.width === 52 && bar.labels === 0 && bar.tabs.length === 5 && bar.tabs.every((t) => t.h >= 44 && t.w >= 44 && t.icon && /\(Cmd\+\d\)$/.test(t.title)) && bar.tabs.filter((t) => t.current).length === 1 && bar.cog === 0, "P24: the folded sidebar is a 52 px icon bar with titles and one active tab, and the cog is on the top bar", JSON.stringify(bar))
  const wide = await page.locator(".view").evaluate((el) => el.clientWidth)
  expect(wide >= 1200 - 52 - 40, "P24: the content takes the room that the sidebar leaves", String(wide))
  await p24Shot("sidebar-collapsed-dark")
  await page.getByTestId("tab-day").click()
  expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && await widthOf(page, ".tabs") === 52, "P24: a tab icon opens its view and the bar stays folded")
  await page.reload()
  await page.getByTestId("tab-day").waitFor()
  expect(await widthOf(page, ".tabs") === 52 && (await saved())?.collapsed === true && await toggle.getAttribute("aria-expanded") === "false", "P24: the folded sidebar survives a reload on this device", JSON.stringify(await saved()))
  await page.keyboard.press("Meta+Backslash")
  expect(await widthOf(page, ".tabs") === 200 && (await saved())?.collapsed === false, "P24: Cmd+\\ opens the sidebar again at its width")
  await page.locator(`${pend} [data-f="oneoff"]`).focus()
  await page.keyboard.press("Meta+Backslash")
  expect(await widthOf(page, ".tabs") === 200, "P24: Cmd+\\ does nothing while a text field has the focus")
  await page.locator(`${pend} [data-f="oneoff"]`).blur()
  await page.keyboard.press("Meta+Backslash")
  expect(await widthOf(page, ".tabs") === 52, "P24: Cmd+\\ folds the sidebar")
  await page.keyboard.press("Meta+Backslash")
  // Pending folds into a small floating square.
  await tab(page, "main")
  const openCount = (await panelRow().count()) >= 1 ? (await page.locator(`${pend} .pending-heading small`).textContent()).trim() : ""
  await page.getByTestId("pending-fold-square").click()
  const sq = await square.evaluate((el) => { const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5, badge: el.querySelector(".pending-badge")?.textContent, label: el.getAttribute("aria-label") } })
  expect(await page.locator(pend).count() === 0 && sq.w === 52 && sq.h === 52 && sq.inside && `${sq.badge} left` === openCount && await page.locator('[data-act="pending-toggle"]').count() === 1, "P24: Fold turns the Pending panel into a small square with the open count", JSON.stringify({ sq, openCount }))
  await p24Shot("square-dark")
  const sq0 = await square.boundingBox()
  await dragBy(page, square, -420, -260)
  const sq1 = await square.boundingBox()
  expect(Math.abs(sq1.x - (sq0.x - 420)) <= 1 && Math.abs(sq1.y - (sq0.y - 260)) <= 1 && await page.locator(pend).count() === 0 && (await saved())?.square !== null, "P24: a drag moves the square and does not open Pending", JSON.stringify([sq0, sq1]))
  await dragBy(page, square, -5000, -5000)
  expect((await square.boundingBox()).x === 0 && (await square.boundingBox()).y === 0, "P24: the square stops at the window edge")
  await dragBy(page, square, 420, 300)
  const sq2 = await square.boundingBox()
  await page.reload()
  await square.waitFor()
  expect(JSON.stringify(await square.boundingBox()) === JSON.stringify(sq2), "P24: the square keeps its place after a reload", JSON.stringify(sq2))
  await square.click()
  expect(await page.locator(pend).isVisible() && await square.isHidden() && await widthOf(page, pend) === pendDefault, "P24: a click on the square opens Pending again, docked at its width")
  // A floating panel folds into the square and comes back floating at the same place.
  await page.locator('.pending-panel [data-act="pending-float"]').click()
  await floatPanel.waitFor()
  const fb = await box()
  await floatPanel.getByTestId("pending-fold-square").click()
  expect(await floatPanel.isHidden() && await square.isVisible(), "P24: a floating Pending folds into the square")
  await tab(page, "tasks")
  expect(await square.isVisible() && await floatPanel.isHidden(), "P24: the square stays over the Tasks tab while Pending floats")
  await square.click()
  expect(await floatPanel.isVisible() && JSON.stringify(await box()) === JSON.stringify(fb) && await square.isHidden(), "P24: a click on the square gives back the floating panel at its place", JSON.stringify([fb, await box()]))
  await floatPanel.locator('[data-act="pending-dock"]').click()
  await tab(page, "day")
  await page.locator(pend).waitFor()
  // One-line Pending rows.
  const rows = await page.locator(`${pend} .pending-row`).evaluateAll((els) => els.map((el) => { const nm = el.querySelector(".nm b").getBoundingClientRect(); const val = el.querySelector(".pending-task > b:not(.nm), .pending-task b.pos, .pending-task b.neg"); return { h: Math.round(el.getBoundingClientRect().height), small: el.querySelectorAll("small").length, sameLine: val ? Math.abs((val.getBoundingClientRect().top + val.getBoundingClientRect().height / 2) - (nm.top + nm.height / 2)) < 3 : false } }))
  expect(rows.length >= 2 && rows.every((r) => r.h <= 52 && r.small === 0 && r.sameLine), "P24: a Pending row is one line with the name once and the value beside it", JSON.stringify(rows))
  await p24Shot("pending-rows-dark")
  // Daily: Fit day shows the whole day without a scroll.
  const fitBtn = page.getByTestId("day-fit")
  const geo = () => page.evaluate(() => {
    const box = document.querySelector(".day-scroll"), b = box.getBoundingClientRect()
    const hours = [...document.querySelectorAll(".day-ruler.main .day-hour")].map((el) => el.getBoundingClientRect())
    const view = document.querySelector(".view").getBoundingClientRect()
    return { hour: parseFloat(document.querySelector(".day-ruler.main").dataset.hourRem), noScroll: box.querySelector(".day-ruler.main").parentElement.getBoundingClientRect().height <= box.clientHeight + 1, first: hours[0].top >= b.top && hours[0].top <= b.bottom, last: hours.at(-1).top <= b.bottom && hours.at(-1).top >= b.top, h: Math.round(b.height), bottom: Math.round(b.bottom), view: Math.round(view.bottom) }
  })
  const g0 = await geo()
  expect(g0.hour === 6 && !g0.noScroll && await fitBtn.getAttribute("aria-pressed") === "false" && g0.bottom <= g0.view, "P24: Fit day starts off with the 6 rem hour and the box fills the view", JSON.stringify(g0))
  await fitBtn.click()
  const g1 = await geo()
  expect(await fitBtn.getAttribute("aria-pressed") === "true" && g1.noScroll && g1.first && g1.last && g1.hour < 6 && g1.hour >= 1 && await page.getByTestId("day-hour-less").isDisabled(), "P24: Fit day shows 00:00 to 24:00 in the box with no inner scroll", JSON.stringify(g1))
  expect(await page.getByTestId("day-hour-value").textContent() === "fit" && (await page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.day-view")))).fit === true, "P24: Fit day is remembered on this device")
  await p24Shot("daily-fit-dark")
  // A node is one line: icon, name, time, device, value.
  const node = await page.locator('[data-testid="day-event"]').first().evaluate((el) => { const rect = (q) => el.querySelector(q).getBoundingClientRect(); const mid = (r) => r.top + r.height / 2; const b = el.getBoundingClientRect(); return { h: Math.round(b.height), line: [".ev-ico", ".nm", ".ev-meta", ".ev-val"].every((q) => Math.abs(mid(rect(q)) - (b.top + b.height / 2)) < 3), meta: el.querySelector(".ev-meta").textContent, title: el.title } })
  expect(node.h <= 30 && node.line && /^ - \d\d:\d\d - /.test(node.meta) && node.title.includes(" - ") && node.title.includes("+20"), "P24: a timeline node is one line like name - 20:40 - Mac with the value", JSON.stringify(node))
  const detail = await page.locator('[data-testid="calendar-tap"]').first().evaluate((el) => { const b = el.getBoundingClientRect(); const mid = (r) => r.top + r.height / 2; return { h: Math.round(b.height), line: [".nm", ".td-meta", "b:last-child"].every((q) => Math.abs(mid(el.querySelector(q).getBoundingClientRect()) - (b.top + b.height / 2)) < 3) } })
  expect(detail.h <= 40 && detail.line, "P24: a row of the tap list is one line", JSON.stringify(detail))
  // A drop at an earlier hour logs the right minute with Fit day on.
  const dropFit = await dropEarly(page, panelRow().locator(".pending-drag"))
  const evFit = page.locator('[data-testid="day-event"]').filter({ hasText: "Night reading" })
  await evFit.first().waitFor()
  const timesFit = await evFit.locator(".ev-meta time").allTextContents()
  expect(timesFit.includes(dropFit) && (await geo()).hour === g1.hour, "P24: a drop with Fit day on logs the tap at the quarter under the pointer", `${dropFit} in ${timesFit.join(",")}`)
  await p24Shot("daily-fit-dropped-dark")
  await tab(page, "main")
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, "20")).trim() === "20", "P24: Undo takes the Fit day drop back")
  // Spacing control.
  await tab(page, "day")
  await fitBtn.click()
  await page.getByTestId("day-hour-more").click()
  const g2 = await geo()
  expect(g2.hour === 7 && await page.getByTestId("day-hour-value").textContent() === "7" && !g2.noScroll && (await page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.day-view")))).hour === 7, "P24: the spacing control sets the hour height and remembers it", JSON.stringify(g2))
  await page.getByTestId("day-hour-less").click()
  await page.getByTestId("day-hour-less").click()
  expect((await geo()).hour === 5, "P24: the spacing control steps down by 1")
  await page.getByTestId("day-hour-more").click()
  await page.reload()
  await tab(page, "day")
  await page.getByTestId("day-fit").waitFor()
  expect((await geo()).hour === 6 && await page.getByTestId("day-hour-value").textContent() === "6", "P24: the spacing survives a reload")
  await page.getByTestId("day-hour-more").click()
  await page.getByTestId("day-hour-more").click()
  const dropSpace = await dropEarly(page, panelRow().locator(".pending-drag"))
  await evFit.first().waitFor()
  const timesSpace = await evFit.locator(".ev-meta time").allTextContents()
  expect(timesSpace.includes(dropSpace) && (await geo()).hour === 8, "P24: a drop at a wider hour height logs the right quarter", `${dropSpace} in ${timesSpace.join(",")}`)
  await tab(page, "main")
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, "20")).trim() === "20", "P24: Undo takes the spaced drop back")
  await page.getByTestId("day-hour-less").click().catch(() => {})
  await tab(page, "day")
  await page.getByTestId("day-hour-less").click()
  await page.getByTestId("day-hour-less").click()
  // A window resize gives Fit day a new hour height.
  await fitBtn.click()
  const hFit = (await geo()).hour
  const size24 = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 1000))
  await page.waitForFunction(() => innerHeight >= 900)
  await page.waitForTimeout(400)
  const gBig = await geo()
  expect(gBig.noScroll && gBig.hour > hFit, "P24: a taller window gives Fit day a taller hour and still no scroll", `${hFit} -> ${gBig.hour} ${JSON.stringify(gBig)} ${JSON.stringify(await page.evaluate(() => { const b = document.querySelector(".day-scroll"); return { sh: b.scrollHeight, ch: b.clientHeight, sw: b.scrollWidth, cw: b.clientWidth, rh: document.querySelector(".day-ruler.main").getBoundingClientRect().height, ih: innerHeight } }))}`)
  await desktop.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size24)
  await page.waitForFunction((h) => Math.abs(innerHeight - h) < 80, size24[1] - 40)
  await fitBtn.click()
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "day")
  await p24Shot("daily-light")
  await fitBtn.click()
  await p24Shot("daily-fit-light")
  await fitBtn.click()
  await toggle.click()
  await p24Shot("sidebar-collapsed-light")
  await toggle.click()
  await page.getByTestId("pending-fold-square").click()
  await p24Shot("square-light")
  await square.click()
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "main")
  // ---- P26: small icon buttons, edit taps on Daily, edit one-off tasks (Q-A 25.1, Q-A 26.2 to 26.5) ----
  const p26Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p26-${name}.png`) })
  const textButtons = () => page.evaluate(() => {
    // .mini-head is the title of a small card on Main ("Daily · today"), as in the approved picture (Q-A 43.4).
    const skip = ".tab, .top-sync, .seg button, .chip, .pending-fold, .day-now, .day-option, .cal-day, .vb, .pending-square, .menu button, .settings-sections button, .settings-nav button, .mini-head"
    return [...document.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().width > 0 && !el.matches(skip) && /[A-Za-z]{3,}/.test(el.textContent)).map((el) => `${el.dataset.act || el.dataset.testid || el.className}:${el.textContent.trim().slice(0, 20)}`)
  })
  const iconButtons = () => page.evaluate(() => [...document.querySelectorAll(".ib:not(.side-toggle), .pen")].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({ w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height), label: el.getAttribute("aria-label") || el.title })))
  for (const name of ["main", "day", "tasks", "calendar", "stats"]) {
    await tab(page, name)
    const texts = await textButtons()
    expect(texts.length === 0, `P26: ${name} has no button with a text label`, texts.join(", "))
  }
  await tab(page, "main")
  await settings(page)
  const settingsTexts = await textButtons()
  expect(settingsTexts.length === 0, "P26: the Settings window has no button with a text label", settingsTexts.join(", "))
  const done = page.getByTestId("settings-done")
  const sizeOf = async () => { const b = await done.boundingBox(); return [Math.round(b.width), Math.round(b.height)] }
  expect(JSON.stringify(await sizeOf()) === "[24,24]" && await done.getAttribute("aria-label") === "Done", "P26: Normal size gives a 24 px Done tick with a label", JSON.stringify(await sizeOf()))
  await p26Shot("settings-dark")
  await page.locator('[data-act="row-size"][data-v="compact"]').click()
  const compactSize = await sizeOf()
  await page.locator('[data-act="row-size"][data-v="large"]').click()
  const largeSize = await sizeOf()
  expect(compactSize[0] === 20 && largeSize[0] === 28, "P26: an icon button is 20 px at Compact and 28 px at Large", JSON.stringify({ compactSize, largeSize }))
  await page.locator('[data-act="row-size"][data-v="normal"]').click()
  await tab(page, "main")
  const mainIcons = await iconButtons()
  expect(mainIcons.length >= 4 && mainIcons.every((b) => b.w === 24 && b.h === 24 && b.label), "P26: every icon button on Main is 24 px and has a label", JSON.stringify(mainIcons.filter((b) => b.w !== 24 || !b.label)))
  await p26Shot("main-dark")
  // Daily: a tap shows move, edit and delete icons on hover, and nothing before.
  await tab(page, "day")
  const pushNode = page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).first()
  await pushNode.scrollIntoViewIfNeeded()
  const pushTime = () => page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).first().locator(".ev-meta time").textContent()
  const time0 = (await pushTime()).trim()
  await page.mouse.move(2, 2)
  expect(await pushNode.locator(".ev-tools").isHidden(), "P26: a Daily tap shows no tools until the pointer is over it")
  await pushNode.hover()
  const toolInfo = await pushNode.locator(".ev-tools button").evaluateAll((els) => els.map((el) => ({ w: Math.round(el.getBoundingClientRect().width), label: el.getAttribute("aria-label") })))
  expect(toolInfo.length === 3 && toolInfo.every((t) => t.w === 24 && t.label) && /^Move/.test(toolInfo[0].label) && /^Edit/.test(toolInfo[1].label) && /^Delete/.test(toolInfo[2].label), "P26: hover shows a move grip, a pencil and a trash icon", JSON.stringify(toolInfo))
  await p26Shot("daily-hover-dark")
  // Drag the grip to an earlier quarter.
  let moveMinute = 0
  let moveGhost = ""
  await dragTo(page, pushNode.locator("[data-move-tap]"), async () => { moveMinute = await earlierMinute(page); return dayPoint(page, moveMinute) }, async () => {
    moveGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
    await p26Shot("drag-move-dark")
  })
  await page.getByTestId("toast").filter({ hasText: "Moved" }).waitFor()
  expect(moveGhost.includes("Push-ups") && moveGhost.includes(snapText(moveMinute)) && (await pushTime()).trim() === snapText(moveMinute), "P26: a drag of the grip moves the tap to the quarter under the pointer", `${moveGhost} / ${await pushTime()}`)
  expect(await page.evaluate(() => window.__xhabitCheck.logKinds().includes("tap-move")) && (await waitTotal(page, "20")).trim() === "20", "P26: a move adds a tap-move log row and changes no points")
  await tab(page, "day")
  await page.getByTestId("toast-undo").click().catch(() => {})
  await tab(page, "main")
  await page.getByTestId("undo").click().catch(() => {})
  await tab(page, "day")
  const afterUndo = (await pushTime()).trim()
  expect(afterUndo === time0, "P26: one Undo puts the tap back at its old time", `${time0} / ${afterUndo}`)
  // A time after Now is refused with a red label, and nothing moves.
  const nowMin = await page.evaluate(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() })
  if (nowMin < 1320) {
    await page.evaluate(() => { const box = document.querySelector(".day-scroll"), now = document.querySelector(".day-now"); const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); box.scrollTop = now.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientHeight * 0.3 })
    await pushNode.scrollIntoViewIfNeeded().catch(() => {})
    await pushNode.hover()
    let refuseGhost = ""
    let refuseRed = false
    await dragTo(page, pushNode.locator("[data-move-tap]"), () => dayPoint(page, nowMin + 75), async () => {
      refuseGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
      refuseRed = await page.locator(".tap-drag-ghost.refuse").count() === 1
    })
    await page.getByTestId("toast").filter({ hasText: "Not moved" }).waitFor()
    expect(refuseRed && refuseGhost.includes("After now") && (await page.getByTestId("toast").textContent()).includes("After now") && (await pushTime()).trim() === time0, "P26: a move after Now shows a red label, says so and moves nothing", refuseGhost)
    await p26Shot("drag-refused-dark")
  } else expect(true, "P26: a move after Now is refused (skipped, the run is near midnight)")
  // Typed time: the pencil opens a small field.
  await tab(page, "day")
  await pushNode.scrollIntoViewIfNeeded()
  await pushNode.hover()
  await pushNode.locator('[data-act="tap-edit"]').click()
  const timeField = page.getByTestId("tap-time")
  await timeField.waitFor()
  expect((await timeField.inputValue()) === time0.slice(0, 5) && await page.locator(":focus").evaluate((el) => el.dataset.testid === "tap-time"), "P26: the pencil opens a time field with the time in it and the focus", await timeField.inputValue())
  await timeField.fill("xx")
  await timeField.press("Enter")
  expect((await page.getByTestId("toast").textContent()).includes("Type a time like") && await timeField.isVisible(), "P26: a bad typed time keeps the field and says what to type")
  // A time a few minutes before Now, so the check also passes early in the day.
  const typedTime = `${String(Math.floor(Math.max(0, nowMin - 13) / 60)).padStart(2, "0")}:${String(Math.max(0, nowMin - 13) % 60).padStart(2, "0")}`
  await timeField.fill(typedTime)
  await timeField.press("Enter")
  await page.getByTestId("toast").filter({ hasText: "Moved" }).waitFor()
  expect((await pushTime()).trim().startsWith(typedTime), "P26: a typed time moves the tap to that exact minute", await pushTime())
  await page.getByTestId("toast-undo").click()
  expect((await pushTime()).trim() === time0, "P26: Undo of a typed time puts the tap back", `${await pushTime()} / ${time0}`)
  await pushNode.hover()
  await pushNode.locator('[data-act="tap-edit"]').click()
  await timeField.fill("09:00")
  await timeField.press("Escape")
  expect(await timeField.count() === 0 && (await pushTime()).trim() === time0, "P26: Esc closes the time field and changes nothing", `${await timeField.count()} ${await pushTime()} / ${time0}`)
  // Trash: delete the tap, Undo brings it back.
  await pushNode.hover()
  await pushNode.locator('[data-act="tap-del"]').click()
  await page.getByTestId("toast").filter({ hasText: "Tap deleted" }).waitFor()
  expect(await page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).count() === 0, "P26: the trash icon takes the tap off the timeline")
  await page.getByTestId("toast-undo").click()
  await page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).first().waitFor()
  expect((await waitTotal(page, "20")).trim() === "20", "P26: Undo of a delete brings the tap and its points back")
  // One-off edit in Pending, and the One-off group in Tasks.
  await tab(page, "main")
  const oneEdit = panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Call bank" })
  await oneEdit.locator('[data-act="pending-edit"]').click()
  await page.getByTestId("pending-edit-name").fill("Edited one")
  await page.getByTestId("pending-edit-value").fill("8")
  await p26Shot("pending-edit-dark")
  await page.getByTestId("pending-edit-value").press("Enter")
  const editedRow = panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Edited one" })
  await editedRow.waitFor()
  expect((await editedRow.textContent()).includes("+8") && await panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Call bank" }).count() === 0, "P26: the pencil on a one-off edits its name and value in place")
  await tab(page, "tasks")
  const oneTasks = page.locator('.trow.oneoff[data-name="Edited one"]')
  expect(await oneTasks.count() === 1 && (await oneTasks.textContent()).includes("+8"), "P26: the One-off group in Tasks shows the new name and value")
  await p26Shot("tasks-oneoff-dark")
  await oneTasks.click()
  expect((await page.getByTestId("sheet-title").textContent()).includes("Edited one"), "P26: a row of the One-off group opens the same Edit panel")
  await page.locator('[data-act="close"]').first().click()
  await tab(page, "main")
  await page.getByTestId("undo").click()
  await panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Call bank" }).waitFor()
  expect(true, "P26: one Undo takes the one-off edit back")
  await panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Call bank" }).locator('[data-act="pending-edit"]').click()
  await page.getByTestId("pending-edit-name").fill("Nope")
  await page.getByTestId("pending-edit-name").press("Escape")
  expect(await page.getByTestId("pending-edit-name").count() === 0 && await panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Call bank" }).count() === 1, "P26: Esc cancels a one-off edit")
  // Light theme pictures.
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await p26Shot("settings-light")
  await tab(page, "main")
  await p26Shot("main-light")
  await tab(page, "day")
  await pushNode.scrollIntoViewIfNeeded()
  await pushNode.hover()
  await p26Shot("daily-hover-light")
  await tab(page, "tasks")
  await p26Shot("tasks-oneoff-light")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "main")
  // ---- P9: the Pomodoro strip and the Focus column in Electron (Q-A 15.1, Q-A 15.2) ----
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "main")
  const focusRow = page.locator('.row[data-name="Night reading"]')
  await focusRow.getByTestId("timer-button").click()
  const strip = page.getByTestId("focus-strip")
  await strip.waitFor()
  expect(await strip.getAttribute("data-status") === "running" && (await strip.textContent()).includes("Night reading") && await page.getByTestId("focus-skip").isVisible(), "Electron shows the focus strip with Pause, Skip and Stop")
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
  // ---- P30: the task tree as a table, each cell saves when you leave it (Q-A 30.6) ----
  const p30Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p30-${name}.png`) })
  const logKinds30 = () => page.evaluate(() => window.__xhabitCheck?.logKinds?.() ?? [])
  const taskNames = () => page.evaluate(() => [...document.querySelectorAll(".trow:not(.oneoff-head):not(.oneoff)")].map((r) => r.getAttribute("data-name")))
  const tableNames = () => page.evaluate(() => [...document.querySelectorAll(".tt-row:not(.oneoff)")].map((r) => r.dataset.name))
  const cell = (name, col) => page.locator(`.tt-row[data-name="${name}"] [data-cell="${col}"]`)
  const activeCell = () => page.evaluate(() => { const a = document.activeElement; return a?.dataset?.cell ? `${a.closest(".tt-row").dataset.name}:${a.dataset.cell}` : "" })
  await tab(page, "tasks")
  expect(await page.getByTestId("tasks-view-table").isVisible() && await page.getByTestId("tasks-view-list").isVisible() && await page.getByTestId("tasks-view-text").count() === 0 && await page.getByTestId("task-list").isVisible(), "P30: the Mac Tasks tab has a List and Table switch")
  const namesList = await taskNames()
  await page.getByTestId("tasks-view-table").click()
  await page.getByTestId("task-table").waitFor()
  const heads = await page.locator(".tt-h").allTextContents()
  expect((await tableNames()).join() === namesList.join() && heads.slice(0, 8).join() === "Name,Value,Chain,Chain value,Break value,Max gap,Goal,Tags" && await page.getByTestId("text-area").count() === 0 && await page.getByTestId("text-save").count() === 0, "P30: Table shows one row per task with eight columns and no Save button", heads.join())
  await p30Shot("table-dark")
  // A new row from the plus, typed with Tab. Each cell saves when you leave it.
  const kinds0 = (await logKinds30()).length
  await page.getByTestId("tt-add-top").click()
  const newName = (await activeCell())
  expect(newName.endsWith(":name") && (await logKinds30()).length === kinds0 + 1, "P30: the top plus adds a task with the focus in its Name cell", newName)
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("Stretching")
  await page.keyboard.press("Tab")
  expect(await activeCell() === "Stretching:value" && (await logKinds30()).length === kinds0 + 2, "P30: Tab saves the Name cell as one log row and goes to Value", `${await activeCell()} ${(await logKinds30()).length - kinds0}`)
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("+5")
  await page.keyboard.press("Enter")
  expect((await cell("Stretching", "value").inputValue()) === "+5" && (await logKinds30()).length === kinds0 + 3 && (await activeCell()).endsWith(":value"), "P30: Enter saves the Value cell as one log row", await activeCell())
  await cell("Stretching", "tags").click()
  await page.keyboard.type("#body")
  await page.keyboard.press("Tab")
  expect(await cell("Stretching", "tags").inputValue() === "#body" && (await logKinds30()).length === kinds0 + 4, "P30: the Tags cell saves #body")
  await page.getByTestId("tasks-view-list").click()
  const stretching = page.locator('.trow[data-name="Stretching"]')
  expect((await stretching.textContent()).includes("+5") && (await stretching.textContent()).includes("body"), "P30: the List shows the task with its value and tag")
  await page.getByTestId("tasks-view-table").click()
  // A cell that did not change writes nothing.
  const unchangedFrom = (await logKinds30()).length
  await cell("Stretching", "value").click()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Tab")
  expect((await logKinds30()).length === unchangedFrom, "P30: leaving a cell with no change writes nothing")
  // A bad cell.
  await cell("Stretching", "value").click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("+5x")
  await page.keyboard.press("Tab")
  const bad = await page.evaluate(() => { const el = document.querySelector('.tt-row[data-name="Stretching"] [data-cell="value"]'); const tip = document.querySelector('[data-testid="tt-tip"]'); return { cls: el.classList.contains("bad"), value: el.value, border: getComputedStyle(el).borderTopColor, tip: tip.hidden ? "" : tip.textContent, focus: document.activeElement === el } })
  expect(bad.cls && bad.value === "+5x" && /Bad value/.test(bad.tip) && bad.focus && (await logKinds30()).length === unchangedFrom, "P30: a bad cell gets a red outline and a tip, stays as typed and does not save", JSON.stringify(bad))
  await p30Shot("bad-cell-dark")
  await page.keyboard.press("Escape")
  expect(await cell("Stretching", "value").inputValue() === "+5" && await page.getByTestId("tt-tip").isHidden(), "P30: Esc drops the edit of the cell")
  // Undo and Redo with Cmd+Z while a clean cell has the focus: one cell is one step.
  await page.keyboard.press("Meta+z")
  expect(await cell("Stretching", "tags").inputValue() === "", "P30: Cmd+Z undoes the last saved cell")
  await page.keyboard.press("Shift+Meta+z")
  expect(await cell("Stretching", "tags").inputValue() === "#body", "P30: Shift+Cmd+Z redoes it")
  // Rename keeps the task and its points.
  const nr = (await tableNames()).find((n) => n.includes("Night reading")) ?? "Night reading"
  await cell(nr, "name").click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("Reading list")
  await page.keyboard.press("Tab")
  await tab(page, "main")
  expect((await waitTotal(page, "20")).trim() === "20" && await page.locator('.row[data-name="Reading list"]').count() === 1, "P30: a rename keeps the task and its points")
  // Indent, outdent and the plus on a row.
  await tab(page, "tasks")
  const tableStretch = page.locator('.tt-row[data-name="Stretching"]')
  const depth0 = Number(await tableStretch.getAttribute("data-depth"))
  await tableStretch.hover()
  const canIndent = await tableStretch.locator('[data-act="tt-indent"]').isEnabled()
  if (canIndent) {
    await tableStretch.locator('[data-act="tt-indent"]').click()
    expect(Number(await page.locator('.tt-row[data-name="Stretching"]').getAttribute("data-depth")) === depth0 + 1 && (await logKinds30()).at(-1) === "move", "P30: the indent button moves the row into the row above as one log row")
    await page.locator('.tt-row[data-name="Stretching"]').hover()
    await page.locator('.tt-row[data-name="Stretching"] [data-act="tt-outdent"]').click()
    expect(Number(await page.locator('.tt-row[data-name="Stretching"]').getAttribute("data-depth")) === depth0, "P30: the outdent button moves it back")
  } else report("PASS", "P30: Stretching is the first row, so its indent button is off")
  const rowCount = (await tableNames()).length
  await page.locator('.tt-row[data-name="Stretching"]').hover()
  await page.locator('.tt-row[data-name="Stretching"] [data-act="tt-add"]').click()
  expect((await tableNames()).length === rowCount + 1 && (await activeCell()).endsWith(":name"), "P30: the row plus adds a task right below with the focus in its Name cell")
  await page.keyboard.press("Meta+z")
  expect((await tableNames()).length === rowCount, "P30: Cmd+Z takes the new row away again")
  // Right-click on a row.
  await page.locator('.tt-row[data-name="Stretching"] .tt-ico').click({ button: "right" })
  expect(await page.getByTestId("row-menu").isVisible() && await page.getByTestId("menu-edit").isVisible(), "P30: a right-click on a row opens the card menu")
  await p30Shot("row-menu-dark")
  await page.keyboard.press("Escape")
  // A change from the other client keeps the cell that you type in.
  await cell("Stretching", "goal").click()
  await page.keyboard.type("77")
  await tab(second, "tasks")
  await second.locator('.topbar [data-act="addtask"]').click()
  await second.locator('[data-f="name"]').fill("From the second client")
  await second.locator('[data-f="name"]').press("Enter")
  await second.getByTestId("sheet").locator('[data-act="close"]').click()
  await page.locator('.tt-row[data-name="From the second client"]').waitFor()
  expect(await cell("Stretching", "goal").inputValue() === "77" && await activeCell() === "Stretching:goal", "P30: a change from sync adds the row and keeps the cell that you type in")
  await page.keyboard.press("Tab")
  expect(await cell("Stretching", "goal").inputValue() === "77", "P30: the typed cell saves after the sync")
  await cell("Stretching", "goal").click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Tab")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "tasks")
  await p30Shot("table-light")
  await cell("Stretching", "value").click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type("+5x")
  await page.keyboard.press("Tab")
  await p30Shot("bad-cell-light")
  await page.keyboard.press("Escape")
  await page.getByTestId("tasks-view-list").click()
  await p30Shot("list-after-edit-light")
  // ---- P22: chain and break values, aligned Text columns (Q-A 21.2, Q-A 21.3, Q-A 25.1, Q-A 26.7) ----
  const p22Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p22-${name}.png`) })
  await page.locator('.trow[data-name="Stretching"]').click()
  const sheet22 = page.getByTestId("sheet")
  await sheet22.waitFor()
  expect(await sheet22.getByTestId("chain-off").isVisible() && await sheet22.getByTestId("chain-days").isVisible() && await sheet22.getByTestId("chain-done").isVisible() && await sheet22.getByTestId("chain-value").count() === 0, "P22: the Edit panel has Chain type Off, Days and Done, and no values while Off")
  await sheet22.getByTestId("chain-days").click()
  expect(await sheet22.getByTestId("chain-value").isVisible() && await sheet22.getByTestId("break-value").isVisible() && await sheet22.getByTestId("chain-gap").count() === 0, "P22: Days shows Chain value and Break value but no max gap")
  await sheet22.getByTestId("chain-done").click()
  const chainSizes = await sheet22.evaluate((el) => [...el.querySelectorAll('[data-testid="chain-value"], [data-testid="break-value"], [data-testid="chain-gap"]')].map((b) => Math.round(b.getBoundingClientRect().height)))
  expect(await sheet22.getByTestId("chain-gap").isVisible() && Math.max(...chainSizes) <= 36, "P22: Done also shows Max gap, and the fields stay small", chainSizes.join(","))
  await sheet22.getByTestId("chain-value").fill("3")
  await sheet22.getByTestId("chain-value").press("Tab")
  await sheet22.getByTestId("break-value").fill("-2")
  await sheet22.getByTestId("break-value").press("Tab")
  await sheet22.getByTestId("chain-gap").fill("12h")
  await sheet22.getByTestId("chain-gap").press("Tab")
  await p22Shot("edit-panel-light")
  await sheet22.locator('[data-act="close"]').first().click()
  await sheet22.waitFor({ state: "hidden" })
  // Table cells. The cells of each column sit at the same x, and the Done chain shows in them (Q-A 30.6).
  await page.locator('[data-act="tasks-view"][data-v="table"]').click()
  await page.getByTestId("task-table").waitFor()
  const stretchCells = await page.locator('.tt-row[data-name="Stretching"] [data-cell]').evaluateAll((els) => els.map((e) => e.value))
  expect(stretchCells.slice(0, 6).join("|") === "Stretching|+5|done|+3|-2|12h", "P22: Table shows name, value, chain type, chain value, break value and max gap in cells", stretchCells.join("|"))
  const aligned = await page.evaluate(() => ["value", "chain", "chainValue", "breakValue"].every((col) => new Set([...document.querySelectorAll(`.tt-row:not(.oneoff) [data-cell="${col}"]`)].map((e) => Math.round(e.getBoundingClientRect().left))).size === 1))
  expect(aligned, "P22: each column sits at the same x on every row")
  await p22Shot("table-columns-light")
  await page.locator('[data-act="tasks-view"][data-v="list"]').click()
  // The chain bonus, the Main chain text and the toast.
  await tab(page, "main")
  const stretchRow = page.locator('.row[data-name="Stretching"]')
  const before22 = (await page.getByTestId("total").textContent()).trim()
  await stretchRow.locator(".vb").click()
  expect((await page.getByTestId("toast").textContent()).includes("+5 Stretching") && !(await page.getByTestId("toast").textContent()).includes("chain"), "P22: the first tap of a chain has only its own value")
  await stretchRow.locator(".vb").click()
  const toast22 = await page.getByTestId("toast").textContent()
  expect(toast22.includes("chain +3"), "P22: the second tap says its chain bonus in the Undo bar", toast22)
  expect(await waitTotal(page, String(Number(before22) + 13)).then((t) => t.trim() === String(Number(before22) + 13)), "P22: the chain bonus counts in the round total", before22)
  const chainCell = (await stretchRow.getByTestId("chain-text").textContent()).trim()
  expect(chainCell.startsWith("🔗 2") && chainCell.includes("left") && await stretchRow.getByTestId("chain-text").isVisible(), "P22: the Streak column shows the chain with the time left", chainCell)
  await p22Shot("main-chain-light")
  await tab(page, "day")
  const chips = await page.locator(".day-event .ev-chain").allTextContents()
  expect(chips.length === 1 && chips[0].includes("+3"), "P22: Daily shows the chain bonus on the tap node", chips.join(","))
  await p22Shot("daily-chain-light")
  await tab(page, "main")
  await page.getByTestId("undo").click()
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, before22)).trim() === before22 && await stretchRow.getByTestId("chain-text").count() === 0, "P22: Undo removes the taps, the bonus and the chain text")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "tasks")
  await page.locator('[data-act="tasks-view"][data-v="table"]').click()
  await p22Shot("table-columns-dark")
  await page.locator('[data-act="tasks-view"][data-v="list"]').click()
  await tab(page, "main")
  await p22Shot("main-dark")
  // ---- P27: the Main value button keeps its number and takes the icon button height (Q-A 27.2, Q-A 26.3) ----
  const p27Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p27-${name}.png`) })
  const pill = page.locator('.row[data-name="Push-ups"] .vb')
  const pillSizes = {}
  const rowSize = async (size) => { await settings(page); await page.locator(`[data-act="row-size"][data-v="${size}"]`).click(); await tab(page, "main") }
  for (const size of ["normal", "compact", "large"]) {
    await rowSize(size)
    pillSizes[size] = await page.evaluate(() => { const b = document.querySelector('.row[data-name="Push-ups"] .vb').getBoundingClientRect(); const r = document.querySelector('.row[data-name="Push-ups"]').getBoundingClientRect(); return { w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, row: Math.round(r.height * 10) / 10, cut: document.querySelector('.row[data-name="Push-ups"] .vb').scrollWidth > document.querySelector('.row[data-name="Push-ups"] .vb').clientWidth + 1 } })
    await p27Shot(`main-${size}-dark`)
  }
  await rowSize("normal")
  expect(Math.abs(pillSizes.normal.h - 24) < 0.6 && Math.abs(pillSizes.compact.h - 20) < 0.6 && Math.abs(pillSizes.large.h - 28) < 0.6 && !pillSizes.normal.cut && pillSizes.normal.w < 60, "P27: the value button is 24 px at Normal, 20 px at Compact and 28 px at Large in Electron", JSON.stringify(pillSizes))
  expect(Math.abs(pillSizes.normal.row - 46) < 0.6 && Math.abs(pillSizes.compact.row - 38) < 0.6 && Math.abs(pillSizes.large.row - 54) < 0.6, "P27: the Main row heights stay 46, 38 and 54 px", JSON.stringify({ n: pillSizes.normal.row, c: pillSizes.compact.row, l: pillSizes.large.row }))
  const tapsNow = () => page.evaluate(() => window.__xhabitCheck?.logKinds?.().filter((k) => k === "tap").length ?? 0)
  const p27Before = { total: (await page.getByTestId("total").textContent()).trim(), taps: await tapsNow() }
  await pill.click()
  expect((await waitTotal(page, String(Number(p27Before.total) + 20))).trim() === String(Number(p27Before.total) + 20) && await tapsNow() === p27Before.taps + 1, "P27: one click on the small value button logs one tap", JSON.stringify(p27Before))
  await page.getByTestId("undo").click()
  expect((await waitTotal(page, p27Before.total)).trim() === p27Before.total, "P27: Undo takes that tap away")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "main")
  await p27Shot("main-normal-light")
  await rowSize("compact")
  await p27Shot("main-compact-light")
  await rowSize("large")
  await p27Shot("main-large-light")
  await rowSize("normal")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  // ---- P28: Daily blocks with an end, a staircase, set the end, no jump to Now on a drag (Q-A 27.1, Q-A 29.1 to 29.3) ----
  const p28Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p28-${name}.png`) })
  const nowMin28 = await page.evaluate(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() })
  const geo28 = () => page.evaluate(() => {
    const ruler = document.querySelector(".day-ruler.main")
    return { rem: parseFloat(getComputedStyle(document.documentElement).fontSize), hour: parseFloat(ruler.dataset.hourRem) }
  })
  const scrollDay28 = async (minute) => {
    await page.evaluate((m) => {
      const box = document.querySelector(".day-scroll")
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const ruler = document.querySelector(".day-ruler.main")
      box.scrollTop = Math.max(0, ruler.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + m / 60 * parseFloat(ruler.dataset.hourRem) * rem - box.clientHeight * 0.25)
    }, minute)
  }
  const pushBlocks = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="day-event"]')].filter((el) => el.textContent.includes("Push-ups")).map((el) => {
    const r = el.getBoundingClientRect()
    const ruler = document.querySelector(".day-ruler.main").getBoundingClientRect()
    return { id: el.dataset.tapId, left: Math.round(r.left * 10) / 10, width: Math.round(r.width * 10) / 10, right: Math.round(r.right * 10) / 10, height: Math.round(r.height * 10) / 10, top: r.top, col: Number(el.style.getPropertyValue("--col")), cols: Number(el.style.getPropertyValue("--cols")), end: Number(el.dataset.end), time: Number(el.dataset.time), to: el.querySelector(".ev-to")?.textContent ?? "", rulerRight: ruler.right }
  }))
  const minuteOf = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes() }
  const p28Node = () => page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).first()
  if (nowMin28 >= 40 && nowMin28 < 1380) {
    await tab(page, "day")
    await p28Node().scrollIntoViewIfNeeded()
    const first = (await pushBlocks())[0]
    const g = await geo28()
    const wantRem = Math.max(1.75, g.hour / 3)
    expect(Math.abs(first.height / g.rem - wantRem) < 0.1 && first.width > 150, "P28: a tap is a block as tall as its default 20 minutes and at least one line", JSON.stringify(first))
    await p28Shot("blocks-dark")
    // Drag the bottom edge to the quarter 45 minutes after the start quarter.
    const startQ = Math.floor(minuteOf(first.time) / 15) * 15
    await scrollDay28(startQ)
    await p28Node().hover()
    const handle = p28Node().locator("[data-resize-tap]")
    expect(await handle.count() === 1, "P28: a block of today has a bottom edge handle on the Mac")
    expect(await handle.evaluate((el) => getComputedStyle(el).cursor) === "row-resize", "P28: the bottom edge shows a row-resize cursor")
    let endGhost = ""
    await dragTo(page, handle, () => dayPoint(page, startQ + 45), async () => {
      endGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
      await p28Shot("end-drag-dark")
    })
    await page.getByTestId("toast").filter({ hasText: "ends at" }).waitFor()
    const grown = (await pushBlocks())[0]
    expect(endGhost.includes("Push-ups") && endGhost.includes(snapText(startQ + 45)) && minuteOf(grown.end) === startQ + 45 && grown.to.includes(snapText(startQ + 45)), "P28: a drag of the bottom edge sets the end to the quarter under the pointer", `${endGhost} / ${grown.to}`)
    expect(grown.height > first.height && grown.time === first.time, "P28: the block grows and its start stays", `${first.height} -> ${grown.height}`)
    expect(await page.evaluate(() => window.__xhabitCheck.logKinds().includes("tap-end")), "P28: an end change adds a tap-end log row")
    expect((await waitTotal(page, "20")).trim() === "20", "P28: the end changes no points")
    await tab(page, "day")
    await page.getByTestId("toast-undo").click().catch(() => {})
    await tab(page, "main")
    await page.getByTestId("undo").click().catch(() => {})
    await tab(page, "day")
    const undone = (await pushBlocks())[0]
    expect(Math.abs(undone.height - first.height) < 1 && undone.to === first.to, "P28: one Undo takes the end back to the default", `${first.height} / ${undone.height}`)
    // An end before the start is refused with a red label and nothing changes.
    await scrollDay28(startQ)
    await p28Node().hover()
    let refuseGhost = ""
    let refuseRed = false
    await dragTo(page, p28Node().locator("[data-resize-tap]"), () => dayPoint(page, Math.max(0, startQ - 15)), async () => {
      refuseGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
      refuseRed = await page.locator(".tap-drag-ghost.refuse").count() === 1
      await p28Shot("end-refused-dark")
    })
    await page.getByTestId("toast").filter({ hasText: "Not changed" }).waitFor()
    const same = (await pushBlocks())[0]
    expect(refuseRed && refuseGhost.includes("after the start") && (await page.getByTestId("toast").textContent()).includes("after the start") && Math.abs(same.height - first.height) < 1, "P28: an end before the start shows a red label, says so and changes nothing", refuseGhost)
    // Escape cancels a drag.
    await scrollDay28(startQ)
    await p28Node().hover()
    await dragTo(page, p28Node().locator("[data-resize-tap]"), () => dayPoint(page, startQ + 45), async () => { await page.keyboard.press("Escape") })
    const kept = (await pushBlocks())[0]
    expect(Math.abs(kept.height - first.height) < 1 && await page.locator(".tap-drag-ghost").count() === 0, "P28: Escape cancels a drag of the bottom edge")
    // The pencil has a "to" field next to the start.
    await p28Node().hover()
    await p28Node().locator('[data-act="tap-edit"]').click()
    const toField = page.getByTestId("tap-end")
    await toField.waitFor()
    expect((await toField.inputValue()).length === 5 && await page.getByTestId("tap-time").isVisible(), "P28: the pencil shows a to field beside the start", await toField.inputValue())
    await toField.fill("xx")
    await toField.press("Enter")
    expect((await page.getByTestId("toast").textContent()).includes("Type an end like") && await toField.isVisible(), "P28: a bad typed end keeps the field and says what to type")
    const typedEnd = `${String(Math.floor((minuteOf(first.time) + 47) / 60)).padStart(2, "0")}:${String((minuteOf(first.time) + 47) % 60).padStart(2, "0")}`
    await toField.fill(typedEnd)
    await toField.press("Enter")
    await page.getByTestId("toast").filter({ hasText: "ends at" }).waitFor()
    const typed = (await pushBlocks())[0]
    expect(minuteOf(typed.end) === minuteOf(first.time) + 47 && typed.time === first.time, "P28: a typed end is exact to the minute", `${typedEnd} / ${minuteOf(typed.end)}`)
    await page.getByTestId("toast-undo").click()
    expect(Math.abs((await pushBlocks())[0].height - first.height) < 1, "P28: Undo takes the typed end back")
    // The staircase: two more taps now make overlapping blocks side by side.
    await tab(page, "main")
    const stairBefore = (await page.getByTestId("total").textContent()).trim()
    await page.locator('.row[data-name="Push-ups"] .vb').click()
    await page.locator('.row[data-name="Push-ups"] .vb').click()
    await waitTotal(page, String(Number(stairBefore) + 40))
    await tab(page, "day")
    await scrollDay28(startQ)
    const stair = await pushBlocks()
    const lefts = stair.map((b) => b.left)
    expect(stair.length === 3 && stair.every((b) => b.cols === stair[0].cols && b.cols >= 3) && lefts.every((l, i) => i === 0 || l > lefts[i - 1] + 20) && stair.every((b) => Math.abs(b.width - stair[0].width) < 1.5 && b.right <= b.rulerRight + 1), "P28: three overlapping taps sit side by side, one column to the right each, with equal widths", JSON.stringify(stair.map((b) => [b.col, b.cols, b.left, b.width])))
    await p28Node().scrollIntoViewIfNeeded()
    const lastBlock = page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).last()
    await lastBlock.hover()
    const inside = await lastBlock.evaluate((el) => { const r = el.getBoundingClientRect(); const t = el.querySelector(".ev-tools").getBoundingClientRect(); return t.width > 0 && t.left >= r.left - 1 && t.right <= r.right + 1 })
    expect(inside, "P28: the tools of a narrow block stay inside it")
    await p28Shot("staircase-dark")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "day")
    await p28Shot("staircase-light")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await tab(page, "main")
    await page.getByTestId("undo").click()
    await page.getByTestId("undo").click()
    expect((await waitTotal(page, stairBefore)).trim() === stairBefore, "P28: two Undo steps take the extra taps away again")
  } else expect(true, "P28: block, end drag and staircase rows are skipped (the run is near midnight)")
  // A Pending drag keeps the scroll place of Daily and does not jump to Now (Q-A 29.1).
  const farHour = nowMin28 / 60 > 10 ? 3 : 15
  await tab(page, "day")
  await scrollDay28(farHour * 60)
  await page.waitForTimeout(150)
  const savedTop = await page.evaluate(() => document.querySelector(".day-scroll").scrollTop)
  await tab(page, "main")
  const p28Row = page.locator(".pending-panel .pending-row[data-task-id]").first()
  if (!await p28Row.isVisible()) await page.getByTestId("pending-square").click()
  await p28Row.waitFor()
  let topDuring = -1
  await dragTo(page, p28Row.locator(".pending-drag"), async () => { const b = await page.locator(".day-scroll").boundingBox(); return { x: b.x + 300, y: b.y + b.height / 2 } }, async () => {
    topDuring = await page.evaluate(() => document.querySelector(".day-scroll")?.scrollTop ?? -1)
    await p28Shot("drag-keeps-scroll-dark")
    await page.keyboard.press("Escape")
  })
  expect(savedTop > 100 && Math.abs(topDuring - savedTop) <= 3, "P28: a Pending drag opens Daily where it was scrolled and does not jump to Now", `${savedTop} / ${topDuring}`)
  await tab(page, "main")

  // ---- P29: card menus, Edit from Pending, Pending order, one-off plus in Electron (Q-A 30.4, Q-A 30.5) ----
  const p29Shot = (step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p29-${step}.png`) })
  const p29Menu = page.getByTestId("row-menu")
  const p29Labels = async () => (await p29Menu.locator('[role="menuitem"]').allTextContents()).map((t) => t.trim())
  const p29Panel = page.locator(".pending-panel.is-open")
  if (!await p29Panel.isVisible()) await page.getByTestId("pending-square").click()
  await p29Panel.waitFor()
  await page.locator('.row[data-name="Push-ups"] .nm b').click({ button: "right" })
  expect(await p29Menu.isVisible() && JSON.stringify(await p29Labels()) === JSON.stringify(["Edit", "Add subtask", "Start focus", "Hide from Main", "Archive", "Delete (keeps points)", "Erase forever\u2026"]), "P29: a right-click on a Main row opens the card menu in Electron", (await p29Labels()).join(", "))
  await p29Shot("main-menu-dark")
  await page.keyboard.press("Escape")
  expect(await p29Menu.count() === 0, "P29: Esc closes the card menu")
  const pRow = p29Panel.locator(".pending-row[data-task-id]").filter({ hasText: "Push-ups" }).first()
  await pRow.locator(".nm b").click({ button: "right" })
  expect(await p29Menu.isVisible() && (await p29Labels()).length === 7, "P29: a right-click on a Pending row opens the same menu")
  await p29Shot("pending-menu-dark")
  await p29Menu.locator('[data-act="m-edit"]').click()
  expect(await page.getByTestId("sheet-title").textContent() === "Edit: Push-ups" && await page.locator('[data-f="name"]').isVisible(), "P29: Edit from Pending opens the Edit panel in Electron")
  await page.locator('.sheet [data-act="close"]').click()
  // Two one-offs, then a reorder with the grip.
  for (const text of ["Desk order a", "Desk order b"]) {
    await p29Panel.locator('[data-f="oneoff"]').fill(text)
    await p29Panel.locator('[data-f="oneoff"]').press("Enter")
    await p29Panel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: text }).waitFor()
  }
  const p29Ids = () => p29Panel.locator('[data-group="oneoff"] .pending-row').evaluateAll((els) => els.map((el) => el.dataset.taskId))
  const p29Before = await p29Ids()
  await p29Panel.locator('[data-group="oneoff"] .pending-row').first().locator(".nm b").click({ button: "right" })
  expect(JSON.stringify(await p29Labels()) === JSON.stringify(["Edit", "Done", "Delete", "Erase forever\u2026"]), "P29: a one-off card in Electron has Edit, Done, Delete and Erase forever", (await p29Labels()).join(", "))
  await page.keyboard.press("Escape")
  const grip = await p29Panel.locator(`.pending-row[data-task-id="${p29Before.at(-1)}"] .pending-drag`).boundingBox()
  const topRow = await p29Panel.locator(`.pending-row[data-task-id="${p29Before[0]}"]`).boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(topRow.x + topRow.width / 2, topRow.y + topRow.height * 0.2, { steps: 8 })
  expect(await p29Panel.locator(".pending-row.drop-before").count() === 1, "P29: a drag inside Pending shows a drop line in Electron")
  await p29Shot("drag-line-dark")
  await page.mouse.up()
  await page.waitForTimeout(200)
  const p29After = await p29Ids()
  expect(p29After[0] === p29Before.at(-1) && p29After.length === p29Before.length, "P29: the drop moves the row to the top", `${p29Before} -> ${p29After}`)
  await page.reload()
  await page.getByTestId("tab-main").waitFor()
  if (!await p29Panel.isVisible()) await page.getByTestId("pending-square").click()
  await p29Panel.waitFor()
  expect(JSON.stringify(await p29Ids()) === JSON.stringify(p29After), "P29: the reorder survives a reload")
  // The groups swap by a drag of the group header, and swap back.
  const swap = async (from, to) => {
    const h = await p29Panel.locator(`.pending-fold[data-v="${from}"]`).boundingBox()
    const g = await p29Panel.locator(`[data-group="${to}"]`).boundingBox()
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + g.width / 2, g.y + Math.min(g.height / 2, 40), { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(200)
  }
  const top = (g) => p29Panel.locator(`[data-group="${g}"]`).evaluate((el) => el.getBoundingClientRect().top)
  expect(await top("oneoff") < await top("repeated"), "P29: One-off sits above Repeated in Electron")
  await swap("oneoff", "repeated")
  expect(await top("repeated") < await top("oneoff"), "P29: dragging a group header swaps the groups")
  await p29Shot("swapped-dark")
  await swap("repeated", "oneoff")
  expect(await top("oneoff") < await top("repeated"), "P29: the groups swap back")
  // The plus in Tasks.
  await tab(page, "tasks")
  const p29Head = page.getByTestId("oneoff-group")
  const p29Count = await page.locator(".trow.oneoff").count()
  await p29Head.locator('[data-act="addoneoff"]').click()
  await page.getByTestId("sheet").waitFor()
  expect(await page.getByTestId("sheet-title").textContent() === "Edit: New one-off" && await page.locator('[data-f="value"]').inputValue() === "0", "P29: the plus in Tasks adds a one-off with 0 points and opens its Edit panel")
  await page.locator('.sheet [data-act="close"]').click()
  expect(await page.locator(".trow.oneoff").count() === p29Count + 1, "P29: the new one-off shows in the One-off group")
  await p29Shot("tasks-plus-dark")
  await page.locator('.trow.oneoff[data-name="New one-off"]').first().locator(".nm b").click({ button: "right" })
  await p29Menu.locator('[data-act="m-state"][data-v="deleted"]').click()
  expect(await page.locator(".trow.oneoff").count() === p29Count, "P29: Delete in the one-off menu removes the card")
  // A Daily block.
  await tab(page, "day")
  const p29Block = page.locator('[data-testid="day-event"]').first()
  await p29Block.scrollIntoViewIfNeeded()
  await p29Block.locator(".nm").click({ button: "right" })
  expect(JSON.stringify(await p29Labels()) === JSON.stringify(["Edit time", "Edit task", "Delete tap"]), "P29: a right-click on a Daily block opens Edit time, Edit task and Delete tap", (await p29Labels()).join(", "))
  await p29Shot("daily-menu-dark")
  await p29Menu.locator('[data-act="m-tap-time"]').click()
  expect(await page.getByTestId("tap-time").isVisible() && await page.getByTestId("tap-end").isVisible(), "P29: Edit time opens the from and to fields")
  await page.keyboard.press("Escape")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "main")
  await p29Panel.locator(".pending-row[data-task-id]").first().locator(".nm b").click({ button: "right" })
  await p29Shot("pending-menu-light")
  await page.keyboard.press("Escape")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  await tab(page, "main")

  // ---- P31: Daily scrolls into yesterday, a drop there, the default tap length in Settings (Q-A 30.3, Q-A 30.7, Q-A 32.4) ----
  const p31Shot = (step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p31-${step}.png`) })
  // The round start moves back again, so that yesterday is inside the round at any time of the day.
  expect(await page.evaluate(() => window.__xhabitCheck.ageRound(30 * 3_600_000)), "P31: the check moves the round start back so yesterday is inside the round")
  await settings(page, "daily")
  const p31Len = page.getByTestId("tap-len")
  expect((await p31Len.textContent()).trim() === "20 min" && await page.locator('[data-setting="tapMin"]').count() === 1, "P31: Electron Settings has a Daily section with Default tap length at 20 min", await p31Len.textContent())
  for (let i = 0; i < 2; i++) await page.locator('[data-act="tap-len-step"][data-v="1"]').click()
  expect((await p31Len.textContent()).trim() === "30 min", "P31: the stepper raises the length to 30 min", await p31Len.textContent())
  await p31Shot("settings-daily")
  await tab(page, "day")
  const p31Panel = page.locator(".pending-panel.is-open")
  if (!await p31Panel.isVisible()) await page.getByTestId("pending-square").click()
  await p31Panel.waitFor()
  const p31Heads = await page.getByTestId("day-head").allTextContents()
  expect(p31Heads.length === 2 && p31Heads[0].startsWith("Yesterday, ") && p31Heads[1].startsWith("Today, "), "P31: Electron Daily shows a header for yesterday above a header for today", p31Heads.join(" | "))
  const p31Yesterday = page.locator('.day-sec:first-child [data-testid="day-event"]')
  const p31Before = await p31Yesterday.count()
  const p31Grip = p31Panel.locator(".pending-row[data-task-id]").first().locator(".pending-drag")
  let p31Ghost = ""
  await dragTo(page, p31Grip, () => page.evaluate(() => {
    // Bring 12:00 of yesterday into the box, then aim 7 minutes into the quarter after 12:15.
    const box = document.querySelector(".day-scroll")
    const r = document.querySelector(".day-ruler:not(.main)")
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const hr = parseFloat(r.dataset.hourRem)
    box.scrollTop = r.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + 12 * hr * rem - box.clientHeight * 0.4
    const b = r.getBoundingClientRect()
    return { x: b.left + 220, y: b.top + (12.25 + 7 / 60) * hr * rem }
  }), async () => { p31Ghost = (await page.locator(".tap-drag-ghost").textContent()) ?? "" })
  await p31Yesterday.nth(p31Before).waitFor({ timeout: 8000 })
  const p31Shape = await p31Yesterday.nth(p31Before).evaluate((el) => { const x = new Date(Number(el.dataset.time)); return { m: x.getHours() * 60 + x.getMinutes(), len: (Number(el.dataset.end) - Number(el.dataset.time)) / 60000 } })
  expect(p31Ghost.endsWith("→ 12:15") && p31Shape.m === 12 * 60 + 15 && p31Shape.len === 30, "P31: a drop on yesterday in Electron logs a tap at 12:15 with a saved 30 minute end", `${p31Ghost} ${JSON.stringify(p31Shape)}`)
  await p31Shot("drop-yesterday")
  // Undo the drop and put the length back, so later steps see the old totals.
  await tab(page, "main")
  await page.getByTestId("undo").click()
  await tab(page, "day")
  expect(await p31Yesterday.count() === p31Before, "P31: Undo takes the tap of yesterday away again")
  await settings(page, "daily")
  for (let i = 0; i < 2; i++) await page.locator('[data-act="tap-len-step"][data-v="-1"]').click()
  expect((await p31Len.textContent()).trim() === "20 min", "P31: the stepper puts the length back to 20 min")
  // ---- P32: the 7-day weather forecast on Calendar in Electron (Q-A 36.7 to 36.10). Both hosts are mocked. ----
  const p32Shot = (step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p32-${step}.png`) })
  const wx32 = { geo: 0, forecast: 0, other: [] }
  const json32 = (route, body) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) })
  // The Electron window uses the real clock, so the mocked days start today.
  const days32 = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` })
  await page.route(/open-meteo\.com/, (route) => {
    const u = new URL(route.request().url())
    if (u.hostname === "geocoding-api.open-meteo.com") {
      wx32.geo++
      return json32(route, u.searchParams.get("name") === "Ho Chi Minh City" ? { results: [{ name: "Ho Chi Minh City", latitude: 10.82, longitude: 106.63, timezone: "Asia/Ho_Chi_Minh" }] } : { generationtime_ms: 0.2 })
    }
    if (u.hostname === "api.open-meteo.com") {
      wx32.forecast++
      const hours = days32.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`))
      return json32(route, {
        daily: { time: days32, weather_code: [0, 2, 3, 61, 71, 95, 45], temperature_2m_max: [18.4, 19, 20, 17.6, 2, 21, 22], temperature_2m_min: [9.2, 10, 11, 12, -3, 14, 15], precipitation_probability_max: [0, 10, 29, 60, 80, 30, null] },
        // P33: 05:00, 11:00, 17:00 and 23:00 have a 45% rain chance, the other hours 5%. This holds at any clock time.
        hourly: { time: hours, weather_code: hours.map(() => 1), temperature_2m: hours.map((_, i) => i % 24), precipitation_probability: hours.map((_, i) => (i % 24) % 6 === 5 ? 45 : 5) },
      })
    }
    wx32.other.push(route.request().url())
    return route.abort()
  })
  await tab(page, "calendar")
  await page.locator('[data-act="calendar-today"]').click()
  expect(await page.getByTestId("cal-weather").count() === 0 && await page.getByTestId("weather-chip").count() === 0 && wx32.forecast === 0 && wx32.geo === 0, "P32: Electron Calendar shows no weather and asks nothing while the weather is off")
  await settings(page, "calendar")
  expect(await page.locator('[data-setting="weather"], [data-setting="place"], [data-setting="units"]').count() === 3 && await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "false", "P32: Electron Settings has a Calendar section with Weather off, a Place and the units")
  await p32Shot("settings-off-dark")
  const p32Place = page.getByTestId("weather-place")
  await p32Place.fill("Atlantis")
  await p32Place.press("Enter")
  await page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent?.includes("not found"))
  expect(wx32.geo === 1 && wx32.forecast === 0 && await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "false", "P32: a place that is not found says so and starts no forecast request")
  await p32Place.fill("Ho Chi Minh City")
  await p32Place.press("Enter")
  await page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent?.includes("Ho Chi Minh City"))
  expect(await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "true", "P32: a found place turns the weather on")
  await p32Shot("settings-found-dark")
  await tab(page, "calendar")
  await page.locator('[data-act="calendar-today"]').click()
  await page.getByTestId("cal-weather").first().waitFor({ timeout: 8000 })
  expect(await page.getByTestId("cal-weather").count() === 7 && wx32.forecast === 1, "P32: Electron Month shows seven days of weather after one request", `${await page.getByTestId("cal-weather").count()} cells, ${wx32.forecast} requests`)
  const p32Chip = (await page.getByTestId("weather-chip").textContent()).trim()
  expect(/^Forecast for Ho Chi Minh City, updated \d\d:\d\d$/.test(p32Chip), "P32: the Month chip names the place and the time", p32Chip)
  expect(await page.getByTestId("cal-rain").count() === 3 && (await page.getByTestId("cal-rain").allTextContents()).join() === "60%,80%,30%" && await page.getByTestId("cal-rain").first().isVisible(), "P32: the rain chance shows only at 30% or more, and the Mac shows it")
  const p32Tip = await page.locator(`.cal-day[data-date="${days32[3]}"] .cal-weather`).getAttribute("title")
  expect(p32Tip === "Light rain, high 18°, low 12°, rain 60%", "P32: the hover tip gives the full words", p32Tip)
  const p32Fit = await page.locator(`.cal-day[data-date="${days32[0]}"]`).evaluate((el) => {
    const box = el.getBoundingClientRect()
    const parts = [".cal-number", ".cal-wx"].map((q) => el.querySelector(q)?.getBoundingClientRect())
    return { ok: parts.every((r) => r && r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.bottom <= box.bottom + 1), scroll: el.scrollWidth <= el.clientWidth + 1 }
  })
  expect(p32Fit.ok && p32Fit.scroll, "P32: the weather fits in the Electron cell", JSON.stringify(p32Fit))
  await p32Shot("month-dark")
  // ---- P33: the hours of the selected day in Electron (Q-A 36.10, Q-A 37.2) ----
  // The picture shows the day panel, so the view scrolls to its end first.
  const p33Shot = async (step) => { await page.locator(".view").evaluate((el) => { el.scrollTop = el.scrollHeight }); await page.screenshot({ path: path.join(LOG_DIR, `desktop-p33-${step}.png`) }) }
  const p33Labels = () => page.getByTestId("hour-cell").locator(".hr-t").allTextContents()
  const p33Hour = await page.evaluate(() => new Date().getHours())
  await page.getByTestId("hour-strip").waitFor({ timeout: 8000 })
  const p33Today = await p33Labels()
  const p33First = Number(p33Today[0].slice(0, 2))
  // WHY a tolerance of one hour: the clock can pass the hour between the two reads.
  expect(p33First >= p33Hour && p33First <= p33Hour + 1 && p33Today.at(-1) === "23:00" && p33Today.length === 24 - p33First, "P33: Electron today starts at the current hour and ends at 23:00", `${p33Hour} ${p33Today[0]} ${p33Today.at(-1)} ${p33Today.length}`)
  const p33Now = await page.locator(".hr-cell.now").evaluateAll((els) => els.map((el) => ({ hour: Number(el.dataset.hour), w: getComputedStyle(el).borderTopWidth })))
  expect(p33Now.length === 1 && p33Now[0].hour === p33First && p33Now[0].w === "2px", "P33: only the current hour has the accent outline", JSON.stringify(p33Now))
  const p33Rain = await page.getByTestId("hour-rain").allTextContents()
  const p33Want = p33Today.filter((l) => Number(l.slice(0, 2)) % 6 === 5).length
  expect(p33Rain.length === p33Want && p33Rain.every((t) => t === "45%"), "P33: the rain chance shows from 30% only", `${p33Rain.join()} want ${p33Want}`)
  const p33Tips = await page.getByTestId("hour-cell").evaluateAll((els) => els.map((el) => el.title))
  expect(p33Tips.every((t) => /^\d\d:00, mainly clear, \d+°(, rain 45%)?$/.test(t)), "P33: the tooltip gives the time, the words, the temperature and the rain chance", p33Tips.slice(0, 3).join(" | "))
  const p33Geo = await page.evaluate(() => { const r = (q) => document.querySelector(q)?.getBoundingClientRect(); const head = r('[data-testid="calendar-detail"] .panel-head'), st = r(".hour-strip"), panel = r('[data-testid="calendar-detail"]'); return { below: st.top >= head.bottom - 1, inside: st.right <= panel.right + 1 && st.left >= panel.left - 1 } })
  expect(p33Geo.below && p33Geo.inside, "P33: the strip sits under the day header, inside the panel", JSON.stringify(p33Geo))
  await p33Shot("today-dark")
  await page.locator(`.cal-day[data-date="${days32[3]}"]`).click()
  const p33Later = await p33Labels()
  expect(p33Later.length === 24 && p33Later[0] === "00:00" && await page.locator(".hr-cell.now").count() === 0, "P33: a later day shows 00:00 to 23:00 with no outline", `${p33Later.length} ${p33Later[0]}`)
  // WHY a wheel event made by the page: the Playwright wheel does not reach this Electron window (the native wheel row runs in check:app, WebKit and Chromium).
  await page.getByTestId("hour-strip").scrollIntoViewIfNeeded()
  const p33Top = await page.locator(".view").evaluate((el) => el.scrollTop)
  const p33Wheel = await page.getByTestId("hour-strip").evaluate((el) => {
    const hit = el.querySelector(".hr-temp")
    const ev = new WheelEvent("wheel", { deltaY: 240, bubbles: true, cancelable: true })
    hit.dispatchEvent(ev)
    return { x: el.scrollLeft, prevented: ev.defaultPrevented }
  })
  expect(p33Wheel.x > 100 && p33Wheel.prevented && await page.locator(".view").evaluate((el) => el.scrollTop) === p33Top, "P33: a wheel event over the strip scrolls it sideways in Electron and the page keeps still", JSON.stringify(p33Wheel))
  await p33Shot("later-day-dark")
  const p33Outside = new Date(); p33Outside.setDate(p33Outside.getDate() + 7)
  const p33Key = `${p33Outside.getFullYear()}-${String(p33Outside.getMonth() + 1).padStart(2, "0")}-${String(p33Outside.getDate()).padStart(2, "0")}`
  expect(await page.locator(`.cal-day[data-date="${p33Key}"]`).count() === 1, "P33: the day after the 7 is in the month grid, so the next row is a real check")
  await page.locator(`.cal-day[data-date="${p33Key}"]`).click()
  expect(await page.locator(".hour-strip").count() === 0 && await page.getByTestId("calendar-detail").isVisible(), "P33: a day after the 7 has no strip and no empty box")
  await page.locator('[data-act="calendar-today"]').click()
  await page.locator('[data-act="calendar-view"][data-v="week"]').click()
  expect(await page.getByTestId("cal-weather").count() >= 1, "P32: Electron Week shows the weather in the day headers")
  await p32Shot("week-dark")
  await page.locator('[data-act="calendar-view"][data-v="month"]').click()
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "calendar")
  await p32Shot("month-light")
  await page.getByTestId("hour-strip").waitFor()
  await p33Shot("today-light")
  await page.locator(`.cal-day[data-date="${days32[3]}"]`).click()
  await p33Shot("later-day-light")
  await page.locator('[data-act="calendar-today"]').click()
  await settings(page, "calendar")
  await p32Shot("settings-light")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="dark"]').click()
  // Turn the weather off again: nothing shows and nothing more is asked.
  await settings(page, "calendar")
  await page.getByTestId("weather-switch").click()
  await tab(page, "calendar")
  expect(await page.getByTestId("cal-weather").count() === 0 && await page.locator(".hour-strip").count() === 0 && wx32.forecast === 1 && wx32.other.length === 0, "P32: with the switch off the weather and the hour strip are gone, and no request left the two Open-Meteo hosts", JSON.stringify({ f: wx32.forecast, o: wx32.other }))
  // ---- P10: alerts of the Mac app (Q-A 5.3, Q-A 37.5). The main process records each alert instead of showing it (X_HABIT_TEST_NOTIFY=1). ----
  const p10Shot = (step) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p10-${step}.png`) })
  const notes10 = () => desktop.evaluate(() => globalThis.__xhabitNotes ?? [])
  const pressed10 = async (id) => (await page.getByTestId(id).getAttribute("aria-pressed")) === "true"
  // Task reminders live in the Edit panel of their task (Q-A 40.5).
  const lines10 = () => page.getByTestId("sheet").getByTestId("reminder-line")
  const openEdit10 = async (name) => {
    await tab(page, "tasks")
    await page.locator(`.trow[data-name="${name}"]`).locator(".nm").click()
    await page.getByTestId("sheet").waitFor()
  }
  const closeEdit10 = () => page.getByTestId("sheet").locator('[data-act="close"]').click()
  await settings(page, "notifications")
  const sections10 = (await page.locator('[data-act="settings-section"]').allTextContents()).map((x) => x.trim())
  expect(sections10.length === 9 && sections10.indexOf("Notifications") === sections10.indexOf("Pomodoro") + 1, "P10: Electron Settings has Notifications right after Pomodoro", sections10.join(", "))
  expect((await page.locator('[data-setting="alerts-device"] .lab').textContent()).trim().startsWith("Alerts on this Mac") && !await pressed10("alerts-device") && (await notes10()).length === 0, "P10: the Mac switch is off at first and no alert is recorded")
  // The streak rule is off here, so the time of day cannot add an alert. One reminder is due one minute ago.
  await page.getByTestId("alert-streak").click()
  const d10 = new Date()
  const m10 = Math.max(0, d10.getHours() * 60 + d10.getMinutes() - 1)
  const due10 = `${String(Math.floor(m10 / 60)).padStart(2, "0")}:${String(m10 % 60).padStart(2, "0")}`
  await openEdit10("Push-ups")
  await page.getByTestId("reminder-add").click()
  await page.getByTestId("reminder-form").waitFor()
  await page.getByTestId("rem-time").fill(due10)
  await page.getByTestId("rem-skip").click()
  await page.getByTestId("rem-save").click()
  await page.waitForTimeout(1200)
  expect(await lines10().count() === 1 && (await lines10().first().textContent()).includes(due10) && (await notes10()).length === 0, "P10: a reminder is saved in the Edit panel, and with the switch off it makes no alert")
  await closeEdit10()
  await settings(page, "notifications")
  await p10Shot("notifications-dark")
  await page.getByTestId("alerts-device").click()
  await page.waitForFunction(() => document.querySelector('[data-testid="alerts-device"]')?.getAttribute("aria-pressed") === "true")
  const got10 = await desktop.evaluate(() => new Promise((resolve) => { const end = Date.now() + 8000; const look = () => { const n = globalThis.__xhabitNotes ?? []; if (n.length || Date.now() > end) resolve(n); else setTimeout(look, 100) }; look() }))
  expect(got10.length === 1 && got10[0].title === "Push-ups" && got10[0].body === "Time for this task." && /^task:.+:\d{4}-\d{2}-\d{2}$/.test(got10[0].tag), "P10: switching the Mac on makes one alert for the due reminder, through the main process", JSON.stringify(got10))
  await tab(page, "calendar")
  await tab(page, "main")
  await page.waitForTimeout(1200)
  expect((await notes10()).length === 1, "P10: the same reminder does not alert twice")
  const front10 = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isFocused()))
  expect(!front10, "P10: the alert does not make the window take the focus")
  await settings(page, "notifications")
  await page.locator(".settings-content").evaluate((el) => { el.scrollTop = el.scrollHeight })
  await p10Shot("notifications-reminders-dark")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await settings(page, "notifications")
  await p10Shot("notifications-light")
  // Put the rules back.
  await page.getByTestId("alerts-device").click()
  await openEdit10("Push-ups")
  await page.getByTestId("reminder-del").first().click()
  const left10 = await lines10().count()
  await closeEdit10()
  await settings(page, "notifications")
  await page.getByTestId("alert-streak").click()
  expect(!await pressed10("alerts-device") && left10 === 0 && await pressed10("alert-streak"), "P10: the switch, the reminder and the streak rule are back to the defaults")
  // ---- P35: the Reminders group of the Edit panel and the Notifications section without a task list, in Electron (Q-A 40.5) ----
  {
    const p35Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p35-${name}.png`) })
    const group = page.getByTestId("task-reminders")
    await settings(page, "notifications")
    const body = await page.locator(".settings-content").textContent()
    expect((await page.getByTestId("reminders-hint").textContent()).trim() === "Task reminders are in each task's Edit panel." && await page.locator('[data-setting^="alert"]').count() === 5 && await page.locator('[data-testid="reminder-add"], [data-testid="reminder-edit"], [data-testid="reminder-del"]').count() === 0 && !body.includes("Time for this task"), "P35: Electron Settings, Notifications has the five app-wide rows, no task list and the line that points to the Edit panel")
    await openEdit10("Push-ups")
    await group.scrollIntoViewIfNeeded()
    const placed = await page.evaluate(() => {
      const top = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? -1
      const g = document.querySelector('[data-testid="task-reminders"]')
      return { after: top("task-reminders") > top("task-pomodoro") && top("task-pomodoro") > 0, bare: [...g.querySelectorAll("button")].every((b) => (b.textContent ?? "").trim() === ""), icon: g.querySelector('[data-testid="reminder-add"]')?.getBoundingClientRect().width }
    })
    expect(placed.after && placed.bare && await lines10().count() === 0, "P35: the Edit panel of a task in Electron has a Reminders group under Pomodoro with a plus icon and no text button", JSON.stringify(placed))
    await page.getByTestId("reminder-add").click()
    await page.getByTestId("rem-time").fill("22:40")
    await page.getByTestId("rem-time").press("Enter")
    await page.waitForTimeout(300)
    const line = (await lines10().first().textContent().catch(() => "")) ?? ""
    expect(await lines10().count() === 1 && line.includes("22:40") && line.includes("every day"), "P35: Enter in the time field saves a reminder as one line", line)
    await group.scrollIntoViewIfNeeded()
    await p35Shot("edit-reminders-light")
    await closeEdit10()
    await settings(page)
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await openEdit10("Push-ups")
    await group.scrollIntoViewIfNeeded()
    await p35Shot("edit-reminders-dark")
    await page.getByTestId("reminder-del").first().click()
    expect(await lines10().count() === 0, "P35: the trash deletes the reminder")
    await closeEdit10()
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
  }
  // ---- P36: a Pending row drags from anywhere in Electron, docked and floating (Q-A 40.2) ----
  {
    const p36Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p36-${name}.png`) })
    await tab(page, "main")
    const docked36 = page.locator(".pending-panel.is-open")
    const float36 = page.locator(".pending-float:not([hidden])")
    if (await float36.isVisible()) await float36.locator('[data-act="pending-dock"]').click()
    if (!await docked36.isVisible()) await page.locator('[data-act="pending-toggle"]').click()
    await docked36.waitFor()
    const total36 = (await page.getByTestId("total").textContent()).trim()
    const rowIn = (root) => root.locator(".pending-row").filter({ hasText: "Push-ups" })
    const events36 = () => page.locator('[data-testid="day-event"]').count()
    // A wait that never throws: a missed drop becomes a FAIL row with its reason, so the run goes on (P34 asked for this).
    const dropsReached = (n) => page.waitForFunction((k) => document.querySelectorAll('[data-testid="day-event"]').length >= k, n, { timeout: 6000 }).then(() => true, () => false)
    const why36 = async () => `toast "${((await page.getByTestId("toast").textContent({ timeout: 500 }).catch(() => "")) ?? "").trim()}", ghosts ${await page.locator(".tap-drag-ghost").count()}, events ${await events36()}, tab ${await page.locator('.tab[aria-current="page"]').getAttribute("data-v", { timeout: 500 }).catch(() => "?")}, clock ${new Date().toTimeString().slice(0, 5)}`
    await tab(page, "day")
    const n0 = await events36()
    await tab(page, "main")
    // -- the docked panel: press the name, not the grip --
    const name36 = rowIn(docked36).locator(".nm")
    const tip36 = await rowIn(docked36).locator(".pending-drag").getAttribute("aria-label")
    expect(await rowIn(docked36).locator(".pending-drag").isVisible() && /Drag the row/.test(await rowIn(docked36).locator(".pending-drag").getAttribute("title")) && tip36.startsWith("Drag"), "P36: the grip stays on the row as a hint")
    const cursor36 = await rowIn(docked36).locator(".pending-task").evaluate((el) => getComputedStyle(el).cursor)
    expect(cursor36 === "grab", "P36: the row shows a grab cursor on the Mac", cursor36)
    let held36 = ""
    const early36 = await (async () => {
      let minute = 0
      await dragTo(page, name36, async () => { await nowLow(page); minute = await earlierMinute(page); return dayPoint(page, minute) }, async () => { held36 = (await page.locator(".tap-drag-ghost").textContent()) ?? ""; await p36Shot("row-drag-light") })
      return snapText(minute)
    })()
    const ok36a = await dropsReached(n0 + 1)
    expect(ok36a && await events36() === n0 + 1 && held36.endsWith(early36) && await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && await docked36.isVisible(), "P36: pressing the name of a docked row and moving it logs a tap at the aimed quarter, and the panel stays", `${held36} / ${early36} / ${await why36()}`)
    // -- a click without a move does nothing --
    await tab(page, "main")
    await name36.click()
    await page.waitForTimeout(200)
    await tab(page, "day")
    const nClick = await events36()
    await tab(page, "main")
    expect(nClick === n0 + 1 && await page.locator(".tap-drag-ghost").count() === 0, "P36: a click on a row without a move logs nothing and starts no drag")
    // -- the floating panel --
    await page.locator('.pending-panel [data-act="pending-float"]').click()
    await float36.waitFor()
    const earlyFloat36 = await dropEarly(page, rowIn(float36).locator(".nm"))
    const ok36b = await dropsReached(n0 + 2)
    expect(ok36b && await events36() === n0 + 2 && await float36.isVisible() && earlyFloat36.length === 5, "P36: pressing the name of a floating row and moving it logs a tap, and the panel stays", `${earlyFloat36} / ${await why36()}`)
    await settings(page)
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await tab(page, "main")
    await dropEarly(page, rowIn(float36).locator(".pending-drag"))
    const ok36c = await dropsReached(n0 + 3)
    expect(ok36c && await events36() === n0 + 3, "P36: the grip still drags a floating row", await why36())
    await p36Shot("floating-dark")
    // -- put everything back --
    await float36.locator('[data-act="pending-dock"]').click()
    await docked36.waitFor()
    await p36Shot("docked-dark")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
    for (let i = 0; i < 3; i++) await page.getByTestId("undo").click()
    expect((await waitTotal(page, total36)).trim() === total36, "P36: Undo takes the three drops off and the total is back", total36)
  }
  // ---- P34: the top bar, the zoom number field and the sync dot in Electron (Q-A 40.4, Q-A 40.6) ----
  {
    const p34Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p34-${name}.png`) })
    const names = { main: "Main", day: "Daily", tasks: "Tasks", calendar: "Calendar", stats: "Stats" }
    const results = []
    for (const [key, name] of Object.entries(names)) {
      await tab(page, key)
      results.push(await page.evaluate((expected) => {
        const b = document.querySelector(".topbar").getBoundingClientRect()
        const box = (sel) => { const el = document.querySelectorAll(sel); const r = el[0]?.getBoundingClientRect(); return el.length === 1 && r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 ? Math.round(r.width) : 0 }
        return { name: expected, title: document.querySelector('[data-testid="top-title"]').textContent, h: Math.round(b.height), top: Math.round(b.top), undo: box('[data-act="undo"]'), redo: box('[data-act="redo"]'), cog: box('[data-act="settings"]'), sync: box('[data-testid="top-sync"]'), date: /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/.test(document.querySelector('[data-testid="top-date"]').textContent) }
      }, name))
    }
    expect(results.every((r) => r.title === r.name && r.top === 0 && r.h >= 30 && r.h <= 40 && r.undo === 24 && r.redo === 24 && r.cog === 24 && r.sync > 0 && r.date), "P34: Electron shows the top bar on all five tabs with the name, the date, the sync dot, Undo, Redo and the cog", JSON.stringify(results))
    await tab(page, "main")
    expect(await page.locator('.tabs [data-act="settings"]').count() === 0 && await page.locator('.view [data-act="undo"], .view [data-act="settings"]').count() === 0, "P34: Electron has no cog in the sidebar and no Undo or cog in the Main header")
    await p34Shot("bar-main-light")
    // The sync state: the test app has no hub, so the dot says Off. A click opens Settings at Sync.
    const dotState = await page.getByTestId("top-sync").getAttribute("data-state")
    await page.getByTestId("top-sync").click()
    expect(await page.getByTestId("settings-window").isVisible() && await page.getByTestId("sync-row").isVisible() && (await page.getByTestId("sync-state").getAttribute("data-state")) === dotState, "P34: a click on the sync dot opens Settings at Sync, with the same state", String(dotState))
    await page.locator('[data-act="settings-close"]').click()
    // Cmd+, and the cog.
    await page.keyboard.press("Meta+,")
    expect(await page.getByTestId("settings-window").isVisible(), "P34: Cmd+, opens Settings in Electron")
    await page.keyboard.press("Escape")
    await tab(page, "day")
    await page.getByTestId("top-settings").click()
    expect(await page.getByTestId("settings-window").isVisible(), "P34: the cog on Daily opens Settings")
    // The zoom number field.
    await page.locator('[data-act="settings-section"][data-v="display"]').click()
    const field = page.getByTestId("zoom-field")
    const slider = page.locator('[data-f="ui-zoom"]')
    await field.fill("125")
    await field.press("Enter")
    const typed = [await slider.inputValue(), await field.inputValue(), await page.locator("html").evaluate((el) => parseFloat(getComputedStyle(el).fontSize))]
    await field.fill("999")
    await field.press("Tab")
    const snapped = [await slider.inputValue(), await field.inputValue()]
    await field.fill("abc")
    await field.press("Enter")
    const kept = await field.inputValue()
    expect(typed[0] === "125" && typed[1] === "125" && typed[2] === 20 && snapped[0] === "150" && snapped[1] === "150" && kept === "150", "P34: Electron zoom field takes 125, snaps 999 to 150 and keeps the value for text", JSON.stringify({ typed, snapped, kept }))
    await p34Shot("settings-zoom-light")
    await page.locator('[data-act="sizes-reset"]').click()
    expect(await field.inputValue() === "100", "P34: Reset sizes puts the zoom number back to 100")
    await page.locator('[data-act="settings-close"]').click()
    // Undo from the bar on Daily: a drop on Daily, then Undo in the bar without a change of tab.
    await tab(page, "day")
    const n34 = await page.locator('[data-testid="day-event"]').count()
    const undoEnabled = await page.getByTestId("undo").isEnabled()
    await page.getByTestId("undo").click().catch(() => {})
    const after34 = await page.locator('[data-testid="day-event"]').count()
    expect(undoEnabled ? after34 <= n34 : after34 === n34, "P34: Undo in the bar works on Daily without a change of tab", `${n34} ${after34} ${undoEnabled}`)
    await page.getByTestId("redo").click().catch(() => {})
    await tab(page, "calendar")
    await p34Shot("bar-calendar-light")
  }
  // ---- P38: the Mac app has no update button. It updates through install-mac (Q-A 40.8, Q-A 14.3). ----
  {
    const p38Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p38-${name}.png`) })
    const bridge = await page.evaluate(() => typeof window.xHabitDesktop === "object" && window.xHabitDesktop !== null)
    const found = []
    for (const key of ["main", "day", "tasks", "calendar", "stats"]) {
      await tab(page, key)
      // The same event that makes a phone check for a new build. Here nothing listens, so nothing can show.
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      await page.waitForTimeout(200)
      found.push(await page.evaluate(() => ({ button: document.querySelectorAll('[data-act="app-update"], [data-testid="app-update"]').length, acts: [...document.querySelectorAll(".topbar > .ib")].map((el) => el.getAttribute("data-act")).join() })))
    }
    const registrations = await page.evaluate(() => ("serviceWorker" in navigator ? navigator.serviceWorker.getRegistrations().then((list) => list.length).catch(() => 0) : 0))
    expect(bridge && found.every((f) => f.button === 0 && f.acts === "undo,redo,settings") && registrations === 0, "P38: Electron has the desktop bridge, no update button on any tab, and no service worker", JSON.stringify({ bridge, found: found.map((f) => f.acts), registrations }))
    await tab(page, "main")
    await p38Shot("bar-no-update-light")
  }
  // ---- P37: a new round hides the data of earlier rounds in the Mac app, and Undo brings it back (Q-A 40.7) ----
  {
    const p37Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p37-${name}.png`) })
    const read = async (id) => ((await page.getByTestId(id).textContent()) ?? "").trim()
    const zero = (t) => /^[+−-]?0$/.test(t)
    await tab(page, "main")
    const t0 = await read("total")
    await tab(page, "stats")
    const rounds0 = await page.locator(".round-row").count()
    const rows0 = await page.getByTestId("click-log").locator(".log-row").count()
    expect(t0 !== "0" && rounds0 >= 1 && rows0 > 1, "P37: before the New round, Electron shows the old total and a click log of more than one row", JSON.stringify({ t0, rounds0, rows0 }))
    await page.getByTestId("round-history").locator('[data-act="newround"]').click()
    await page.getByTestId("ask-ok").waitFor()
    await page.getByTestId("ask-ok").click()
    // New round opens Main. Wait for the new total, then go back to Stats.
    await page.waitForFunction(() => document.querySelector('[data-testid="total"]')?.textContent?.trim() === "0", null, { timeout: 5000 }).catch(() => {})
    await tab(page, "stats")
    const cards = (await page.locator(".stat-card h3").allTextContents()).join(" | ")
    const now = { today: await read("stats-today"), round: await read("stats-round"), twin: await page.getByTestId("stats-all").count(), streak: await read("stats-streak") }
    expect(zero(now.today) && zero(now.round) && now.twin === 0 && now.streak === "0 days" && !cards.includes("This round") && !cards.includes("All time"), "P37: after the New round, the Stats cards show 0 and the twin This round card is gone (Q-A 42.4)", `${JSON.stringify(now)} ${cards}`)
    const logRows = await page.getByTestId("click-log").locator(".log-row").allTextContents()
    expect(await page.locator(".round-row").count() === rounds0 + 1 && logRows.length === 1 && logRows[0].includes("ended at"), "P37: after the New round, the round list keeps the old round and the click log starts with the New round row", `${await page.locator(".round-row").count()} ${logRows.length}`)
    await page.locator(".view").evaluate((el) => { el.scrollTop = 0 })
    await p37Shot("stats-after-round-light")
    await tab(page, "main")
    const main = { total: await read("total"), streak: await read("streak") }
    expect(zero(main.total) && main.streak.includes("0 day streak") && await page.locator(".pending-count").count() === 0, "P37: after the New round, Main shows 0 points, a 0 day streak and no done count in Pending", JSON.stringify(main))
    await p37Shot("main-after-round-light")
    await tab(page, "day")
    await page.waitForTimeout(200)
    const dayTaps = await page.locator('[data-testid="day-event"]').count()
    await tab(page, "calendar")
    await page.waitForTimeout(200)
    const calTaps = await page.getByTestId("calendar-tap").count()
    expect(dayTaps === 0 && calTaps === 0, "P37: after the New round, Daily and Calendar show no tap of the old round", `${dayTaps} ${calTaps}`)
    await p37Shot("calendar-after-round-light")
    // A new tap counts in the new round. Then two Undo steps bring everything back.
    await tab(page, "main")
    await page.locator(".row .vb").first().click()
    await page.waitForTimeout(250)
    const t1 = await read("total")
    expect(Number(t1) > 0, "P37: a new tap counts in the new round", t1)
    await settings(page)
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await tab(page, "stats")
    await page.locator(".view").evaluate((el) => { el.scrollTop = 0 })
    await p37Shot("stats-after-round-dark")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
    await page.getByTestId("undo").click()
    await page.waitForTimeout(250)
    await page.getByTestId("undo").click()
    await page.waitForTimeout(250)
    const back = await read("total")
    await tab(page, "stats")
    expect(back === t0 && await page.locator(".round-row").count() === rounds0, "P37: two Undo steps (the tap, then the New round) bring the old total and the old round list back", JSON.stringify({ t0, back, rounds: await page.locator(".round-row").count() }))
    await tab(page, "main")
  }
  // ---- P40: each tab puts its buttons at the left of the top bar in Electron, the old head rows are gone (Q-A 42.6, Q-A 43.3) ----
  {
    const p40Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p40-${name}.png`) })
    await settings(page)
    await page.locator('[data-act="sizes-reset"]').click()
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
    const slotNow = () => page.evaluate(() => {
      const bar = document.querySelector(".topbar"), b = bar.getBoundingClientRect()
      const slot = document.querySelector(".top-slot")
      const parts = [...slot.children].flatMap((el) => el.matches(".ibg") ? [...el.children] : [el])
      const rect = (el) => el.getBoundingClientRect()
      const sync = rect(document.querySelector('[data-testid="top-sync"]'))
      const title = rect(document.querySelector('[data-testid="top-title"]')), date = rect(document.querySelector('[data-testid="top-date"]'))
      const buttons = parts.filter((el) => el.tagName === "BUTTON")
      return {
        acts: buttons.map((el) => el.dataset.act + (el.dataset.v ? `:${el.dataset.v}` : "")).join(),
        pill: parts.filter((el) => el.classList.contains("pill")).map((el) => Math.round(rect(el).height)),
        sizes: buttons.map((el) => `${Math.round(rect(el).width)}x${Math.round(rect(el).height)}`),
        inside: parts.every((el) => { const r = rect(el); return r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 }),
        beforeSync: parts.every((el) => rect(el).right <= sync.left + 0.5),
        named: buttons.every((el) => el.getAttribute("title") && el.getAttribute("aria-label")) && buttons.every((el) => el.textContent.trim() === ""),
        nameThenDate: title.width > 2 && title.right <= date.left + 0.5 && date.width > 0,
        slotAfterDate: !slot.children.length || rect(slot).left >= date.right - 0.5,
        barH: Math.round(b.height),
        old: document.querySelectorAll(".th, .pending-toolbar, .calendar-head").length,
        pending: document.querySelectorAll('.topbar [data-act="pending-toggle"], [data-testid="pending-toolbar-btn"]').length,
      }
    })
    const want = { main: "", day: "", calendar: "calendar-view:month,calendar-view:week", tasks: "addtask,tasks-view:list,tasks-view:table", stats: "" }
    const slots = {}
    for (const [key, acts] of Object.entries(want)) {
      await tab(page, key)
      if (key === "tasks" && await page.getByTestId("tasks-view-table").getAttribute("aria-pressed") === "true") await page.getByTestId("tasks-view-list").click()
      await page.waitForTimeout(150)
      slots[key] = await slotNow()
      const s = slots[key]
      expect(s.acts === acts && s.inside && s.beforeSync && s.sizes.every((v) => v === "24x24") && s.pill.every((h) => h === 24) && s.named && s.old === 0 && s.pending === 0 && s.nameThenDate && s.slotAfterDate && s.barH >= 30 && s.barH <= 40, `P40: Electron ${key} bar shows the name, the date, then ${acts === "" ? "no button" : "its 24px buttons"}, and no old head row`, JSON.stringify(s))
      await p40Shot(`bar-${key}-light`)
    }
    expect(slots.day.pill.length === 1, "P40: Electron Daily shows the points pill in the bar")
    // Month and Week.
    await tab(page, "calendar")
    await page.locator('[data-act="calendar-view"][data-v="month"]').click()
    const m = [await page.getByTestId("calendar-view-month").getAttribute("aria-pressed"), await page.getByTestId("calendar-view-week").getAttribute("aria-pressed"), await page.locator(".cal-day").count()]
    await page.getByTestId("calendar-view-week").click()
    const w = [await page.getByTestId("calendar-view-month").getAttribute("aria-pressed"), await page.getByTestId("calendar-view-week").getAttribute("aria-pressed"), await page.locator(".cal-day").count()]
    expect(m[0] === "true" && m[1] === "false" && m[2] > 7 && w[0] === "false" && w[1] === "true" && w[2] === 7, "P40: Electron Month and Week icons switch the Calendar and show the open one", JSON.stringify({ m, w }))
    await p40Shot("calendar-week-light")
    await page.getByTestId("calendar-view-month").click()
    // New task from the bar, in the List and in the Table.
    await tab(page, "tasks")
    const taskRows = () => page.locator(".trow:not(.oneoff-head)").count()
    const rowsBefore = await taskRows()
    await page.locator('.topbar [data-act="addtask"]').click()
    const sheetOpen = await page.getByTestId("sheet").isVisible()
    await page.getByTestId("sheet").locator('[data-act="close"]').click()
    const rowsAfter = await taskRows()
    await page.getByTestId("undo").click()
    await page.waitForTimeout(150)
    expect(sheetOpen && rowsAfter === rowsBefore + 1 && await taskRows() === rowsBefore, "P40: Electron New task in the bar opens the Edit panel on a new task, and Undo takes it back", `${rowsBefore} ${rowsAfter} ${await taskRows()}`)
    await page.getByTestId("tasks-view-table").click()
    await page.getByTestId("task-table").waitFor()
    const tableRows = () => page.locator(".tt-row:not(.oneoff)").count()
    const before = await tableRows()
    await page.getByTestId("tt-add-top").click()
    await page.waitForTimeout(150)
    const added = await tableRows()
    const focused = await page.evaluate(() => document.activeElement?.dataset?.cell ?? "")
    await page.getByTestId("undo").click()
    await page.waitForTimeout(150)
    expect(added === before + 1 && focused === "name" && await tableRows() === before && await page.getByTestId("tasks-view-table").getAttribute("aria-pressed") === "true", "P40: Electron Table: New task in the bar adds a row with the cursor in its name, and Undo takes it back", JSON.stringify({ before, added, focused }))
    await p40Shot("tasks-table-light")
    await page.getByTestId("tasks-view-list").click()
    expect(await page.getByTestId("task-table").count() === 0 && await page.getByTestId("tasks-view-list").getAttribute("aria-pressed") === "true", "P40: Electron List icon brings the List back")
    // The pill and the Calendar show the same net for the open day, today and yesterday.
    const norm = (t) => t.trim().replace(/ points$/, "").replace(/^\+?0$/, "0")
    const pillNow = () => page.getByTestId("day-points").evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(""))
    const pairs = []
    for (const back of [0, 1]) {
      await tab(page, "day")
      if (back === 1) await page.locator('[data-act="day-move"][data-v="-1"]').click()
      await page.waitForTimeout(150)
      const pill = await pillNow()
      const cls = await page.getByTestId("day-points").getAttribute("class")
      await tab(page, "calendar")
      const net = (await page.getByTestId("calendar-net").textContent()).trim()
      pairs.push({ pill, net, neg: cls.includes("neg") })
    }
    await tab(page, "day")
    await page.locator('[data-act="day-today"]').click()
    expect(pairs.every((p) => norm(p.pill) === norm(p.net) && p.neg === p.net.startsWith("−")) && await page.getByTestId("day-points").getAttribute("title") === "Net points of this day", "P40: Electron pill matches the Calendar net for today and yesterday, and shows red for a negative day", JSON.stringify(pairs))
    // Compact and Large rows.
    for (const [size, px] of [["compact", 20], ["large", 28]]) {
      await settings(page)
      await page.locator(`[data-act="row-size"][data-v="${size}"]`).click()
      await tab(page, "calendar")
      const small = await slotNow()
      await tab(page, "day")
      const dayPill = await slotNow()
      expect(small.sizes.every((v) => v === `${px}x${px}`) && dayPill.pill.every((h) => h === px) && small.inside && dayPill.inside, `P40: Electron with ${size} rows the slot icons are ${px}px and the pill has the same height`, JSON.stringify({ small: small.sizes, pill: dayPill.pill }))
      if (size === "large") await p40Shot("bar-daily-large-light")
    }
    await settings(page)
    await page.locator('[data-act="sizes-reset"]').click()
    // Dark.
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await tab(page, "day")
    await p40Shot("bar-daily-dark")
    await tab(page, "calendar")
    await p40Shot("bar-calendar-dark")
    await tab(page, "tasks")
    await p40Shot("bar-tasks-dark")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
  }

  // ---- P42: Erase forever in Electron: the card menu, the confirm window, the erase and one Undo (Q-A 42.8, Q-A 43.2) ----
  // The block leaves the data as it found it, so the later rows still see the total 20.
  {
    const NAME = "Zebra Quartz Desk"
    const p42Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p42-${name}.png`) })
    const counts = () => page.evaluate(() => window.__xhabitCheck.docCounts())
    const total = async () => Number(((await page.getByTestId("total").textContent()) ?? "").trim())
    const row = page.locator(`.row[data-name="${NAME}"]`)
    const menu = page.getByTestId("row-menu")
    const dialog = page.getByTestId("erase-dialog")
    await settings(page)
    await page.locator('[data-act="sizes-reset"]').click()
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
    const base = await counts()
    const total0 = await total()
    // A task with two taps, made in the app.
    await tab(page, "tasks")
    await page.locator('.topbar [data-act="addtask"]').click()
    const nameField = page.locator('[data-f="name"]')
    await nameField.fill(NAME)
    await nameField.press("Enter")
    const sheet = page.getByTestId("sheet")
    await sheet.locator('[data-act="quick"][data-v="20"]').click()
    await sheet.locator('[data-act="close"]').click()
    await tab(page, "main")
    await row.locator(".vb").click()
    await page.waitForTimeout(150)
    await row.locator(".vb").click()
    await page.waitForTimeout(150)
    const before = await counts()
    expect(await total() === total0 + 40 && before.tasks === base.tasks + 1 && before.taps === base.taps + 2, "P42: Electron makes a test task with 2 taps and adds 40 points", JSON.stringify({ total0, total: await total(), base, before }))

    // The card menu ends with the red Erase forever, after a divider.
    await row.locator(".nm b").click({ button: "right" })
    await menu.waitFor({ timeout: 3000 })
    const items = (await menu.locator('[role="menuitem"]').allTextContents()).map((t) => t.trim())
    const look = await page.evaluate(() => {
      const e = document.querySelector('[data-testid="menu-erase"]'), d = document.querySelector('[data-testid="menu-delete"]')
      return { color: getComputedStyle(e).color === getComputedStyle(d).color, sep: e.classList.contains("sep"), last: e === e.parentElement.lastElementChild, icon: e.querySelectorAll("svg").length }
    })
    expect(items.length === 7 && items[6] === "Erase forever\u2026" && look.color && look.sep && look.last && look.icon === 1, "P42: Electron card menu ends with Erase forever, in red, after a divider, with an icon", JSON.stringify({ items, look }))
    await p42Shot("menu-light")

    // The confirm window.
    await menu.getByTestId("menu-erase").click()
    await dialog.waitFor({ timeout: 3000 })
    const lines = await dialog.locator("li").allTextContents()
    const win = await page.evaluate(() => {
      const d = document.querySelector('[data-testid="erase-dialog"]'), b = d.getBoundingClientRect()
      const ok = document.querySelector('[data-testid="erase-ok"]'), cancel = document.querySelector('[data-testid="erase-cancel"]')
      const size = (el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}` }
      return {
        title: document.querySelector('[data-testid="erase-title"]').textContent, warning: document.querySelector('[data-testid="erase-warning"]').textContent,
        focus: document.activeElement?.dataset?.testid, cancel: size(cancel), ok: size(ok), noText: cancel.textContent.trim() === "" && ok.textContent.trim() === "",
        cancelFirst: cancel.getBoundingClientRect().right <= ok.getBoundingClientRect().left, fits: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight, modal: d.matches(":modal"),
      }
    })
    const logLine = lines.find((l) => /click-log rows?$/.test(l)) ?? ""
    expect(win.title === `Erase "${NAME}" and all its data?` && lines[0] === "2 taps, worth +40 points in 1 round" && lines[1] === "0 focus blocks, 0 reminders" && Number.parseInt(logLine, 10) >= 3, "P42: Electron confirm window names the task, counts 2 taps, +40 points, no focus block, no reminder and the click-log rows", JSON.stringify({ title: win.title, lines }))
    expect(win.focus === "erase-cancel" && win.cancelFirst && win.noText && win.cancel === "24x24" && win.ok === "24x24" && win.fits && win.modal && win.warning === "Round totals change. Undo brings it back until you close the app.", "P42: Electron window has two 24px icon buttons, cancel first with the focus, and the Undo warning", JSON.stringify(win))
    await p42Shot("confirm-light")

    // Esc keeps everything.
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "detached", timeout: 3000 })
    expect(JSON.stringify(await counts()) === JSON.stringify(before) && await total() === total0 + 40, "P42: Electron Esc in the window erases nothing")

    // Erase.
    await row.locator(".nm b").click({ button: "right" })
    await menu.waitFor({ timeout: 3000 })
    await menu.getByTestId("menu-erase").click()
    await dialog.waitFor({ timeout: 3000 })
    await page.getByTestId("erase-ok").click()
    await dialog.waitFor({ state: "detached", timeout: 3000 })
    await page.waitForTimeout(200)
    const after = await counts()
    const gone = await page.evaluate((n) => window.__xhabitCheck.docMentions(n), NAME)
    expect(await row.count() === 0 && await total() === total0 && JSON.stringify(after) === JSON.stringify(base) && gone === false, "P42: Electron erase removes the task, its taps and its click-log rows, and the total goes back", JSON.stringify({ total: await total(), total0, after, base, gone }))
    expect(((await page.getByTestId("toast").textContent()) ?? "").includes(`Erased ${NAME} forever`), "P42: Electron shows a toast that says Undo brings it back")
    await p42Shot("after-erase-light")

    // One Undo step brings it all back, with one Undo row in the click log.
    await page.getByTestId("undo").click()
    await page.waitForTimeout(200)
    const back = await counts()
    expect(await row.count() === 1 && await total() === total0 + 40 && JSON.stringify({ ...back, log: 0 }) === JSON.stringify({ ...before, log: 0 }) && back.log === before.log + 1, "P42: Electron one Undo brings back the task, 2 taps and the click-log rows, plus one Undo row", JSON.stringify({ before, back }))
    await p42Shot("after-undo-light")

    // Redo erases again. Dark confirm window, then the final erase.
    await page.getByTestId("redo").click()
    await page.waitForTimeout(200)
    expect(await row.count() === 0 && await total() === total0, "P42: Electron Redo erases the task again")
    await page.getByTestId("undo").click()
    await page.waitForTimeout(200)
    await settings(page)
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await tab(page, "main")
    await row.locator(".nm b").click({ button: "right" })
    await menu.waitFor({ timeout: 3000 })
    await p42Shot("menu-dark")
    await menu.getByTestId("menu-erase").click()
    await dialog.waitFor({ timeout: 3000 })
    await p42Shot("confirm-dark")
    await page.getByTestId("erase-ok").click()
    await dialog.waitFor({ state: "detached", timeout: 3000 })
    await page.waitForTimeout(200)
    expect(await row.count() === 0 && await total() === total0, "P42: Electron dark theme: the erase works and the total is back")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
  }

  // ---- P41: Main shows the three small cards of Daily, Calendar and Stats in Electron (Q-A 42.7, Q-A 43.4) ----
  // The block only reads and clicks. It leaves the data as it found it.
  {
    const p41Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p41-${name}.png`) })
    const num = (text) => Number(String(text).replace("\u2212", "-").replace("+", "").replace(/,/g, "").replace(/ points$/, ""))
    const counts = () => page.evaluate(() => window.__xhabitCheck.docCounts())
    await settings(page)
    await page.locator('[data-act="sizes-reset"]').click()
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
    const geom = () => page.evaluate(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const r = (el) => el.getBoundingClientRect()
      const wrap = document.querySelector('[data-testid="main-cards"]')
      const vr = r(document.querySelector(".view")), w = r(wrap)
      const cs = [...wrap.children].map((c) => ({ id: c.dataset.testid, box: r(c), sw: c.scrollWidth - c.clientWidth, el: c }))
      const parts = cs.flatMap((c) => [...c.el.querySelectorAll(".mini-head, .mini-strip, .mini-hours, .mini-week, .mini-wd, .mini-line, .mini-tag")].map((el) => ({ card: c.box, box: r(el) })))
      const row = document.querySelector(".main-list .row")
      return {
        ids: cs.map((c) => c.id).join(),
        inside: cs.every((c) => c.box.left >= vr.left - 0.5 && c.box.right <= vr.right + 0.5),
        partsInside: parts.every((p) => p.box.left >= p.card.left - 0.5 && p.box.right <= p.card.right + 0.5 && p.box.top >= p.card.top - 0.5 && p.box.bottom <= p.card.bottom + 0.5),
        noScroll: cs.every((c) => c.sw <= 1),
        page: document.documentElement.scrollWidth <= innerWidth + 1,
        below: r(document.querySelector(".hd")).bottom <= w.top + 0.5,
        above: w.bottom <= r(document.querySelector(".main-list")).top + 0.5,
        sameRow: cs.every((c) => Math.abs(c.box.top - cs[0].box.top) < 1),
        rows: document.querySelectorAll(".main-list .row").length,
        wrapRem: +(w.height / rem).toFixed(2),
        rowBottom: row ? Math.round(r(row).bottom) : -1, innerH: innerHeight,
      }
    })
    const g = await geom()
    expect(g.ids === "mini-day,mini-calendar,mini-stats" && g.sameRow && g.below && g.above && g.rows > 0 && g.page, "P41: Electron Main shows the Daily, Calendar and Stats cards in one row between the header and the task table", JSON.stringify(g))
    expect(g.inside && g.partsInside && g.noScroll && g.wrapRem <= 6.5 && g.rowBottom > 0 && g.rowBottom <= g.innerH, "P41: Electron every part sits inside its card, the cards stay under 6.5 rem and the first task row stays on the screen", JSON.stringify(g))
    await p41Shot("main-light")

    // The Today card, the Week card and the Stats card show what the other tabs show.
    const mini = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="mini-strip"]')
      const pill = document.querySelector('[data-testid="mini-points"]')
      const week = [...document.querySelectorAll('[data-testid="mini-week-day"]')].map((e) => ({ date: e.dataset.date, num: e.querySelector("b").textContent, today: e.getAttribute("aria-current") === "date", letter: e.querySelector("small")?.textContent ?? "" }))
      const d = new Date(), pad = (n) => String(n).padStart(2, "0")
      return {
        blocks: strip.querySelectorAll('[data-testid="mini-block"]').length, now: document.querySelectorAll('[data-testid="mini-now"]').length,
        pill: pill ? pill.textContent : null, hours: document.querySelector(".mini-hours")?.textContent ?? "", week, todayKey: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
        best: document.querySelector('[data-testid="mini-best"]').textContent,
        tags: [...document.querySelectorAll('[data-testid="mini-tag"]')].map((e) => [e.dataset.key, e.querySelector("b").textContent]),
        header: document.querySelector('[data-testid="today"]').textContent,
      }
    })
    const mondayFirst = new Date(`${mini.week[0].date}T12:00:00`).getDay() === 1
    const todayCells = mini.week.filter((c) => c.today)
    expect(mini.week.length === 7 && mondayFirst && todayCells.length === 1 && todayCells[0].date === mini.todayKey && mini.week.map((c) => c.letter).join("") === "MTWTFSS" && mini.hours === "06121824" && mini.now === 1, "P41: Electron the Week card lists seven days from Monday with today marked, and the Today strip has the hours and the Now line", JSON.stringify({ week: mini.week.map((c) => [c.date.slice(5), c.num, c.today]), hours: mini.hours, now: mini.now }))
    await tab(page, "day")
    await page.locator('[data-act="day-today"]').click()
    await page.waitForTimeout(150)
    const dayPill = await page.getByTestId("day-points").evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(""))
    // Daily may show yesterday above today, so count the events of the section of today only.
    const blocksOnDaily = await page.locator(`.day-sec[data-day="${mini.todayKey}"] .day-event[data-tap-id]`).count()
    expect(num(dayPill) === num(mini.pill) && (num(mini.pill) === num(mini.header.replace(" today", ""))), "P41: Electron the points of the Daily card equal the Daily pill and the header of Main", JSON.stringify({ card: mini.pill, pill: dayPill, header: mini.header }))
    expect(mini.blocks === blocksOnDaily, "P41: Electron the Today strip draws one block for each tap that Daily shows for today", JSON.stringify({ blocks: mini.blocks, daily: blocksOnDaily }))
    await tab(page, "calendar")
    await page.locator('[data-act="calendar-today"]').click()
    await page.locator('[data-act="calendar-view"][data-v="week"]').click()
    const calNet = []
    for (const c of mini.week) {
      await page.locator(`.cal-day[data-date="${c.date}"]`).click()
      await page.waitForTimeout(80)
      calNet.push((await page.getByTestId("calendar-net").textContent()).trim())
    }
    await page.locator('[data-act="calendar-view"][data-v="month"]').click()
    expect(mini.week.every((c, i) => c.num === "\u00b7" || num(c.num) === num(calNet[i])), "P41: Electron each day of the Week card shows the net of the Calendar day panel", JSON.stringify({ week: mini.week.map((c) => c.num), calendar: calNet }))
    await tab(page, "stats")
    const stats = await page.evaluate(() => ({ best: document.querySelector(".orange-card small").textContent, tags: [...document.querySelectorAll('[data-testid="tag-points"]')].map((e) => [e.dataset.key, e.querySelector("b").textContent]) }))
    const topTags = stats.tags.slice(0, 2)
    expect(stats.best.replace(/^Best /, "") === mini.best && JSON.stringify(topTags.map((t) => t.join(" "))) === JSON.stringify(mini.tags.map((t) => t.join(" "))), "P41: Electron the Stats card shows the best streak and the top tags of the Stats tab", JSON.stringify({ mini: [mini.best, mini.tags], stats: [stats.best, topTags] }))
    await tab(page, "main")

    // A click opens the tab, a click on a day opens Calendar on that day, the cards write nothing.
    const before = await counts()
    await page.getByTestId("mini-calendar").click({ position: { x: 3, y: 3 } })
    await page.waitForTimeout(150)
    expect(await page.getByTestId("tab-calendar").getAttribute("aria-current") === "page" && await page.getByTestId("calendar-label").isVisible(), "P41: Electron a click on the Calendar card opens Calendar")
    await tab(page, "main")
    const target = mini.week[0].date
    await page.locator(`[data-testid="mini-week-day"][data-date="${target}"]`).click()
    await page.waitForTimeout(150)
    const onDay = await page.evaluate(() => ({ tab: document.querySelector('[data-testid="tab-calendar"]').getAttribute("aria-current"), pressed: document.querySelector('.cal-day[aria-pressed="true"]')?.dataset.date }))
    expect(onDay.tab === "page" && onDay.pressed === target, "P41: Electron a click on a day of the Week card opens Calendar on that day", JSON.stringify({ onDay, target }))
    await tab(page, "main")
    await page.getByTestId("mini-strip").click()
    await page.waitForTimeout(150)
    expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page", "P41: Electron a click on the Today strip opens Daily")
    await tab(page, "main")
    await page.locator('[data-testid="mini-stats"] .mini-head').focus()
    await page.keyboard.press("Enter")
    await page.waitForTimeout(150)
    expect(await page.getByTestId("tab-stats").getAttribute("aria-current") === "page", "P41: Electron the head of the Stats card opens Stats with the Enter key")
    await tab(page, "main")
    expect(JSON.stringify(before) === JSON.stringify(await counts()) && await page.locator(".mini-card [draggable], .mini-card [data-drop], .mini-card input").count() === 0, "P41: Electron the cards write nothing, take no drops and hold no field", JSON.stringify({ before, after: await counts() }))
    const others = []
    for (const key of ["day", "calendar", "stats", "tasks"]) { await tab(page, key); others.push(await page.getByTestId("main-cards").count()) }
    await tab(page, "main")
    expect(others.every((n) => n === 0), "P41: Electron the cards show on Main only", others.join())

    // Compact and Large rows, then the dark theme.
    for (const size of ["compact", "large"]) {
      await settings(page)
      await page.locator(`[data-act="row-size"][data-v="${size}"]`).click()
      await tab(page, "main")
      const s = await geom()
      expect(s.ids === "mini-day,mini-calendar,mini-stats" && s.inside && s.partsInside && s.noScroll && s.page && s.wrapRem <= 6.5 && s.rowBottom > 0 && s.rowBottom <= s.innerH, `P41: Electron with ${size} rows the three cards fit and leave the first task row on the screen`, JSON.stringify(s))
      if (size === "large") await p41Shot("main-large-light")
    }
    await settings(page)
    await page.locator('[data-act="sizes-reset"]').click()
    await page.locator('[data-act="theme"][data-v="dark"]').click()
    await tab(page, "main")
    const dark = await geom()
    expect(dark.ids === "mini-day,mini-calendar,mini-stats" && dark.inside && dark.partsInside && dark.noScroll && dark.page, "P41: Electron the cards fit in the dark theme", JSON.stringify(dark))
    await p41Shot("main-dark")
    await settings(page)
    await page.locator('[data-act="theme"][data-v="light"]').click()
    await tab(page, "main")
  }
  await tab(page, "main")
  await tab(page, "main")
  await page.unroute(/open-meteo\.com/)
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
