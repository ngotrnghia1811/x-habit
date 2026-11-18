#!/usr/bin/env node
// The browser check of the app (README.md, Checks).
//
// It builds packages/app, serves packages/app/dist on a free port, and drives
// the real UI with Playwright in two fresh headless browsers:
// - a phone-size Chromium with touch (the Pixel 7 profile),
// - a Mac-size WebKit (1280 x 800).
// Each browser starts with an empty IndexedDB. The check prints one row per
// step and saves screenshots in check-logs/ as app-<browser>-<step>.png.
// It prints PASS only when every step passed. A SKIP is not a pass.

import { execFileSync } from "node:child_process"
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const DIST = path.join(ROOT, "packages", "app", "dist")
const LOG_DIR = path.join(ROOT, "check-logs")
// WHY: these ports belong to the hubs and checks of x-pdf, x-editor and x-habit.
const BLOCKED_PORTS = new Set([17027, 17028, 17017, 17018, 17037, 17038, 17067, 17068])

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

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" }

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    let file = path.join(DIST, decodeURIComponent(url.pathname))
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(DIST, "index.html")
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" })
    createReadStream(file).pipe(res)
  })
  return new Promise((resolve, reject) => {
    const tryListen = () => {
      server.once("error", reject)
      // Port 0: the system gives a free port.
      server.listen(0, "127.0.0.1", () => {
        const port = server.address().port
        if (BLOCKED_PORTS.has(port)) {
          server.close(tryListen)
          return
        }
        resolve({ server, port })
      })
    }
    tryListen()
  })
}

