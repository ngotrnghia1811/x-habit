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
  const press = (locator) => (phone ? locator.tap() : locator.click())
  const text = async (locator) => ((await locator.textContent()) ?? "").trim()
  const total = () => text(page.getByTestId("total"))
  const row = (name) => page.locator(`.row[data-name="${name}"]`)
  const trow = (name) => page.locator(`.trow[data-name="${name}"]`)
  const toast = page.getByTestId("toast")
  const settle = () => page.waitForTimeout(120)
  const tab = async (name) => {
    await press(page.getByTestId(`tab-${name}`))
    await settle()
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
      await row("Water").locator(".nm").click({ button: "right" })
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

    // ---- Setting: goal and bar zoom ----
    await tab("setting")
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
    await tab("setting")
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
    await tab("setting")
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
    await tab("setting")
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
    await tab("setting")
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
    await tab("setting")
    for (let i = 0; i < 5; i++) await press(page.locator('[data-act="scale"][data-v="1"]'))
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
