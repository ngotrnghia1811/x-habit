#!/usr/bin/env node
// The browser check of the hub and the sync (docs/manual.md, Checks).
//
// It builds packages/app, starts the real hub (packages/hub/src/server.ts) on
// the test ports 17067 and 17068 with a temp data folder, and drives two
// devices with Playwright:
// - the phone: a phone-size Chromium with touch (the Pixel 7 profile),
// - the Mac: a Mac-size WebKit (1280 x 800).
// Each device starts with an empty IndexedDB. The check prints one row per
// step and saves screenshots in check-logs/ as sync-<browser>-<step>.png.
// It prints PASS only when every step passed. A SKIP is not a pass.
//
// WHY stop the hub and not setOffline: Playwright WebKit cannot go offline
// with a service worker (x-pdf check notes).

import { execFileSync, spawn } from "node:child_process"
import crypto, { X509Certificate } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const LOG_DIR = path.join(ROOT, "check-logs")
const TLS_DIR = path.join(ROOT, ".tls")
// WHY these ports: the hub of the user runs on 17037 and 17038.
const HTTP_PORT = 17067
const HTTPS_PORT = 17068
const BASE = `http://127.0.0.1:${HTTP_PORT}`
const APP_URL = `${BASE}/index.html`

const failures = []
const skips = []

function report(status, name, detail = "") {
  console.log(`${status.padEnd(5)} ${name}${detail ? ` - ${detail}` : ""}`)
  if (status === "FAIL") failures.push(name)
  if (status === "SKIP") skips.push(name)
}

function expect(condition, name, detail = "") {
  report(condition ? "PASS" : "FAIL", name, detail)
  return condition
}

const firstLine = (error) => (error instanceof Error ? error.message.split("\n")[0] : String(error))

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)))
  })
}

// ---- the hub --------------------------------------------------------------------

const tmpBase = process.env.X_HABIT_TMP_DIR || os.tmpdir()
const dataDir = mkdtempSync(path.join(tmpBase, "x-habit-check-sync-"))
const roomFile = path.join(dataDir, "rooms", "x-habit.ybin")
let hub = null
let hubOutput = ""

async function startHub() {
  const env = { ...process.env, X_HABIT_HTTP_PORT: String(HTTP_PORT), X_HABIT_HTTPS_PORT: String(HTTPS_PORT), X_HABIT_DATA_DIR: dataDir, X_HABIT_PUSH_TICK_MS: "300", X_HABIT_PUSH_ALLOW_HTTP: "1" }
  const child = spawn("node", ["--import", "tsx", "packages/hub/src/server.ts"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout.on("data", (d) => (output += d))
  child.stderr.on("data", (d) => (output += d))
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)))
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (output.includes("is running")) {
      hub = { child, exited }
      hubOutput = output
      return
    }
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 100))])
    if (code !== null) throw new Error(`The hub stopped with code ${code}: ${output}`)
  }
  child.kill("SIGTERM")
  throw new Error(`The hub did not start in 20 seconds: ${output}`)
}

async function stopHub() {
  if (!hub) return
  const { child, exited } = hub
  hub = null
  // WHY SIGTERM: the hub writes the room before it stops.
  child.kill("SIGTERM")
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
  if (child.exitCode === null) child.kill("SIGKILL")
}

// ---- small network helpers ------------------------------------------------------

function get(url, options = {}) {
  const lib = url.startsWith("https:") ? https : http
  return new Promise((resolve, reject) => {
    const req = lib.get(url, options, (res) => {
      const chunks = []
      res.on("data", (c) => chunks.push(c))
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on("error", reject)
    req.setTimeout(5000, () => req.destroy(new Error(`no answer from ${url}`)))
  })
}

// The close code of a socket to a room, or the error text.
function roomCloseCode(room) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${HTTP_PORT}/sync/${room}`)
    const timer = setTimeout(() => resolve("no close in 5 s"), 5000)
    ws.addEventListener("close", (event) => {
      clearTimeout(timer)
      resolve(event.code)
    })
  })
}

// The HTTP status of a socket upgrade with a given Origin header.
function upgradeStatus(origin) {
  return new Promise((resolve) => {
    const req = http.request({
      host: "127.0.0.1",
      port: HTTP_PORT,
      path: "/sync/x-habit",
      headers: { connection: "Upgrade", upgrade: "websocket", origin, "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" },
    })
    req.on("response", (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on("upgrade", (res, socket) => {
      socket.destroy()
      resolve(res.statusCode)
    })
    req.on("error", (error) => resolve(error.message))
    req.end()
  })
}

function pngSize(bytes) {
  const signature = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
  return signature ? `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}` : "not a PNG"
}

// ---- the devices ----------------------------------------------------------------

// WHY: a stopped hub makes these network messages. They are expected.
const isExpectedNetworkLog = (text) =>
  /^WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/sync\/x-habit' failed/.test(text) ||
  /^Failed to load resource: (net::ERR_CONNECTION_REFUSED|Could not connect to the server)/.test(text) ||
  /Could not connect to the server/.test(text)

async function openDevice(label, browserType, contextOptions, phone) {
  const browser = await browserType.launch({ headless: true })
  const context = await browser.newContext(contextOptions)
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`))
  page.on("console", (m) => {
    // WHY: WebKit does not know the viewport key interactive-widget (Q-A 40.6). Chrome on Android uses it. The message is harmless.
    if (m.type() === "error" && !isExpectedNetworkLog(m.text()) && !/Viewport argument key "interactive-widget" not recognized/.test(m.text())) errors.push(`console error: ${m.text()}`)
  })
  const device = {
    label,
    browser,
    context,
    page,
    errors,
    step: (name) => `${label}: ${name}`,
    shot: (name) => page.screenshot({ path: path.join(LOG_DIR, `sync-${label}-${name}.png`) }),
    press: (locator) => (phone ? locator.tap() : locator.click()),
    total: async () => ((await page.getByTestId("total").textContent()) ?? "").trim(),
    tab: async (name) => {
      if (await page.getByTestId("settings-window").isVisible()) await device.press(page.locator('[data-act="settings-close"]'))
      await device.press(page.getByTestId(`tab-${name}`))
      await page.waitForTimeout(120)
    },
    // Waits until the Sync row shows the state. Returns the state it shows.
    syncState: async (state, timeout = 15_000) => {
      if (!await page.getByTestId("settings-window").isVisible()) {
        await device.tab("main")
        await device.press(page.locator('[data-act="settings"]:visible'))
      }
      await device.press(page.locator('[data-act="settings-section"][data-v="sync"]'))
      const dot = page.getByTestId("sync-state")
      await page.waitForSelector(`[data-testid="sync-state"][data-state="${state}"]`, { timeout }).catch(() => {})
      return dot.getAttribute("data-state")
    },
    // Waits until Main shows the total. Returns the total it shows.
    waitTotal: async (wanted, timeout = 15_000) => {
      await device.tab("main")
      await page.waitForFunction((w) => document.querySelector('[data-testid="total"]')?.textContent?.trim() === w, wanted, { timeout }).catch(() => {})
      return device.total()
    },
    tapTask: async (name, times) => {
      await device.tab("main")
      for (let i = 0; i < times; i++) {
        await device.press(page.locator(`.row[data-name="${name}"] .vb`))
        await page.waitForTimeout(150)
      }
    },
    roundCount: () => page.evaluate(() => window.__xhabitCheck.roundCount()),
    reconnect: () => page.evaluate(() => window.dispatchEvent(new Event("online"))),
  }
  await page.goto(APP_URL)
  await page.getByTestId("tab-main").waitFor()
  return device
}

async function makeTask(device, name) {
  const { page, press } = device
  await device.tab("tasks")
  await press(page.locator('.topbar [data-act="addtask"]'))
  const sheet = page.getByTestId("sheet")
  await sheet.waitFor()
  const field = page.locator('[data-f="name"]')
  await field.fill(name)
  await field.press("Enter")
  await page.waitForTimeout(120)
  await press(sheet.locator('[data-act="quick"][data-v="20"]'))
  await page.waitForTimeout(120)
  await press(sheet.locator('[data-act="close"]'))
  await page.waitForTimeout(120)
}

// ---- the run --------------------------------------------------------------------