// One run in one browser. `phone` uses touch for taps, the long press and the drag.
async function runBrowser(label, browserType, contextOptions, phone, url) {
  const browser = await browserType.launch({ headless: true })
  const context = await browser.newContext(contextOptions)
  await context.tracing.start({ screenshots: true, snapshots: true })
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
  page.setDefaultTimeout(8000)
  const errors = []
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console error: ${m.text()}`)
  })
  const cdp = phone ? await context.newCDPSession(page) : null
  const step = (name) => `${label}: ${name}`
  const shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `app-${label}-${name}.png`) })
  const p20Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p20-${label}-${name}.png`) })
  const p19Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p19-${label}-${name}.png`) })
  const press = (locator) => (phone ? locator.tap() : locator.click())
  const text = async (locator) => ((await locator.textContent()) ?? "").trim()
  const total = () => text(page.getByTestId("total"))
  const row = (name) => page.locator(`.row[data-name="${name}"]`)
  const trow = (name) => page.locator(`.trow[data-name="${name}"]`)
  const toast = page.getByTestId("toast")
  const settle = () => page.waitForTimeout(120)
  const tab = async (name) => {
    if (await page.getByTestId("settings-window").isVisible()) await press(page.locator('[data-act="settings-close"]'))
    await press(page.getByTestId(`tab-${name}`))
    await settle()
  }
  const settings = async (section = "display") => {
    if (!await page.getByTestId("settings-window").isVisible()) {
      if (phone || page.viewportSize().width < 720) await tab("main")
      await press(page.locator('[data-act="settings"]:visible'))
    }
    await press(page.locator(`[data-act="settings-section"][data-v="${section}"]`))
  }
  const setZoom = async (percent) => {
    await page.locator('[data-f="ui-zoom"]').evaluate((el, value) => { el.value = String(value); el.dispatchEvent(new Event("input", { bubbles: true })) }, percent)
  }
  const center = async (locator) => {
    const b = await locator.boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points })
  const typeField = async (locator, value) => {
    await locator.fill(value)
    await locator.press("Enter")
    await settle()
  }

  try {
    await page.goto(url)
    await page.getByTestId("tab-main").waitFor()
    expect(
      (await page.getByTestId("empty").isVisible()) && (await text(page.getByTestId("round"))).includes("Round 1") && (await total()) === "0",
      step("first start shows Round 1, a total of 0 and the empty state"),
    )
    await shot("main-empty")

    // ---- make a group and items through the Tasks tab and the edit sheet ----
    await tab("tasks")
    await press(page.locator('.th [data-act="addtask"]'))
    const sheet = page.getByTestId("sheet")
    const title = page.getByTestId("sheet-title")
    const name = page.locator('[data-f="name"]')
    await sheet.waitFor()
    await typeField(name, "Exercise")
    await press(sheet.locator('[data-act="sign"][data-v="0"]'))
    await settle()
    await typeField(page.locator('[data-f="newtag"]'), "health")
    const tagChip = await text(sheet.locator(".chip.tagc").first())
    expect(tagChip === "health", step("a new tag shows as a chip in the edit sheet"), tagChip)
    await press(sheet.locator('[data-act="addsub"]'))
    await settle()
    await typeField(name, "Push-ups")
    await press(sheet.locator('[data-act="quick"][data-v="20"]'))
    await settle()
    await typeField(page.locator('[data-f="goal"]'), "100")
    await shot("edit-sheet")
    expect((await text(title)) === "Edit: Push-ups", step("the edit sheet names the new item"), await text(title))
    await press(sheet.locator('[data-act="close"]'))
    await settle()
    await press(trow("Exercise").locator(".nm"))
    await settle()
    await press(sheet.locator('[data-act="addsub"]'))
    await settle()
    await typeField(name, "Junk food")
    await press(sheet.locator('[data-act="sign"][data-v="-1"]'))
    await settle()
    await typeField(page.locator('[data-f="value"]'), "30")
    await press(sheet.locator('[data-act="close"]'))
    await settle()
    await press(page.locator('.th [data-act="addtask"]'))
    await settle()
    await typeField(name, "Water")
    await press(sheet.locator('[data-act="close"]'))
    await settle()
    const depths = await page.locator(".trow").evaluateAll((els) => els.map((e) => `${e.dataset.name}:${e.dataset.depth}`))
    expect(
      depths.join(",") === "Exercise:0,Push-ups:1,Junk food:1,Water:0",
      step("Tasks shows the group, its two items and one top task"),
      depths.join(", "),
    )
    const values = await page.locator(".trow .vt").allTextContents()
    expect(values.join(",") === "group,+20,\u221230,+10", step("the values are group, +20, -30 and +10"), values.join(", "))

    // ---- tap, total, subtotal and message ----
    await tab("main")
    await press(row("Push-ups").locator(".vb"))
    const toastText = await text(toast)
    const sub = await text(row("Push-ups").locator("small"))
    expect(
      (await total()) === "20" && sub.startsWith("20 this round") && toastText.includes("+20 Push-ups"),
      step("a tap adds +20 to the total and the subtotal and shows the message"),
      `total ${await total()}, "${sub}", message "${toastText}"`,
    )
    expect((await text(row("Exercise").locator("small"))).startsWith("20 this round"), step("the group subtotal counts its items"))
    await shot("message")

    // ---- Undo and Redo ----
    await press(page.getByTestId("undo"))
    const afterUndo = await total()
    await press(page.getByTestId("redo"))
    expect(afterUndo === "0" && (await total()) === "20", step("the Undo and Redo buttons take the tap back and again"), `${afterUndo} then ${await total()}`)
    if (!phone) {
      await page.locator(".hd .tot").click()
      await page.keyboard.press("Meta+z")
      const k1 = await total()
      await page.keyboard.press("Shift+Meta+z")
      expect(k1 === "0" && (await total()) === "20", step("Cmd+Z and Shift+Cmd+Z undo and redo"), `${k1} then ${await total()}`)
    }

    // ---- a bad tap and the Undo of the message ----
    await press(row("Junk food").locator(".vb"))
    const negClass = await page.getByTestId("total").getAttribute("class")
    const neg = await total()
    await press(page.getByTestId("toast-undo"))
    await settle()
    expect(
      neg === "\u221210" && (negClass ?? "").includes("neg") && (await total()) === "20",
      step("a bad tap shows the total below 0 in red, and the message Undo takes it back"),
      `${neg} then ${await total()}`,
    )

    await press(page.locator('.chip[data-v="health"]'))
    const tagged = await page.locator(".row").evaluateAll((els) => els.map((e) => e.dataset.name).join(","))
    await press(page.locator('.chip[data-v="all"]'))
    expect(tagged === "Exercise,Push-ups,Junk food", step("the tag chip filters Main, and items get the tag of their group"), tagged)

    // ---- row menu: Hide, then Restore in Tasks ----
    if (phone) {
      const p = await center(row("Water").locator(".nm"))
      await touch("touchStart", [{ x: p.x, y: p.y }])
      await page.waitForTimeout(700)
      await touch("touchEnd", [])
    } else {
      await row("Water").locator(".nm b").click({ button: "right" })
    }
    const menu = page.getByTestId("row-menu")
    const menuOpen = await menu.isVisible()
    expect(menuOpen, step(phone ? "a long press opens the row menu" : "a right-click opens the row menu"))
    await shot("row-menu")
    if (menuOpen) {
      await press(menu.locator('[data-act="m-state"][data-v="hidden"]'))
      await settle()
    }
    expect((await row("Water").count()) === 0, step("Hide from Main takes the task off Main"))
    await tab("tasks")
    await press(page.locator('[data-act="filter"][data-v="hidden"]'))
    await settle()
    const hiddenCount = await text(page.locator('[data-act="filter"][data-v="hidden"] em'))
    expect(hiddenCount === "1" && (await trow("Water").count()) === 1, step("Tasks lists the task under Hidden with a count"), `count ${hiddenCount}`)
    await shot("tasks-filter")
    await press(trow("Water").locator(".nm"))
    await settle()
    await press(sheet.locator('[data-act="state"][data-v="active"]'))
    await settle()
    await press(page.locator('[data-act="filter"][data-v="active"]'))
    await settle()
    expect((await trow("Water").count()) === 1, step("Restore brings the task back to Active"))

    // ---- drag a task into a group ----
    const from = await center(trow("Water").locator(".grip"))
    const to = await center(trow("Exercise"))
    if (phone) {
      await touch("touchStart", [{ x: from.x, y: from.y }])
      for (let i = 1; i <= 12; i++) {
        await touch("touchMove", [{ x: from.x, y: from.y + ((to.y - from.y) * i) / 12 }])
        await page.waitForTimeout(16)
      }
      await touch("touchEnd", [])
    } else {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x, to.y, { steps: 12 })
      await page.mouse.up()
    }
    await settle()
    const waterDepth = await trow("Water").getAttribute("data-depth")
    expect(waterDepth === "1", step(`a ${phone ? "touch" : "mouse"} drag moves the task into the group`), `depth ${waterDepth}`)
    await tab("main")
    expect((await row("Water").getAttribute("data-depth")) === "1", step("Main shows the moved task inside the group"))

    // ---- task bar, streaks ----
    const barText = await text(row("Push-ups").getByTestId("task-bar"))
    expect(barText === "20 / 100", step("the task goal draws a task bar with 20 / 100"), barText)
    const seeded = await page.evaluate(() =>
      window.__xhabitCheck.seedTaps([
        { task: "Push-ups", value: 20, daysAgo: 1 },
        { task: "Push-ups", value: 20, daysAgo: 2 },
        { task: "Push-ups", value: 20, daysAgo: 3 },
        { task: "Junk food", value: -30, daysAgo: 3 },
      ]),
    )
    await settle()
    const streak = await text(page.getByTestId("streak"))
    const taskStreak = await text(row("Push-ups").getByTestId("task-streak"))
    const clean = await text(row("Junk food").getByTestId("clean"))
    expect(
      seeded === 4 && streak === "4 day streak" && taskStreak === "4" && clean === "3 days clean",
      step("the daily streak, the task streak and the days clean come from the taps"),
      `"${streak}", Push-ups "${taskStreak}", Junk food "${clean}"`,
    )
    expect((await total()) === "20", step("taps before the round do not count in the round total"), await total())
    await shot("main-light")

    // ---- Settings: goal and bar zoom ----
    await settings("goal")
    await shot("setting")
    const goal = page.locator('[data-f="goal-round"]')
    await typeField(goal, "2000")
    const zoomOut = await text(toast)
    await typeField(goal, "100")
    const zoomIn = await text(toast)
    expect(
      zoomOut.includes("Bar zoomed out: 0 to 200") && zoomIn.includes("Bar zoomed in: 0 to 100"),
      step("a goal change zooms the bar and shows the message"),
      `"${zoomOut}" then "${zoomIn}"`,
    )
    await tab("main")
    const stage = await text(page.locator(".stages b.on"))
    expect(stage === "100" && (await text(page.getByTestId("scale"))) === "100", step("the bar scale shows the step 0 to 100"), stage)
    for (let i = 0; i < 4; i++) await press(row("Push-ups").locator(".vb"))
    await settle()
    const banner = page.getByTestId("banner")
    const fillClass = await page.getByTestId("fill").getAttribute("class")
    expect(
      (await banner.isVisible()) && (await text(banner)).includes("Start round 2") && (fillClass ?? "").includes("done") && (await total()) === "100",
      step("at the goal the bar is full and orange and the banner offers round 2"),
      await text(banner),
    )
    await page.waitForTimeout(900)
    await shot("banner")

    // ---- New round through the confirm dialog ----
    await settings("goal")
    await press(page.locator('[data-act="newround"]'))
    const ok = page.getByTestId("ask-ok")
    await ok.waitFor()
    await shot("new-round-dialog")
    await press(ok)
    await settle()
    expect(
      (await text(page.getByTestId("round"))).includes("Round 2") && (await total()) === "0",
      step("New round through the confirm dialog starts Round 2 at 0"),
      `${await text(page.getByTestId("round"))}, total ${await total()}`,
    )

    // ---- Dark ----
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await settle()
    await shot("setting-dark")
    await tab("main")
    await page.waitForTimeout(900)
    expect((await page.locator("html").getAttribute("data-theme")) === "dark", step("the Dark theme applies"))
    await shot("main-dark")

    // ---- reload: the data stays in IndexedDB ----
    await page.reload()
    await page.getByTestId("tab-main").waitFor()
    await row("Push-ups").waitFor()
    expect(
      (await text(page.getByTestId("round"))).includes("Round 2") &&
        (await row("Water").getAttribute("data-depth")) === "1" &&
        (await page.locator("html").getAttribute("data-theme")) === "dark",
      step("after a reload the tasks, the round and the theme stay"),
    )
    const kinds = new Set(await page.evaluate(() => window.__xhabitCheck.logKinds()))
    const want = ["round", "add", "edit", "tap", "undo", "redo", "hide", "restore", "move", "goal"]
    const missing = want.filter((k) => !kinds.has(k))
    expect(missing.length === 0, step("the click log holds taps and changes"), missing.length ? `missing ${missing.join(", ")}` : [...kinds].join(", "))

    // ---- P5: deterministic history in this isolated browser only ----
    await page.evaluate(() => {
      const date = new Date()
      date.setHours(0, 0, 0, 0)
      const now = date.getTime()
      const day = (offset) => { const d = new Date(now); d.setDate(d.getDate() + offset); return d.getTime() }
      const fixture = { tasks: [], taps: [], rounds: [], tags: { health: "#0f8a3c", mind: "#8b4fe0" }, log: [] }
      const task = (id, name, value, parentId, state, tags) => fixture.tasks.push({ id, name, value, parentId, state, tags, order: 0, icon: "spark", color: "#2f6fec", goal: null, created: day(-150) })
      task("group", "Exercise", 5, null, "active", ["health"])
      task("push", "Push-ups renamed", 20, "group", "active", ["mind"])
      task("read", "Read", 150, null, "hidden", ["mind"])
      task("scroll", "Scrolling", -30, null, "archived", ["mind"])
      task("old", "Old habit", 10, null, "deleted", ["health"])
      fixture.rounds.push({ id: "r1", number: 1, start: day(-150), goal: 10000 }, { id: "r2", number: 2, start: day(-10), goal: 10000 })
      const tap = (taskId, name, value, offset, hour, minute, second, device, mark = "none") => {
        const time = new Date(day(offset))
        time.setHours(hour, minute, second, 0)
        const id = `seed-${String(fixture.taps.length).padStart(3, "0")}`
        const row = { id, taskId, value, time: time.getTime(), deviceId: `check-${device.toLowerCase()}`, device, mark }
        fixture.taps.push(row)
        fixture.log.push({ id, time: row.time, deviceId: row.deviceId, device, kind: "tap", text: `${value < 0 ? "−" : "+"}${Math.abs(value)} ${name}`, tapId: id })
      }
      tap("push", "Push-ups", 20, 0, 8, 1, 10, "Mac")
      tap("read", "Read", 150, 0, 9, 20, 5, "Phone")
      tap("scroll", "Scrolling", -30, 0, 11, 15, 32, "Phone")
      tap("push", "Push-ups", 999, 0, 12, 0, 0, "Mac", "undone")
      tap("push", "Push-ups", 888, 0, 12, 1, 0, "Phone", "deleted")
      tap("push", "Push-ups", 20, -1, 8, 0, 0, "Mac")
      tap("scroll", "Scrolling", -50, -1, 8, 1, 0, "Phone")
      tap("push", "Push-ups", 20, -2, 8, 0, 0, "Mac")
      tap("scroll", "Scrolling", -20, -2, 8, 1, 0, "Phone")
      tap("old", "Old habit", 10, -3, 8, 0, 0, "Mac")
      tap("group", "Exercise", 5, -3, 8, 1, 0, "Mac")
      tap("missing", "Lost task", 7, -4, 8, 0, 0, "Phone")
      for (let i = 0; i < 40; i++) tap("push", "Push-ups", 1, -20 - i, 8, 0, 0, i % 2 ? "Phone" : "Mac")
      window.__xhabitCheck.seedStats(fixture)
    })
    await settings()
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("stats")
    await page.waitForFunction(() => !document.querySelector('[data-testid="toast"]')?.classList.contains("on"))
    expect(
      await text(page.getByTestId("stats-today")) === "+140" && await text(page.getByTestId("stats-round")) === "132" && await text(page.getByTestId("stats-all")) === "172" && await text(page.getByTestId("stats-streak")) === "5 days",
      step("Stats cards derive today 140, round 132, all time 172 and five good days"),
      (await page.locator(".stat-big").allTextContents()).join(", "),
    )
    expect(await page.locator('[data-act="stats-tag"][data-v="all"]').getAttribute("aria-pressed") === "true", step("Stats starts with an explicit all-tags scope"))
    expect(await page.getByTestId("chart-zero").count() === 1 && await page.locator(".chart-negative").count() === 30, step("30-day chart includes negative bars and a zero baseline"))
    await shot("stats-light")
    await press(page.locator('[data-act="stats-range"][data-v="week"]'))
    expect(await page.locator(".chart-positive").count() === 12, step("Points switches to twelve real weekly bins"))
    await press(page.locator('[data-act="stats-range"][data-v="month"]'))
    expect(await page.locator(".chart-positive").count() === 6, step("Points switches to six real monthly bins"))
    await press(page.locator('[data-act="stats-range"][data-v="day"]'))
    const negativeHeat = page.locator('.heat-cell[data-date="2026-11-14"]')
    const zeroHeat = page.locator('.heat-cell[data-date="2026-11-13"]')
    expect(
      await negativeHeat.locator("svg").count() === 1 && (await negativeHeat.getAttribute("class")).includes("negative-day") && (await zeroHeat.getAttribute("class")).includes("zero-day") && (await zeroHeat.getAttribute("aria-label")).includes("2 taps"),
      step("heat map separates negative, zero and empty days and flames track good taps"),
    )
    await page.locator(".heat-grid").scrollIntoViewIfNeeded()
    await shot("stats-activity-light")
    const ownPoints = await page.getByTestId("task-points").allTextContents()
    const ownText = ownPoints.join(" | ")
    expect(ownText.includes("Read (hidden)") && ownText.includes("Scrolling (archived)") && ownText.includes("Old habit (deleted)") && ownText.includes("Missing task"), step("task breakdown retains hidden, archived, deleted and missing task points"), ownText)
    expect(await text(page.getByTestId("task-points").filter({ hasText: "Exercise" }).locator("b")) === "+5", step("task breakdown counts own group taps without child double-counting"))
    await press(page.locator('[data-act="stats-tag"][data-v="health"]'))
    const filteredTasks = await page.getByTestId("task-points").allTextContents()
    expect(filteredTasks.length === 3 && !filteredTasks.join().includes("Read") && await text(page.getByTestId("stats-all")) === "172" && (await text(page.getByTestId("stats-scope"))).includes("health"), step("tag chips filter inherited point breakdowns and leave global cards clear"))
    await press(page.locator('[data-act="stats-tag"][data-v="all"]'))
    await page.getByTestId("task-points").last().scrollIntoViewIfNeeded()
    await shot("stats-breakdowns-light")
    const history = await text(page.getByTestId("round-history"))
    expect(history.includes("Round 2 · Current") && history.includes("+132") && history.includes("Round 1") && history.includes("+40"), step("round history derives old and current totals"), history)
    await page.getByTestId("round-history").scrollIntoViewIfNeeded()
    await shot("stats-rounds-light")

    const log = page.getByTestId("click-log")
    expect(await log.locator(".log-row").count() === 30, step("Click log starts with thirty saved rows"))
    await press(log.locator('[data-act="log-more"]'))
    expect(await log.locator(".log-row").count() === 52, step("Load more shows the remaining saved rows"))
    await page.locator('[data-f="log-action"]').selectOption("tap")
    await page.locator('[data-f="log-date"]').fill("2026-11-15")
    await page.locator('[data-f="log-date"]').dispatchEvent("change")
    await page.locator('[data-f="log-device"]').selectOption("check-phone")
    expect(await log.locator(".log-row").count() === 3 && (await log.locator(".log-row").allTextContents()).every((row) => row.includes("Phone")), step("log filters combine action, local date and exact device"))
    await shot("stats-log-light")
    await press(log.locator('[data-act="log-clear"]'))

    // Saved text, seconds and devices are independent from current task names.
    await tab("calendar")
    expect(await text(page.getByTestId("calendar-label")) === "November 2026" && (await page.locator(".weekday").allTextContents()).join() === "Mon,Tue,Wed,Thu,Fri,Sat,Sun", step("Month starts Monday and shows November 2026"))
    const details = await text(page.getByTestId("calendar-detail"))
    expect(await text(page.getByTestId("calendar-net")) === "+140" && await page.getByTestId("calendar-tap").count() === 3 && details.includes("Push-ups") && !details.includes("renamed") && details.includes("08:01:10") && details.includes("09:20:05") && details.includes("11:15:32") && details.includes("Phone") && details.includes("Mac"), step("selected day shows effective taps, saved names, exact seconds and devices"), details)
    const monthCell = page.locator('.cal-day[data-date="2026-11-15"]')
    const target = await monthCell.boundingBox()
    const outline = await monthCell.evaluate((el) => getComputedStyle(el).outlineStyle)
    expect(target.width >= 44 && target.height >= 44 && outline === "solid", step("selected Month cell has an accent outline and a usable touch target"))
    await shot("calendar-month-light")
    await press(page.locator('[data-act="calendar-move"][data-v="-1"]'))
    expect(await text(page.getByTestId("calendar-label")) === "October 2026", step("Previous month uses calendar navigation"))
    await press(page.locator('[data-act="calendar-move"][data-v="1"]'))
    await press(page.locator('[data-act="calendar-move"][data-v="1"]'))
    expect(await text(page.getByTestId("calendar-label")) === "December 2026", step("Next month uses calendar navigation"))
    await press(page.locator('[data-act="calendar-today"]'))
    await press(page.locator('.cal-day[data-date="2026-11-14"]'))
    expect(await text(page.getByTestId("calendar-net")) === "−30" && await page.locator('.cal-day[data-date="2026-11-14"] .stk').count() === 1, step("negative-net Calendar days still have a good-tap flame"))
    await press(page.locator('.cal-day[data-date="2026-11-13"]'))
    expect(await text(page.getByTestId("calendar-net")) === "+0" && await page.getByTestId("calendar-tap").count() === 2, step("zero points with taps differs from empty"))
    await press(page.locator('.cal-day[data-date="2026-11-09"]'))
    expect((await text(page.getByTestId("calendar-detail"))).includes("No taps on this day."), step("empty selected dates show a clear empty state"))
    await press(page.locator('[data-act="calendar-today"]'))
    await press(page.locator('[data-act="calendar-view"][data-v="week"]'))
    const weekDates = await page.locator(".cal-day").evaluateAll((els) => els.map((e) => e.dataset.date))
    expect(weekDates.length === 7 && weekDates[0] === "2026-11-09" && weekDates[6] === "2026-11-15", step("Week shows Monday to Sunday and the same selected taps"), weekDates.join(", "))
    await shot("calendar-week-light")
    await press(page.locator('[data-act="calendar-move"][data-v="-1"]'))
    expect((await page.locator(".cal-day").first().getAttribute("data-date")) === "2026-11-02", step("Previous week moves seven calendar days"))
    await press(page.locator('[data-act="calendar-move"][data-v="1"]'))
    expect((await page.locator(".cal-day").first().getAttribute("data-date")) === "2026-11-09", step("Next week moves seven calendar days"))

    // ---- P19: Day is its own tab. Calendar keeps Month and Week (Q-A 17.5) ----
    expect(await page.locator('[data-act="calendar-view"]').evaluateAll((els) => els.map((el) => el.dataset.v).join()) === "month,week" && await page.locator('[data-act="calendar-view"][data-v="day"]').count() === 0, step("P19: Calendar has a Month and a Week switch and no Day switch"))
    await press(page.locator('.cal-day[data-date="2026-11-10"]'))
    await p19Shot("calendar-week-open-day")
    expect(await page.getByTestId("tab-calendar").getAttribute("aria-current") === "page" && await page.getByTestId("calendar-open").isVisible(), step("P19: selecting a Week date stays in Calendar and offers Open day"))
    await press(page.getByTestId("calendar-open"))
    const weekOpen = await text(page.getByTestId("day-label"))
    expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && weekOpen.includes("10 Nov 2026"), step("P19: Open day from Week opens the Day tab on that date"), weekOpen)
    await p19Shot("day-tab-from-week")
    await tab("calendar")
    await press(page.locator('[data-act="calendar-view"][data-v="month"]'))
    await press(page.locator('.cal-day[data-date="2026-11-14"]'))
    await press(page.getByTestId("calendar-open"))
    const monthOpen = await text(page.getByTestId("day-label"))
    expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && monthOpen.includes("14 Nov 2026") && await page.locator(".calendar-grid").count() === 0, step("P19: Open day from Month opens the Day tab on that date"), monthOpen)
    await tab("calendar")
    await press(page.locator('[data-act="calendar-today"]'))
    await press(page.locator('[data-act="calendar-view"][data-v="week"]'))

    // Original row markup must not change when its tap is undone or redone.
    await tab("main")
    await press(row("Push-ups renamed").locator(".vb"))
    await tab("stats")
    await page.locator('[data-f="log-action"]').selectOption("tap")
    const originalRow = await log.locator(".log-row").first().evaluate((el) => ({ id: el.dataset.logId, html: el.outerHTML }))
    const savedRow = () => log.locator(`[data-log-id="${originalRow.id}"]`)
    await tab("main")
    await press(page.getByTestId("undo"))
    await tab("stats")
    const undoRow = await savedRow().evaluate((el) => el.outerHTML)
    await page.locator('[data-f="log-action"]').selectOption("undo")
    const undoCount = await log.locator(".log-row").count()
    await tab("main")
    await press(page.getByTestId("redo"))
    await tab("stats")
    await page.locator('[data-f="log-action"]').selectOption("tap")
    const redoRow = await savedRow().evaluate((el) => el.outerHTML)
    const strike = await savedRow().locator(".log-body > span").evaluate((el) => getComputedStyle(el).textDecorationLine)
    expect(undoRow === originalRow.html && redoRow === originalRow.html && undoCount === 1 && strike === "none", step("Undo and Redo append actions without changing or striking through the saved tap row"))
    await page.locator('[data-f="log-action"]').selectOption("redo")
    expect(await log.locator(".log-row").count() === 1, step("Redo has its own saved log row"))
    await page.locator('[data-f="log-action"]').selectOption("tap")
    await press(savedRow().locator('[data-act="delete-tap"]'))
    expect(await text(page.getByTestId("stats-today")) === "+140", step("Delete tap updates effective points without removing saved history"))
    await tab("calendar")
    expect(await text(page.getByTestId("calendar-net")) === "+140" && await page.getByTestId("calendar-tap").count() === 3, step("Calendar detail excludes a deleted tap"))
    await page.waitForFunction(() => !document.querySelector('[data-testid="toast"]')?.classList.contains("on"))

    // Both themes, both views, and a narrow 150% layout.
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("calendar")
    await shot("calendar-week-dark")
    await press(page.locator('[data-act="calendar-view"][data-v="month"]'))
    await shot("calendar-month-dark")
    await tab("stats")
    await shot("stats-dark")
    await log.scrollIntoViewIfNeeded()
    await shot("stats-log-dark")
    await page.setViewportSize({ width: 360, height: 780 })
    await tab("calendar")
    await press(page.locator('[data-act="calendar-view"][data-v="week"]'))
    const normalDatesFit = await page.locator(".calendar-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    expect(normalDatesFit, step("all seven Week dates fit a 360px phone at 100% scale"))
    await shot("calendar-week-narrow-100")
    await settings()
    await setZoom(150)
    await tab("calendar")
    for (const view of ["month", "week"]) {
      await press(page.locator(`[data-act="calendar-view"][data-v="${view}"]`))
      const layout = await page.evaluate(() => {
        const view = document.querySelector(".view")
        const scroller = document.querySelector(".calendar-scroll")
        return { body: document.body.scrollWidth <= innerWidth, view: view.scrollWidth <= view.clientWidth + 1, local: scroller.scrollWidth > scroller.clientWidth }
      })
      expect(layout.body && layout.view && layout.local, step(`${view} stays inside a 360px page at 150%, with intentional local date scrolling`), JSON.stringify(layout))
      await shot(`calendar-${view}-narrow-150`)
    }
    await tab("stats")
    const statsFits = await page.locator(".view").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    expect(statsFits, step("Stats stays inside a narrow page at 150% scale"))
    await shot("stats-narrow-150")

    // ---- P15: Day reuses the same quick run and isolated fixture hook ----
    await settings()
    await setZoom(100)
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
    await tab("day")
    await page.evaluate(() => {
      const today = new Date(2026, 10, 15).getTime()
      const fixture = { tasks: [], taps: [], rounds: [{ id: "day-round", number: 1, start: today - 86400000, goal: 10000 }], tags: {}, log: [] }
      const task = (id, name, value, parentId = null, state = "active") => fixture.tasks.push({ id, name, value, parentId, state, tags: [], order: 0, icon: "spark", color: "#2f6fec", goal: null, created: today })
      task("work", "Work", null)
      task("home", "Home", null)
      task("work-read", "Read", 20, "work")
      task("home-read", "Read", -30, "home")
      task("hidden", "Hidden habit", 10, null, "hidden")
      task("hidden-child", "Hidden child", 10, "hidden")
      task("archived", "Archived habit", 10, null, "archived")
      task("deleted", "Deleted habit", 10, null, "deleted")
      const tap = (id, taskId, value, hour, minute, second, device) => {
        const time = new Date(2026, 10, 15, hour, minute, second).getTime()
        fixture.taps.push({ id, taskId, value, time, deviceId: device.toLowerCase(), device, mark: "none" })
        fixture.log.push({ id, time, deviceId: device.toLowerCase(), device, kind: "tap", text: `${value < 0 ? "−" : "+"}${Math.abs(value)} Read`, tapId: id })
      }
      tap("day-a", "work-read", 20, 8, 1, 10, "Mac")
      tap("day-b", "home-read", -30, 8, 1, 10, "Phone")
      tap("day-c", "work-read", 20, 8, 1, 20, "Mac")
      tap("day-d", "work-read", 20, 9, 20, 5, "Mac")
      tap("day-e", "home-read", -30, 11, 15, 32, "Phone")
      tap("day-f", "home-read", -30, 14, 29, 50, "Phone")
      window.__xhabitCheck.seedStats(fixture)
    })
    await tab("day")
    await press(page.locator('[data-act="day-today"]'))
    const dayScroll = page.getByTestId("day-scroll")
    const nowButton = page.getByTestId("day-now")
    const query = page.locator("#day-query")
    const entry = page.getByTestId("day-entry")
    const options = page.getByRole("option")
    const openEntry = async () => { await press(nowButton); await query.waitFor() }
    expect(await page.locator(".day-hour").count() === 25 && await page.getByTestId("day-event").count() === 6 && (await text(page.getByTestId("day-label"))).includes("Sunday, 15 Nov 2026"), step("Day shows the selected date, 24 hourly intervals and six effective taps"))
    const placement = await page.getByTestId("day-event").evaluateAll((els) => els.map((el) => {
      const date = new Date(Number(el.dataset.time))
      return { expected: (date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600) * 6, anchor: Number(el.dataset.anchor), top: parseFloat(el.style.top), height: el.getBoundingClientRect().height / parseFloat(getComputedStyle(document.documentElement).fontSize) }
    }))
    expect(placement.every((p) => Math.abs(p.anchor - p.expected) < 0.00001) && placement.every((p, i) => !i || p.top >= placement[i - 1].top + placement[i - 1].height), step("Day dots use real hours and seconds, while simultaneous cards never overlap"))
    const nowVisible = await nowButton.evaluate((el) => { const box = el.getBoundingClientRect(); const scroll = el.closest(".day-scroll").getBoundingClientRect(); return box.top >= scroll.top && box.bottom <= scroll.bottom })
    expect(nowVisible && await dayScroll.evaluate((el) => el.scrollTop > 0), step("Today opens near a visible Now line"))
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || !el.classList.contains("on") && getComputedStyle(el).opacity === "0" })
    await shot("calendar-day-light")
    await p19Shot("day-tab-light")
    await dayScroll.evaluate((el) => { el.scrollTop = 7.5 * 6 * parseFloat(getComputedStyle(document.documentElement).fontSize) })
    await shot("calendar-day-overlap-light")
    const keptScroll = await dayScroll.evaluate((el) => el.scrollTop)
    await page.clock.setFixedTime(new Date("2026-11-15T14:31:00-05:00"))
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    expect(Math.abs(await dayScroll.evaluate((el) => el.scrollTop) - keptScroll) < 1, step("Now updates without resetting a reader's timeline scroll"))
    await press(page.locator('[data-act="day-today"]'))
    await openEntry()
    expect(await options.count() === 2 && (await options.allTextContents()).join().includes("Home / Read") && (await options.allTextContents()).join().includes("Work / Read"), step("autocomplete offers concrete active tasks with parent paths, not valueless or hidden branches"))
    await query.fill("Read")
    expect(await options.count() === 2 && await page.getByTestId("day-submit").isDisabled(), step("typing duplicate names does not silently select a task"))
    await query.press("ArrowDown")
    expect((await query.getAttribute("aria-activedescendant")) === "day-option-1", step("ArrowDown moves the active autocomplete option"))
    await query.press("ArrowUp")
    await query.press("Enter")
    expect((await text(page.getByTestId("day-selection"))).includes("−30 Home / Read") && await text(page.getByTestId("day-submit")) === "Record −30", step("keyboard selection binds the negative duplicate and previews its configured value"))
    await query.press("ArrowDown")
    await query.press("Enter")
    expect((await text(page.getByTestId("day-selection"))).includes("+20 Work / Read") && await page.getByTestId("day-event").count() === 6, step("changing the active duplicate selects the new id without submitting the old selection"))
    await query.press("ArrowUp")
    await query.press("Enter")
    await shot("calendar-day-autocomplete-light")
    await press(page.locator('[data-act="day-cancel"]'))
    expect(await entry.count() === 0 && await page.getByTestId("day-event").count() === 6 && await text(page.getByTestId("calendar-net")) === "−30", step("Cancel records no tap"))
    await openEntry()
    await query.fill("no such habit")
    expect(await options.count() === 0 && (await text(entry)).includes("Open Tasks") && await page.getByTestId("day-submit").isDisabled(), step("no match explains the Tasks flow and cannot create or submit a task"))
    await press(page.locator('[data-act="day-tasks"]'))
    expect(await page.locator('.th [data-act="addtask"]').isVisible() && await page.locator(".trow").count() === 4, step("Open Tasks reaches the existing creation flow without adding a task"))
    await tab("day")
    await openEntry()
    await query.fill("Read")
    await press(options.filter({ hasText: "Home / Read" }))
    await page.clock.setFixedTime(new Date("2026-11-15T14:32:45-05:00"))
    const submittedAt = await page.evaluate(() => Date.now())
    await press(page.getByTestId("day-submit"))
    const added = await page.getByTestId("day-event").last().evaluate((el) => ({ id: el.dataset.tapId, time: Number(el.dataset.time), text: el.textContent }))
    expect(await entry.count() === 0 && await page.getByTestId("day-event").count() === 7 && added.time === submittedAt && added.text.includes("−30") && await text(page.getByTestId("calendar-net")) === "−60", step("pointer Submit records exactly one negative tap at submission time, not input-open time"))
    await tab("stats")
    await page.locator('[data-f="log-action"]').selectOption("tap")
    // The log identifies its action by log id, not a mutable tap state.
    const newSaved = await page.locator('.log-row[data-kind="tap"]').first().evaluate((el) => ({ id: el.dataset.logId, html: el.outerHTML }))
    const savedDayRow = () => page.locator(`[data-log-id="${newSaved.id}"]`)
    await tab("main")
    await press(page.getByTestId("undo"))
    await tab("stats")
    expect(await savedDayRow().evaluate((el) => el.outerHTML) === newSaved.html && await text(page.getByTestId("stats-today")) === "−30", step("Day tap Undo changes points and keeps the original log row unchanged"))
    await tab("main")
    await press(page.getByTestId("redo"))
    await tab("stats")
    expect(await savedDayRow().evaluate((el) => el.outerHTML) === newSaved.html && await text(page.getByTestId("stats-today")) === "−60", step("Day tap Redo restores points and keeps the original log row unchanged"))
    await page.locator('[data-f="log-action"]').selectOption("undo")
    const dayUndoCount = await page.locator('.log-row[data-kind="undo"]').count()
    await page.locator('[data-f="log-action"]').selectOption("redo")
    expect(dayUndoCount === 1 && await page.locator('.log-row[data-kind="redo"]').count() === 1, step("Day Undo and Redo append separate saved action rows"))
    await tab("day")
    await press(page.locator('[data-act="day-move"][data-v="-1"]'))
    expect((await text(page.getByTestId("day-label"))).includes("14 Nov 2026") && await nowButton.count() === 0 && await entry.count() === 0, step("previous Day is read-only and moves one local date"))
    await press(page.locator('[data-act="day-move"][data-v="1"]'))
    await press(page.locator('[data-act="day-move"][data-v="1"]'))
    expect((await text(page.getByTestId("day-label"))).includes("16 Nov 2026") && await nowButton.count() === 0, step("future Day has no scheduling input"))
    await press(page.locator('[data-act="day-today"]'))
    await openEntry()
    await query.fill("Read")
    await press(options.filter({ hasText: "Work / Read" }))
    await page.clock.setFixedTime(new Date("2026-11-16T00:00:01-05:00"))
    await press(page.getByTestId("day-submit"))
    expect(await entry.count() === 0 && await nowButton.count() === 0 && await page.getByTestId("day-event").count() === 7 && await text(page.getByTestId("calendar-net")) === "−60", step("a stale form cannot submit after midnight, even before a clock refresh"))
    await page.clock.setFixedTime(new Date("2026-11-15T14:32:45-05:00"))
    await press(page.locator('[data-act="day-today"]'))
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || !el.classList.contains("on") && getComputedStyle(el).opacity === "0" })
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("day")
    await shot("calendar-day-dark")
    await p19Shot("day-tab-dark")
    await openEntry()
    await query.fill("Read")
    await press(options.filter({ hasText: "Work / Read" }))
    expect(await options.filter({ hasText: "Work / Read" }).getAttribute("aria-selected") === "true" && await query.getAttribute("aria-activedescendant") === "day-option-1", step("pointer choice and keyboard active option identify the same concrete task"))
    await shot("calendar-day-autocomplete-dark")
    await press(page.locator('[data-act="day-cancel"]'))
    await page.setViewportSize({ width: 360, height: 780 })
    await settings()
    await setZoom(150)
    await tab("day")
    await press(page.locator('[data-act="day-today"]'))
    await shot("calendar-day-narrow-150")
    await openEntry()
    await query.fill("Read")
    await press(options.filter({ hasText: "Home / Read" }))
    const dayFits = await page.evaluate(() => {
      const view = document.querySelector(".view")
      const controls = [...document.querySelectorAll('.day-entry button, .day-entry input')]
      return document.body.scrollWidth <= innerWidth && view.scrollWidth <= view.clientWidth + 1 && controls.every((el) => { const b = el.getBoundingClientRect(); return b.width >= 44 && b.height >= 44 && b.left >= 0 && b.right <= innerWidth })
    })
    expect(dayFits, step("Day and autocomplete keep 44px targets without page overflow at 360px and 150% scale"))
    await shot("calendar-day-autocomplete-narrow-150-top")
    await page.getByTestId("day-submit").evaluate((el) => el.scrollIntoView({ block: "nearest" }))
    await shot("calendar-day-autocomplete-narrow-150")
    await press(page.locator('[data-act="day-cancel"]'))
    await settings()
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("day")
    await press(page.locator('[data-act="day-today"]'))
    await shot("calendar-day-narrow-light-150")
    await openEntry()
    await query.fill("Read")
    await press(options.filter({ hasText: "Home / Read" }))
    await page.getByTestId("day-submit").evaluate((el) => el.scrollIntoView({ block: "nearest" }))
    await shot("calendar-day-autocomplete-narrow-light-150")

    // ---- P8: the real Settings window, not a retained Setting tab ----
    await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
    await tab("main")
    expect(await page.locator('.tabs [data-act="tab"]').count() === 5 && await page.getByTestId("tab-setting").count() === 0 && (await page.locator('.tabs [data-act="tab"]').evaluateAll((els) => els.map((el) => el.dataset.v).join())) === "main,day,tasks,calendar,stats", step("only Main, Day, Tasks, Calendar and Stats remain as tabs, in that order"))
    const tabBoxes = await page.locator('.tabs [data-act="tab"]').evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height, left: b.left, right: b.right, bottom: b.bottom, ok: el.scrollWidth <= el.clientWidth + 1 } }))
    expect(await page.evaluate(([boxes]) => boxes.length === 5 && boxes.every((b) => b.w >= 44 && b.h >= 44 && b.left >= 0 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.ok), [tabBoxes]), step("P19: five tabs fit the screen with 44px targets"), JSON.stringify(tabBoxes.map((b) => Math.round(b.w))))
    await p19Shot("five-tabs")
    const cog = page.locator('[data-act="settings"]:visible')
    const cogPlacement = await cog.evaluate((el) => Boolean(el.closest(innerWidth < 720 ? ".hd" : ".tabs")))
    expect(cogPlacement && await cog.getAttribute("aria-label") === "Settings", step("Settings cog sits in the phone Main header or Mac sidebar"))
    await settings()
    const window = page.getByTestId("settings-window")
    const search = page.getByRole("searchbox", { name: "Search settings" })
    const sections = page.locator('[data-act="settings-section"]')
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    expect(await window.isVisible() && await sections.count() === 6 && (await sections.allTextContents()).join().includes("Goal and rounds") && (await sections.allTextContents()).join().includes("Pomodoro"), step("cog opens six approved Settings sections with Pomodoro"))
    const dimensions = await window.boundingBox()
    expect(phone ? Math.abs(dimensions.width - 393) < 1 && Math.abs(dimensions.height - 851) < 1 : Math.abs(dimensions.width - 760) < 1 && Math.abs(dimensions.height - 520) < 1, step("phone uses a full-screen sheet and Mac uses a 760 by 520 dialog"), JSON.stringify(dimensions))
    const preview = page.getByTestId("size-preview")
    const measure = () => preview.evaluate((el) => ({ font: parseFloat(getComputedStyle(el.querySelector(".nm b")).fontSize), button: el.querySelector(".vb").getBoundingClientRect().height, row: el.querySelector(".row").getBoundingClientRect().height }))
    const normalSizes = await measure()
    const beforeSizes = await page.evaluate(() => window.__xhabitCheck.logKinds().join(","))
    await press(preview.getByRole("button", { name: "Sample +20" }))
    await page.locator('[data-f="text-size"]').selectOption("large")
    const largeText = await measure()
    expect(largeText.font > normalSizes.font && largeText.button === normalSizes.button, step("Text size updates preview text without changing button size"), JSON.stringify({ normalSizes, largeText }))
    await press(page.locator('[data-act="row-size"][data-v="large"]'))
    const largeRows = await measure()
    expect(largeRows.button > largeText.button && largeRows.row > largeText.row, step("Large grows preview buttons and rows"), JSON.stringify(largeRows))
    await setZoom(105)
    const zoom = page.locator('[data-f="ui-zoom"]')
    await zoom.focus()
    await zoom.press("ArrowRight")
    expect(await text(page.getByTestId("ui-scale")) === "110%" && await page.locator("html").evaluate((el) => parseFloat(getComputedStyle(el).fontSize)) === 17.6, step("Overall zoom changes in 5% steps and updates computed sizes"))
    await preview.scrollIntoViewIfNeeded()
    await shot("settings-size-preview-light")
    await page.reload()
    await page.getByTestId("tab-main").waitFor()
    await settings()
    expect(await page.locator('[data-f="text-size"]').inputValue() === "large" && await page.locator('[data-act="row-size"][data-v="large"]').getAttribute("aria-pressed") === "true" && await text(page.getByTestId("ui-scale")) === "110%", step("all three display sizes persist on this device"))
    await press(page.locator('[data-act="sizes-reset"]'))
    const reset = await measure()
    expect(reset.font === normalSizes.font && reset.button === normalSizes.button && reset.row === normalSizes.row && await text(page.getByTestId("ui-scale")) === "100%", step("Reset restores text, row size and zoom defaults"), JSON.stringify(reset))
    expect(await page.evaluate(() => window.__xhabitCheck.logKinds().join(",")) === beforeSizes, step("size controls and sample row create no shared data or action log rows"))
    await setZoom(80)
    const smallTargets = await window.locator("button, input, select").evaluateAll((els) => els.filter((el) => el.getClientRects().length).flatMap((el) => { const b = el.getBoundingClientRect(); return b.height >= 44 && b.width >= 44 ? [] : [{ label: el.textContent || el.getAttribute("aria-label"), width: b.width, height: b.height }] }))
    expect(smallTargets.length === 0, step("Normal keeps 44px controls even at 80% zoom"), JSON.stringify(smallTargets))
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="row-size"][data-v="compact"]'))
    const compact = await measure()
    expect(phone ? compact.button >= 44 : compact.button < normalSizes.button, step("Compact stays touch-safe and is denser only with a Mac pointer"), JSON.stringify(compact))
    await press(page.locator('[data-act="sizes-reset"]'))
    await page.locator(".settings-content").evaluate((el) => el.scrollTop = 0)
    await shot("settings-display-light")
    await search.fill("zoom")
    const found = await page.locator(".settings-content [data-setting]").evaluateAll((els) => els.map((el) => el.dataset.setting).sort().join(","))
    expect(found === "bar,zoom" && await page.locator(".settings-content section").count() === 2, step("search filters matching rows across sections"), found)
    await shot("settings-search-light")
    await search.fill("font")
    expect(await page.locator(".settings-content [data-setting]").count() === 1 && await page.locator('[data-setting="text"]').count() === 1, step("search includes label synonyms"))
    await search.fill("no such setting <img>")
    expect((await text(page.locator(".settings-content"))).includes("No settings match") && await window.locator("img").count() === 0, step("no-match search is clear and escapes input"))
    await search.fill("")
    await page.locator('[data-act="settings-section"][data-v="display"]').focus()
    await page.keyboard.press("ArrowDown")
    expect(await page.locator('.settings-content section[aria-label="Goal and rounds"]').isVisible(), step("Down in the sidebar selects the next section"))
    const barZoom = page.getByRole("button", { name: "Bar zoom", exact: true })
    const oldZoom = await barZoom.getAttribute("aria-pressed")
    await press(barZoom)
    expect(await barZoom.getAttribute("aria-pressed") !== oldZoom, step("Bar zoom switch remains live"))
    await press(barZoom)
    await press(page.locator('[data-act="newround"]'))
    await press(page.getByTestId("ask-cancel"))
    await page.locator(".ask-dialog").waitFor({ state: "detached" })
    expect(await window.isVisible() && !await page.locator(".ask-dialog").count(), step("New round confirmation can cancel back to Settings"))
    await settings("sync")
    expect(await page.getByTestId("sync-state").getAttribute("data-state") === "off" && (await text(page.getByTestId("sync-row"))).includes("Off"), step("Sync retains its state dot and row"))
    await shot("settings-sync-light")
    await settings("shortcuts")
    expect((await page.locator(".settings-content kbd").allTextContents()).join() === "Cmd+1,Cmd+2,Cmd+3,Cmd+4,Cmd+5,Cmd+Z,Shift+Cmd+Z,Cmd+,,Esc", step("Shortcuts lists views, Undo, Redo, Settings and Esc"))
    await settings("about")
    expect((await text(page.locator(".settings-content"))).includes("Version") && (await text(page.locator(".settings-content"))).includes("Build"), step("About retains version and build id"))
    await page.keyboard.press("Escape")
    expect(!await window.isVisible() && await page.locator('[data-act="settings"]:visible').evaluate((el) => el === document.activeElement), step("Esc closes Settings and returns focus to its cog"))
    if (!phone) {
      await page.keyboard.press("Meta+,")
      expect(await window.isVisible() && await search.evaluate((el) => el === document.activeElement), step("Cmd+, opens Settings with search focused"))
      await search.press("Tab")
      expect(await page.locator('[data-act="settings-close"]').evaluate((el) => el === document.activeElement), step("Tab reaches Done after search"))
      await page.keyboard.press("Escape")
    }
    await settings()
    await search.fill("theme")
    await search.press("Escape")
    expect(!await window.isVisible(), step("one Esc closes Settings even with a search query"))
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await shot("settings-display-dark")
    await search.fill("zoom")
    await shot("settings-search-dark")
    await settings()
    await page.setViewportSize({ width: 360, height: 780 })
    await setZoom(150)
    await page.locator('[data-f="text-size"]').selectOption("large")
    await press(page.locator('[data-act="row-size"][data-v="compact"]'))
    const narrow = await window.evaluate((el) => ({ width: el.scrollWidth, client: el.clientWidth, controls: [...el.querySelectorAll('button, input, select')].filter((item) => item.getClientRects().length).every((item) => { const b = item.getBoundingClientRect(); return b.height >= 44 && b.width >= 44 && b.left >= 0 && b.right <= innerWidth }) }))
    expect(narrow.width <= narrow.client + 1 && narrow.controls, step("360px Settings at 150% keeps visible controls unclipped and touch-safe"), JSON.stringify(narrow))
    await shot("settings-narrow-dark-150")
    await preview.scrollIntoViewIfNeeded()
    await shot("settings-preview-narrow-dark-150")
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await page.locator(".settings-content").evaluate((el) => el.scrollTop = 0)
    await shot("settings-narrow-light-150")
    await preview.scrollIntoViewIfNeeded()
    await shot("settings-preview-narrow-light-150")
    await press(page.locator('[data-act="sizes-reset"]'))
    await page.locator('[data-act="settings-close"]').click()
    expect(!await window.isVisible(), step("Done closes the phone Settings sheet"))
    if (!phone) {
      await page.setViewportSize({ width: 1280, height: 800 })
      await tab("day")
      await settings("goal")
      const goalDraft = page.getByRole("textbox", { name: "Goal per round" })
      const savedGoal = await goalDraft.inputValue()
      await goalDraft.fill("1234")
      await goalDraft.evaluate((el) => el.setSelectionRange(1, 3))
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      const draftKept = await goalDraft.evaluate((el) => el.value === "1234" && el === document.activeElement && el.selectionStart === 1 && el.selectionEnd === 3)
      expect(draftKept, step("Day clock redraws preserve a focused Settings goal draft and caret"))
      await goalDraft.fill(savedGoal)
      await page.keyboard.press("Escape")
    }

    // ---- P18: pointer-gated desktop layout, with the same phone DOM ----
    await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
    await settings()
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("main")
    const navigation = page.locator(".tabs")
    const sidebar = await navigation.evaluate((el) => getComputedStyle(el).flexDirection === "column")
    expect(sidebar === !phone, step("sidebar replaces Mac tabs and is absent on the phone"))
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || !el.classList.contains("on") && getComputedStyle(el).opacity === "0" })
    if (phone) {
      expect(await page.locator(".phone-settings").isVisible() && !await page.locator(".main-table-head").isVisible(), step("phone retains its Main cog and stacked task rows"))
      await shot("desktop-phone-unchanged-light")
      await page.setViewportSize({ width: 1280, height: 800 })
      expect(await navigation.evaluate((el) => getComputedStyle(el).flexDirection === "row"), step("a wide touch screen does not get the pointer-only sidebar"))
      await page.setViewportSize({ width: 393, height: 851 })
    } else {
      const side = await navigation.boundingBox()
      const settingsBox = await page.locator(".desktop-settings").boundingBox()
      expect(side.width === 200 && side.x === 0 && side.height === 800 && settingsBox.y > 700, step("200px sidebar keeps Settings at its bottom"), JSON.stringify(side))
      expect((await page.locator(".main-table-head").allTextContents()).join().includes("This round") && await page.locator(".row-subtotal:visible").count() === 4, step("Main has name, value, round subtotal, streak and action columns"))
      const line = await page.locator(".header-line").evaluate((el) => [".rd", ".tot", ".header-progress", ".fl", ".header-actions"].map((s) => { const b = el.querySelector(s).getBoundingClientRect(); return b.y + b.height / 2 }))
      expect(Math.max(...line) - Math.min(...line) < 2 && await page.locator(".bar .tick").count() === 9, step("Round, total, zoom bar, streak, Undo and Redo share one header line"), JSON.stringify(line))
      await shot("desktop-main-light")
      const views = ["main", "day", "tasks", "calendar", "stats"]
      for (let index = 0; index < views.length; index++) {
        await page.keyboard.press(`Meta+${index + 1}`)
        expect(await page.getByTestId(`tab-${views[index]}`).getAttribute("aria-current") === "page", step(`Cmd+${index + 1} switches to ${views[index]}`))
        const width = await page.locator(".view").evaluate((el) => el.clientWidth)
        expect(width === 1080, step(`${views[index]} fills the width beside the sidebar`))
        await shot(`desktop-${views[index]}-light`)
      }
      await page.keyboard.press("Meta+2")
      await p19Shot("sidebar-day-tab")
      await openEntry()
      await query.fill("Read")
      await query.press("Meta+5")
      expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && await query.inputValue() === "Read", step("view shortcuts do not steal keys from Day text input"))
      await press(page.locator('[data-act="day-cancel"]'))
      await page.keyboard.press("Meta+1")
      const desktopRow = page.locator('.row[data-id="work-read"]')
      const height = () => desktopRow.evaluate((el) => el.getBoundingClientRect().height)
      const normalHeight = await height()
      expect(await desktopRow.locator(".row-actions button").evaluateAll((buttons) => buttons.every((el) => { const box = el.getBoundingClientRect(); return box.width >= 44 && box.height >= 44 })), step("Normal desktop row actions keep 44px targets"))
      await page.mouse.move(1, 1)
      expect(await desktopRow.locator(".row-actions").evaluate((el) => getComputedStyle(el).opacity) === "0", step("desktop row actions stay quiet until hover or focus"))
      await desktopRow.hover()
      expect(await desktopRow.locator(".row-actions").evaluate((el) => getComputedStyle(el).opacity) === "1", step("hover reveals Edit and task actions"))
      await shot("desktop-row-hover-light")
      await desktopRow.getByRole("button", { name: "Edit Read", exact: true }).click()
      expect(await page.getByTestId("sheet").isVisible(), step("hover Edit opens the existing task editor"))
      await page.locator('[data-act="close"]').click()
      const menuButton = desktopRow.getByRole("button", { name: "Actions for Read", exact: true })
      await menuButton.focus()
      await menuButton.press("Enter")
      expect(await page.getByTestId("row-menu").isVisible() && await page.getByRole("menuitem").count() === 5 && await page.getByRole("menuitem").first().evaluate((el) => el === document.activeElement), step("keyboard task actions open the existing menu with focus"))
      await page.keyboard.press("Escape")
      expect(!await page.getByTestId("row-menu").count() && await menuButton.evaluate((el) => el === document.activeElement), step("Esc returns task-menu focus to its row button"))
      await desktopRow.locator(".nm b").click({ button: "right" })
      expect(await page.getByTestId("row-menu").isVisible(), step("right-click opens all existing task actions"))
      await shot("desktop-context-light")
      await page.keyboard.press("Escape")
      await settings()
      await press(page.locator('[data-act="row-size"][data-v="compact"]'))
      await tab("main")
      const compactHeight = await height()
      await shot("desktop-main-compact-light")
      await settings()
      await press(page.locator('[data-act="row-size"][data-v="large"]'))
      await tab("main")
      const largeHeight = await height()
      expect(compactHeight < normalHeight && normalHeight < largeHeight && largeHeight >= 52 && normalHeight < 50, step("desktop Compact, Normal and Large rows stay distinct and denser than phone rows"), JSON.stringify({ compactHeight, normalHeight, largeHeight }))
      await shot("desktop-main-large-light")
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await setZoom(150)
      await page.locator('[data-f="text-size"]').selectOption("large")
      await tab("main")
      expect(await page.locator("body").evaluate((el) => el.scrollWidth <= innerWidth) && await page.locator(".view").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), step("desktop high text size and 150% zoom keep overflow local"))
      expect(await page.locator(".tabs .tab > span:not(.nav-icon)").evaluateAll((labels) => labels.every((el) => el.scrollWidth <= el.clientWidth && el.clientHeight < 2 * parseFloat(getComputedStyle(el).fontSize))), step("zoomed sidebar labels remain whole and readable"))
      await shot("desktop-main-large-text-150")
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await tab("main")
      await page.setViewportSize({ width: 900, height: 740 })
      expect(await navigation.evaluate((el) => getComputedStyle(el).flexDirection === "row" && el.getBoundingClientRect().bottom === innerHeight) && await page.locator(".phone-settings").isVisible() && !await page.locator(".main-table-head").isVisible(), step("a narrow Mac falls back to bottom tabs and stacked rows"))
      await page.keyboard.press("Meta+5")
      expect(await page.getByTestId("tab-main").getAttribute("aria-current") === "page", step("wide-layout shortcuts stay inactive below the desktop breakpoint"))
      await shot("desktop-narrow-fallback-light")
      await page.setViewportSize({ width: 1280, height: 800 })
    }
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("main")
    await shot(phone ? "desktop-phone-unchanged-dark" : "desktop-main-dark")
    if (!phone) {
      for (const view of ["day", "tasks", "calendar", "stats"]) {
        await tab(view)
        await shot(`desktop-${view}-dark`)
      }
    }
    // Pending and plans use only this isolated fixture, never the user's document.
    await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
    await settings()
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("main")
    await page.evaluate(() => {
      const now = Date.now(), start = new Date(2026, 10, 15).getTime()
      const task = (id, name, value, parentId = null, state = "active") => ({ id, name, value, parentId, state, created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
      window.__xhabitCheck.seedStats({ tasks: [task("group", "Daily", null), task("plan-read", "Read", 20, "group"), task("plan-walk", "Walk", 10, "group"), task("tapped", "Already tapped", 5), task("hidden", "Hidden", 10, null, "hidden"), task("hidden-child", "Hidden child", 10, "hidden")], taps: [{ id: "recorded", taskId: "tapped", value: 5, time: now - 60_000, deviceId: "mac", device: "Mac", mark: "none" }], rounds: [{ id: "p17-round", number: 1, start, goal: 10000 }], tags: {}, log: [{ id: "recorded-log", kind: "tap", text: "+5 Already tapped", tapId: "recorded", time: now - 60_000, deviceId: "mac", device: "Mac" }] })
    })
    const pendingRoot = () => phone ? page.getByTestId("pending-sheet") : page.locator(".pending-panel")
    const pendingShot = async (name) => {
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      await shot(name)
    }
    const openPending = async () => { if (!await pendingRoot().isVisible()) await press(page.locator('[data-act="pending-toggle"]')) }
    const pendingRow = (id) => pendingRoot().locator(`.pending-row[data-task-id="${id}"]`)
    const slot = page.getByTestId("day-plan")
    // P20: planning is by drag only (Q-A 17.7). A mouse drags the grip. A finger presses and holds the row.
    const scrollDay = () => page.locator(".day-scroll").evaluate((el) => { el.scrollTop = 14 * 6 * parseFloat(getComputedStyle(document.documentElement).fontSize) })
    const timePoint = () => page.locator(".day-ruler").evaluate((el) => { const b = el.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize); return { x: b.left + 12, y: b.top + 15.25 * 6 * rem } })
    const bandPoint = (band) => center(page.locator(`[data-plan-band="${band}"]`))
    const dragPending = async (id, where, held, root = pendingRoot()) => {
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      const from = await center(root.locator(`.pending-row[data-task-id="${id}"]`).locator(phone ? ".nm" : ".pending-drag"))
      if (phone) {
        await touch("touchStart", [from])
        await page.waitForTimeout(520)
        await touch("touchMove", [{ x: from.x + 2, y: from.y + 2 }])
        const to = await where()
        for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }])
        // The timeline can scroll when the path crosses its edge zone, so aim again at the end.
        const end = await where()
        await touch("touchMove", [end])
        if (held) await held(end)
        await touch("touchEnd", [])
      } else {
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(from.x - 20, from.y + 10, { steps: 4 })
        const to = await where()
        await page.mouse.move(to.x, to.y, { steps: 8 })
        const end = await where()
        await page.mouse.move(end.x, end.y)
        if (held) await held(end)
        await page.mouse.up()
      }
    }
    const holdCheck = (label2) => async () => {
      const ghost = page.locator(".plan-drag-ghost")
      const ghostText = await ghost.textContent()
      const marked = await page.locator(".plan-drop").count()
      expect(await ghost.count() === 1 && marked === 1 && (label2 === "time" ? await page.locator(".plan-drop-line").count() === 1 && /→ \d\d:(00|15|30|45)$/.test(ghostText) : /→ (Morning|Afternoon|Evening)$/.test(ghostText)), step(`P20: a drag shows a drop highlight and a ${label2} label`), ghostText)
    }
    await openPending()
    expect(await pendingRoot().isVisible() && await pendingRoot().locator(".pending-row").count() === 2 && (await pendingRoot().textContent()).includes("Daily"), step("pending tasks exclude tapped tasks, hidden branches and valueless groups"))
    await pendingShot("pending-main-light")
    expect(await pendingRoot().locator('[data-act="plan-menu"],[data-act="plan-target"],[data-f="plan-time"],.plan-menu').count() === 0 && await pendingRoot().getByRole("button", { name: /^(Plan|Move)$/ }).count() === 0, step("P20: pending rows have no Plan or Move button"))
    await press(pendingRoot().locator('[data-act="pending-close"]'))
    expect(!await pendingRoot().isVisible(), step("pending panel or sheet closes with its toggle control"))
    if (!phone) {
      await openPending()
      await page.reload()
      await page.getByTestId("tab-main").waitFor()
      expect(await pendingRoot().isVisible(), step("desktop pending-open preference survives reload locally"))
      // P19: a drag that starts on Main opens the Day tab and plans there.
      const grip0 = await pendingRow("plan-read").locator(".pending-drag").boundingBox()
      await page.mouse.move(grip0.x + grip0.width / 2, grip0.y + grip0.height / 2)
      await page.mouse.down()
      await page.mouse.move(grip0.x + grip0.width / 2 - 20, grip0.y + grip0.height / 2 + 10, { steps: 4 })
      await page.locator('[data-plan-band="morning"]').waitFor()
      const band0 = await page.locator('[data-plan-band="morning"]').boundingBox()
      await page.mouse.move(band0.x + band0.width / 2, band0.y + band0.height / 2, { steps: 8 })
      await page.mouse.up()
      await slot.waitFor()
      expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && (await slot.textContent()).includes("Read") && (await slot.textContent()).includes("Morning") && await page.getByTestId("calendar-net").textContent() === "+5", step("P19: a pending drag from Main opens the Day tab and plans the task with no points"))
    }
    await tab("day")
    await openPending()
    if (phone) {
      // A short tap and a swipe on a row start no drag and plan nothing.
      const nm = await center(pendingRow("plan-read").locator(".nm"))
      await press(pendingRow("plan-read").locator(".nm"))
      await touch("touchStart", [nm])
      await touch("touchMove", [{ x: nm.x, y: nm.y - 30 }])
      await touch("touchMove", [{ x: nm.x, y: nm.y - 60 }])
      await page.waitForTimeout(600)
      await touch("touchEnd", [])
      expect(await pendingRoot().isVisible() && await page.locator(".plan-drag-ghost").count() === 0 && await slot.count() === 0, step("P20: a short tap and a swipe on a pending row start no drag"))
    }
    await scrollDay()
    await dragPending("plan-read", timePoint, async () => { await holdCheck("time")(); await p20Shot("drag-time-light") })
    await slot.waitFor()
    expect(await slot.count() === 1 && (await slot.textContent()).includes("15:15") && await page.getByTestId("calendar-net").textContent() === "+5", step("planning at a quarter-hour adds a dashed slot and no points"), (await slot.textContent()).trim())
    expect(await slot.evaluate((el) => getComputedStyle(el).borderTopStyle === "dashed"), step("planned slots have a visible dashed task-color border"))
    await openPending()
    expect((await pendingRoot().textContent()).includes("Planned") && await pendingRow("plan-read").isVisible(), step("planned task stays in the Planned group"))
    // Cancel: a drop outside any target changes nothing (a phone sheet comes back).
    await dragPending("plan-walk", async () => ({ x: 6, y: 6 }))
    expect(await slot.count() === 1 && (await slot.textContent()).includes("15:15") && await pendingRow("plan-walk").count() === 1 && await pendingRoot().isVisible() && !(await pendingRow("plan-walk").textContent()).includes("Evening"), step("P20: a drag dropped outside changes nothing and the panel stays"))
    await dragPending("plan-read", () => bandPoint("morning"), holdCheck("band"))
    await page.waitForFunction(() => document.querySelector('[data-testid="day-plan"]')?.textContent.includes("Morning"))
    expect(await slot.count() === 1 && (await slot.textContent()).includes("Morning"), step(`${phone ? "touch" : "mouse"} drag moves the same plan to a band`))
    await pendingShot("pending-day-light")
    const planId = await slot.getAttribute("data-plan-id")
    await page.clock.setFixedTime(new Date("2026-11-15T16:07:32-05:00"))
    await press(slot.getByRole("button", { name: "Done", exact: true }))
    expect(await slot.count() === 0 && await page.getByTestId("calendar-net").textContent() === "+25" && (await page.getByTestId("calendar-tap").last().textContent()).includes("16:07:32"), step("Done records one tap at press time, not at the planned time"))
    await tab("main")
    await press(page.getByTestId("undo"))
    await openPending()
    expect(await pendingRow("plan-read").isVisible(), step("Undo Done brings the task and its plan back"))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await press(page.getByTestId("redo"))
    await openPending()
    expect(await pendingRow("plan-read").count() === 0, step("Redo Done removes the task from pending again"))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("day")
    await openPending()
    await dragPending("plan-walk", () => bandPoint("evening"), async () => { await holdCheck("band")(); await p20Shot("drag-band-light") })
    expect(await slot.count() === 1 && await slot.getAttribute("data-plan-id") !== planId, step("P20: a drag to Evening plans a task without a Plan button"))
    expect((await slot.textContent()).includes("Evening"), step("P20: the Evening plan shows its band"))
    const boxes = await page.locator('.day-plan,.day-event,.day-now').evaluateAll((nodes) => nodes.map((el) => ({ top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight })).sort((a, b) => a.top - b.top))
    expect(boxes.every((box, i) => i === 0 || box.top >= boxes[i - 1].bottom), step("plans never overlap or hide recorded taps"))
    await press(slot.getByRole("button", { name: "Remove plan", exact: true }))
    expect(await slot.count() === 0 && await page.getByTestId("calendar-net").textContent() === "+25", step("Remove plan changes no recorded points"))
    await tab("main")
    await press(page.getByTestId("undo"))
    await tab("day")
    expect(await slot.count() === 1, step("Undo Remove restores the planned slot"))
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("day")
    await pendingShot("pending-day-dark")
    await openPending()
    await pendingShot("pending-panel-dark")
    await scrollDay()
    await dragPending("plan-walk", timePoint, async () => { await holdCheck("time")(); await p20Shot("drag-time-dark") })
    await page.waitForFunction(() => document.querySelector('[data-testid="day-plan"]')?.textContent.includes("15:"))
    expect(await slot.count() === 1 && (await slot.textContent()).includes("Walk"), step("P20: dragging a planned task again moves its plan"))
    await settings()
    await setZoom(150)
    await page.locator('[data-f="text-size"]').selectOption("large")
    await tab("day")
    await page.setViewportSize({ width: 360, height: 780 })
    await press(page.locator('[data-act="pending-toggle"]'))
    expect(await page.getByTestId("pending-sheet").isVisible() && await page.locator("body").evaluate((el) => el.scrollWidth <= innerWidth), step("360px at 150% keeps pending controls in the sheet without page overflow"))
    expect(await page.getByTestId("pending-sheet").locator("button").evaluateAll((nodes) => nodes.every((el) => { const b = el.getBoundingClientRect(); return b.height >= 44 && b.width >= 44 })), step("narrow pending controls keep 44px touch targets"))
    await pendingShot("pending-narrow-dark-150")
    await dragPending("plan-walk", () => bandPoint("evening"), async () => { await holdCheck("band")(); await p20Shot("drag-narrow-dark-150") }, page.getByTestId("pending-sheet"))
    expect(await slot.count() === 1 && (await slot.textContent()).includes("Evening"), step("P20: a long-press or grip drag works at 360px with 150% zoom"))
    await page.keyboard.press("Escape")
    await slot.evaluate((el) => el.scrollIntoView({ block: "nearest" }))
    expect(await page.locator(".view").evaluate((el) => el.scrollWidth <= el.clientWidth + 1) && await slot.locator("button").evaluateAll((buttons) => buttons.every((el) => el.getBoundingClientRect().height >= 44)), step("narrow dashed slots keep usable Done controls and local layout"))
    await pendingShot("pending-day-narrow-dark-150")
    await page.clock.setFixedTime(new Date("2026-11-16T00:00:01-05:00"))
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    expect(await slot.count() === 0 && !await page.getByTestId("day-now").count(), step("midnight expires plans without changing the past day's recorded taps"))

    // ---- P9 Pomodoro (Q-A 15.1 to 15.3). Only an isolated fixture. The fake
    // clock jumps, so no row waits 25 minutes.
    const p9Shot = async (name) => {
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      await page.screenshot({ path: path.join(LOG_DIR, `p9-${label}-${name}.png`) })
    }
    const at = async (time) => {
      await page.clock.setFixedTime(new Date(time))
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      await settle()
    }
    const strip = page.getByTestId("focus-strip")
    const timeLeft = () => text(page.getByTestId("focus-time"))
    const blocks = () => page.evaluate(() => window.__xhabitCheck.focusBlocks().sort((a, b) => a.end - b.end))
    const timerOf = (name) => row(name).getByTestId("timer-button")
    await page.setViewportSize(contextOptions.viewport)
    await page.clock.setFixedTime(new Date("2026-11-16T09:00:00-05:00"))
    await settings()
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("main")
    await page.evaluate(() => {
      const start = new Date(2026, 10, 16).getTime(), now = Date.now()
      const task = (id, name, value, parentId = null, state = "active") => ({ id, name, value, parentId, state, created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
      const block = (id, taskId, minutes, end) => ({ id, taskId, minutes, end, how: "done", deviceId: "mac", device: "Mac" })
      window.__xhabitCheck.seedStats({
        tasks: [task("work", "Work", null), task("report", "Write report", 1, "work"), task("read", "Read", 5), task("gone", "Old task", 1, null, "deleted")],
        taps: [], rounds: [{ id: "p9-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        // A block of a deleted task today, and one block last week (Sunday), outside This week.
        focus: [block("gone-1:0", "gone", 15, now - 60 * 60_000), block("read-0:0", "read", 40, now - 24 * 60 * 60_000)],
      })
    })
    await row("Write report").waitFor()
    const total0 = await total()
    expect(await timerOf("Write report").count() === 1 && await timerOf("Read").count() === 1 && await timerOf("Work").count() === 0, step("P9: each task with a value has a timer button, a group has none"))
    expect(!await strip.isVisible(), step("P9: no focus strip while no timer runs"))
    await press(timerOf("Write report"))
    await strip.waitFor()
    expect(await strip.getAttribute("data-status") === "running" && await timeLeft() === "25:00" && (await text(page.getByTestId("focus-task"))).includes("Write report") && await row("Write report").evaluate((el) => el.classList.contains("focus-on")) && await timerOf("Write report").getAttribute("aria-pressed") === "true", step("P9: one tap starts a 25 min focus block and marks the row"), await timeLeft())
    expect(phone || (await text(strip)).includes("Work › Write report") && (await text(strip)).includes("Focus 1 of 4"), step("P9: the Mac strip shows the block number and the task path"))
    const stripBox = await strip.boundingBox(), tableBox = await page.locator(".main-table-scroll").boundingBox()
    expect(stripBox.y < tableBox.y, step("P9: the focus strip sits above the task table"))
    expect(phone ? !await page.getByTestId("focus-skip").isVisible() && await page.getByTestId("focus-pause").isVisible() && await page.getByTestId("focus-stop").isVisible() : await page.getByTestId("focus-skip").isVisible(), step(phone ? "P9: the phone strip keeps Pause and Stop and leaves Skip out" : "P9: the Mac strip shows Pause, Skip and Stop"))
    await at("2026-11-16T09:05:00-05:00")
    expect(await timeLeft() === "20:00", step("P9: the time left comes from the clock"), await timeLeft())
    await p9Shot("strip-running-light")
    if (!phone) {
      expect(await page.locator(".main-table-head").isVisible() && (await text(page.locator(".main-table-head"))).endsWith("Focus") && await row("Read").getByTestId("focus-min").isVisible(), step("P9: Mac Main shows a narrow Focus column"))
      const fit = await page.locator(".main-table-scroll").evaluate((el) => ({ pending: !!document.querySelector(".pending-panel.is-open"), fits: el.scrollWidth <= el.clientWidth + 1 }))
      expect(fit.pending && fit.fits, step("P9: at 1280 px the Focus column fits beside the open pending panel"), JSON.stringify(fit))
    } else {
      expect(!await row("Read").getByTestId("focus-min").isVisible(), step("P9: phone Main has no Focus column"))
    }
    await press(page.getByTestId("focus-pause"))
    expect(await strip.getAttribute("data-status") === "paused" && await timeLeft() === "20:00", step("P9: Pause keeps the time left"))
    await page.clock.setFixedTime(new Date("2026-11-16T09:10:00-05:00"))
    await page.reload()
    await strip.waitFor()
    expect(await strip.getAttribute("data-status") === "paused" && await timeLeft() === "20:00", step("P9: a paused timer stays paused after a reload"), await timeLeft())
    await p9Shot("strip-paused-light")
    await press(page.getByTestId("focus-resume"))
    expect(await strip.getAttribute("data-status") === "running" && await timeLeft() === "20:00", step("P9: Resume goes on from the time left"))
    const beeps0 = await page.evaluate(() => window.__xhabitCheck.focusBeeps())
    await at("2026-11-16T09:30:00-05:00")
    await page.waitForFunction(() => document.querySelector('[data-testid="focus-strip"]')?.dataset.phase === "short")
    let list = await blocks()
    const doneText = await text(toast)
    expect(list.length === 3 && list[2].minutes === 25 && list[2].how === "done" && list[2].taskId === "report", step("P9: the end of a focus block stores one block of 25 min"), JSON.stringify(list[2]))
    expect(await strip.getAttribute("data-status") === "running" && await timeLeft() === "05:00", step("P9: the short break starts by itself"), await timeLeft())
    expect(doneText.includes("Focus done: 25 min, Write report. Break 5 min.") && await page.evaluate(() => window.__xhabitCheck.focusBeeps()) === beeps0 + 1, step("P9: the open app beeps once and shows a bottom message"), doneText)
    expect(await total() === total0, step("P9: focus minutes change no total"), await total())
    await p9Shot("strip-break-light")
    await at("2026-11-16T09:35:00-05:00")
    await page.getByTestId("focus-go").waitFor()
    expect(await strip.getAttribute("data-status") === "waiting" && await strip.getAttribute("data-phase") === "focus" && (await blocks()).length === 3, step("P9: after a break the next focus block waits for a tap"))
    await p9Shot("strip-ready-light")
    await press(page.getByTestId("focus-go"))
    expect(await strip.getAttribute("data-status") === "running" && (phone || (await text(strip)).includes("Focus 2 of 4")), step("P9: Start focus begins block 2"))
    await at("2026-11-16T09:38:00-05:00")
    if (phone) {
      await press(page.getByTestId("focus-stop"))
    } else {
      await press(page.getByTestId("focus-skip"))
      expect(await strip.getAttribute("data-phase") === "short", step("P9: Skip ends the focus block and starts the break"))
      await press(page.getByTestId("focus-stop"))
    }
    list = await blocks()
    expect(list.length === 4 && list[3].minutes === 3 && list[3].how === (phone ? "stopped" : "skipped"), step(`P9: ${phone ? "Stop" : "Skip"} after 3 min keeps the 3 minutes`), JSON.stringify(list[3]))
    expect(!await strip.isVisible() && await timerOf("Write report").getAttribute("aria-pressed") === "false", step("P9: Stop removes the strip"))
    await press(timerOf("Read"))
    await at("2026-11-16T09:38:30-05:00")
    await press(page.getByTestId("focus-stop"))
    expect((await blocks()).length === 4 && (await text(toast)).includes("Less than 1 minute"), step("P9: a stop under 1 minute stores no block"))
    await press(timerOf("Write report"))
    await press(timerOf("Read"))
    await page.getByTestId("ask-cancel").waitFor()
    expect((await text(page.locator(".ask-dialog"))).includes("Stop it and start Read?"), step("P9: a timer on another task asks first in the page"))
    await press(page.getByTestId("ask-cancel"))
    await page.locator(".ask-dialog").waitFor({ state: "detached" })
    expect(await row("Write report").evaluate((el) => el.classList.contains("focus-on")), step("P9: Cancel keeps the current timer"))
    await press(timerOf("Read"))
    await press(page.getByTestId("ask-ok"))
    await page.locator(".ask-dialog").waitFor({ state: "detached" })
    await settle()
    expect(await row("Read").evaluate((el) => el.classList.contains("focus-on")) && !await row("Write report").evaluate((el) => el.classList.contains("focus-on")), step("P9: Stop and start moves the timer to the other task"))
    await press(page.getByTestId("focus-stop"))
    // Undo is for taps. It never removes focus minutes (Q-A 15.3).
    await press(row("Read").locator(".vb"))
    await press(page.getByTestId("undo"))
    expect(await total() === total0 && (await blocks()).length === 4 && (await page.evaluate(() => window.__xhabitCheck.logKinds())).includes("focus"), step("P9: Undo leaves focus blocks and the focus log rows"))
    // The 1-second tick must not redraw an open form.
    await tab("tasks")
    await press(trow("Read").locator(".nm"))
    const own = page.locator('[data-f="task-focusMin"]')
    await own.fill("10")
    await own.press("Enter")
    await settle()
    await press(page.getByTestId("sheet").locator('[data-act="close"]'))
    await tab("main")
    await press(timerOf("Read"))
    expect(await timeLeft() === "10:00", step("P9: a task's own focus length replaces the Settings length"), await timeLeft())
    const nameField = page.locator('[data-f="name"]')
    if (!phone) {
      await press(row("Read").locator('[data-act="edit"]'))
      await nameField.focus()
    }
    await page.clock.setFixedTime(new Date("2026-11-16T09:39:30-05:00"))
    await page.waitForTimeout(1300)
    expect(await timeLeft() === "09:00" && (phone || await nameField.evaluate((el) => el === document.activeElement)), step(phone ? "P9: the 1-second tick moves the time left" : "P9: the 1-second tick keeps an open form and its focus"), await timeLeft())
    if (!phone) await press(page.getByTestId("sheet").locator('[data-act="close"]'))
    await p9Shot("main-timer-light")
    await press(page.getByTestId("focus-stop"))
    if (!phone) {
      expect(await text(row("Write report").getByTestId("focus-min")) === "28 min" && await text(row("Read").getByTestId("focus-min")) === "1 min", step("P9: the Focus column shows today's minutes per task"), await text(row("Read").getByTestId("focus-min")))
      await p9Shot("main-focus-column-light")
    }
    await tab("stats")
    const card = page.getByTestId("focus-card")
    await card.scrollIntoViewIfNeeded()
    const taskRows = await card.getByTestId("focus-task").allTextContents()
    expect(await text(card.getByTestId("focus-today")) === "44 min" && await text(card.getByTestId("focus-week")) === "44 min" && await text(card.getByTestId("focus-blocks")) === "2", step("P9: Stats shows focus today, this week and blocks done"), `${await text(card.getByTestId("focus-today"))} / ${await text(card.getByTestId("focus-week"))} / ${await text(card.getByTestId("focus-blocks"))}`)
    expect(taskRows.length === 3 && taskRows.some((r) => r.includes("Old task") && r.includes("(deleted)")) && !taskRows.some((r) => r.includes("40")), step("P9: a deleted task keeps its minutes and last week stays out"), taskRows.join(" | "))
    await p9Shot("stats-focus-light")
    await page.locator('[data-f="log-action"]').selectOption("focus")
    await settle()
    const focusLog = await page.locator('.log-row[data-kind="focus"]').allTextContents()
    expect(focusLog.length === 3 && await page.locator(".log-row").count() === 3 && focusLog.every((r) => r.includes("Focus")), step("P9: the click log filter shows focus rows"), `${focusLog.length} rows`)
    await page.locator('[data-f="log-action"]').selectOption("all")
    await settings("pomodoro")
    expect(await text(page.getByTestId("pomo-focusMin")) === "25 min" && await text(page.getByTestId("pomo-longEvery")) === "4 blocks" && await page.getByTestId("pomo-autoBreak").getAttribute("aria-pressed") === "true" && await page.getByTestId("pomo-sound").getAttribute("aria-pressed") === "true", step("P9: Settings > Pomodoro shows the approved defaults"))
    await press(page.getByRole("button", { name: "Focus length: more" }))
    expect(await text(page.getByTestId("pomo-focusMin")) === "30 min", step("P9: the Focus length stepper changes the shared length"))
    await press(page.getByRole("button", { name: "Focus length: less" }))
    await p9Shot("settings-pomodoro-light")
    const settingsSearch = page.getByRole("searchbox", { name: "Search settings" })
    await settingsSearch.fill("break")
    const pomoFound = await page.locator(".settings-content [data-setting]").evaluateAll((els) => els.map((el) => el.dataset.setting).sort().join(","))
    expect(["shortMin", "longMin", "autoBreak"].every((key) => pomoFound.includes(key)), step("P9: Settings search finds the Pomodoro rows"), pomoFound)
    await settingsSearch.fill("")
    // Dark theme pictures of the strip, Stats and Settings.
    await settings("display")
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("main")
    await at("2026-11-16T10:00:00-05:00")
    await press(timerOf("Write report"))
    await p9Shot("strip-running-dark")
    await press(page.getByTestId("focus-pause"))
    await p9Shot("strip-paused-dark")
    await tab("stats")
    await card.scrollIntoViewIfNeeded()
    await p9Shot("stats-focus-dark")
    await settings("pomodoro")
    await p9Shot("settings-pomodoro-dark")
    await tab("main")
    if (phone) {
      // P19 (Q-A 17.2): at 360 px and 100% the timer buttons stay, also in a child row. Five tabs show their labels.
      await page.setViewportSize({ width: 360, height: 780 })
      await tab("main")
      const timersVisible = await timerOf("Write report").isVisible() && await timerOf("Read").isVisible()
      const labels100 = await page.locator(".tabs .tab > span:not(.nav-icon)").evaluateAll((els) => els.map((el) => el.clientWidth > 1 && el.scrollWidth <= el.clientWidth + 1))
      expect(timersVisible && labels100.length === 5 && labels100.every(Boolean), step("P19: at 360px and 100% the timer button stays and all five tab labels show"), JSON.stringify(labels100))
      await p19Shot("narrow-100-rows-tabs")
      await settings()
      await setZoom(150)
      await tab("main")
      await page.setViewportSize({ width: 360, height: 780 })
      await press(page.getByTestId("focus-resume"))
      expect(await strip.isVisible() && await page.locator("body").evaluate((el) => el.scrollWidth <= innerWidth) && await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), step("P9: 360px at 150% keeps the strip on screen"))
      expect(await strip.locator("button:visible").evaluateAll((nodes) => nodes.length >= 2 && nodes.every((el) => { const b = el.getBoundingClientRect(); return b.height >= 44 && b.width >= 44 })), step("P9: strip buttons keep 44px touch targets"))
      await p9Shot("strip-narrow-dark-150")
    }
    await press(page.getByTestId("focus-stop"))
    if (phone) {
      // P19 (Q-A 17.2): at 360 px and 150% the ⏱ button hides, names stay readable, and the row menu starts focus.
      const names = await page.locator(".main-list .row").evaluateAll((rows) => {
        const ctx = document.createElement("canvas").getContext("2d")
        return rows.map((row) => {
          const b = row.querySelector(".nm > b"), cs = getComputedStyle(b), name = row.dataset.name
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
          return { name, width: Math.round(b.clientWidth), ok: b.scrollWidth <= b.clientWidth + 1 || b.clientWidth >= ctx.measureText(name.slice(0, 4)).width }
        })
      })
      expect(names.length >= 3 && names.every((n) => n.ok), step("P19: at 360px and 150% every row name shows in full or at least 4 characters"), JSON.stringify(names))
      expect(await timerOf("Write report").isHidden() && await timerOf("Read").isHidden(), step("P19: at 360px and 150% the timer button is hidden on narrow rows"))
      const tabs150 = await page.locator(".tabs .tab").evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); const label = el.querySelector(":scope > span:not(.nav-icon)"); return { w: Math.round(b.width), h: Math.round(b.height), active: el.getAttribute("aria-current") === "page", labelShown: label.clientWidth > 1, inside: b.left >= 0 && b.right <= innerWidth + 1 } }))
      expect(tabs150.length === 5 && tabs150.every((t) => t.w >= 44 && t.h >= 44 && t.inside && t.labelShown === t.active) && await page.getByRole("button", { name: /Calendar/ }).count() === 1, step("P19: at 360px and 150% five tabs keep 44px targets and only the active tab shows its label"), JSON.stringify(tabs150))
      await p19Shot("narrow-150-rows-tabs")
      // A bottom message covers the row, so wait until it is gone.
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      const pressAt = await center(row("Write report").locator(".nm"))
      await touch("touchStart", [{ x: pressAt.x, y: pressAt.y }])
      await page.waitForTimeout(700)
      await touch("touchEnd", [])
      const startItem = page.getByTestId("menu-focus")
      expect(await startItem.isVisible() && (await text(startItem)) === "Start focus", step("P19: the long-press row menu offers Start focus on a narrow row"), await text(startItem))
      await p19Shot("row-menu-start-focus-150")
      await press(startItem)
      await strip.waitFor()
      expect(await strip.getAttribute("data-status") === "running" && await timeLeft() === "25:00" && (await text(page.getByTestId("focus-task"))).includes("Write report") && await row("Write report").evaluate((el) => el.classList.contains("focus-on")), step("P19: Start focus in the row menu starts the timer"), await timeLeft())
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      const pressAgain = await center(row("Write report").locator(".nm"))
      await touch("touchStart", [{ x: pressAgain.x, y: pressAgain.y }])
      await page.waitForTimeout(700)
      await touch("touchEnd", [])
      expect((await text(page.getByTestId("menu-focus"))) === "Pause focus", step("P19: the row menu of the running task offers Pause focus"))
      await page.keyboard.press("Escape")
      await press(page.getByTestId("focus-stop"))
    }
  } catch (error) {
    report("FAIL", step("the run could not finish"), error instanceof Error ? error.message.split("\n")[0] : String(error))
    await shot("failure").catch(() => {})
  } finally {
    expect(errors.length === 0, step("no page error and no console error"), errors.slice(0, 3).join(" | "))
    await context.tracing.stop({ path: path.join(LOG_DIR, `app-${label}-trace.zip`) })
    await browser.close()
  }
}

let served = null
try {
  mkdirSync(LOG_DIR, { recursive: true })
  execFileSync("pnpm", ["--filter", "@x-habit/app", "build"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] })
  served = await serve()
  // WHY ?hub=off: this server has no sync socket. check:sync tests the hub.
  const url = `http://127.0.0.1:${served.port}/?hub=off&check=app`
  console.log(`Serving packages/app/dist on ${url}`)
   await runBrowser("chromium", chromium, { ...devices["Pixel 7"], timezoneId: "America/New_York" }, true, url)
   await runBrowser("webkit", webkit, { viewport: { width: 1280, height: 800 }, timezoneId: "America/New_York" }, false, url)
} catch (error) {
  report("FAIL", "the check could not finish", error instanceof Error ? error.message.split("\n")[0] : String(error))
} finally {
  served?.server.close()
}

console.log("")
if (skips.length > 0) console.log(`${skips.length} step(s) skipped: ${skips.join("; ")}`)
if (failures.length + skips.length > 0) {
  console.log(`FAIL: ${failures.length + skips.length} step(s) failed: ${[...failures, ...skips].join("; ")}`)
  process.exit(1)
}
console.log("PASS")
