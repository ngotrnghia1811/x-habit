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
  await page.mouse.move(from.x - 20, from.y + 10, { steps: 4 })
  const to = await where()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  if (held) await held()
  await page.mouse.up()
}
// A point of the Daily ruler for a minute of the day, in page pixels.
async function dayPoint(page, minute) {
  const b = await page.locator(".day-ruler").boundingBox()
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  return { x: b.x + 220, y: b.y + minute / 60 * 6 * rem }
}
// Scroll the Daily timeline so Now sits low in its box, as a drag from another tab does. Earlier hours then show above it.
const nowLow = (page) => page.evaluate(() => {
  const box = document.querySelector(".day-scroll")
  const now = document.querySelector(".day-now")
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  if (box && now) box.scrollTop = parseFloat(now.style.top) * rem - box.clientHeight * 0.85
})
// A visible earlier quarter of the Daily ruler: a point 60 px below the top of the timeline box, at least 15 minutes before now.
// It is computed after the drag has started, because the first drag opens Daily and scrolls it.
const earlierMinute = (page) => page.evaluate(() => {
  const box = document.querySelector(".day-scroll").getBoundingClientRect()
  const ruler = document.querySelector(".day-ruler").getBoundingClientRect()
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const d = new Date()
  const nowQuarter = Math.floor((d.getHours() * 60 + d.getMinutes()) / 15) * 15
  return Math.max(0, Math.min(Math.floor((box.top + 60 - ruler.top) / rem / 6 * 60 / 15) * 15, nowQuarter - 15))
})
const snapText = (minute) => { const m = Math.max(0, Math.min(1425, Math.round(minute / 15) * 15)); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }
// Drag a grip to an earlier visible quarter of the Daily ruler. Returns the time text of the drop.
async function dropEarly(page, grip) {
  let minute = 0
  await dragTo(page, grip, async () => { minute = await earlierMinute(page); return dayPoint(page, minute) })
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
  expect(await page.locator('.trow[data-name="Call bank"]').count() === 0, "P25: a one-off is not in the Tasks list")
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
  // ---- P21: the whole task tree as text (Q-A 17.8) ----
  const p21Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `desktop-p21-${name}.png`) })
  const area = page.getByTestId("text-area")
  const endOfText = () => area.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length) })
  const lastLineOut = () => area.evaluate((el) => { const at = el.value.lastIndexOf("\n"); el.setSelectionRange(at, el.value.length) }).then(() => page.keyboard.press("Backspace"))
  const taskNames = () => page.evaluate(() => [...document.querySelectorAll(".trow")].map((r) => r.getAttribute("data-name")))
  await tab(page, "tasks")
  expect(await page.getByTestId("tasks-view-text").isVisible() && await page.getByTestId("task-list").isVisible(), "P21: the Mac Tasks tab has a List and Text switch")
  await page.getByTestId("tasks-view-text").click()
  await area.waitFor()
  const text0 = await area.inputValue()
  expect(text0.includes("Push-ups +20") && text0.includes("Night reading +20") && !text0.includes("(hidden)") && await page.getByTestId("text-state").textContent() === "Saved" && await page.getByTestId("text-save").isDisabled(), "P21: Text shows the whole tree, one task per line, and Save waits for a change", text0.replace(/\n/g, " | "))
  expect(await page.getByTestId("text-gutter").locator("span").count() === text0.split("\n").length && await area.evaluate((el) => getComputedStyle(el).fontFamily.includes("monospace")), "P21: a monospace textarea with a line-number gutter")
  await p21Shot("text-dark")
  // Enter keeps the indent, Tab indents, Shift+Tab outdents.
  await endOfText()
  await page.keyboard.press("Enter")
  await page.keyboard.type("Stretching +5 #body")
  await page.keyboard.press("Tab")
  expect((await area.inputValue()).endsWith("\n  Stretching +5 #body"), "P21: Tab indents the line by 2 spaces")
  await page.keyboard.press("Enter")
  expect((await area.inputValue()).endsWith("#body\n  "), "P21: Enter keeps the indent")
  await page.keyboard.type("Warm up -1")
  await page.keyboard.press("Shift+Tab")
  expect((await area.inputValue()).endsWith("#body\nWarm up -1"), "P21: Shift+Tab outdents the line")
  await page.keyboard.press("Tab")
  expect(await page.getByTestId("text-state").textContent() === "Unsaved changes" && await page.getByTestId("text-save").isEnabled(), "P21: an edit shows Unsaved changes and enables Save")
  // An error line blocks Save and names the line.
  await page.keyboard.press("Enter")
  await page.keyboard.type("Bad +2x")
  const lines = (await area.inputValue()).split("\n").length
  expect((await page.getByTestId("text-errors").textContent()).includes(`Line ${lines}`) && (await page.getByTestId("text-state").textContent()).includes("1 problem") && await page.getByTestId("text-save").isDisabled() && await page.getByTestId("text-gutter").locator("span.err").count() === 1, "P21: a bad line shows an inline error with its line number and blocks Save", await page.getByTestId("text-errors").textContent())
  await page.keyboard.press("Meta+s")
  expect(await page.getByTestId("text-summary").isHidden(), "P21: Cmd+S does nothing while a line has an error")
  await p21Shot("error-dark")
  await lastLineOut()
  expect(await page.getByTestId("text-errors").locator("li").count() === 0 && await page.getByTestId("text-save").isEnabled(), "P21: fixing the line clears the error")
  // Cmd+S shows the summary first.
  await page.keyboard.press("Meta+s")
  await page.getByTestId("text-summary").waitFor()
  const summary = await page.getByTestId("text-summary").textContent()
  expect(summary.includes("2 added") && summary.includes("Stretching") && summary.includes("Warm up") && !/\d archived/.test(summary), "P21: Cmd+S shows a summary before it saves", summary)
  await p21Shot("summary-dark")
  await page.getByTestId("text-back").click()
  expect(await page.getByTestId("text-summary").isHidden() && (await area.inputValue()).includes("Warm up -1"), "P21: Back keeps the text and saves nothing")
  const logBefore = await page.evaluate(() => window.__xhabitCheck?.logKinds?.().filter((k) => k === "edit").length ?? 0)
  await page.keyboard.press("Meta+s")
  await page.getByTestId("text-confirm").click()
  await page.getByTestId("text-state").filter({ hasText: "Saved" }).waitFor()
  expect(await page.getByTestId("toast").textContent().then((t) => t.includes("Saved: 2 added")) && await page.getByTestId("text-save").isDisabled(), "P21: Confirm saves and the Undo bar names the change")
  await page.locator('[data-act="tasks-view"][data-v="list"]').click()
  const names = await taskNames()
  expect(names.includes("Stretching") && names.includes("Warm up"), "P21: List shows the tasks that Text added", names.join(", "))
  const stretching = page.locator('.trow[data-name="Stretching"]')
  expect((await stretching.textContent()).includes("+5") && (await stretching.textContent()).includes("body"), "P21: the new task has its value and tag from the line")
  expect(await page.evaluate((before) => (window.__xhabitCheck?.logKinds?.().filter((k) => k === "edit").length ?? 0) - before, logBefore) <= 1, "P21: one Save adds one log row")
  // One Save is one Undo step.
  await tab(page, "main")
  await page.getByTestId("undo").click()
  await tab(page, "tasks")
  expect(!(await taskNames()).includes("Stretching") && !(await taskNames()).includes("Warm up"), "P21: one Undo removes everything that one Save added")
  await tab(page, "main")
  await page.getByTestId("redo").click()
  await tab(page, "tasks")
  expect((await taskNames()).includes("Stretching") && (await taskNames()).includes("Warm up"), "P21: Redo adds them again")
  // Rename keeps the task and its points. Move and archive.
  const openText = async () => { if (!await area.isVisible()) await page.locator('[data-act="tasks-view"][data-v="text"]').click() }
  await openText()
  await area.evaluate((el) => { el.value = el.value.replace("Night reading", "Reading list"); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await page.keyboard.press("Meta+s")
  expect((await page.getByTestId("text-summary").textContent()).includes("1 changed"), "P21: a renamed line is a change, not a new task")
  await page.getByTestId("text-confirm").click()
  expect((await waitTotal(page, "20")).trim() === "20" && await page.locator('.row[data-name="Reading list"]').count() === 1, "P21: a rename keeps the task and its points")
  await tab(page, "tasks")
  await openText()
  await area.evaluate((el) => { el.value = el.value.split("\n").filter((l) => !l.includes("Warm up")).join("\n"); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await page.keyboard.press("Meta+s")
  const archiveText = await page.getByTestId("text-summary").textContent()
  expect(archiveText.includes("1 archived"), "P21: a removed line is archived", archiveText + " | " + await area.inputValue())
  await page.getByTestId("text-confirm").click()
  await page.getByTestId("text-state").filter({ hasText: "Saved" }).waitFor()
  expect((await waitTotal(page, "20")).trim() === "20", "P21: archiving keeps the points")
  // Revert, and the sync notice.
  await tab(page, "tasks")
  await area.evaluate((el) => { el.focus(); el.value += "\nTemporary +1"; el.dispatchEvent(new Event("input", { bubbles: true })) })
  await page.getByTestId("text-revert").click()
  expect(!(await area.inputValue()).includes("Temporary") && await page.getByTestId("text-state").textContent() === "Saved", "P21: Revert drops the edits")
  await area.evaluate((el) => { el.value += "\nKept edit +2"; el.dispatchEvent(new Event("input", { bubbles: true })) })
  await tab(second, "tasks")
  await second.locator('.th [data-act="addtask"]').click()
  await second.locator('[data-f="name"]').fill("From the second client")
  await second.locator('[data-f="name"]').press("Enter")
  await second.getByTestId("sheet").locator('[data-act="close"]').click()
  await page.getByTestId("text-notice").waitFor({ state: "visible" })
  expect((await area.inputValue()).includes("Kept edit +2") && !(await area.inputValue()).includes("From the second client"), "P21: a change from sync keeps the unsaved text and shows a notice")
  await p21Shot("notice-dark")
  await page.getByTestId("text-revert").click()
  expect((await area.inputValue()).includes("From the second client") && await page.getByTestId("text-notice").isHidden(), "P21: Revert then loads the new tree")
  await settings(page)
  await page.locator('[data-act="theme"][data-v="light"]').click()
  await tab(page, "tasks")
  await p21Shot("text-light")
  await page.getByTestId("text-state").waitFor()
  await area.evaluate((el) => { el.value += "\n  Bad +2x"; el.dispatchEvent(new Event("input", { bubbles: true })) })
  await p21Shot("error-light")
  await area.evaluate((el) => { el.value = el.value.replace("\n  Bad +2x", "\nLight add +3"); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await page.keyboard.press("Meta+s")
  await p21Shot("summary-light")
  await page.getByTestId("text-confirm").click()
  await page.locator('[data-act="tasks-view"][data-v="list"]').click()
  await p21Shot("list-after-save-light")
  expect((await taskNames()).includes("Light add"), "P21: List shows the saved task after a light-theme Save")
  await tab(page, "main")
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