const devicesOpen = []
try {
  mkdirSync(LOG_DIR, { recursive: true })
  for (const port of [HTTP_PORT, HTTPS_PORT]) {
    if (!(await portIsFree(port))) throw new Error(`Port ${port} is in use. Stop the other program first.`)
  }
  execFileSync("pnpm", ["--filter", "@x-habit/app", "build"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] })
  await startHub()
  const tlsOn = hubOutput.includes(`https://`)
  console.log(`Test hub on ${BASE}, data folder ${dataDir}, HTTPS ${tlsOn ? `on port ${HTTPS_PORT}` : "off (no .tls)"}`)
  expect(true, "the test hub starts with a temp data folder", `ports ${HTTP_PORT} and ${HTTPS_PORT}`)

  // ---- two devices load the app from the hub ----
  const phone = await openDevice("chromium", chromium, { ...devices["Pixel 7"] }, true)
  devicesOpen.push(phone)
  expect((await phone.syncState("synced")) === "synced", phone.step("loads the app from the hub and the Sync row shows Synced"))
  const mac = await openDevice("webkit", webkit, { viewport: { width: 1280, height: 800 } }, false)
  devicesOpen.push(mac)
  expect((await mac.syncState("synced")) === "synced", mac.step("loads the app from the hub and the Sync row shows Synced"))
  // The top bar shows the same state (Q-A 40.4).
  const barState = async (device, state) => device.page.waitForSelector(`[data-testid="top-sync"][data-state="${state}"]`, { state: "attached", timeout: 15_000 }).then(() => true, () => false)
  expect(await barState(phone, "synced") && await barState(mac, "synced"), "P34: the sync dot of the top bar shows Synced on both devices")
  const syncLine = ((await mac.page.getByTestId("sync-row").locator("small").textContent()) ?? "").trim()
  expect(syncLine === `Synced with 127.0.0.1:${HTTP_PORT}`, mac.step("the Sync row names the hub"), syncLine)
  await phone.shot("setting-synced")
  await mac.shot("setting-synced")
  const rounds = [await phone.roundCount(), await mac.roundCount()]
  expect(rounds[0] === 1 && rounds[1] === 1, "the second device takes Round 1 of the hub and makes no round of its own", `rounds ${rounds.join(" and ")}`)

  // ---- a task and taps on one device show on the other ----
  await makeTask(phone, "Push-ups")
  await makeTask(phone, "Daily drop")
  // ---- P25: a drop on a Daily hour logs a tap that syncs (Q-A 23.2). The check moves the round start back first. ----
  expect(await phone.page.evaluate(() => window.__xhabitCheck.ageRound(36 * 3_600_000)), phone.step("P25: the check moves the round start back"))
  await phone.tab("main")
  // The phone Pending is a floating panel over the tabs (Q-A 40.3). Two openers exist when it is folded (the toolbar button and the square), so use the toolbar button.
  const dropSheet = phone.page.locator(".pending-float:not([hidden])")
  const openPhone = async () => { if (!await dropSheet.isVisible()) await phone.press(phone.page.getByTestId("pending-toolbar-btn")) }
  const foldPhone = async () => { if (await dropSheet.isVisible()) await phone.press(dropSheet.locator('[data-act="pending-close"]')) }
  await openPhone()
  const dropRow = dropSheet.locator(".pending-row").filter({ hasText: "Daily drop" })
  expect(await dropSheet.locator('[data-act^="plan-"],[data-plan-band]').count() === 0 && await dropSheet.locator('[data-testid="pending-add"]').isVisible(), phone.step("P25: the phone floating panel has no Plan control and has the quick-add box"))
  const holdFrom = await dropRow.locator(".nm").boundingBox()
  const start = { x: holdFrom.x + holdFrom.width / 2, y: holdFrom.y + holdFrom.height / 2 }
  const cdp = await phone.page.context().newCDPSession(phone.page)
  const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints })
  await touch("touchStart", [start])
  await phone.page.waitForTimeout(520)
  // Daily opens when the finger leaves the rows of the panel (Q-A 30.2, Q-A 40.3). Move above the panel first.
  const sheetBox = await dropSheet.boundingBox()
  for (let i = 1; i <= 4; i++) await touch("touchMove", [{ x: start.x, y: start.y + (Math.max(4, sheetBox.y - 30) - start.y) * i / 4 }])
  await phone.page.locator(".day-ruler.main").waitFor()
  // Daily is open now. Point at a visible quarter that is at least 15 minutes before now.
  const target = await phone.page.evaluate(() => {
    const box = document.querySelector(".day-scroll").getBoundingClientRect()
    const ruler = document.querySelector(".day-ruler.main").getBoundingClientRect()
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const d = new Date()
    const nowQuarter = Math.floor((d.getHours() * 60 + d.getMinutes()) / 15) * 15
    const minute = Math.max(0, Math.min(Math.floor((box.top + 60 - ruler.top) / rem / 6 * 60 / 15) * 15, nowQuarter - 15))
    // Aim 7 minutes into the quarter. A point on the exact edge can snap to the quarter before.
    return { x: ruler.left + Math.min(220, ruler.width / 2), y: ruler.top + (minute + 7) / 60 * 6 * rem, text: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` }
  })
  for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: start.x + (target.x - start.x) * i / 6, y: start.y + (target.y - start.y) * i / 6 }])
  await touch("touchEnd", [])
  await cdp.detach()
  const phoneEvent = phone.page.locator('[data-testid="day-event"]').filter({ hasText: "Daily drop" })
  await phoneEvent.waitFor()
  expect((await phoneEvent.locator("time").textContent()).startsWith(target.text), phone.step("P25: a long-press drag to an earlier hour logs a tap at that time"), `${target.text} / ${await phoneEvent.locator("time").textContent()}`)
  await mac.tab("day")
  const macEvent = mac.page.locator('[data-testid="day-event"]').filter({ hasText: "Daily drop" })
  await macEvent.waitFor()
  expect((await macEvent.locator("time").textContent()).startsWith(target.text) && (await mac.waitTotal("20")) === "20", mac.step("P25: the dropped tap shows on the Mac at the same time with its +20"))
  await phone.shot("p25-drop-synced")
  await mac.tab("day")
  await mac.shot("p25-drop-synced")
  await phone.tab("main")
  await phone.press(phone.page.getByTestId("undo"))
  expect((await mac.waitTotal("0")) === "0", mac.step("P25: Undo of the drop on the phone takes the tap off the Mac"))
  // A one-off task: quick-add on the phone, Done on the Mac, Undo on the Mac.
  await openPhone()
  await dropSheet.locator('[data-f="oneoff"]').fill("Sync one-off +10")
  await dropSheet.locator('[data-f="oneoff"]').press("Enter")
  await dropSheet.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Sync one-off" }).waitFor()
  await phone.shot("p25-oneoff-added")
  await foldPhone()
  await mac.tab("main")
  const macPanel = mac.page.locator(".pending-panel.is-open")
  if (!await macPanel.isVisible()) await mac.press(mac.page.locator('[data-act="pending-toggle"]'))
  const macOne = macPanel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Sync one-off" })
  const macSees = await macOne.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  expect(macSees && await mac.page.locator('.row[data-name="Sync one-off"]').count() === 0, mac.step("P25: a one-off from the phone shows in Pending on the Mac and not on Main"))
  await mac.press(macOne.getByRole("button", { name: "Done" }))
  expect((await mac.waitTotal("10")) === "10" && (await phone.waitTotal("10")) === "10", "P25: Done on the Mac adds the one-off value on both devices")
  await openPhone()
  expect(await dropSheet.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Sync one-off" }).count() === 0, phone.step("P25: the done one-off leaves Pending on the phone"))
  await foldPhone()
  await mac.press(mac.page.getByTestId("undo"))
  expect((await mac.waitTotal("0")) === "0" && (await phone.waitTotal("0")) === "0", "P25: Undo on the Mac takes the one-off tap off both devices")
  await openPhone()
  const backOne = await dropSheet.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Sync one-off" }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  expect(backOne, phone.step("P25: after Undo the one-off is back in Pending on the phone"))
  await foldPhone()
  // Old plan records are deleted on load and the deletion syncs. Other rows stay.
  expect(await mac.page.evaluate(() => window.__xhabitCheck.seedPlans()) === 2, mac.step("P25: the check writes two old plan records on the Mac"))
  const planCount = (device) => device.page.evaluate(() => window.__xhabitCheck.planCount())
  const sawPlans = await phone.page.waitForFunction(() => window.__xhabitCheck.planCount() === 2, null, { timeout: 10_000 }).then(() => true, () => false)
  const rowsBefore = await phone.page.evaluate(() => window.__xhabitCheck.logKinds().length)
  await phone.page.reload()
  await phone.page.getByTestId("tab-main").waitFor()
  const phoneCleared = await phone.page.waitForFunction(() => window.__xhabitCheck.planCount() === 0, null, { timeout: 10_000 }).then(() => true, () => false)
  const macCleared = await mac.page.waitForFunction(() => window.__xhabitCheck.planCount() === 0, null, { timeout: 10_000 }).then(() => true, () => false)
  const rowsAfter = await phone.page.evaluate(() => window.__xhabitCheck.logKinds().length)
  expect(sawPlans && phoneCleared && macCleared && rowsAfter === rowsBefore, "P25: old plan records are deleted on load, on both devices, with no log row", `phone ${await planCount(phone)}, Mac ${await planCount(mac)}, log ${rowsBefore} to ${rowsAfter}`)
  expect((await phone.waitTotal("0")) === "0" && (await mac.waitTotal("0")) === "0", "P25: deleting plans changes no total")
  await phone.tapTask("Push-ups", 2)
  expect((await phone.total()) === "40", phone.step("a new task +20 and two taps give a total of 40"), await phone.total())
  expect((await mac.waitTotal("40")) === "40", mac.step("shows the task and the total 40 of the phone"), await mac.total())
  await mac.tapTask("Push-ups", 1)
  expect((await phone.waitTotal("60")) === "60", phone.step("shows the total 60 after a tap on the Mac"), await phone.total())
  await phone.shot("main-synced")
  await mac.shot("main-synced")

  // ---- P30: a cell saved in the Mac Tasks table shows on the phone (Q-A 30.6) ----
  await mac.tab("tasks")
  await mac.press(mac.page.getByTestId("tasks-view-table"))
  await mac.page.getByTestId("task-table").waitFor()
  await mac.press(mac.page.getByTestId("tt-add-top"))
  await mac.page.keyboard.press("ControlOrMeta+a")
  await mac.page.keyboard.type("Table sync")
  await mac.page.keyboard.press("Tab")
  await mac.page.keyboard.press("ControlOrMeta+a")
  await mac.page.keyboard.type("+7")
  await mac.page.keyboard.press("Tab")
  await mac.page.locator('.tt-row[data-name="Table sync"] [data-cell="tags"]').click()
  await mac.page.keyboard.type("#typed")
  await mac.page.keyboard.press("Tab")
  await phone.tab("tasks")
  const phoneRow = phone.page.locator('.trow[data-name="Table sync"]')
  const phoneHasRow = await phoneRow.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  expect(phoneHasRow && ((await phoneRow.textContent()) ?? "").includes("+7") && ((await phoneRow.textContent()) ?? "").includes("typed"), phone.step("P30: cells saved in the Mac table show on the phone with their value and tag"))
  expect(await phone.page.getByTestId("tasks-view").count() === 0 && await phone.page.getByTestId("task-table").count() === 0, phone.step("P30: the phone Tasks tab has no Table switch"))
  expect((await mac.waitTotal("60")) === "60", mac.step("P30: saving cells adds no points"))
  // A cell edited on the phone shows in the table on the Mac, and a cell that the Mac types in stays.
  await mac.tab("tasks")
  await mac.page.locator('.tt-row[data-name="Table sync"] [data-cell="goal"]').click()
  await mac.page.keyboard.type("88")
  await phone.press(phone.page.locator('.trow[data-name="Table sync"]'))
  const phoneSheet30 = phone.page.getByTestId("sheet")
  await phoneSheet30.waitFor()
  await phoneSheet30.locator('[data-f="name"]').fill("Table sync 2")
  await phoneSheet30.locator('[data-f="name"]').press("Tab")
  await phone.press(phoneSheet30.locator('[data-act="close"]').first())
  const macSaw = await mac.page.locator('.tt-row[data-name="Table sync 2"]').waitFor({ timeout: 10_000 }).then(() => true, () => false)
  expect(macSaw && await mac.page.locator('.tt-row[data-name="Table sync 2"] [data-cell="goal"]').inputValue() === "88", mac.step("P30: a rename on the phone shows in the Mac table and keeps the goal cell that the Mac types in"))
  await mac.page.keyboard.press("Tab")
  await phone.shot("p30-table-synced")
  await mac.shot("p30-table-synced")
  await mac.tab("tasks")
  if (await mac.page.getByTestId("tasks-view-list").isVisible()) await mac.page.getByTestId("tasks-view-list").click()
  await mac.tab("main")
  await phone.tab("main")

  // ---- P26: a moved tap and an edited one-off show on the other device (Q-A 26.4, Q-A 26.5) ----
  await mac.tab("day")
  const macNode = mac.page.locator('[data-testid="day-event"]').filter({ hasText: "Push-ups" }).first()
  await macNode.waitFor()
  const movedId = await macNode.getAttribute("data-tap-id")
  const macMoved = mac.page.locator(`[data-testid="day-event"][data-tap-id="${movedId}"]`)
  await macMoved.hover()
  await macMoved.locator('[data-act="tap-edit"]').click()
  await mac.page.getByTestId("tap-time").fill("00:07")
  await mac.page.getByTestId("tap-time").press("Enter")
  await mac.page.getByTestId("toast").filter({ hasText: "Moved" }).waitFor()
  await phone.tab("day")
  const phoneMoved = phone.page.locator(`[data-testid="day-event"][data-tap-id="${movedId}"]`)
  const movedOnPhone = await phone.page.waitForFunction((id) => document.querySelector(`[data-testid="day-event"][data-tap-id="${id}"] time`)?.textContent?.trim() === "00:07", movedId, { timeout: 10_000 }).then(() => true, () => false)
  expect(movedOnPhone && await phone.page.evaluate(() => window.__xhabitCheck.logKinds().includes("tap-move")), phone.step("P26: a tap that the Mac moved shows at its new time on the phone, with a tap-move log row"))
  expect((await mac.waitTotal("60")) === "60", mac.step("P26: a move changes no points"))
  await phone.shot("p26-tap-moved")
  await mac.page.getByTestId("undo").click()
  const backOnPhone = await phone.page.waitForFunction((id) => document.querySelector(`[data-testid="day-event"][data-tap-id="${id}"] time`)?.textContent?.trim() !== "00:07", movedId, { timeout: 10_000 }).then(() => true, () => false)
  expect(backOnPhone, phone.step("P26: Undo of the move on the Mac puts the tap back on the phone"))
  await mac.tab("main")
  const macOneRow = macPanel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Sync one-off" })
  await macOneRow.locator('[data-act="pending-edit"]').click()
  await mac.page.getByTestId("pending-edit-name").fill("Synced edit")
  await mac.page.getByTestId("pending-edit-value").fill("4")
  await mac.page.getByTestId("pending-edit-value").press("Enter")
  await macPanel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "Synced edit" }).waitFor()
  await phone.tab("tasks")
  const phoneOne = phone.page.locator('.trow.oneoff[data-name="Synced edit"]')
  const oneOnPhone = await phoneOne.waitFor({ timeout: 10_000 }).then(() => true, () => false)
  expect(oneOnPhone && ((await phoneOne.textContent()) ?? "").includes("+4"), phone.step("P26: a one-off that the Mac edited shows in the One-off group on the phone"))
  await phone.shot("p26-oneoff-edited")
  await phone.tab("main")
  await mac.tab("main")

  // ---- P28: an end set on one device shows on the other (Q-A 29.2) ----
  await mac.tab("day")
  const endNode = mac.page.locator('[data-testid="day-event"][data-tap-id="' + movedId + '"]')
  await endNode.waitFor()
  const endPlan = await endNode.evaluate((el) => {
    const start = Number(el.dataset.time)
    const end = new Date(start + 53 * 60_000)
    const same = end.getDate() === new Date(start).getDate()
    return { end: same ? end.getTime() : null, text: same ? `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}` : "24:00" }
  })
  await endNode.hover()
  await endNode.locator('[data-act="tap-edit"]').click()
  await mac.page.getByTestId("tap-end").fill(endPlan.text)
  await mac.page.getByTestId("tap-end").press("Enter")
  await mac.page.getByTestId("toast").filter({ hasText: "ends at" }).waitFor()
  await phone.tab("day")
  const endOnPhone = await phone.page.waitForFunction(({ id, text }) => {
    const el = document.querySelector(`[data-testid="day-event"][data-tap-id="${id}"]`)
    return !!el && (el.querySelector(".ev-to")?.textContent ?? "").includes(text)
  }, { id: movedId, text: endPlan.text }, { timeout: 10_000 }).then(() => true, () => false)
  expect(endOnPhone && await phone.page.evaluate(() => window.__xhabitCheck.logKinds().includes("tap-end")), phone.step("P28: an end that the Mac set shows on the phone, with a tap-end log row"))
  expect((await mac.waitTotal("60")) === "60", mac.step("P28: an end changes no points"))
  await phone.tab("day")
  await phone.shot("p28-end-synced")
  await mac.page.getByTestId("undo").click()
  const endBack = await phone.page.waitForFunction(({ id, text }) => {
    const el = document.querySelector(`[data-testid="day-event"][data-tap-id="${id}"]`)
    return !!el && !(el.querySelector(".ev-to")?.textContent ?? "").includes(text)
  }, { id: movedId, text: endPlan.text }, { timeout: 10_000 }).then(() => true, () => false)
  expect(endBack, phone.step("P28: Undo of the end on the Mac takes it back on the phone"))
  await phone.tab("main")
  await mac.tab("main")

  // ---- P29: the Pending order and a one-off added in Tasks show on the other device (Q-A 30.4, Q-A 30.5) ----
  await mac.tab("main")
  if (!await macPanel.isVisible()) await mac.press(mac.page.locator('[data-act="pending-toggle"]'))
  for (const text of ["Order a", "Order b"]) {
    await macPanel.locator('[data-f="oneoff"]').fill(text)
    await macPanel.locator('[data-f="oneoff"]').press("Enter")
    await macPanel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: text }).waitFor()
  }
  const oneIdsOn = (device, root) => root.locator('[data-group="oneoff"] .pending-row').evaluateAll((els) => els.map((el) => el.dataset.taskId))
  const macOrder0 = await oneIdsOn(mac, macPanel)
  // Drag the last one-off above the first one with the grip.
  const gripBox = await macPanel.locator(`.pending-row[data-task-id="${macOrder0.at(-1)}"] .pending-drag`).boundingBox()
  const topBox = await macPanel.locator(`.pending-row[data-task-id="${macOrder0[0]}"]`).boundingBox()
  await mac.page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
  await mac.page.mouse.down()
  await mac.page.mouse.move(topBox.x + topBox.width / 2, topBox.y + topBox.height * 0.2, { steps: 8 })
  await mac.page.mouse.up()
  await mac.page.waitForTimeout(200)
  const macOrder1 = await oneIdsOn(mac, macPanel)
  expect(macOrder1[0] === macOrder0.at(-1) && macOrder1.length === macOrder0.length, mac.step("P29: the Mac moves a one-off row to the top of Pending"), `${macOrder0} -> ${macOrder1}`)
  await mac.shot("p29-reorder")
  await openPhone()
  const sameOrder = await phone.page.waitForFunction((ids) => JSON.stringify([...document.querySelectorAll('.pending-float [data-group="oneoff"] .pending-row')].map((el) => el.dataset.taskId)) === JSON.stringify(ids), macOrder1, { timeout: 10_000 }).then(() => true, () => false)
  expect(sameOrder, phone.step("P29: the new Pending order shows on the phone"), `${await oneIdsOn(phone, dropSheet)}`)
  await phone.shot("p29-reorder-synced")
  // Swap the groups on the Mac. The phone follows.
  const headBox = await macPanel.locator('.pending-fold[data-v="oneoff"]').boundingBox()
  const repBox = await macPanel.locator('[data-group="repeated"]').boundingBox()
  await mac.page.mouse.move(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2)
  await mac.page.mouse.down()
  await mac.page.mouse.move(repBox.x + repBox.width / 2, repBox.y + Math.min(repBox.height / 2, 40), { steps: 8 })
  await mac.page.mouse.up()
  await mac.page.waitForTimeout(200)
  const phoneSwapped = await phone.page.waitForFunction(() => { const r = document.querySelector('.pending-float [data-group="repeated"]'), o = document.querySelector('.pending-float [data-group="oneoff"]'); return !!r && !!o && r.getBoundingClientRect().top < o.getBoundingClientRect().top }, null, { timeout: 10_000 }).then(() => true, () => false)
  expect(phoneSwapped && await mac.page.evaluate(() => { const r = document.querySelector('.pending-panel [data-group="repeated"]'), o = document.querySelector('.pending-panel [data-group="oneoff"]'); return r.getBoundingClientRect().top < o.getBoundingClientRect().top }), phone.step("P29: swapping the groups on the Mac swaps them on the phone"))
  await phone.shot("p29-swapped-synced")
  await foldPhone()
  // A one-off added with the plus in Tasks on the phone shows in Pending on the Mac.
  await phone.tab("tasks")
  await phone.press(phone.page.getByTestId("oneoff-add"))
  const addSheet = phone.page.getByTestId("sheet")
  await addSheet.waitFor()
  await phone.page.locator('[data-f="name"]').fill("From the plus")
  await phone.page.locator('[data-f="name"]').press("Enter")
  await phone.page.waitForTimeout(150)
  await phone.press(addSheet.locator('[data-act="close"]').first())
  const plusOnMac = await macPanel.locator('[data-group="oneoff"] .pending-row').filter({ hasText: "From the plus" }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  expect(plusOnMac, mac.step("P29: a one-off added with the plus in Tasks on the phone shows in Pending on the Mac"))
  await phone.shot("p29-tasks-plus")
  await mac.shot("p29-plus-synced")
  // Swap the groups back, so later steps see the default order.
  const head2 = await macPanel.locator('.pending-fold[data-v="repeated"]').boundingBox()
  const one2 = await macPanel.locator('[data-group="oneoff"]').boundingBox()
  await mac.page.mouse.move(head2.x + head2.width / 2, head2.y + head2.height / 2)
  await mac.page.mouse.down()
  await mac.page.mouse.move(one2.x + one2.width / 2, one2.y + Math.min(one2.height / 2, 40), { steps: 8 })
  await mac.page.mouse.up()
  await phone.tab("main")
  await mac.tab("main")

  // ---- P36: a drop from the floating phone panel, under the see-through panel, syncs to the Mac (Q-A 40.3) ----
  {
    await phone.tab("day")
    await openPhone()
    const row36 = dropSheet.locator(".pending-row").filter({ hasText: "Daily drop" })
    await row36.locator(".nm").scrollIntoViewIfNeeded()
    const cdp36 = await phone.page.context().newCDPSession(phone.page)
    const touch36 = (type, touchPoints) => cdp36.send("Input.dispatchTouchEvent", { type, touchPoints })
    // Pick an earlier quarter, and scroll Daily so that it sits under the heading of the floating panel.
    const aim36 = await phone.page.evaluate(() => {
      const box = document.querySelector(".day-scroll")
      const ruler = document.querySelector(".day-ruler.main")
      const panel = document.querySelector(".pending-float").getBoundingClientRect()
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const hr = parseFloat(ruler.dataset.hourRem)
      const d = new Date()
      const nowQuarter = Math.floor((d.getHours() * 60 + d.getMinutes()) / 15) * 15
      const minute = Math.max(0, Math.min(nowQuarter - 60, nowQuarter - 15)) - (Math.max(0, Math.min(nowQuarter - 60, nowQuarter - 15)) % 15)
      // The rows of the panel are places of Pending. The heading is see-through, so aim there (Q-A 40.3).
      const head = document.querySelector(".pending-float .pending-heading").getBoundingClientRect()
      const y = head.top + head.height / 2
      box.scrollTop += ruler.getBoundingClientRect().top + (minute + 7) / 60 * hr * rem - y
      const r = ruler.getBoundingClientRect()
      return { x: r.left + Math.min(220, r.width / 2), y: r.top + (minute + 7) / 60 * hr * rem, panelTop: panel.top, panelBottom: panel.bottom, text: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` }
    })
    await phone.page.waitForTimeout(300)
    const rb = await row36.locator(".nm").boundingBox()
    const from36 = { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }
    await touch36("touchStart", [from36])
    await phone.page.waitForTimeout(520)
    for (let i = 1; i <= 6; i++) await touch36("touchMove", [{ x: from36.x + (aim36.x - from36.x) * i / 6, y: from36.y + (aim36.y - from36.y) * i / 6 }])
    // The target lies under the panel. The panel is see-through during the drag, so Daily takes the drop.
    await touch36("touchMove", [{ x: aim36.x, y: aim36.y }])
    await phone.page.waitForTimeout(150)
    const see = await phone.page.evaluate(([x, y]) => ({ cls: document.documentElement.classList.contains("tap-dragging"), pe: getComputedStyle(document.querySelector(".pending-float")).pointerEvents, ghost: document.querySelector(".tap-drag-ghost")?.textContent ?? "-", under: document.elementFromPoint(x, y)?.className?.toString() ?? "" }), [aim36.x, aim36.y])
    await touch36("touchEnd", [])
    await cdp36.detach()
    const ev36 = phone.page.locator('[data-testid="day-event"]').filter({ hasText: "Daily drop" })
    const logged36 = await ev36.first().waitFor({ timeout: 8000 }).then(() => true, () => false)
    const shape36 = (page) => page.locator('[data-testid="day-event"]').filter({ hasText: "Daily drop" }).first().evaluate((el) => ({ time: el.querySelector("time").textContent.trim(), len: (Number(el.dataset.end) - Number(el.dataset.time)) / 60000 }))
    const ph36 = logged36 ? await shape36(phone.page) : { time: "none", len: 0, toast: await phone.page.getByTestId("toast").textContent({ timeout: 1000 }).catch(() => "no toast"), events: await phone.page.locator('[data-testid="day-event"]').count() }
    const total36 = await mac.total()
    expect(aim36.y > aim36.panelTop && aim36.y < aim36.panelBottom && see.cls && see.pe === "none" && ph36.time.startsWith(aim36.text) && ph36.len === 20, phone.step("P36: a hold and drag from the floating phone panel onto an hour under the panel logs a tap with a saved 20 minute end"), JSON.stringify({ aim36, see, ph36 }))
    await mac.tab("day")
    const macEv36 = mac.page.locator('[data-testid="day-event"]').filter({ hasText: "Daily drop" })
    await macEv36.first().waitFor({ timeout: 10_000 }).catch(() => {})
    const mc36 = await shape36(mac.page).catch(() => ({ time: "none", len: 0 }))
    // The total was 60 before the drop (the earlier rows tapped three times), so it is 80 after it.
    expect(mc36.time.startsWith(aim36.text) && mc36.len === 20 && (await mac.waitTotal("80")) === "80", mac.step("P36: the tap dropped from the floating phone panel shows on the Mac at the same time with the same end"), JSON.stringify(mc36))
    await phone.shot("p36-drop-synced")
    await mac.shot("p36-drop-synced")
    await foldPhone()
    await phone.tab("main")
    await phone.press(phone.page.getByTestId("undo"))
    expect((await mac.waitTotal("60")) === "60", mac.step("P36: Undo of that drop on the phone takes the tap off the Mac"))
    await mac.tab("main")
  }

  // ---- P31: a drop on yesterday and the default tap length on one device show on the other (Q-A 30.3, Q-A 30.7, Q-A 32.4) ----
  // The round starts 60 hours back, so that yesterday is inside it at any time of the day.
  expect(await mac.page.evaluate(() => window.__xhabitCheck.ageRound(24 * 3_600_000)), mac.step("P31: the check moves the round start back again"))
  await mac.page.locator('[data-act="settings"]:visible').click()
  await mac.page.locator('[data-act="settings-section"][data-v="daily"]').click()
  for (let i = 0; i < 2; i++) await mac.page.locator('[data-act="tap-len-step"][data-v="1"]').click()
  const macLen = ((await mac.page.getByTestId("tap-len").textContent()) ?? "").trim()
  await mac.page.locator('[data-act="settings-close"]').click()
  expect(macLen === "30 min", mac.step("P31: the Mac sets the default tap length to 30 min in Settings, Daily"), macLen)
  await mac.tab("day")
  if (!await macPanel.isVisible()) await mac.press(mac.page.locator('[data-act="pending-toggle"]'))
  const dropRowMac = macPanel.locator('.pending-row[data-task-id]').filter({ hasText: "Daily drop" })
  const gripMac = await dropRowMac.locator(".pending-drag").boundingBox()
  await mac.page.mouse.move(gripMac.x + gripMac.width / 2, gripMac.y + gripMac.height / 2)
  await mac.page.mouse.down()
  const panelBox = await macPanel.boundingBox()
  await mac.page.mouse.move(panelBox.x - 30, gripMac.y + 10, { steps: 4 })
  await mac.page.locator(".day-ruler.main").waitFor()
  // Bring 12:00 of yesterday into the box, then aim 7 minutes into the quarter.
  const yPointSync = await mac.page.evaluate(() => {
    const box = document.querySelector(".day-scroll")
    const r = document.querySelector(".day-ruler:not(.main)")
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const hr = parseFloat(r.dataset.hourRem)
    box.scrollTop = r.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + 12 * hr * rem - box.clientHeight * 0.4
    const b = r.getBoundingClientRect()
    return { x: b.left + 12, y: b.top + (12.25 + 7 / 60) * hr * rem }
  })
  await mac.page.mouse.move(yPointSync.x, yPointSync.y, { steps: 8 })
  await mac.page.mouse.up()
  const yBlock = (page) => page.locator('.day-sec:first-child [data-testid="day-event"]').filter({ hasText: "Daily drop" })
  await yBlock(mac.page).waitFor({ timeout: 8000 })
  const shape = (page) => yBlock(page).first().evaluate((el) => { const x = new Date(Number(el.dataset.time)); return { m: x.getHours() * 60 + x.getMinutes(), len: (Number(el.dataset.end) - Number(el.dataset.time)) / 60000 } })
  const macShape = await shape(mac.page)
  expect(macShape.m === 12 * 60 + 15 && macShape.len === 30, mac.step("P31: a drop on yesterday logs a tap at 12:15 with a saved 30 minute end"), JSON.stringify(macShape))
  await mac.shot("p31-drop-yesterday")
  await phone.tab("day")
  const seen = await yBlock(phone.page).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)
  const phoneShape = seen ? await shape(phone.page) : null
  expect(seen && phoneShape.m === 12 * 60 + 15 && phoneShape.len === 30, phone.step("P31: the tap of yesterday shows on the phone in the yesterday section with the same saved end"), JSON.stringify(phoneShape))
  await yBlock(phone.page).first().scrollIntoViewIfNeeded().catch(() => {})
  await phone.shot("p31-drop-yesterday-synced")
  // Undo the drop and put the length back, so later steps see the old totals.
  await mac.tab("main")
  await mac.press(mac.page.getByTestId("undo"))
  await mac.page.locator('[data-act="settings"]:visible').click()
  await mac.page.locator('[data-act="settings-section"][data-v="daily"]').click()
  for (let i = 0; i < 2; i++) await mac.page.locator('[data-act="tap-len-step"][data-v="-1"]').click()
  await mac.page.locator('[data-act="settings-close"]').click()
  const phoneGone = await phone.page.waitForFunction(() => ![...document.querySelectorAll('.day-sec:first-child [data-testid="day-event"]')].some((el) => el.textContent.includes("Daily drop")), null, { timeout: 10_000 }).then(() => true, () => false)
  expect(phoneGone, phone.step("P31: Undo of the drop on the Mac takes the tap of yesterday off the phone"))
  await phone.tab("main")
  await mac.tab("main")

  // ---- P32: a place set on one device shows in Settings on the other, and each device asks Open-Meteo itself (Q-A 36.8, Q-A 36.9) ----
  // WHY the page answers itself: the service worker of the app lets Playwright WebKit miss cross-origin requests, so a route can not mock them there.
  // The page replaces fetch for the two Open-Meteo hosts only. Nothing reaches the real internet.
  const mockWeather = (page) => page.evaluate(() => {
    const real = window.fetch.bind(window)
    window.__wx = { geo: 0, forecast: 0, other: 0 }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === "string" ? input : input.url)
      const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
      if (u.hostname === "geocoding-api.open-meteo.com") { window.__wx.geo++; return json({ results: [{ name: "Ho Chi Minh City", latitude: 10.82, longitude: 106.63, timezone: "Asia/Ho_Chi_Minh" }] }) }
      if (u.hostname === "api.open-meteo.com") {
        window.__wx.forecast++
        const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` })
        const hours = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`))
        return json({ daily: { time: days, weather_code: [0, 2, 3, 61, 71, 95, 45], temperature_2m_max: [18, 19, 20, 17, 2, 21, 22], temperature_2m_min: [9, 10, 11, 12, -3, 14, 15], precipitation_probability_max: [0, 10, 29, 60, 80, 30, null] }, hourly: { time: hours, weather_code: hours.map(() => 1), temperature_2m: hours.map(() => 10), precipitation_probability: hours.map(() => 5) } })
      }
      if (/open-meteo/.test(u.hostname)) window.__wx.other++
      return real(input, init)
    }
  })
  await mockWeather(mac.page)
  await mockWeather(phone.page)
  const wxCounts = async () => { const m = await mac.page.evaluate(() => window.__wx), p = await phone.page.evaluate(() => window.__wx); return { mac: m.forecast, phone: p.forecast, geo: m.geo + p.geo, other: m.other + p.other } }
  const macTotal32 = await mac.total()
  await mac.press(mac.page.locator('[data-act="settings"]:visible'))
  await mac.press(mac.page.locator('[data-act="settings-section"][data-v="calendar"]'))
  await mac.page.getByTestId("weather-place").fill("Ho Chi Minh City")
  await mac.page.getByTestId("weather-place").press("Enter")
  await mac.page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent?.includes("Ho Chi Minh City"))
  await mac.press(mac.page.locator('[data-act="settings-close"]'))
  await mac.tab("calendar")
  await mac.page.getByTestId("cal-weather").first().waitFor({ timeout: 10_000 })
  expect(await mac.page.getByTestId("cal-weather").count() === 7 && (await wxCounts()).mac === 1, mac.step("P32: the Mac shows seven days of weather after one request"), `${await mac.page.getByTestId("cal-weather").count()} ${JSON.stringify(await wxCounts())}`)
  // The phone gets the place and the switch through the shared document, and then asks Open-Meteo itself.
  await phone.press(phone.page.locator('[data-act="settings"]:visible'))
  await phone.press(phone.page.locator('[data-act="settings-section"][data-v="calendar"]'))
  const phonePlace = await phone.page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent?.includes("Ho Chi Minh City") && document.querySelector('[data-testid="weather-switch"]')?.getAttribute("aria-pressed") === "true", null, { timeout: 10_000 }).then(() => true, () => false)
  expect(phonePlace, phone.step("P32: a place set on the Mac shows in Settings on the phone with the switch on"))
  await phone.shot("p32-settings-synced")
  await phone.press(phone.page.locator('[data-act="settings-close"]'))
  await phone.tab("calendar")
  await phone.page.getByTestId("cal-weather").first().waitFor({ timeout: 10_000 })
  expect(await phone.page.getByTestId("cal-weather").count() === 7 && (await wxCounts()).phone === 1 && (await wxCounts()).geo === 1 && (await wxCounts()).other === 0, phone.step("P32: the phone shows the weather from its own request, and it did not look the place up again"), JSON.stringify(await wxCounts()))
  await phone.shot("p32-calendar-synced")
  await mac.shot("p32-calendar-synced")
  // Turn the weather off on the Mac. The phone shows no weather and asks nothing more.
  await mac.press(mac.page.locator('[data-act="settings"]:visible'))
  await mac.press(mac.page.locator('[data-act="settings-section"][data-v="calendar"]'))
  await mac.press(mac.page.getByTestId("weather-switch"))
  await mac.press(mac.page.locator('[data-act="settings-close"]'))
  const phoneOff = await phone.page.waitForFunction(() => document.querySelectorAll('[data-testid="cal-weather"]').length === 0, null, { timeout: 10_000 }).then(() => true, () => false)
  expect(phoneOff && (await wxCounts()).phone === 1, phone.step("P32: the switch turned off on the Mac hides the weather on the phone and asks nothing more"), JSON.stringify(await wxCounts()))
  expect((await phone.waitTotal(macTotal32)) === macTotal32 && (await mac.waitTotal(macTotal32)) === macTotal32, phone.step("P32: the forecast and the settings add no points"), macTotal32)

  // ---- P10: alert rules sync, the phone subscribes at the hub, the hub pushes a due reminder to a local mock push service (Q-A 5.3, Q-A 37.5) ----
  // No request leaves this machine. The "push service" is a server on 127.0.0.1. The hub allows an http endpoint only for that address.
  {
    const pushes = []
    const uaKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    const uaJwk = uaKeys.publicKey.export({ format: "jwk" })
    const uaPublic = Buffer.concat([Buffer.from([4]), Buffer.from(uaJwk.x, "base64url"), Buffer.from(uaJwk.y, "base64url")])
    const authSecret = crypto.randomBytes(16)
    const hkdf = (ikm, salt, info, length) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length))
    // What a phone does with a push message (RFC 8291, one record).
    const decrypt = (buf) => {
      const salt = buf.subarray(0, 16), idLength = buf[20], asPublic = buf.subarray(21, 21 + idLength), data = buf.subarray(21 + idLength)
      const as = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: asPublic.subarray(1, 33).toString("base64url"), y: asPublic.subarray(33, 65).toString("base64url") }, format: "jwk" })
      const ikm = hkdf(crypto.diffieHellman({ privateKey: uaKeys.privateKey, publicKey: as }), authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32)
      const d = crypto.createDecipheriv("aes-128-gcm", hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12))
      d.setAuthTag(data.subarray(data.length - 16))
      const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()])
      return plain.subarray(0, plain.lastIndexOf(2)).toString()
    }
    const verifyVapid = (value, publicKey) => {
      const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(value ?? "")
      if (!m || m[4] !== publicKey) return false
      const raw = Buffer.from(publicKey, "base64url")
      const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33, 65).toString("base64url") }, format: "jwk" })
      const body = JSON.parse(Buffer.from(m[2], "base64url").toString())
      return crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(m[3], "base64url")) && body.exp * 1000 > Date.now() && body.aud === `http://127.0.0.1:${pushServer.address().port}`
    }
    const pushServer = http.createServer((req, res) => {
      const chunks = []
      req.on("data", (c) => chunks.push(c))
      req.on("end", () => { pushes.push({ url: req.url, host: req.headers.host, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(201); res.end() })
    })
    await new Promise((resolve) => pushServer.listen(0, "127.0.0.1", resolve))
    const endpoint = `http://127.0.0.1:${pushServer.address().port}/push/phone-1`
    try {
      // The phone page gets a fake service worker registration with a push manager that makes a subscription for the mock service.
      const mockFn = (args) => {
        const w = window
        w.__notes = []
        w.__push = { sub: null }
        function N(title, o) { w.__notes.push({ title, ...(o || {}), via: "ctor" }) }
        Object.defineProperty(N, "permission", { get: () => "granted" })
        N.requestPermission = async () => "granted"
        w.Notification = N
        const reg = {
          showNotification: async (title, o) => { w.__notes.push({ title, ...(o || {}), via: "sw" }) },
          pushManager: {
            getSubscription: async () => w.__push.sub,
            subscribe: async () => { w.__push.sub = { endpoint: args.endpoint, toJSON: () => ({ endpoint: args.endpoint, keys: { p256dh: args.p256dh, auth: args.auth } }), unsubscribe: async () => { w.__push.sub = null; return true } }; return w.__push.sub },
          },
        }
        if (navigator.serviceWorker) navigator.serviceWorker.getRegistration = async () => reg
      }
      await phone.context.addInitScript(mockFn, { endpoint, p256dh: uaPublic.toString("base64url"), auth: authSecret.toString("base64url") })
      await phone.page.reload()
      await phone.page.getByTestId("tab-main").waitFor()
      expect((await phone.syncState("synced")) === "synced", phone.step("P10: the phone reloads with a fake push manager and is synced"))

      const settingsOn = async (device, section = "notifications") => {
        if (!await device.page.getByTestId("settings-window").isVisible()) {
          await device.tab("main")
          await device.press(device.page.locator('[data-act="settings"]:visible'))
        }
        await device.press(device.page.locator(`[data-act="settings-section"][data-v="${section}"]`))
      }
      const pressed = async (device, id) => (await device.page.getByTestId(id).getAttribute("aria-pressed")) === "true"
      const subscriptionsFile = path.join(dataDir, "push", "subscriptions.json")
      const readSubs = () => { try { return JSON.parse(readFileSync(subscriptionsFile, "utf8")) } catch { return [] } }
      const waitFor = async (fn, ms = 10_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)) } return false }

      // A task with no tap today, so that "skip if done today" does not hide the reminder. The Mac sets the rules.
      await makeTask(mac, "Remind me")
      await settingsOn(mac)
      await mac.press(mac.page.getByTestId("alert-streak"))
      const now = new Date()
      const minutes = Math.max(0, now.getHours() * 60 + now.getMinutes() - 1)
      const due = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
      // Task reminders are edited in the Edit panel of their task (Q-A 40.5).
      const openEdit = async (device, name) => {
        if (await device.page.getByTestId("settings-window").isVisible()) await device.press(device.page.locator('[data-act="settings-close"]'))
        await device.tab("tasks")
        await device.press(device.page.locator(`.trow[data-name="${name}"]`).locator(".nm"))
        await device.page.getByTestId("sheet").waitFor()
      }
      const closeEdit = (device) => device.press(device.page.getByTestId("sheet").locator('[data-act="close"]'))
      const addDue = async (shotName) => {
        await openEdit(mac, "Remind me")
        await mac.press(mac.page.getByTestId("reminder-add"))
        await mac.page.getByTestId("reminder-form").waitFor()
        await mac.page.getByTestId("rem-time").fill(due)
        await mac.press(mac.page.getByTestId("rem-save"))
        await mac.page.getByTestId("sheet").getByTestId("reminder-line").first().waitFor()
        await mac.page.getByTestId("task-reminders").scrollIntoViewIfNeeded()
        if (shotName) await mac.shot(shotName)
        await closeEdit(mac)
      }
      await addDue("p10-rules")
      await openEdit(phone, "Remind me")
      const ruleLine = phone.page.getByTestId("sheet").getByTestId("reminder-line")
      const sees = await ruleLine.first().waitFor({ timeout: 10_000 }).then(() => true, () => false)
      const seenText = sees ? (await ruleLine.first().textContent()) ?? "" : ""
      expect(sees && seenText.includes(due) && seenText.includes("every day"), phone.step("P35: a reminder added in the Edit panel on the Mac shows in the Edit panel of the same task on the phone"), seenText)
      await phone.page.getByTestId("task-reminders").scrollIntoViewIfNeeded()
      await phone.shot("p35-edit-reminders")
      await closeEdit(phone)
      await settingsOn(phone)
      expect(!await pressed(phone, "alert-streak") && await phone.page.locator('[data-testid="reminder-add"], [data-testid="reminder-edit"], [data-testid="reminder-del"]').count() === 0 && await phone.page.getByTestId("reminders-hint").count() === 1, phone.step("P10: a rule set on the Mac (streak off) shows in the Notifications section of the phone, and the section has no task list"), due)
      expect(!await pressed(phone, "alerts-device") && readSubs().length === 0, phone.step("P10: the phone switch is off at first and the hub has no subscription"))

      // The phone switches alerts on: it subscribes at the hub.
      await phone.press(phone.page.getByTestId("alerts-device"))
      const subscribed = await waitFor(() => readSubs().length === 1)
      const subs = readSubs()
      expect(subscribed && subs[0].endpoint === endpoint && await pressed(phone, "alerts-device"), phone.step("P10: switching alerts on subscribes the phone at the hub, in its data folder"), JSON.stringify(subs.map((s) => ({ endpoint: s.endpoint }))))
      const vapidFile = path.join(dataDir, "push", "vapid.json")
      const keyBody = JSON.parse((await get(`${BASE}/push/key`)).body.toString())
      const vapidMode = statSync(vapidFile).mode & 0o777
      expect(existsSync(vapidFile) && vapidMode === 0o600 && Object.keys(keyBody).join() === "key" && keyBody.key.length === 87, "P10: the hub keeps its VAPID key in its data folder (mode 600) and shows only the public key", `mode ${vapidMode.toString(8)}`)

      // The reminder is due, so the hub sends one push to the mock service.
      const arrived = await waitFor(() => pushes.length >= 1)
      expect(arrived, "P10: the hub sends a push for a due reminder to the subscribed endpoint")
      const first = pushes[0]
      let note = null
      try { note = JSON.parse(decrypt(first.body)) } catch (error) { note = { error: String(error) } }
      expect(first.url === "/push/phone-1" && first.headers["content-encoding"] === "aes128gcm" && first.headers["ttl"] !== undefined && verifyVapid(first.headers["authorization"], keyBody.key), "P10: the push is encrypted (aes128gcm) and carries a valid VAPID token", `${first.headers["content-encoding"]} ${first.headers["ttl"]}`)
      expect(note.title === "Remind me" && note.body === "Time for this task." && /^task:.+:\d{4}-\d{2}-\d{2}$/.test(note.tag ?? ""), "P10: the phone can read the push: title is the task and the tag names the event", JSON.stringify(note))
      await phone.page.waitForTimeout(1500)
      expect(pushes.length === 1, "P10: the same due reminder is pushed once, not at each hub tick", `${pushes.length} pushes`)
      expect(pushes.every((p) => p.host.startsWith("127.0.0.1:")), "P10: every push went to the local mock service on 127.0.0.1")
      const inApp = await phone.page.evaluate(() => window.__notes.map((n) => n.title + "|" + n.tag))
      expect(inApp.length <= 1 && inApp.every((x) => x.startsWith("Remind me|task:")), phone.step("P10: the open phone shows its own alert with the same tag, so a push replaces it"), inApp.join(","))
      await phone.shot("p10-alerts-on")

      // Switch off: the subscription goes at the hub, and a new due reminder is not pushed.
      await phone.press(phone.page.getByTestId("alerts-device"))
      const gone = await waitFor(() => readSubs().length === 0)
      expect(gone && !await pressed(phone, "alerts-device"), phone.step("P10: switching alerts off removes the subscription at the hub"))
      const before = pushes.length
      await addDue()
      await mac.page.waitForTimeout(1500)
      expect(pushes.length === before, "P10: with no subscription the hub sends no push")

      // Put the rules back. Each rule change is one log row and no Undo step, so the later rows keep their totals.
      await openEdit(mac, "Remind me")
      for (let i = 0; i < 2; i++) await mac.press(mac.page.getByTestId("sheet").getByTestId("reminder-del").first())
      await mac.page.waitForTimeout(150)
      const linesLeft = await mac.page.getByTestId("sheet").getByTestId("reminder-line").count()
      await closeEdit(mac)
      await settingsOn(mac)
      await mac.press(mac.page.getByTestId("alert-streak"))
      expect(await pressed(mac, "alert-streak") && linesLeft === 0, mac.step("P10: the rules are back to the defaults"))
      await mac.tab("main")
      await phone.tab("main")
    } finally {
      pushServer.close()
    }
  }

  // ---- P22: a chain setting and a chain bonus on one device show the same totals on the other (Q-A 21.2, Q-A 21.3) ----
  const base22 = await mac.waitTotal(await phone.total())
  await phone.tab("tasks")
  await phone.press(phone.page.locator('.trow[data-name="Push-ups"]'))
  const phoneSheet = phone.page.getByTestId("sheet")
  await phoneSheet.waitFor()
  await phone.press(phoneSheet.getByTestId("chain-done"))
  await phoneSheet.getByTestId("chain-value").fill("3")
  await phoneSheet.getByTestId("chain-value").press("Tab")
  await phoneSheet.getByTestId("break-value").fill("-2")
  await phoneSheet.getByTestId("break-value").press("Tab")
  await phoneSheet.getByTestId("chain-gap").fill("12h")
  await phoneSheet.getByTestId("chain-gap").press("Tab")
  await phone.shot("p22-edit-panel")
  await phone.press(phoneSheet.locator('[data-act="close"]').first())
  await mac.tab("tasks")
  if (await mac.page.getByTestId("tasks-view-list").isVisible()) await mac.page.getByTestId("tasks-view-list").click()
  await mac.page.locator('.trow[data-name="Push-ups"]').click()
  const macSheet = mac.page.getByTestId("sheet")
  await macSheet.waitFor()
  const macChain = await mac.page.waitForFunction(() => document.querySelector('[data-testid="chain-gap"]')?.value === "12h", null, { timeout: 10_000 }).then(() => true, () => false)
  expect(macChain && (await macSheet.getByTestId("chain-value").inputValue()).includes("3") && (await macSheet.getByTestId("break-value").inputValue()).includes("2"), mac.step("P22: a chain setting made on the phone shows in the Edit panel on the Mac"))
  await macSheet.locator('[data-act="close"]').first().click()
  await mac.tapTask("Push-ups", 2)
  await mac.page.getByTestId("toast").filter({ hasText: "chain +3" }).waitFor()
  const wanted22 = String(Number(base22) + 43)
  expect((await mac.waitTotal(wanted22)) === wanted22 && (await phone.waitTotal(wanted22)) === wanted22, "P22: the chain bonus gives the same total on both devices", `${base22} to ${wanted22}`)
  const phoneChain = await phone.page.locator('.row[data-name="Push-ups"] [data-testid^="chain-text"]').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.textContent.trim()))
  expect(phoneChain.length === 1 && phoneChain[0].startsWith("🔗 2"), phone.step("P22: the phone shows the chain that the Mac made"), phoneChain.join(","))
  await phone.shot("p22-chain-synced")
  await mac.shot("p22-chain-synced")
  await mac.page.getByTestId("undo").click()
  await mac.page.getByTestId("undo").click()
  expect((await mac.waitTotal(base22)) === base22 && (await phone.waitTotal(base22)) === base22, "P22: Undo of both taps removes the bonus on both devices")
  await phone.tab("tasks")
  await phone.press(phone.page.locator('.trow[data-name="Push-ups"]'))
  await phoneSheet.waitFor()
  await phone.press(phoneSheet.getByTestId("chain-off"))
  await phone.press(phoneSheet.locator('[data-act="close"]').first())
  await phone.tab("main")
  await mac.tab("main")

  // ---- P9: one synced Pomodoro timer (Q-A 15.2) ----
  const p9Shot = (device, name) => device.page.screenshot({ path: path.join(LOG_DIR, `p9-sync-${device.label}-${name}.png`) })
  const stripIs = (device, attr, value) => device.page.waitForFunction(([a, v]) => document.querySelector('[data-testid="focus-strip"]')?.getAttribute(a) === v, [attr, value], { timeout: 10_000 }).then(() => true, () => false)
  const focusOf = (device) => device.page.evaluate(() => ({ blocks: window.__xhabitCheck.focusBlocks().map((b) => `${b.id}:${b.minutes}`), rows: window.__xhabitCheck.logKinds().filter((k) => k === "focus").length }))
  await mac.tab("main")
  await phone.tab("main")
  await phone.press(phone.page.locator('.row[data-name="Push-ups"] [data-testid="timer-button"]'))
  expect(await stripIs(mac, "data-status", "running") && ((await mac.page.getByTestId("focus-strip").textContent()) ?? "").includes("Push-ups"), mac.step("P9: a timer started on the phone shows on the Mac"))
  await p9Shot(phone, "running")
  await p9Shot(mac, "running")
  await mac.press(mac.page.getByTestId("focus-pause"))
  const pausedTimes = [await mac.page.getByTestId("focus-time").textContent(), await phone.page.waitForFunction(() => document.querySelector('[data-testid="focus-strip"]')?.dataset.status === "paused", null, { timeout: 10_000 }).then(() => phone.page.getByTestId("focus-time").textContent(), () => "not paused")]
  expect(pausedTimes[0] === pausedTimes[1], phone.step("P9: Pause on the Mac pauses the phone at the same time left"), pausedTimes.join(" and "))
  await p9Shot(phone, "paused")
  await phone.press(phone.page.getByTestId("focus-resume"))
  expect(await stripIs(mac, "data-status", "running"), mac.step("P9: Resume on the phone runs the Mac timer again"))
  // Both devices see the end. The block key makes the second write do nothing.
  await phone.page.evaluate(() => window.__xhabitCheck.ageFocus(25 * 60_000))
  const ended = [await stripIs(phone, "data-phase", "short"), await stripIs(mac, "data-phase", "short")]
  await mac.page.waitForTimeout(2500)
  const focusState = [await focusOf(phone), await focusOf(mac)]
  expect(ended.every(Boolean) && focusState.every((f) => f.blocks.length === 1 && f.blocks[0].endsWith(":25") && f.rows === 1) && focusState[0].blocks[0] === focusState[1].blocks[0], "P9: the end of a block logs exactly one 25 min block on both devices", JSON.stringify(focusState))
  expect((await phone.total()) === "60" && (await mac.total()) === "60", "P9: the focus block adds no points on either device")
  await p9Shot(mac, "break")
  await mac.press(mac.page.getByTestId("focus-stop"))
  expect(await phone.page.getByTestId("focus-strip").waitFor({ state: "detached", timeout: 10_000 }).then(() => true, () => false), phone.step("P9: Stop on the Mac removes the strip on the phone"))

  // ---- the hub stops: both go Offline and keep their taps ----
  await stopHub()
  expect((await phone.syncState("offline")) === "offline", phone.step("the Sync row shows Offline when the hub stops"))
  expect((await mac.syncState("offline")) === "offline", mac.step("the Sync row shows Offline when the hub stops"))
  expect(await barState(phone, "offline") && await barState(mac, "offline") && (await mac.page.getByTestId("top-sync").textContent()).includes("Offline"), "P34: the sync dot of the top bar shows Offline on both devices when the hub stops")
  await phone.shot("setting-offline")
  await mac.shot("setting-offline")
  await phone.tapTask("Push-ups", 1)
  await mac.tapTask("Push-ups", 2)
  const offline = [await phone.total(), await mac.total()]
  expect(offline[0] === "80" && offline[1] === "100", "taps while offline add on each device", `phone ${offline[0]}, Mac ${offline[1]}`)

  // ---- the hub starts again on the same data folder: both converge ----
  await startHub()
  await phone.reconnect()
  await mac.reconnect()
  const converged = [await phone.waitTotal("120", 20_000), await mac.waitTotal("120", 20_000)]
  expect(converged[0] === "120" && converged[1] === "120", "after the hub starts again both devices show the same total 120", `phone ${converged[0]}, Mac ${converged[1]}`)
  expect((await phone.syncState("synced")) === "synced" && (await mac.syncState("synced")) === "synced", "both Sync rows show Synced again")
  expect(await barState(phone, "synced") && await barState(mac, "synced"), "P34: both sync dots of the top bar show Synced again")
  await mac.tab("main")
  await mac.press(mac.page.getByTestId("top-sync"))
  expect(await mac.page.getByTestId("sync-state").isVisible() && (await mac.page.getByTestId("sync-state").getAttribute("data-state")) === "synced", mac.step("P34: a click on the sync dot of the top bar opens Settings at Sync"))
  await mac.shot("p34-bar-synced")
  await phone.tab("main")
  await mac.tab("main")
  await phone.shot("main-converged")
  await mac.shot("main-converged")

  // ---- a restart of the hub keeps the room in its file ----
  await stopHub()
  const fileThere = existsSync(roomFile)
  await startHub()
  const fresh = await openDevice("chromium-new", chromium, { ...devices["Pixel 7"] }, true)
  devicesOpen.push(fresh)
  const freshTotal = await fresh.waitTotal("120")
  expect(fileThere && freshTotal === "120", "after a hub restart a new device gets the total 120 from rooms/x-habit.ybin", `file ${fileThere ? "found" : "missing"}, total ${freshTotal}`)
  await fresh.shot("main-after-restart")

  // ---- the hub refuses other rooms and other sites ----
  const code = await roomCloseCode("other-room")
  expect(code === 4400, "a wrong room name is refused with close code 4400", String(code))
  const status = await upgradeStatus("https://evil.example")
  expect(status === 403, "a page of another site is refused", `HTTP ${status}`)

  // ---- the setup page, the certificate, the manifest and the service worker ----
  const setup = fresh.page
  await setup.goto(`${BASE}/`)
  const setupText = (await setup.locator("body").innerText()) ?? ""
  const steps = await setup.locator("ol > li").count()
  expect(
    ["Encryption & credentials", "Install from device storage", "CA certificate", "Install app", "Add to Home screen"].every((t) => setupText.includes(t)) && steps >= 8,
    "the setup page shows the Android steps",
    `${steps} steps`,
  )
  await setup.screenshot({ path: path.join(LOG_DIR, "sync-chromium-setup.png"), fullPage: true })
  if (existsSync(path.join(TLS_DIR, "ca.pem"))) {
    const ca = readFileSync(path.join(TLS_DIR, "ca.pem"))
    const der = await get(`${BASE}/ca.crt`)
    let parsed = false
    try {
      parsed = new X509Certificate(der.body).ca
    } catch {
      parsed = false
    }
    const page = await get(`https://127.0.0.1:${HTTPS_PORT}/`, { ca }).catch((error) => ({ status: firstLine(error), body: Buffer.alloc(0) }))
    expect(
      der.status === 200 && parsed && String(der.headers["content-disposition"]).includes("attachment") && page.status === 200 && page.body.toString().includes('id="app"'),
      "the setup page offers /ca.crt and the HTTPS port serves the app with the certificate",
      `ca.crt ${der.status}, HTTPS ${page.status}`,
    )
  } else {
    const der = await get(`${BASE}/ca.crt`)
    expect(setupText.includes("pnpm cert") && der.status === 404, "with no certificate the setup page says to run pnpm cert", `ca.crt ${der.status}`)
  }

  const manifest = JSON.parse((await get(`${BASE}/manifest.webmanifest`)).body.toString())
  const icons = []
  for (const icon of manifest.icons ?? []) icons.push(`${icon.purpose}:${icon.sizes}:${pngSize((await get(`${BASE}${icon.src}`)).body)}`)
  expect(
    manifest.start_url === "/" && manifest.display === "standalone" && icons.join(",") === "any:192x192:192x192,any:512x512:512x512,maskable:512x512:512x512",
    "the manifest has the 192 px, 512 px and maskable icons",
    icons.join(", "),
  )

  const worker = await phone.page
    .evaluate(() => Promise.race([navigator.serviceWorker.ready.then((r) => r.active?.scriptURL ?? "none"), new Promise((r) => setTimeout(() => r("not ready in 8 s"), 8000))]))
    .catch((error) => firstLine(error))
  expect(worker === `${BASE}/service-worker.js`, phone.step("the service worker registers on http://127.0.0.1"), worker)

  // ---- P37: a round started on the Mac hides the old data on the phone, and Undo brings it back (Q-A 40.7) ----
  {
    const t0 = await mac.total()
    expect(Number(t0) !== 0 && (await phone.waitTotal(t0)) === t0, mac.step("P37: both devices show the total of Round 1 before the New round"), t0)
    const phoneStats = async () => {
      await phone.tab("stats")
      return { all: ((await phone.page.getByTestId("stats-round").textContent()) ?? "").trim(), streak: ((await phone.page.getByTestId("stats-streak").textContent()) ?? "").trim(), rows: await phone.page.getByTestId("click-log").locator(".log-row").count(), rounds: await phone.page.locator(".round-row").count() }
    }
    const before = await phoneStats()
    expect(before.all === t0 && before.rounds === 1 && before.rows > 1, phone.step("P37: before the New round, the phone Stats shows Round 1 and a click log of more than one row"), JSON.stringify(before))
    await mac.tab("stats")
    await mac.press(mac.page.getByTestId("round-history").locator('[data-act="newround"]'))
    await mac.page.getByTestId("ask-ok").waitFor()
    await mac.press(mac.page.getByTestId("ask-ok"))
    expect((await phone.waitTotal("0")) === "0" && (await mac.waitTotal("0")) === "0", phone.step("P37: the New round on the Mac gives total 0 on the phone and on the Mac"), await phone.total())
    const after = await phoneStats()
    const list = ((await phone.page.getByTestId("round-history").textContent()) ?? "")
    expect(/^[+−-]?0$/.test(after.all) && after.streak === "0 days" && after.rows === 1 && after.rounds === 2 && list.includes("Round 1") && list.includes(`+${t0}`), phone.step("P37: the phone Stats shows 0, a 0 day streak, one log row and Round 1 in the round list"), JSON.stringify(after))
    await phone.shot("p37-stats-after-round")
    await phone.tab("day")
    const dailyTaps = await phone.page.locator('[data-testid="day-event"]').count()
    await phone.tab("calendar")
    const calendarTaps = await phone.page.getByTestId("calendar-tap").count()
    expect(dailyTaps === 0 && calendarTaps === 0, phone.step("P37: the phone Daily and Calendar show no tap of Round 1"), `${dailyTaps} ${calendarTaps}`)
    await phone.tapTask("Push-ups", 1)
    const t1 = await phone.total()
    expect(Number(t1) > 0 && (await mac.waitTotal(t1)) === t1, mac.step("P37: a tap on the phone counts in Round 2 and shows on the Mac"), t1)
    await mac.press(mac.page.getByTestId("undo"))
    const back = await mac.total()
    expect(Number(back) >= Number(t0) && (await phone.waitTotal(back)) === back && await phone.roundCount() === 1, phone.step("P37: Undo of the New round on the Mac brings the old data back on the phone"), `${t0} ${t1} ${back}`)
    await phone.tab("main")
    await mac.tab("main")
  }

  // ---- P38: the hub serves a newer build, so the phone shows the update button, and a tap switches to it (Q-A 40.8) ----
  // The check changes the worker file of this run's build for a moment and puts it back. packages/app/dist is not left changed.
  const workerFile = path.join(ROOT, "packages", "app", "dist", "service-worker.js")
  const workerText = readFileSync(workerFile, "utf8")
  const sw = await get(`${BASE}/service-worker.js`)
  const idx = await get(`${BASE}/index.html`)
  expect(sw.headers["cache-control"] === "no-cache" && sw.headers["service-worker-allowed"] === "/" && idx.headers["cache-control"] === "no-cache", "P38: the hub sends the worker file and index.html with no-cache, so a new build shows", `${sw.headers["cache-control"]} | ${idx.headers["cache-control"]}`)
  const upd = await openDevice("chromium-update", chromium, { ...devices["Pixel 7"] }, true)
  devicesOpen.push(upd)
  try {
    expect((await upd.syncState("synced")) === "synced", upd.step("P38: a phone that loads the app from the hub is synced"))
    await upd.tab("main")
    await upd.page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15_000 })
    const button = upd.page.getByTestId("app-update")
    expect(await button.count() === 0, upd.step("P38: with the build of the hub unchanged there is no update button"))
    await upd.tapTask("Push-ups", 1)
    const before = await upd.total()
    writeFileSync(workerFile, `${workerText}\n// P38 check: a newer build of the hub\n`)
    await upd.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    const shows = await button.waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false)
    expect(shows, upd.step("P38: when the hub serves a newer build and the app comes to the front, the update button shows"))
    await upd.shot("p38-update-button")
    const loaded = upd.page.waitForEvent("load", { timeout: 15_000 }).then(() => true, () => false)
    await upd.press(button)
    expect(await loaded, upd.step("P38: a tap on the button reloads the app"))
    await upd.page.getByTestId("tab-main").waitFor()
    expect((await upd.syncState("synced")) === "synced", upd.step("P38: after the reload the phone is synced again"))
    expect(await upd.waitTotal(before) === before && await upd.page.getByTestId("app-update").count() === 0, upd.step("P38: after the reload the total is the same and the button is gone"), `${before} -> ${await upd.total()}`)
    expect(await mac.waitTotal(before) === before, mac.step("P38: the Mac shows the same total, so the tap before the update is kept"), `${before} -> ${await mac.total()}`)
  } finally {
    writeFileSync(workerFile, workerText)
  }
  expect(readFileSync(workerFile, "utf8") === workerText, "P38: the check puts the worker file of packages/app/dist back as it was")

  // ---- P42: Erase forever on the Mac leaves no task name on the hub or on the phone, and Undo brings it back (Q-A 43.2) ----
  {
    const NAME = "Zebra Quartz Sync"
    const counts = (device) => device.page.evaluate(() => window.__xhabitCheck.docCounts())
    const mentions = (device, text) => device.page.evaluate((t) => window.__xhabitCheck.docMentions(t), text)
    // Polls a read until the answer fits, for about 10 s.
    const until = async (read, ok) => {
      let last = await read()
      for (let i = 0; i < 40 && !ok(last); i++) { await mac.page.waitForTimeout(250); last = await read() }
      return last
    }
    // The saved updates of one device, as text.
    const idbHas = (device, names) => device.page.evaluate(async (list) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open("x-habit"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      const rows = await new Promise((res, rej) => { const q = db.transaction("updates", "readonly").objectStore("updates").getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
      db.close()
      const text = rows.map((u) => { let s = ""; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return s }).join("\n")
      return Object.fromEntries(list.map((n) => [n, text.includes(n)]))
    }, names)
    const idbWithout = (device, name) => until(() => idbHas(device, [name]), (r) => r[name] === false)
    const hubHas = (text) => existsSync(roomFile) && readFileSync(roomFile).includes(Buffer.from(text))
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

    await makeTask(phone, NAME)
    await phone.tapTask(NAME, 2)
    await phone.tab("main")
    const taskId = await phone.page.locator(`.row[data-name="${NAME}"]`).getAttribute("data-id")
    const before = await counts(phone)
    const macBefore = await until(() => counts(mac), (c) => same(c, before))
    expect(same(macBefore, before) && before.taps >= 2, "P42: a task with 2 taps made on the phone shows on the Mac", JSON.stringify({ phone: before, mac: macBefore }))
    const hubBefore = await until(async () => hubHas(NAME), (v) => v === true)
    const savedBefore = [await idbHas(phone, [NAME]), await idbHas(mac, [NAME])]
    expect(hubBefore && savedBefore[0][NAME] && savedBefore[1][NAME], "P42: before the erase the name is in the hub file and in the saved updates of both devices", JSON.stringify({ hub: hubBefore, phone: savedBefore[0][NAME], mac: savedBefore[1][NAME] }))

    // -- the erase, from the card menu on the Mac --
    await mac.tab("main")
    const menu = mac.page.getByTestId("row-menu")
    await mac.page.locator(`.row[data-name="${NAME}"] .nm b`).click({ button: "right" })
    await menu.waitFor({ timeout: 3000 })
    expect(await menu.getByTestId("menu-erase").isVisible(), mac.step("P42: the card menu shows Erase forever"))
    await mac.press(menu.getByTestId("menu-erase"))
    const dialog = mac.page.getByTestId("erase-dialog")
    await dialog.waitFor({ timeout: 3000 })
    const title = (await mac.page.getByTestId("erase-title").textContent()) ?? ""
    expect(title === `Erase "${NAME}" and all its data?`, mac.step("P42: the confirm window names the task"), title)
    await mac.shot("p42-confirm")
    await mac.press(mac.page.getByTestId("erase-ok"))
    await dialog.waitFor({ state: "detached", timeout: 3000 })
    const macAfter = await counts(mac)
    expect(macAfter.tasks === before.tasks - 1 && macAfter.taps === before.taps - 2 && macAfter.log <= before.log, mac.step("P42: the Mac drops the task and its 2 taps"), JSON.stringify({ before, after: macAfter }))

    // -- the phone, the hub file and the saved updates --
    const phoneAfter = await until(() => counts(phone), (c) => same(c, macAfter))
    expect(same(phoneAfter, macAfter) && await phone.page.locator(`.row[data-name="${NAME}"]`).count() === 0 && await mentions(phone, NAME) === false, phone.step("P42: the erase reaches the phone, which holds no record with the name"), JSON.stringify({ phone: phoneAfter, mac: macAfter }))
    const hubGone = await until(async () => hubHas(NAME), (v) => v === false)
    expect(hubGone === false, "P42: after the erase the hub file holds no copy of the task name", `file ${existsSync(roomFile) ? "found" : "missing"}`)
    // The task id and the tap ids stay as empty keys in Yjs. This is information, not a pass or fail.
    console.log(`INFO  P42: the task id ${hubHas(taskId) ? "stays" : "does not stay"} in the hub file as an empty key. It holds no name, no value and no time.`)
    const savedMac = await idbWithout(mac, NAME)
    const savedPhone = await idbWithout(phone, NAME)
    expect(savedMac[NAME] === false, mac.step("P42: the saved updates of the erasing device hold no copy of the name"))
    expect(savedPhone[NAME] === false, phone.step("P42: the saved updates of the other device hold no copy of the name after the delete arrives"))
    await phone.tab("main")
    await phone.shot("p42-after-erase")
    await mac.shot("p42-after-erase")

    // -- one Undo brings it all back on both devices and in the hub file --
    await mac.press(mac.page.getByTestId("undo"))
    await mac.page.waitForTimeout(200)
    const macBack = await counts(mac)
    expect(same(macBack, { ...before, log: macBack.log }) && macBack.log === before.log + 1, mac.step("P42: Undo restores the task and the 2 taps and adds one click-log row"), JSON.stringify({ before, back: macBack }))
    const phoneBack = await until(() => counts(phone), (c) => same(c, macBack))
    expect(same(phoneBack, macBack) && await phone.page.locator(`.row[data-name="${NAME}"]`).count() === 1, phone.step("P42: the restored task shows on the phone"), JSON.stringify({ phone: phoneBack, mac: macBack }))
    const hubBack = await until(async () => hubHas(NAME), (v) => v === true)
    expect(hubBack === true, "P42: after Undo the hub file holds the task again")
    await phone.shot("p42-after-undo")
    await mac.shot("p42-after-undo")
    await phone.tab("main")
    await mac.tab("main")
  }

  // ---- P41: a tap on one device shows in the Main cards of the other device (Q-A 43.4) ----
  {
    const num = (text) => Number(String(text).replace(/\s*today$/, "").replace("\u2212", "-").replace("+", "").replace(/,/g, ""))
    const cardsOf = (device) => device.page.evaluate(() => ({
      blocks: document.querySelectorAll('[data-testid="mini-block"]').length,
      pill: document.querySelector('[data-testid="mini-points"]')?.textContent ?? null,
      today: document.querySelector('[data-testid="today"]')?.textContent ?? "",
      cell: document.querySelector('[data-testid="mini-week-day"][aria-current="date"] b')?.textContent ?? "",
    }))
    const until = async (device, ok) => {
      let last = await cardsOf(device)
      for (let i = 0; i < 40 && !ok(last); i++) { await device.page.waitForTimeout(250); last = await cardsOf(device) }
      return last
    }
    await mac.tab("main")
    await phone.tab("main")
    const m0 = await cardsOf(mac)
    const p0 = await cardsOf(phone)
    expect(m0.blocks === p0.blocks && num(m0.cell) === num(p0.cell) && num(m0.today) === num(m0.cell) && m0.pill === `${num(m0.cell) < 0 ? "\u2212" : "+"}${Math.abs(num(m0.cell))}`, "P41: before the tap both devices show the same blocks and the same points of today in the cards", JSON.stringify({ mac: m0, phone: p0 }))
    await phone.tapTask("Push-ups", 1)
    const m1 = await until(mac, (c) => c.blocks === m0.blocks + 1)
    const p1 = await cardsOf(phone)
    expect(m1.blocks === m0.blocks + 1 && p1.blocks === m0.blocks + 1 && num(m1.cell) === num(m0.cell) + 20 && num(p1.cell) === num(m1.cell) && num(m1.today) === num(m1.cell) && m1.pill === `+${num(m1.cell)}`, mac.step("P41: a tap on the phone adds a block and 20 points to the Today strip and the Week card of the Mac"), JSON.stringify({ before: m0, mac: m1, phone: p1 }))
    await mac.shot("p41-after-phone-tap")
    await mac.tapTask("Push-ups", 1)
    const p2 = await until(phone, (c) => c.blocks === m0.blocks + 2)
    const m2 = await cardsOf(mac)
    expect(p2.blocks === m0.blocks + 2 && m2.blocks === m0.blocks + 2 && num(p2.cell) === num(m0.cell) + 40 && num(m2.cell) === num(p2.cell), phone.step("P41: a tap on the Mac shows in the Today strip and the Week card of the phone"), JSON.stringify({ mac: m2, phone: p2 }))
    await phone.shot("p41-after-mac-tap")
    // Undo works on its own device. The phone undoes its tap and the cards of the Mac follow.
    await phone.tab("main")
    await phone.press(phone.page.getByTestId("undo"))
    const m3 = await until(mac, (c) => c.blocks === m0.blocks + 1)
    expect(m3.blocks === m0.blocks + 1 && num(m3.cell) === num(m0.cell) + 20, mac.step("P41: Undo of the phone tap takes its block and its points out of the cards of the Mac"), JSON.stringify(m3))
    await mac.press(mac.page.getByTestId("undo"))
    const p4 = await until(phone, (c) => c.blocks === m0.blocks)
    expect(p4.blocks === m0.blocks && num(p4.cell) === num(m0.cell), phone.step("P41: Undo of the Mac tap takes the cards of the phone back to where they started"), JSON.stringify(p4))
    await phone.tab("main")
    await mac.tab("main")
  }

  for (const device of devicesOpen) expect(device.errors.length === 0, device.step("no page error and no console error"), device.errors.slice(0, 3).join(" | "))
} catch (error) {
  report("FAIL", "the check could not finish", firstLine(error))
  for (const device of devicesOpen) await device.shot("failure").catch(() => {})
} finally {
  for (const device of devicesOpen) await device.browser.close().catch(() => {})
  await stopHub()
  rmSync(dataDir, { recursive: true, force: true })
}

console.log("")
if (skips.length > 0) console.log(`${skips.length} step(s) skipped: ${skips.join("; ")}`)
if (failures.length + skips.length > 0) {
  console.log(`FAIL: ${failures.length + skips.length} step(s) failed: ${[...failures, ...skips].join("; ")}`)
  process.exit(1)
}
console.log("PASS")
