#!/usr/bin/env node
// The browser check of the app (docs/manual.md, Checks).
//
// It builds packages/app, serves packages/app/dist on a free port, and drives
// the real UI with Playwright in two fresh headless browsers:
// - a phone-size Chromium with touch (the Pixel 7 profile),
// - a Mac-size WebKit (1280 x 800).
// Each browser starts with an empty IndexedDB. The check prints one row per
// step and saves screenshots in check-logs/ as app-<browser>-<step>.png.
// It prints PASS only when every step passed. A SKIP is not a pass.

import { execFileSync } from "node:child_process"
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import http from "node:http"
import os from "node:os"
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

// P38 (Q-A 40.8): a server that can switch between builds, to test the update button. A "build" is a copy of dist.
// A marker in index.html shows which build a page runs. A new id in service-worker.js makes a new worker.
function makeBuild(marker) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `x-habit-p38-${marker}-`))
  cpSync(DIST, dir, { recursive: true })
  const html = path.join(dir, "index.html")
  writeFileSync(html, readFileSync(html, "utf8").replace("</head>", `<meta name="x-build" content="${marker}"></head>`))
  const worker = path.join(dir, "service-worker.js")
  const id = `p38${marker}`
  writeFileSync(worker, readFileSync(worker, "utf8").replace(/Build [0-9a-f]+\./, `Build ${id}.`).replace(/(const CACHE = PREFIX \+ )"[0-9a-f]+"/, `$1"${id}"`))
  return dir
}

function serveBuilds(first) {
  const state = { root: first, down: false }
  const server = http.createServer((req, res) => {
    if (state.down) return void req.socket.destroy()
    const url = new URL(req.url ?? "/", "http://localhost")
    let file = path.join(state.root, decodeURIComponent(url.pathname))
    if (!file.startsWith(state.root) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(state.root, "index.html")
    const headers = { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" }
    if (url.pathname === "/service-worker.js") headers["service-worker-allowed"] = "/"
    res.writeHead(200, headers)
    createReadStream(file).pipe(res)
  })
  return new Promise((resolve, reject) => {
    const tryListen = () => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", () => {
        const port = server.address().port
        if (BLOCKED_PORTS.has(port)) return void server.close(tryListen)
        resolve({ server, port, state })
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
    // The weather rows go offline on purpose with a mocked route, and the browser logs that.
    if (m.type() === "error" && !/ERR_INTERNET_DISCONNECTED/.test(m.text()) && !/Viewport argument key "interactive-widget" not recognized/.test(m.text())) errors.push(`console error: ${m.text()}`)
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
  // A re-render can replace a row between the lookup and the scroll. Try again a few times so a race does not stop the run.
  const bringIn = async (locator) => {
    for (let i = 0; ; i++) {
      try { await locator.scrollIntoViewIfNeeded({ timeout: 4000 }); return } catch (error) { if (i >= 3) throw error; await settle() }
    }
  }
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
  const zoomNow = async () => `${await page.getByTestId("zoom-field").inputValue()}%`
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
    await press(page.locator('.topbar [data-act="addtask"]'))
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
    await press(page.locator('.topbar [data-act="addtask"]'))
    await settle()
    await typeField(name, "Water")
    await press(sheet.locator('[data-act="close"]'))
    await settle()
    const depths = await page.locator(".trow:not(.oneoff-head)").evaluateAll((els) => els.map((e) => `${e.dataset.name}:${e.dataset.depth}`))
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
      // The three older days are before the round start. Since Q-A 40.7 no screen counts them: the streak and the days clean start at the round.
      seeded === 4 && streak === "1 day streak" && taskStreak === "1" && clean === "1 day clean",
      step("the daily streak, the task streak and the days clean come from the taps of the current round only (Q-A 40.7)"),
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
      (await banner.isVisible()) && (await text(banner)).includes("Goal reached!") && await banner.locator('[data-act="newround-now"]').getAttribute("aria-label") === "Start round 2" && (fillClass ?? "").includes("done") && (await total()) === "100",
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
      fixture.rounds.push({ id: "r1", number: 1, start: day(-150), goal: 10000 }, { id: "r2", number: 2, start: day(-70), goal: 10000 })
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
      // Round 1 holds one older tap. Every screen shows Round 2 only, so the Stats list is the one place that shows Round 1 (Q-A 40.7).
      tap("push", "Push-ups", 40, -100, 8, 0, 0, "Mac")
      window.__xhabitCheck.seedStats(fixture)
    })
    await settings()
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("stats")
    await page.waitForFunction(() => !document.querySelector('[data-testid="toast"]')?.classList.contains("on"))
    expect(
      await text(page.getByTestId("stats-today")) === "+140" && await text(page.getByTestId("stats-round")) === "172" && await text(page.getByTestId("stats-streak")) === "5 days",
      step("Stats cards derive today 140, round 172, this round 172 and five good days"),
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
    expect(filteredTasks.length === 3 && !filteredTasks.join().includes("Read") && await text(page.getByTestId("stats-round")) === "172" && (await text(page.getByTestId("stats-scope"))).includes("health"), step("tag chips filter inherited point breakdowns and leave global cards clear"))
    await press(page.locator('[data-act="stats-tag"][data-v="all"]'))
    await page.getByTestId("task-points").last().scrollIntoViewIfNeeded()
    await shot("stats-breakdowns-light")
    const history = await text(page.getByTestId("round-history"))
    expect(history.includes("Round 2 · Current") && history.includes("+172") && history.includes("Round 1") && history.includes("+40"), step("round history derives old and current totals"), history)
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
    expect(await page.getByTestId("tab-calendar").getAttribute("aria-current") === "page" && await page.getByTestId("calendar-open").isVisible(), step("P19: selecting a Week date stays in Calendar and offers Open in Daily"))
    await press(page.getByTestId("calendar-open"))
    const weekOpen = await text(page.getByTestId("day-label"))
    expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && weekOpen.includes("10 Nov 2026"), step("P19: Open in Daily from Week opens the Daily tab on that date"), weekOpen)
    await p19Shot("day-tab-from-week")
    await tab("calendar")
    await press(page.locator('[data-act="calendar-view"][data-v="month"]'))
    await press(page.locator('.cal-day[data-date="2026-11-14"]'))
    await press(page.getByTestId("calendar-open"))
    const monthOpen = await text(page.getByTestId("day-label"))
    expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && monthOpen.includes("14 Nov 2026") && await page.locator(".calendar-grid").count() === 0, step("P19: Open in Daily from Month opens the Daily tab on that date"), monthOpen)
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
    expect(await page.locator(".day-ruler.main .day-hour").count() === 25 && await page.getByTestId("day-event").count() === 6 && (await text(page.getByTestId("day-label"))).includes("Sunday, 15 Nov 2026"), step("Day shows the selected date, 24 hourly intervals and six effective taps"))
    const placement = await page.getByTestId("day-event").evaluateAll((els) => els.map((el) => {
      const date = new Date(Number(el.dataset.time))
      return { expected: (date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600) * 6, anchor: Number(el.dataset.anchor), top: parseFloat(el.style.top), height: el.getBoundingClientRect().height / parseFloat(getComputedStyle(document.documentElement).fontSize) }
    }))
    const boxes = await page.getByTestId("day-event").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } }))
    const clash = boxes.some((a, i) => boxes.some((b, j) => j > i && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5 && a.left < b.right - 0.5 && b.left < a.right - 0.5))
    expect(placement.every((p) => Math.abs(p.anchor - p.expected) < 0.00001) && !clash, step("Day dots use real hours and seconds, while simultaneous blocks never overlap"))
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
    expect((await text(page.getByTestId("day-selection"))).includes("−30 Home / Read") && await page.getByTestId("day-submit").getAttribute("aria-label") === "Record −30", step("keyboard selection binds the negative duplicate and previews its configured value"))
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
    expect(await page.locator('.topbar [data-act="addtask"]').isVisible() && await page.locator(".trow:not(.oneoff-head)").count() === 4, step("Open Tasks reaches the existing creation flow without adding a task"))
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
      return document.body.scrollWidth <= innerWidth && view.scrollWidth <= view.clientWidth + 1 && controls.every((el) => { const b = el.getBoundingClientRect(); const icon = el.matches(".ib"); return (icon ? b.width >= 26 && b.height >= 26 : b.width >= 44 && b.height >= 44) && b.left >= 0 && b.right <= innerWidth })
    })
    expect(dayFits, step("Day and autocomplete keep usable targets without page overflow at 360px and 150% scale"))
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
    const cogPlacement = await cog.evaluate((el) => Boolean(el.closest(".topbar")) && !el.closest(".tabs") && !el.closest(".hd"))
    expect(cogPlacement && await cog.getAttribute("aria-label") === "Settings (Cmd+,)", step("Settings cog sits on the top bar, not in the phone Main header or the Mac sidebar"))
    await settings()
    const window = page.getByTestId("settings-window")
    const search = page.getByRole("searchbox", { name: "Search settings" })
    const sections = page.locator('[data-act="settings-section"]')
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    expect(await window.isVisible() && await sections.count() === 9 && (await sections.allTextContents()).join().includes("Goal and rounds") && (await sections.allTextContents()).join().includes("Daily") && (await sections.allTextContents()).join().includes("Calendar") && (await sections.allTextContents()).join().includes("Pomodoro"), step("cog opens nine approved Settings sections with Daily, Calendar, Pomodoro and Notifications"))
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
    expect((phone ? largeRows.button === largeText.button : largeRows.button > largeText.button) && largeRows.row > largeText.row, step("Large grows preview rows, and buttons on the Mac (the phone button is 28 px at every size)"), JSON.stringify(largeRows))
    await setZoom(105)
    const zoom = page.locator('[data-f="ui-zoom"]')
    await zoom.focus()
    await zoom.press("ArrowRight")
    expect(await zoomNow() === "110%" && await page.locator("html").evaluate((el) => parseFloat(getComputedStyle(el).fontSize)) === 17.6, step("Overall zoom changes in 5% steps and updates computed sizes"))
    await preview.scrollIntoViewIfNeeded()
    await shot("settings-size-preview-light")
    await page.reload()
    await page.getByTestId("tab-main").waitFor()
    await settings()
    expect(await page.locator('[data-f="text-size"]').inputValue() === "large" && await page.locator('[data-act="row-size"][data-v="large"]').getAttribute("aria-pressed") === "true" && await zoomNow() === "110%", step("all three display sizes persist on this device"))
    await press(page.locator('[data-act="sizes-reset"]'))
    const reset = await measure()
    expect(reset.font === normalSizes.font && reset.button === normalSizes.button && reset.row === normalSizes.row && await zoomNow() === "100%", step("Reset restores text, row size and zoom defaults"), JSON.stringify(reset))
    expect(await page.evaluate(() => window.__xhabitCheck.logKinds().join(",")) === beforeSizes, step("size controls and sample row create no shared data or action log rows"))
    await setZoom(80)
    // P26 (Q-A 26.3): an icon button is 1.5 rem (1.75 rem on the phone) and scales with the zoom. Text controls keep their height.
    const smallTargets = await window.locator("button, input, select").evaluateAll((els, phoneRun) => els.filter((el) => el.getClientRects().length).flatMap((el) => { const b = el.getBoundingClientRect(); const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); const want = (phoneRun ? 1.75 : 1.5) * rem; const ok = el.matches(".ib, .pen") ? Math.abs(b.width - want) < 1 && Math.abs(b.height - want) < 1 : el.matches(".vb") ? Math.abs(b.height - want) < 1 : b.height >= 44 - 0.5; return ok ? [] : [{ label: el.textContent || el.getAttribute("aria-label"), width: b.width, height: b.height }] }), phone)
    expect(smallTargets.length === 0, step("P26: Normal keeps icon buttons and the value button at their rem size and text controls at 44px even at 80% zoom"), JSON.stringify(smallTargets))
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="row-size"][data-v="compact"]'))
    const compact = await measure()
    expect(phone ? compact.button === normalSizes.button : compact.button < normalSizes.button, step("Compact is denser only with a Mac pointer (the phone value button stays 28 px)"), JSON.stringify(compact))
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
    expect((await page.locator(".settings-content kbd").allTextContents()).join() === "Cmd+1,Cmd+2,Cmd+3,Cmd+4,Cmd+5,Cmd+\\,Cmd+Z,Shift+Cmd+Z,Cmd+,,Esc", step("Shortcuts lists views, Undo, Redo, Settings and Esc"))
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
    const narrow = await window.evaluate((el) => { const bad = [...el.querySelectorAll('button, input, select')].filter((item) => item.getClientRects().length).filter((item) => { const b = item.getBoundingClientRect(); const icon = item.matches('.ib, .pen, .vb'); return !((icon ? b.height >= 26 && b.width >= 26 : b.height >= 40) && b.left >= 0 && b.right <= innerWidth) }).map((item) => `${item.className || item.dataset.f || item.tagName}:${Math.round(item.getBoundingClientRect().width)}x${Math.round(item.getBoundingClientRect().height)}`); return { width: el.scrollWidth, client: el.clientWidth, controls: bad.length === 0, bad } })
    expect(narrow.width <= narrow.client + 1 && narrow.controls, step("P26: 360px Settings at 150% keeps visible controls unclipped and icon buttons 28px or more"), JSON.stringify(narrow))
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
      expect(await page.getByTestId("top-settings").isVisible() && !await page.locator(".main-table-head").isVisible(), step("phone keeps its cog on the top bar and stacked task rows"))
      await shot("desktop-phone-unchanged-light")
      await page.setViewportSize({ width: 1280, height: 800 })
      expect(await navigation.evaluate((el) => getComputedStyle(el).flexDirection === "row"), step("a wide touch screen does not get the pointer-only sidebar"))
      await page.setViewportSize({ width: 393, height: 851 })
    } else {
      const side = await navigation.boundingBox()
      const settingsBox = await page.getByTestId("top-settings").boundingBox()
      expect(side.width === 200 && side.x === 0 && side.height === 800 && settingsBox.y < 40 && settingsBox.x > 600 && await page.locator('.tabs [data-act="settings"]').count() === 0, step("200px sidebar has no cog, and the cog sits at the right of the top bar"), JSON.stringify(side))
      expect((await page.locator(".main-table-head").allTextContents()).join().includes("This round") && await page.locator(".row-subtotal:visible").count() === 4, step("Main has name, value, round subtotal, streak and action columns"))
      const line = await page.locator(".header-line").evaluate((el) => [".rd", ".tot", ".header-progress", ".fl"].map((s) => { const b = el.querySelector(s).getBoundingClientRect(); return b.y + b.height / 2 }))
      expect(Math.max(...line) - Math.min(...line) < 2 && await page.locator(".bar .tick").count() === 9, step("Round, total, zoom bar and streak share one header line"), JSON.stringify(line))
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
      expect(await desktopRow.locator(".row-actions button").evaluateAll((buttons) => buttons.every((el) => { const box = el.getBoundingClientRect(); return Math.round(box.width) === 24 && Math.round(box.height) === 24 })), step("P26: Normal desktop row actions are 24px icon buttons"))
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
      expect(await page.getByTestId("row-menu").isVisible() && await page.getByRole("menuitem").count() === 7 && await page.getByRole("menuitem").first().evaluate((el) => el === document.activeElement), step("keyboard task actions open the existing menu with focus"))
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
      expect(await navigation.evaluate((el) => getComputedStyle(el).flexDirection === "row" && el.getBoundingClientRect().bottom === innerHeight) && await page.getByTestId("top-settings").isVisible() && !await page.locator(".main-table-head").isVisible(), step("a narrow Mac falls back to bottom tabs and stacked rows"))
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
    // Pending uses only this isolated fixture, never the user's document (Q-A 21.4, Q-A 21.5, Q-A 22.3, Q-A 23.2).
    const p25Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p25-${label}-${name}.png`) })
    await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
    await settings()
    await press(page.locator('[data-act="sizes-reset"]'))
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("main")
    await page.evaluate(() => {
      const now = Date.now(), start = new Date(2026, 10, 15).getTime()
      const task = (id, name, value, parentId = null, state = "active") => ({ id, name, value, parentId, state, created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
      window.__xhabitCheck.seedStats({ tasks: [task("group", "Daily", null), task("pend-read", "Read", 20, "group"), task("pend-walk", "Walk", 10, "group"), task("tapped", "Already tapped", 5), task("hidden", "Hidden", 10, null, "hidden"), task("hidden-child", "Hidden child", 10, "hidden")], taps: [{ id: "recorded", taskId: "tapped", value: 5, time: now - 60_000, deviceId: "mac", device: "Mac", mark: "none" }], rounds: [{ id: "p17-round", number: 1, start, goal: 10000 }], tags: {}, log: [{ id: "recorded-log", kind: "tap", text: "+5 Already tapped", tapId: "recorded", time: now - 60_000, deviceId: "mac", device: "Mac" }] })
    })
    // The phone and a narrow window have the floating panel. A wide Mac window has the docked panel (Q-A 40.3).
    const floatLayout = () => phone || page.viewportSize().width < 1000
    const pendingRoot = () => floatLayout() ? page.locator(".pending-float:not([hidden])") : page.locator(".pending-panel")
    const pendingShot = async (name) => {
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      await p25Shot(name)
    }
    // The phone has two openers when Pending is folded: the toolbar button and the square. The button is the one to press.
    // WHY the wait: after a window resize the app draws the narrow layout a moment later. The button of the top bar exists only in that layout,
    // and the panel state is drawn in the same pass. A press before that pass can fold a panel that is open and not drawn yet.
    const openPending = async () => {
      if (await pendingRoot().isVisible()) return
      if (floatLayout()) await page.getByTestId("pending-toolbar-btn").waitFor({ state: "attached" })
      if (!await pendingRoot().isVisible()) await press(floatLayout() ? page.getByTestId("pending-toolbar-btn") : page.locator('[data-act="pending-toggle"]'))
    }
    const pendingRow = (id) => pendingRoot().locator(`.pending-row[data-task-id="${id}"]`)
    const oneOffRow = (name) => pendingRoot().locator('[data-group="oneoff"] .pending-row').filter({ hasText: name })
    const events = (name) => page.locator('[data-testid="day-event"]').filter({ hasText: new RegExp(`^${name}`) })
    const net = () => page.getByTestId("calendar-net").textContent()
    // The planning drag is by grip with a mouse and by a press and hold with a finger. A drop logs a tap (Q-A 23.2).
    // Scroll so that the hour sits at 30% of the box. The box takes the free height of the view, so its size differs for each screen.
    const scrollDayTo = (hour) => page.locator(".day-scroll").evaluate((el, h) => { const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); const ruler = el.querySelector(".day-ruler.main"); el.scrollTop = ruler.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop + h * parseFloat(ruler.dataset.hourRem) * rem - el.clientHeight * 0.3 }, hour)
    // Aim 7 minutes into the quarter. A point on the exact edge can snap to the quarter before.
    const hourPoint = (hour) => page.locator(".day-ruler.main").evaluate((el, h) => { const b = el.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize); return { x: b.left + 12, y: b.top + (h + 7 / 60) * parseFloat(el.dataset.hourRem) * rem } }, hour)
    const waitToast = () => page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
    // A target above or below the box is out of reach. Hold the pointer inside the edge zone until the box scrolls, then aim at the target.
    const aimAt = async (where, move) => {
      let p = await where()
      for (let i = 0; i < 40; i++) {
        const box = await page.locator(".day-scroll").boundingBox()
        const high = p.y < box.y + 50, low = p.y > box.y + box.height - 50
        if (!high && !low) {
          await move(p)
          // The box can still scroll for a frame after the pointer left the edge zone. Aim again until the target stands still.
          await page.waitForTimeout(120)
          const again = await where()
          if (Math.abs(again.y - p.y) <= 2) return p
          p = again
          continue
        }
        await move({ x: p.x, y: high ? box.y + 18 : box.y + box.height - 18 })
        await page.waitForTimeout(150)
        p = await where()
      }
      await move(p)
      return p
    }
    // The point just outside Pending. A drag shows Daily when the pointer leaves the panel (Q-A 30.2).
    const leavePoint = async (root, from) => {
      const b = await root.boundingBox()
      return b.x > 80 ? { x: b.x - 30, y: from.y } : { x: from.x, y: Math.max(4, b.y - 30) }
    }
    const dragPending = async (id, where, held, root = pendingRoot()) => {
      await waitToast()
      const grip = root.locator(`.pending-row[data-task-id="${id}"]`).locator(phone ? ".nm" : ".pending-drag")
      if (await grip.count() === 0 || !await grip.boundingBox()) throw new Error(`no drag handle for ${id}: rows ${(await root.locator(".pending-row").evaluateAll((els) => els.map((el) => el.dataset.taskId))).join(",")} open ${await root.isVisible()}`)
      // The floating panel is short, so the row may sit below its visible part. Scroll it in first.
      await bringIn(grip)
      const from = await center(grip)
      if (phone) {
        await touch("touchStart", [from])
        await page.waitForTimeout(520)
        const out = await leavePoint(root, from)
        for (let i = 1; i <= 4; i++) await touch("touchMove", [{ x: from.x + (out.x - from.x) * i / 4, y: from.y + (out.y - from.y) * i / 4 }])
        await page.locator(".day-ruler.main").waitFor()
        const to = await where()
        for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }])
        // The timeline can scroll when the path crosses its edge zone, so aim again at the end.
        // Edge autoscroll needs time, so aim again until the pointer is over the ruler.
        const end = await aimAt(where, (p) => touch("touchMove", [p]))
        if (held) await held(end)
        await touch("touchEnd", [])
        // The floating panel stays open after a drop, like the Mac panel (Q-A 40.3). The old rows go on with the panel folded.
        await waitToast()
        if (await root.isVisible()) await press(root.locator('[data-act="pending-close"]'))
      } else {
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        const out = await leavePoint(root, from)
        await page.mouse.move(out.x, out.y, { steps: 4 })
        await page.locator(".day-ruler.main").waitFor()
        const to = await where()
        await page.mouse.move(to.x, to.y, { steps: 8 })
        // Edge autoscroll needs time, so aim again until the pointer is over the ruler.
        const end = await aimAt(where, (p) => page.mouse.move(p.x, p.y))
        if (held) await held(end)
        await page.mouse.up()
      }
    }
    const holdCheck = (kind) => async () => {
      const ghost = page.locator(".tap-drag-ghost")
      const ghostText = await ghost.textContent()
      const marked = await page.locator(".tap-drop").count()
      const ok = kind === "time"
        ? await page.locator(".tap-drop-line").count() === 1 && /→ \d\d:(00|15|30|45)$/.test(ghostText) && await page.locator(".tap-drag-ghost.refuse").count() === 0
        : /→ After now/.test(ghostText) && await page.locator(".tap-drag-ghost.refuse").count() === 1 && await page.locator(".tap-drop.refuse").count() === 1
      expect(await ghost.count() === 1 && marked === 1 && ok, step(`P25: a drag shows a drop highlight and ${kind === "time" ? "a time label" : "a red label that says After now"}`), ghostText)
    }
    await openPending()
    expect(await pendingRoot().isVisible() && await pendingRoot().locator(".pending-row").count() === 3 && (await pendingRoot().textContent()).includes("Daily") && (await pendingRow("tapped").textContent()).includes("✓ 1") && await pendingRow("hidden").count() === 0 && await pendingRow("hidden-child").count() === 0 && await pendingRow("group").count() === 0, step("P25: Pending keeps a tapped task with its done count and leaves out hidden branches and valueless groups"))
    expect(await pendingRoot().locator('[data-act^="plan-"],[data-plan-band],[data-f="plan-time"],.plan-menu').count() === 0 && !/plan/i.test(await pendingRoot().textContent()) && await pendingRoot().getByRole("button", { name: /^(Plan|Move)$/ }).count() === 0, step("P25: Pending has no Plan or Move control and no Plan text"))
    expect(await pendingRoot().locator('[data-testid="pending-add"]').isVisible() && await pendingRoot().locator('[data-group="repeated"]').isVisible() && await pendingRoot().locator('[data-group="oneoff"]').isVisible(), step("P25: Pending has the quick-add box and the groups Repeated tasks and One-off tasks"))
    await pendingShot("pending-main-light")
    await press(pendingRoot().locator('[data-act="pending-close"]'))
    expect(!await pendingRoot().isVisible(), step("pending panel or sheet closes with its toggle control"))
    expect((await page.getByTestId("tab-day").textContent()).includes("Daily") || phone, step("P25: the tab is named Daily"))
    // One-off tasks: quick-add by text. A one-off shows in Pending only.
    await openPending()
    await pendingRoot().locator('[data-f="oneoff"]').fill("Call bank +10")
    await pendingRoot().locator('[data-f="oneoff"]').press("Enter")
    await oneOffRow("Call bank").waitFor()
    await pendingRoot().locator('[data-f="oneoff"]').fill("Think")
    await pendingRoot().locator('[data-f="oneoff"]').press("Enter")
    await oneOffRow("Think").waitFor()
    expect((await oneOffRow("Call bank").textContent()).includes("+10") && (await oneOffRow("Think").textContent()).includes("+0") && await pendingRoot().locator('[data-f="oneoff"]').inputValue() === "", step("P25: quick-add makes one-off tasks, a text without a number has value 0"))
    expect(await pendingRoot().locator('[data-f="oneoff"]').evaluate((el) => !!el.value) === false && (await pendingRoot().locator('.pending-head, .pending-heading').first().textContent()).includes("left"), step("P25: the panel header counts the tasks left"))
    await pendingShot("pending-oneoff-light")
    await press(pendingRoot().locator('[data-act="pending-close"]'))
    expect(await page.locator('.row[data-name="Call bank"]').count() === 0 && await page.locator('.row[data-name="Think"]').count() === 0, step("P25: a one-off is not on Main"))
    await tab("tasks")
    expect(await page.locator('.trow:not(.oneoff)[data-name="Call bank"]').count() === 0 && await page.locator('.trow.oneoff[data-name="Call bank"]').count() === 1 && await page.locator('.trow.oneoff[data-name="Think"]').count() === 1 && (await text(page.getByTestId("oneoff-group"))).includes("One-off tasks (2)"), step("P26: the open one-offs show in the One-off group of Tasks, not in the tree"))
    await tab("main")
    // Folding: both groups fold, the state stays on this device after a reload, and the groups open again.
    await openPending()
    const foldRepeated = pendingRoot().locator('[data-act="pending-fold"][data-v="repeated"]')
    const foldOne = pendingRoot().locator('[data-act="pending-fold"][data-v="oneoff"]')
    await press(foldRepeated)
    expect(await pendingRow("pend-read").count() === 0 && await oneOffRow("Call bank").count() === 1 && await foldRepeated.getAttribute("aria-expanded") === "false", step("P25: Repeated tasks folds and keeps One-off tasks open"))
    await press(foldOne)
    expect(await pendingRoot().locator(".pending-row").count() === 0 && await pendingRoot().locator('[data-act="pending-fold"][aria-expanded="false"]').count() === 2, step("P25: One-off tasks folds too"))
    await pendingShot("pending-folded-light")
    await page.reload()
    await page.getByTestId("tab-main").waitFor()
    await openPending()
    expect(await pendingRoot().locator(".pending-row").count() === 0 && await pendingRoot().locator('[data-act="pending-fold"][aria-expanded="false"]').count() === 2 && JSON.parse(await page.evaluate(() => localStorage.getItem("x-habit.pending-folds") ?? "[]")).includes("repeated"), step("P25: the fold state stays on this device after a reload"))
    await press(pendingRoot().locator('[data-act="pending-fold"][data-v="repeated"]'))
    await press(pendingRoot().locator('[data-act="pending-fold"][data-v="oneoff"]'))
    expect(await pendingRoot().locator(".pending-row").count() === 5, step("P25: both groups open again"))
    // A group inside Repeated tasks folds too.
    await press(pendingRoot().locator('[data-act="pending-fold"][data-v="r:Daily"]'))
    expect(await pendingRow("pend-read").count() === 0 && await pendingRow("tapped").count() === 1, step("P25: a parent group inside Repeated tasks folds"))
    await press(pendingRoot().locator('[data-act="pending-fold"][data-v="r:Daily"]'))
    expect(await pendingRow("pend-read").count() === 1, step("P25: a parent group opens again"))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    if (!phone) {
      await page.reload()
      await page.getByTestId("tab-main").waitFor()
      expect(await pendingRoot().isVisible(), step("desktop pending-open preference survives reload locally"))
      // A drag that starts on Main opens the Daily tab. The drop is a tap at the hour under the pointer.
      const grip0 = await pendingRow("pend-read").locator(".pending-drag").boundingBox()
      await page.mouse.move(grip0.x + grip0.width / 2, grip0.y + grip0.height / 2)
      await page.mouse.down()
      await page.mouse.move(grip0.x - 40, grip0.y + grip0.height / 2 + 10, { steps: 4 })
      await page.locator(".day-ruler.main").waitFor()
      // Daily keeps its last scroll place during a drag. Bring 12:00 into the box first (Q-A 29.1).
      await scrollDayTo(12)
      const to0 = await hourPoint(12)
      await page.mouse.move(to0.x, to0.y, { steps: 8 })
      await page.mouse.up()
      await events("Read").waitFor()
      expect(await page.getByTestId("tab-day").getAttribute("aria-current") === "page" && (await events("Read").locator("time").textContent()).startsWith("12:00") && await net() === "+25", step("P25: a pending drag from Main opens Daily and logs a tap at 12:00"), await events("Read").locator("time").textContent())
      await tab("main")
      await press(page.getByTestId("undo"))
      expect(await page.locator('.row[data-name="Read"] .row-subtotal, .row[data-name="Read"]').count() >= 1, step("P25: Undo of that drop keeps the task"))
    }
    await tab("day")
    await openPending()
    if (phone) {
      // A short tap and a swipe on a row start no drag and log nothing.
      const nm = await center(pendingRow("pend-read").locator(".nm"))
      await press(pendingRow("pend-read").locator(".nm"))
      await touch("touchStart", [nm])
      await touch("touchMove", [{ x: nm.x, y: nm.y - 30 }])
      await touch("touchMove", [{ x: nm.x, y: nm.y - 60 }])
      await page.waitForTimeout(600)
      await touch("touchEnd", [])
      expect(await pendingRoot().isVisible() && await page.locator(".tap-drag-ghost").count() === 0 && await events("Read").count() === 0, step("P20: a short tap and a swipe on a pending row start no drag"))
    }
    // Drop on an earlier hour of today: a normal tap at that time, and the repeated task stays.
    await scrollDayTo(9.25)
    await dragPending("pend-read", () => hourPoint(9.25), async () => { await holdCheck("time")(); await p25Shot("drag-time-light") })
    await events("Read").waitFor()
    expect((await events("Read").locator("time").textContent()).startsWith("09:15") && await net() === "+25", step("P25: a drag to an earlier hour logs a normal tap at 09:15"), await events("Read").locator("time").textContent())
    await openPending()
    expect(await pendingRow("pend-read").isVisible() && (await pendingRow("pend-read").textContent()).includes("✓ 1"), step("P25: a repeated task stays in Pending after a drop"))
    await pendingShot("pending-day-light")
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    // The click log keeps one row with the tap and its time. The Calendar list shows the plain name.
    await tab("stats")
    const tapRows = await page.locator('.log-row[data-kind="tap"]').allTextContents()
    expect(tapRows.some((t) => t.includes("+20 Read at 09:15")) && tapRows.filter((t) => t.includes("Read at 09:15")).length === 1, step("P25: the click log row says the tap and its time"), tapRows.join(" | "))
    await tab("calendar")
    await page.locator('[data-act="calendar-day"][data-date="2026-11-15"]').first().click().catch(() => {})
    await tab("day")
    expect((await page.getByTestId("calendar-tap").allTextContents()).some((t) => t.includes("Read") && !t.includes("Read at")), step("P25: the Daily list shows the task name without the time suffix"))
    // After Now: refused with a label, nothing recorded, the screen comes back.
    await openPending()
    await scrollDayTo(15.5)
    await dragPending("pend-walk", () => hourPoint(15.5), holdCheck("refused"))
    await p25Shot("drag-refused-light")
    expect(await events("Walk").count() === 0 && await net() === "+25" && (await text(toast)).includes("Not logged: After now"), step("P25: a drop after Now records nothing and says why"), await text(toast))
    // A one-off drops on an earlier hour: it leaves Pending, its tap counts, Undo brings it back.
    await openPending()
    await scrollDayTo(10.5)
    const oneId = await oneOffRow("Call bank").getAttribute("data-task-id")
    await dragPending(oneId, () => hourPoint(10.5), holdCheck("time"))
    await events("Call bank").waitFor()
    expect((await events("Call bank").locator("time").textContent()).startsWith("10:30") && await net() === "+35", step("P25: a one-off dropped on an hour logs its tap at that time"), await events("Call bank").locator("time").textContent())
    await openPending()
    expect(await oneOffRow("Call bank").count() === 0 && await oneOffRow("Think").count() === 1, step("P25: the dropped one-off leaves Pending"))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("main")
    await press(page.getByTestId("undo"))
    await openPending()
    expect(await oneOffRow("Call bank").count() === 1, step("P25: Undo of the drop brings the one-off back"))
    // Done on a one-off: a tap at press time. The one-off leaves, Undo brings it back.
    await page.clock.setFixedTime(new Date("2026-11-15T16:07:32-05:00"))
    await press(oneOffRow("Call bank").getByRole("button", { name: "Done" }))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("day")
    expect((await events("Call bank").getAttribute("title")).includes("16:07:32") && await net() === "+35", step("P25: Done on a one-off records one tap at press time"), await events("Call bank").getAttribute("title"))
    await openPending()
    expect(await oneOffRow("Call bank").count() === 0, step("P25: a done one-off leaves Pending"))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("main")
    await press(page.getByTestId("undo"))
    await openPending()
    expect(await oneOffRow("Call bank").count() === 1, step("P25: Undo of Done brings the one-off back"))
    if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("day")
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("day")
    await p25Shot("daily-dark")
    // ---- P24: compact workspace (Q-A 20.7, Q-A 23.4) ----
    const p24Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p24-${label}-${name}.png`) })
    const square = page.getByTestId("pending-square")
    const dayGeo = () => page.evaluate(() => {
      const box = document.querySelector(".day-scroll"), b = box.getBoundingClientRect()
      const hours = [...document.querySelectorAll(".day-ruler.main .day-hour")].map((el) => el.getBoundingClientRect())
      const view = document.querySelector(".view").getBoundingClientRect()
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      return { hour: parseFloat(document.querySelector(".day-ruler.main").dataset.hourRem), noScroll: box.querySelector(".day-ruler.main").parentElement.getBoundingClientRect().height <= box.clientHeight + 1, first: hours[0].top >= b.top && hours[0].top <= b.bottom, last: hours.at(-1).top <= b.bottom && hours.at(-1).top >= b.top, h: Math.round(b.height), minH: Math.round(14 * rem), bottom: Math.round(b.bottom), view: Math.round(view.bottom) }
    })
    const nodeShape = () => page.locator('[data-testid="day-event"]').first().evaluate((el) => { const mid = (r) => r.top + r.height / 2; const b = el.getBoundingClientRect(); const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); const shown = [".ev-ico", ".nm", ".ev-meta", ".ev-val"].map((q) => el.querySelector(q).getBoundingClientRect()).filter((r) => r.height > 0); const first = mid(shown[0]); return { h: Math.round(b.height), rem: Math.round(rem), hour: parseFloat(document.querySelector(".day-ruler.main").dataset.hourRem), line: shown.length >= 1 && shown.every((r) => Math.abs(mid(r) - first) < 3), mids: [".ev-ico", ".nm", ".ev-meta", ".ev-val"].map((q) => Math.round(mid(el.querySelector(q).getBoundingClientRect()))), w: Math.round(b.width), meta: el.querySelector(".ev-meta").textContent, title: el.title } })
    const g0 = await dayGeo()
    expect(g0.hour === 6 && !g0.noScroll && (g0.bottom >= g0.view - 40 || g0.h === g0.minH), step("P24: the Daily box takes the free height of the view"), JSON.stringify(g0))
    const node0 = await nodeShape()
    expect(node0.h <= Math.round(Math.max(1.75, node0.hour / 3) * node0.rem) + 2 && node0.line && /^ - \d\d:\d\d( \u2192 \d\d:\d\d)? - /.test(node0.meta) && node0.title.includes(" - ") && /[+-]\d+$/.test(node0.title), step("P24: a timeline node is one line like name - 20:40 - Mac with the value"), JSON.stringify(node0))
    const detail0 = await page.locator('[data-testid="calendar-tap"]').first().evaluate((el) => { const b = el.getBoundingClientRect(); const mid = (r) => r.top + r.height / 2; return { h: Math.round(b.height), line: [".nm", ".td-meta", "b:last-child"].every((q) => Math.abs(mid(el.querySelector(q).getBoundingClientRect()) - mid(b)) < 3) } })
    expect(detail0.h <= 40 && detail0.line, step("P24: a row of the tap list is one line"), JSON.stringify(detail0))
    // Fit day: 00:00 to 24:00 with no inner scroll, and a drop at an earlier hour logs the right quarter.
    await press(page.getByTestId("day-fit"))
    const g1 = await dayGeo()
    expect(await page.getByTestId("day-fit").getAttribute("aria-pressed") === "true" && g1.noScroll && g1.first && g1.last && g1.hour < 6 && g1.hour >= 1 && await page.getByTestId("day-hour-less").isDisabled(), step("P24: Fit day shows 00:00 to 24:00 in the box with no inner scroll"), JSON.stringify(g1))
    await p24Shot("daily-fit-dark")
    await openPending()
    await dragPending("pend-walk", () => hourPoint(5.25), async () => { await holdCheck("time")(); await p24Shot("drag-fit-dark") })
    await events("Walk").waitFor()
    expect((await events("Walk").locator("time").textContent()) === "05:15" && (await dayGeo()).hour === g1.hour, step("P24: a drop with Fit day on logs the tap at 05:15"), await events("Walk").locator("time").textContent())
    if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("main")
    await press(page.getByTestId("undo"))
    await tab("day")
    expect(await events("Walk").count() === 0, step("P24: Undo takes the Fit day drop back"))
    // The spacing control sets the hour height when Fit day is off.
    await press(page.getByTestId("day-fit"))
    await press(page.getByTestId("day-hour-more"))
    await press(page.getByTestId("day-hour-more"))
    const g2 = await dayGeo()
    expect(g2.hour === 8 && await page.getByTestId("day-hour-value").textContent() === "8" && (await page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.day-view")))).hour === 8, step("P24: the spacing control sets and remembers the hour height"), JSON.stringify(g2))
    await openPending()
    await scrollDayTo(6.5)
    await dragPending("pend-walk", () => hourPoint(6.5), holdCheck("time"))
    await events("Walk").waitFor()
    expect((await events("Walk").locator("time").textContent()) === "06:30", step("P24: a drop at an hour height of 8 logs the tap at 06:30"), await events("Walk").locator("time").textContent())
    if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await tab("main")
    await press(page.getByTestId("undo"))
    await tab("day")
    await press(page.getByTestId("day-hour-less"))
    await press(page.getByTestId("day-hour-less"))
    expect((await dayGeo()).hour === 6, step("P24: the spacing steps back to 6"))
    if (!phone) {
      // The sidebar folds into an icon bar and stays folded after a reload.
      const toggle = page.getByTestId("side-toggle")
      expect(await toggle.isVisible() && await toggle.getAttribute("aria-expanded") === "true" && (await page.locator(".tabs").evaluate((el) => Math.round(el.getBoundingClientRect().width))) === 200, step("P24: the Mac sidebar has a fold button and starts at 200 px"))
      await toggle.click()
      const bar = await page.evaluate(() => ({
        width: Math.round(document.querySelector(".tabs").getBoundingClientRect().width),
        labels: [...document.querySelectorAll(".tabs .tab > span:not(.nav-icon), .tabs .nav-key, .sidebar-brand")].filter((el) => el.getBoundingClientRect().width > 0).length,
        tabs: [...document.querySelectorAll(".tabs .tab")].map((el) => { const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), title: el.title, icon: el.querySelector(".nav-icon").getBoundingClientRect().width > 0 } }),
        current: document.querySelectorAll('.tabs .tab[aria-current="page"]').length,
        cog: document.querySelectorAll('.tabs [data-act="settings"]').length,
      }))
      expect(bar.width === 52 && bar.labels === 0 && bar.tabs.length === 5 && bar.tabs.every((t) => t.h >= 44 && t.w >= 44 && t.icon && /\(Cmd\+\d\)$/.test(t.title)) && bar.current === 1 && bar.cog === 0, step("P24: the folded sidebar is a 52 px icon bar with titles and one active tab, and the cog is on the top bar"), JSON.stringify(bar))
      await p24Shot("sidebar-collapsed-dark")
      await page.getByTestId("tab-tasks").click()
      expect(await page.getByTestId("tab-tasks").getAttribute("aria-current") === "page", step("P24: a tab icon opens its view"))
      await page.reload()
      await page.getByTestId("tab-main").waitFor()
      expect((await page.locator(".tabs").evaluate((el) => Math.round(el.getBoundingClientRect().width))) === 52 && (await page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.panels"))?.collapsed)) === true, step("P24: the folded sidebar survives a reload"))
      await page.keyboard.press("Meta+Backslash")
      expect((await page.locator(".tabs").evaluate((el) => Math.round(el.getBoundingClientRect().width))) === 200, step("P24: Cmd+\\ opens the sidebar"))
      await page.keyboard.press("Meta+Backslash")
      expect((await page.locator(".tabs").evaluate((el) => Math.round(el.getBoundingClientRect().width))) === 52, step("P24: Cmd+\\ folds the sidebar"))
      await page.keyboard.press("Meta+Backslash")
      expect(await page.getByTestId("side-toggle").getAttribute("aria-expanded") === "true", step("P24: Cmd+\\ gives back the full sidebar"))
      // Pending folds into a small square that moves and opens again.
      await tab("day")
      await openPending()
      const leftText = (await page.locator(".pending-panel .pending-heading small").textContent()).trim()
      await page.getByTestId("pending-fold-square").click()
      const sq = await square.evaluate((el) => { const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5, badge: el.querySelector(".pending-badge")?.textContent } })
      expect(!await page.locator(".pending-panel").isVisible() && sq.w === 52 && sq.h === 52 && sq.inside && `${sq.badge} left` === leftText && await page.locator('[data-act="pending-toggle"]').count() === 1, step("P24: Fold turns Pending into a small square with the open count"), JSON.stringify({ sq, leftText }))
      await p24Shot("square-dark")
      const sq0 = await square.boundingBox()
      await page.mouse.move(sq0.x + 26, sq0.y + 26)
      await page.mouse.down()
      await page.mouse.move(sq0.x + 26 - 300, sq0.y + 26 - 200, { steps: 8 })
      await page.mouse.up()
      const sq1 = await square.boundingBox()
      expect(Math.abs(sq1.x - (sq0.x - 300)) <= 1 && Math.abs(sq1.y - (sq0.y - 200)) <= 1 && !await page.locator(".pending-panel").isVisible(), step("P24: a drag moves the square and does not open Pending"), JSON.stringify([sq0, sq1]))
      await square.click()
      expect(await page.locator(".pending-panel").isVisible() && await square.isHidden(), step("P24: a click on the square opens Pending again"))
    } else {
      expect(!await page.getByTestId("side-toggle").isVisible() && await square.isVisible(), step("P24: the phone has no sidebar fold button, and its folded Pending is the square (Q-A 40.3)"))
    }
    // Light theme pictures.
    await settings()
    await press(page.locator('[data-act="theme"][data-v="light"]'))
    await tab("day")
    await p24Shot("daily-light")
    await press(page.getByTestId("day-fit"))
    await p24Shot("daily-fit-light")
    await press(page.getByTestId("day-fit"))
    if (!phone) {
      await page.getByTestId("side-toggle").click()
      await page.getByTestId("pending-fold-square").click()
      await p24Shot("sidebar-square-light")
      await square.click()
      await page.getByTestId("side-toggle").click()
    }
    await settings()
    await press(page.locator('[data-act="theme"][data-v="dark"]'))
    await tab("day")
    await openPending()
    await pendingShot("pending-dark")
    if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]'))
    await settings()
    await setZoom(150)
    await page.locator('[data-f="text-size"]').selectOption("large")
    await tab("day")
    await page.setViewportSize({ width: 360, height: 780 })
    // The narrow window draws the floating panel after the resize. Wait for that pass, so that openPending does not fold an open panel.
    // The old wait also passed when the top bar still had the Mac layout (no toolbar button yet), so a slow redraw closed the panel (P41).
    await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="pending-toolbar-btn"]')), null, { timeout: 8000 })
    await openPending()
    const narrowPending = await page.evaluate(() => { const f = document.querySelector(".pending-float"); const r = f?.getBoundingClientRect(); return { hidden: f ? f.hidden : "none", saved: localStorage.getItem("x-habit.pending-open"), button: document.querySelector('[data-testid="pending-toolbar-btn"]')?.getAttribute("aria-expanded") ?? "none", rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null, bodySW: document.body.scrollWidth, iw: innerWidth, ih: innerHeight, docked: Boolean(document.querySelector(".pending-panel.is-open")), tab: document.querySelector('.tab[aria-current="page"]')?.dataset.v, wide: [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map((e) => `${e.tagName}.${String(e.className).slice(0, 24)}:${Math.round(e.getBoundingClientRect().right)}`) } })
    expect(await pendingRoot().isVisible() && await page.locator("body").evaluate((el) => el.scrollWidth <= innerWidth), step("360px at 150% keeps pending controls in the floating panel without page overflow"), JSON.stringify(narrowPending))
    await settle()
    const smallPending = await pendingRoot().locator("button").evaluateAll((nodes) => nodes.map((el) => { const b = el.getBoundingClientRect(); return { act: el.dataset.act ?? el.className.slice(0, 20), w: Math.round(b.width), h: Math.round(b.height) } }).filter((x) => x.h < 26 || x.w < 26))
    expect(smallPending.length === 0 && await pendingRoot().locator('[data-f="oneoff"]').evaluate((el) => el.getBoundingClientRect().height >= 28), step("P26: narrow pending controls are icon buttons of 28px or more"), JSON.stringify(smallPending))
    await pendingShot("pending-narrow-dark-150")
    await press(pendingRoot().locator('[data-act="pending-close"]'))
    // At 150% the Daily header fills the top half. The floating panel covers the lower half (Q-A 40.3),
    // so bring the timeline box to the top of the screen, as a user would. Open the panel first:
    // a click on its button scrolls the view up to the button.
    await openPending()
    await page.locator(".day-scroll").evaluate((el) => el.scrollIntoView({ block: "start" }))
    await scrollDayTo(9.5)
    await dragPending("pend-walk", () => hourPoint(9.5), async () => { await holdCheck("time")(); await p25Shot("drag-narrow-dark-150") }, pendingRoot())
    await events("Walk").waitFor()
    expect((await events("Walk").locator("time").textContent()).startsWith("09:30"), step("P25: a long-press or grip drag works at 360px with 150% zoom"), await events("Walk").locator("time").textContent())
    expect(await page.locator(".view").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), step("the narrow Daily tab keeps its layout local"))
    await p25Shot("daily-narrow-dark-150")
    // P24: at 360 px, 150% and large text the nodes stay one line, the tools keep their targets, Fit day still fits.
    const nodeN = await nodeShape()
    expect(nodeN.h <= Math.round(Math.max(1.75, nodeN.hour / 3) * nodeN.rem) + 2 && nodeN.line, step("P24: a node stays one line at 360px with 150% zoom"), JSON.stringify(nodeN))
    const toolsN = await page.locator(".day-tools button").evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return b.height >= 26 && b.width >= 26 && b.left >= 0 && b.right <= innerWidth + 1 }))
    expect(toolsN.length >= 5 && toolsN.every(Boolean) && await page.locator("body").evaluate((el) => el.scrollWidth <= innerWidth), step("P26: the Daily tools are icon buttons of 28px or more and fit the narrow screen"), JSON.stringify(toolsN))
    await press(page.getByTestId("day-fit"))
    const gN = await dayGeo()
    expect(gN.noScroll && gN.first && gN.last && gN.hour >= 1, step("P24: Fit day shows the whole day at 360px with 150% zoom"), JSON.stringify(gN))
    await p24Shot("daily-fit-narrow-dark-150")
    await press(page.getByTestId("day-fit"))
    await page.clock.setFixedTime(new Date("2026-11-16T00:00:01-05:00"))
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    await openPending()
    expect(await oneOffRow("Call bank").count() === 1 && await oneOffRow("Think").count() === 1 && !await page.getByTestId("day-now").count(), step("P25: a one-off never expires at midnight"))
    if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]'))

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
      expect(await strip.locator("button:visible").evaluateAll((nodes) => nodes.length >= 2 && nodes.every((el) => { const b = el.getBoundingClientRect(); return b.height >= 26 && b.width >= 26 })), step("P26: strip buttons are icon buttons of 28px or more"))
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
      expect(tabs150.length === 5 && tabs150.every((t) => t.w >= 44 && t.h >= 44 && t.inside && t.labelShown === t.active) && await page.locator(".tabs").getByRole("button", { name: /Calendar/ }).count() === 1, step("P19: at 360px and 150% five tabs keep 44px targets and only the active tab shows its label"), JSON.stringify(tabs150))
      await p19Shot("narrow-150-rows-tabs")
      // A bottom message covers the row, so wait until it is gone.
      await page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      await row("Write report").scrollIntoViewIfNeeded()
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
      // The small cards and the timer strip push the rows down at 150%, so bring the row on the screen before the touch.
      await row("Write report").scrollIntoViewIfNeeded()
      const pressAgain = await center(row("Write report").locator(".nm"))
      await touch("touchStart", [{ x: pressAgain.x, y: pressAgain.y }])
      await page.waitForTimeout(700)
      await touch("touchEnd", [])
      expect((await text(page.getByTestId("menu-focus"))) === "Pause focus", step("P19: the row menu of the running task offers Pause focus"))
      await page.keyboard.press("Escape")
      await press(page.getByTestId("focus-stop"))
    }
    // P30 (Q-A 30.6): the Mac edits the task tree as a table, each cell saves when you leave it. The phone keeps the List only.
    if (phone) {
      await tab("tasks")
      expect(await page.getByTestId("tasks-view").count() === 0 && await page.getByTestId("task-table").count() === 0 && await page.locator(".trow").count() > 0, step("P30: the phone has no Table switch"))
    } else {
      const p30Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p30-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      const tt = page.getByTestId("task-table")
      const listNames = () => page.locator(".trow:not(.oneoff-head):not(.oneoff)").evaluateAll((els) => els.map((e) => e.dataset.name))
      const tableNames = () => page.locator(".tt-row:not(.oneoff)").evaluateAll((els) => els.map((e) => e.dataset.name))
      const cell = (name, col) => page.locator(`.tt-row[data-name="${name}"] [data-cell="${col}"]`)
      const activeCell = () => page.evaluate(() => { const a = document.activeElement; return a?.dataset?.cell ? `${a.closest(".tt-row").dataset.name}:${a.dataset.cell}` : "" })
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("tasks")
      const namesBefore = await listNames()
      expect(await page.getByTestId("tasks-view").isVisible() && await tt.count() === 0 && await page.getByTestId("tasks-view-text").count() === 0, step("P30: the Tasks tab shows a List/Table switch and opens on the List"))
      await press(page.getByTestId("tasks-view-table"))
      await tt.waitFor()
      const head = await page.locator(".tt-h").allTextContents()
      const depths = await page.locator(".tt-row:not(.oneoff)").evaluateAll((els) => els.map((e) => Number(e.dataset.depth)))
      expect((await tableNames()).join() === namesBefore.join() && head.slice(0, 8).join() === "Name,Value,Chain,Chain value,Break value,Max gap,Goal,Tags" && depths.some((d) => d > 0) && await page.getByTestId("text-area").count() === 0, step("P30: Table shows one row per task with the eight columns, child rows indented, and no Save button"), `${head.join()} ${depths.join()}`)
      await p30Shot("table-dark")
      const first = namesBefore[0]
      const second = namesBefore[1]
      const logBefore = (await logKinds()).length
      // Name, Tab to Value, Enter to the same column of the next row.
      await cell(first, "name").click()
      await cell(first, "name").fill(`${first}X`)
      expect(await page.locator(".tt-row").first().locator('[data-act="tt-add"]').count() === 1 && (await logKinds()).length === logBefore, step("P30: typing in a cell saves nothing yet"))
      await page.keyboard.press("Tab")
      expect(await activeCell() === `${first}X:value` && (await tableNames())[0] === `${first}X` && (await logKinds()).length === logBefore + 1 && (await logKinds()).at(-1) === "edit", step("P30: Tab saves the Name cell as one log row and moves to the Value cell"), `${await activeCell()} ${(await logKinds()).length}`)
      await cell(`${first}X`, "name").click()
      await page.keyboard.press("Tab")
      await page.keyboard.press("Tab")
      expect((await logKinds()).length === logBefore + 1, step("P30: leaving a cell that did not change writes nothing"))
      // A value on the second row: Enter moves down the same column.
      const secondValue = await cell(second, "value").inputValue()
      const newValue = secondValue === "+7" ? "+8" : "+7"
      await cell(second, "value").click()
      await cell(second, "value").fill(newValue)
      await page.keyboard.press("Enter")
      const afterEnter = await activeCell()
      expect(await cell(second, "value").inputValue() === newValue && afterEnter.endsWith(":value") && !afterEnter.startsWith(`${second}:`) && (await logKinds()).length === logBefore + 2, step("P30: Enter saves the Value cell and moves to the same column of the next row"), `${afterEnter} ${await cell(second, "value").inputValue()}`)
      // Shift+Tab goes back one cell.
      await cell(second, "chain").focus()
      await page.keyboard.press("Shift+Tab")
      expect((await activeCell()).startsWith(`${second}:`) && (await activeCell()).endsWith(":value"), step("P30: Shift+Tab goes to the cell before"), await activeCell())
      // Undo with Cmd+Z while a clean cell has the focus: one saved cell is one Undo step.
      await page.keyboard.press("Meta+z")
      expect(await cell(second, "value").inputValue() === secondValue && (await tableNames())[0] === `${first}X`, step("P30: Cmd+Z in a clean cell undoes the last saved cell only"), `${await cell(second, "value").inputValue()}`)
      await page.keyboard.press("Meta+z")
      expect((await tableNames())[0] === first && await cell(first, "name").inputValue() === first, step("P30: a second Cmd+Z undoes the Name cell"))
      await page.keyboard.press("Shift+Meta+z")
      expect(await cell(`${first}X`, "name").count() === 1, step("P30: Shift+Cmd+Z redoes the Name cell"))
      await cell(`${first}X`, "name").click()
      await cell(`${first}X`, "name").fill(first)
      await page.keyboard.press("Tab")
      expect((await tableNames())[0] === first, step("P30: the name goes back"))
      // A bad cell: red outline, a tip, no save, the text stays until Esc.
      const badLog = (await logKinds()).length
      await cell(second, "value").click()
      await cell(second, "value").fill("abc")
      await page.keyboard.press("Tab")
      const bad = await page.evaluate((n) => { const el = document.querySelector(`.tt-row[data-name="${n}"] [data-cell="value"]`); const tip = document.querySelector('[data-testid="tt-tip"]'); return { cls: el.classList.contains("bad"), value: el.value, outline: getComputedStyle(el).borderTopColor, tip: tip.hidden ? "" : tip.textContent, aria: el.getAttribute("aria-invalid"), focus: document.activeElement === el } }, second)
      expect(bad.cls && bad.value === "abc" && /Bad value/.test(bad.tip) && bad.aria === "true" && bad.focus && (await logKinds()).length === badLog, step("P30: a bad cell gets a red outline and a tip, stays as typed and does not save"), JSON.stringify(bad))
      await p30Shot("bad-cell-dark")
      await page.keyboard.press("Escape")
      expect(await cell(second, "value").inputValue() === secondValue && !await cell(second, "value").evaluate((el) => el.classList.contains("bad")) && await page.getByTestId("tt-tip").isHidden(), step("P30: Esc drops the edit of the cell and clears the error"))
      // Chain is a choice, Max gap needs Done.
      const chainRow = (await page.locator(".tt-row:not(.oneoff)").evaluateAll((els) => els.filter((e) => !e.querySelector('[data-cell="chain"]').disabled).map((e) => e.dataset.name)))[0]
      await cell(chainRow, "chain").selectOption("done")
      expect(await cell(chainRow, "chainGap").isEnabled() && await cell(chainRow, "chainGap").inputValue() === "1d", step("P30: a Done chain opens the Max gap cell with the default 1d"), await cell(chainRow, "chainGap").inputValue())
      await cell(chainRow, "chainGap").fill("12h")
      await page.keyboard.press("Tab")
      expect(await cell(chainRow, "chainGap").inputValue() === "12h", step("P30: the Max gap cell takes 12h"))
      await cell(chainRow, "chain").selectOption("off")
      expect(await cell(chainRow, "chainGap").isDisabled(), step("P30: the Max gap cell locks again when the chain is off"))
      // Indent and outdent keep the task, plus adds a row below.
      const idBefore = await page.locator('.tt-row:not(.oneoff):has([data-act="tt-indent"]:not([disabled]))').first().getAttribute("data-id")
      const idRow = page.locator(`.tt-row[data-id="${idBefore}"]`)
      const depth0 = Number(await idRow.getAttribute("data-depth"))
      const orderBefore = await tableNames()
      await idRow.hover()
      await press(idRow.locator('[data-act="tt-indent"]'))
      expect(Number(await page.locator(`.tt-row[data-id="${idBefore}"]`).getAttribute("data-depth")) === depth0 + 1 && await activeCell() !== "" && (await logKinds()).at(-1) === "move", step("P30: the indent button moves the row into the row above, same task, one log row"), `${depth0}`)
      await page.locator(`.tt-row[data-id="${idBefore}"]`).hover()
      await press(page.locator(`.tt-row[data-id="${idBefore}"] [data-act="tt-outdent"]`))
      expect(Number(await page.locator(`.tt-row[data-id="${idBefore}"]`).getAttribute("data-depth")) === depth0 && (await tableNames()).join() !== "" && (await tableNames()).length === orderBefore.length, step("P30: the outdent button moves it back out"))
      const rowsNow = (await tableNames()).length
      await page.locator(`.tt-row[data-id="${idBefore}"]`).hover()
      await press(page.locator(`.tt-row[data-id="${idBefore}"] [data-act="tt-add"]`))
      const rowsAfter = await page.locator(".tt-row:not(.oneoff)").evaluateAll((els) => els.map((e) => [e.dataset.id, e.dataset.name]))
      const at = rowsAfter.findIndex(([id]) => id === idBefore)
      // The new row sits in the same group, after the row and its items. So it is the next row of the same depth.
      const added = rowsAfter.findIndex(([, name], i) => i > at && /^New /.test(name))
      const addedDepth = await page.locator(".tt-row:not(.oneoff)").nth(added).getAttribute("data-depth")
      expect(rowsAfter.length === rowsNow + 1 && added > at && Number(addedDepth) === depth0 && /:name$/.test(await activeCell()), step("P30: the plus adds a row after the row in the same group, with the focus in its Name cell"), JSON.stringify([added, at, addedDepth]))
      await page.keyboard.press("Meta+z")
      expect((await tableNames()).length === rowsNow, step("P30: Cmd+Z undoes the new row"))
      // Right-click on a row opens the card menu.
      await page.locator(`.tt-row[data-id="${idBefore}"] .tt-ico`).click({ button: "right" })
      expect(await page.getByTestId("row-menu").isVisible() && await page.getByTestId("menu-edit").isVisible(), step("P30: a right-click on the row icon opens the card menu"))
      await p30Shot("row-menu-dark")
      await page.keyboard.press("Escape")
      await page.locator(`.tt-row[data-id="${idBefore}"] [data-cell="goal"]`).click({ button: "right" })
      expect(await page.getByTestId("row-menu").isVisible(), step("P30: a right-click on a cell opens the card menu too"))
      await page.keyboard.press("Escape")
      // The One-off group has its plus, and its rows have a name and a value only.
      const oneOffs = page.locator(".tt-row.oneoff")
      await press(page.getByTestId("tt-oneoff-add"))
      expect(await page.getByTestId("tt-oneoff-group").isVisible() && await oneOffs.count() >= 1 && await oneOffs.last().locator('[data-cell="chain"]').isDisabled() && /:name$/.test(await activeCell()), step("P30: the One-off group has a plus, a new one-off row has Name and Value cells only"))
      await page.keyboard.press("Meta+z")
      // Hidden tasks show muted.
      const hidName = (await tableNames())[0]
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("tasks")
      await p30Shot("table-light")
      await cell(second, "value").click()
      await cell(second, "value").fill("abc")
      await page.keyboard.press("Tab")
      await p30Shot("bad-cell-light")
      await page.keyboard.press("Escape")
      await cell(second, "name").click()
      await p30Shot("cell-edit-light")
      await press(page.getByTestId("tasks-view-list"))
      await p30Shot("list-after-edit-light")
      expect((await listNames()).join() === namesBefore.join() && hidName !== "", step("P30: the List shows the same tasks after the table edits"))
    }
    // ---- P26: small icon buttons, edit taps on Daily, edit one-off tasks (Q-A 25.1, Q-A 26.2 to 26.5) ----
    {
      const p26Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p26-${label}-${name}.png`) })
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 15).getTime(), at = new Date(2026, 10, 15, 10, 0).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        window.__xhabitCheck.seedStats({ tasks: [task("p26-read", "Read", 20), task("p26-walk", "Walk", 10)], taps: [{ id: "p26-tap", taskId: "p26-read", value: 20, time: at, deviceId: "mac", device: "Mac", mark: "none" }], rounds: [{ id: "p26-round", number: 1, start, goal: 10000 }], tags: {}, log: [{ id: "p26-log", kind: "tap", text: "+20 Read", tapId: "p26-tap", time: at, deviceId: "mac", device: "Mac" }] })
      })
      const textButtons = () => page.evaluate(() => {
        // .mini-head is the title of a small card on Main ("Daily · today"), as in the approved picture (Q-A 43.4).
        const skip = ".tab, .top-sync, .seg button, .chip, .pending-fold, .day-now, .day-option, .cal-day, .vb, .pending-square, .menu button, .settings-sections button, .settings-nav button, .mini-head"
        return [...document.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().width > 0 && !el.matches(skip) && /[A-Za-z]{3,}/.test(el.textContent)).map((el) => `${el.dataset.act || el.dataset.testid || el.className}:${el.textContent.trim().slice(0, 20)}`)
      })
      for (const name of ["main", "day", "tasks", "calendar", "stats"]) {
        await tab(name)
        const texts = await textButtons()
        expect(texts.length === 0, step(`P26: ${name} has no button with a text label`), texts.join(", "))
      }
      await tab("main")
      await openPending()
      const pendingTexts = await textButtons()
      expect(pendingTexts.length === 0, step("P26: Pending has no button with a text label"), pendingTexts.join(", "))
      if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
      await settings()
      const settingsTexts = await textButtons()
      expect(settingsTexts.length === 0, step("P26: the Settings window has no button with a text label"), settingsTexts.join(", "))
      const done = page.getByTestId("settings-done")
      const widthOf = async () => Math.round((await done.boundingBox()).width)
      const normalW = await widthOf()
      await press(page.locator('[data-act="row-size"][data-v="compact"]'))
      const compactW = await widthOf()
      await press(page.locator('[data-act="row-size"][data-v="large"]'))
      const largeW = await widthOf()
      await press(page.locator('[data-act="row-size"][data-v="normal"]'))
      expect(await done.getAttribute("aria-label") === "Done" && (phone ? normalW === 28 && compactW === 28 && largeW === 28 : normalW === 24 && compactW === 20 && largeW === 28), step(phone ? "P26: an icon button is 28 px on the phone at every size" : "P26: an icon button is 24 px at Normal, 20 px at Compact and 28 px at Large"), JSON.stringify({ normalW, compactW, largeW }))
      await p26Shot("settings-dark")
      await tab("main")
      await p26Shot("main-dark")
      // A confirm dialog has icon buttons with labels.
      await settings("goal")
      await press(page.locator('[data-act="newround"]'))
      const okBtn = page.getByTestId("ask-ok"), cancelBtn = page.getByTestId("ask-cancel")
      await okBtn.waitFor()
      expect(await okBtn.evaluate((el) => el.matches(".ib") && !/[A-Za-z]/.test(el.textContent)) && await cancelBtn.evaluate((el) => el.matches(".ib") && !/[A-Za-z]/.test(el.textContent)) && await cancelBtn.getAttribute("aria-label") === "Cancel" && /^Start round/.test(await okBtn.getAttribute("aria-label")), step("P26: a confirm dialog has a tick and a cross with labels"))
      await p26Shot("dialog-dark")
      await press(cancelBtn)
      // Daily: edit a tap.
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      const fit = page.getByTestId("day-fit")
      if (await fit.getAttribute("aria-pressed") !== "true") await press(fit)
      const node = () => events("Read").first()
      const readTime = async () => ((await node().locator("time").textContent()) ?? "").trim()
      const reveal = async () => { if (phone) { if (!await node().locator(".ev-tools").isVisible()) await press(node().locator(".nm")) } else await node().hover() }
      expect(await readTime() === "10:00", step("P26: the seeded tap shows at 10:00 on Daily"), await readTime())
      if (!phone) {
        await page.mouse.move(2, 2)
        expect(await node().locator(".ev-tools").isHidden(), step("P26: a Daily tap shows no tools until the pointer is over it"))
      }
      await reveal()
      const tools = (await node().locator(".ev-tools button").evaluateAll((els) => els.map((el) => ({ w: Math.round(el.getBoundingClientRect().width), label: el.getAttribute("aria-label") })))).filter((t) => t.w > 0)
      expect(tools.length === (phone ? 2 : 3) && tools.every((t) => t.w === (phone ? 28 : 24) && t.label) && (phone || /^Move/.test(tools[0].label)) && /^Edit/.test(tools.at(-2).label) && /^Delete/.test(tools.at(-1).label), step(phone ? "P26: a tap on a node shows a pencil and a trash icon (a hold moves it)" : "P26: hover shows a move grip, a pencil and a trash icon"), JSON.stringify(tools))
      await p26Shot(phone ? "daily-tools-dark" : "daily-hover-dark")
      const moveNode = async (minuteWanted, held) => {
        const grip = phone ? node().locator(".nm") : node().locator("[data-move-tap]")
        if (!phone) await node().hover()
        const from = await center(grip)
        const aim = () => page.locator(".day-ruler.main").evaluate((el, m) => { const b = el.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize); return { x: b.left + 12, y: b.top + m / 60 * parseFloat(el.dataset.hourRem) * rem } }, minuteWanted)
        if (phone) {
          await touch("touchStart", [from])
          await page.waitForTimeout(520)
          await touch("touchMove", [{ x: from.x + 2, y: from.y + 2 }])
          const to = await aim()
          for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }])
          if (held) await held()
          await touch("touchEnd", [])
        } else {
          await page.mouse.move(from.x, from.y)
          await page.mouse.down()
          await page.mouse.move(from.x - 20, from.y + 10, { steps: 4 })
          const to = await aim()
          await page.mouse.move(to.x, to.y, { steps: 8 })
          if (held) await held()
          await page.mouse.up()
        }
      }
      const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
      let ghost = ""
      await moveNode(11 * 60 + 15, async () => { ghost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""; await p26Shot("drag-move-dark") })
      await page.getByTestId("toast").filter({ hasText: "Moved" }).waitFor()
      const movedTo = await readTime()
      expect(ghost.includes("Read →") && ghost.endsWith(movedTo) && Math.abs(minutesOf(movedTo) - 675) <= 30, step("P26: a drag moves the tap to the quarter that the label showed"), `${ghost} / ${movedTo}`)
      expect(await net() === "+20" && await page.evaluate(() => window.__xhabitCheck.logKinds().includes("tap-move")), step("P26: a move adds a tap-move log row and changes no points"))
      await press(page.getByTestId("toast-undo"))
      expect(await readTime() === "10:00", step("P26: Undo puts the tap back at its old time"), await readTime())
      // A time after Now is refused with a red label.
      let refuseGhost = ""
      let refuseRed = false
      await moveNode(15 * 60, async () => { refuseGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""; refuseRed = await page.locator(".tap-drag-ghost.refuse").count() === 1 })
      await page.getByTestId("toast").filter({ hasText: "Not moved" }).waitFor()
      expect(refuseRed && refuseGhost.includes("After now") && (await text(toast)).includes("After now") && await readTime() === "10:00", step("P26: a move after Now shows a red label, says so and moves nothing"), refuseGhost)
      await p26Shot("drag-refused-dark")
      // Typed time.
      await waitToast()
      await reveal()
      await press(node().locator('[data-act="tap-edit"]'))
      const timeField = page.getByTestId("tap-time")
      await timeField.waitFor()
      expect(await timeField.inputValue() === "10:00", step("P26: the pencil opens a time field with the time in it"), await timeField.inputValue())
      await timeField.fill("xx")
      await timeField.press("Enter")
      expect((await text(toast)).includes("Type a time like") && await timeField.isVisible(), step("P26: a bad typed time keeps the field and says what to type"))
      await timeField.fill("08:07")
      await timeField.press("Enter")
      await page.getByTestId("toast").filter({ hasText: "Moved" }).waitFor()
      expect(await readTime() === "08:07", step("P26: a typed time moves the tap to that exact minute"), await readTime())
      await press(page.getByTestId("toast-undo"))
      expect(await readTime() === "10:00", step("P26: Undo of a typed time puts the tap back"))
      await waitToast()
      await reveal()
      await press(node().locator('[data-act="tap-edit"]'))
      await timeField.fill("09:00")
      await timeField.press("Escape")
      expect(await timeField.count() === 0 && await readTime() === "10:00", step("P26: Esc closes the time field and changes nothing"))
      // Trash.
      await waitToast()
      await reveal()
      await press(node().locator('[data-act="tap-del"]'))
      await page.getByTestId("toast").filter({ hasText: "Tap deleted" }).waitFor()
      expect(await events("Read").count() === 0 && await net() === "0", step("P26: the trash icon takes the tap off the timeline"), await net())
      await press(page.getByTestId("toast-undo"))
      await events("Read").first().waitFor()
      expect(await net() === "+20", step("P26: Undo of a delete brings the tap and its points back"))
      await press(fit)
      // One-off edit in Pending, and the One-off group in Tasks.
      await tab("main")
      await openPending()
      await pendingRoot().locator('[data-f="oneoff"]').fill("Edit me +3")
      await pendingRoot().locator('[data-f="oneoff"]').press("Enter")
      await oneOffRow("Edit me").waitFor()
      await waitToast()
      await press(oneOffRow("Edit me").locator('[data-act="pending-edit"]'))
      await page.getByTestId("pending-edit-name").fill("Edited one")
      await page.getByTestId("pending-edit-value").fill("8")
      await p26Shot("pending-edit-dark")
      await page.getByTestId("pending-edit-value").press("Enter")
      await oneOffRow("Edited one").waitFor()
      expect((await text(oneOffRow("Edited one"))).includes("+8") && await oneOffRow("Edit me").count() === 0, step("P26: the pencil on a one-off edits its name and value in place"))
      // On the phone the open sheet covers the message, so close it before Undo.
      if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
      await press(page.getByTestId("toast-undo"))
      await openPending()
      await oneOffRow("Edit me").waitFor()
      expect((await text(oneOffRow("Edit me"))).includes("+3"), step("P26: one Undo takes the one-off edit back"))
      await press(oneOffRow("Edit me").locator('[data-act="pending-edit"]'))
      await page.getByTestId("pending-edit-name").fill("Nope")
      await page.getByTestId("pending-edit-name").press("Escape")
      expect(await page.getByTestId("pending-edit-name").count() === 0 && await oneOffRow("Edit me").count() === 1, step("P26: Esc cancels a one-off edit"))
      if (phone) await press(pendingRoot().locator('[data-act="pending-close"]'))
      await tab("tasks")
      const oneTask = page.locator('.trow.oneoff[data-name="Edit me"]')
      expect(await oneTask.count() === 1 && (await text(page.getByTestId("oneoff-group"))).includes("One-off tasks (1)") && await page.locator('.trow:not(.oneoff)[data-name="Edit me"]').count() === 0, step("P26: the One-off group in Tasks lists the open one-off"))
      await p26Shot("tasks-oneoff-dark")
      await press(oneTask)
      expect((await text(page.getByTestId("sheet-title"))).includes("Edit me"), step("P26: a row of the One-off group opens the same Edit panel"))
      await p26Shot("oneoff-sheet-dark")
      await press(page.locator('[data-act="close"]').first())
      if (phone) {
        // 360 px at 150%: the tools stay inside the screen.
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("day")
        if (await fit.getAttribute("aria-pressed") !== "true") await press(fit)
        await press(node().locator(".nm"))
        const narrowTools = await node().locator(".ev-tools button").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => { const b = el.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.width >= 26 }))
        expect(narrowTools.length === 2 && narrowTools.every(Boolean) && await page.locator("body").evaluate((el) => el.scrollWidth <= innerWidth), step("P26: at 360px and 150% the tap tools stay inside the screen"), JSON.stringify(narrowTools))
        await p26Shot("daily-narrow-dark-150")
        await press(fit)
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      // Light theme pictures.
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await p26Shot("main-light")
      await tab("day")
      if (!phone) await node().hover()
      await p26Shot(phone ? "daily-light" : "daily-hover-light")
      await tab("tasks")
      await p26Shot("tasks-oneoff-light")
    }
    // ---- P22: chain and break values, aligned Text columns (Q-A 21.2, Q-A 21.3, Q-A 25.1, Q-A 26.7) ----
    {
      const p22Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p22-${label}-${name}.png`) })
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("main")
      // Run has a Days chain: taps on Nov 12, 13 and 14. The bonus is +5 on Nov 13 and Nov 14.
      await page.evaluate(() => {
        const start = new Date(2026, 10, 10).getTime()
        const at = (day) => new Date(2026, 10, day, 10, 0).getTime()
        const spec = { type: "days", value: 5, brk: -20, gap: 0 }
        const task = (id, name, value, extra = {}) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "run", color: "#0f8a3c", goal: null, tags: [], ...extra })
        const tap = (id, day) => ({ id, taskId: "p22-run", value: 10, time: at(day), deviceId: "mac", device: "Mac", mark: "none", chain: spec })
        window.__xhabitCheck.seedStats({
          tasks: [task("p22-run", "Run", 10, { chain: "days", chainValue: 5, breakValue: -20 }), task("p22-stretch", "Stretch", 5)],
          taps: [tap("p22-t1", 12), tap("p22-t2", 13), tap("p22-t3", 14)],
          rounds: [{ id: "p22-round", number: 1, start, goal: 10000 }],
          tags: {},
          log: [12, 13, 14].map((day, i) => ({ id: `p22-log${i + 1}`, kind: "tap", text: "+10 Run", tapId: `p22-t${i + 1}`, time: at(day), deviceId: "mac", device: "Mac" })),
        })
      })
      const chainOf = (name) => row(name).locator('[data-testid^="chain-text"]').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.textContent.trim()))
      await settle()
      expect(await total() === "40", step("P22: bonuses count in the round total (10 + 15 + 15)"), await total())
      const runChain = await chainOf("Run")
      expect(runChain.length === 1 && runChain[0].startsWith("🔗 3"), step(phone ? "P22: the phone row line shows the chain" : "P22: the Streak column shows the chain"), runChain.join(","))
      expect((await chainOf("Stretch")).length === 0, step("P22: a task without a chain shows no chain text"))
      await p22Shot("main-chain-dark")
      // The Edit panel.
      await tab("tasks")
      await press(trow("Run"))
      const sheet = page.getByTestId("sheet")
      await sheet.waitFor()
      expect(await sheet.getByTestId("chain-value").inputValue() === "+5" || await sheet.getByTestId("chain-value").inputValue() === "5", step("P22: the Edit panel shows the chain value"), await sheet.getByTestId("chain-value").inputValue())
      expect((await sheet.getByTestId("break-value").inputValue()).includes("20") && await sheet.getByTestId("chain-gap").count() === 0, step("P22: it shows the break value and no max gap for Days"), await sheet.getByTestId("break-value").inputValue())
      await p22Shot("edit-panel-dark")
      await press(sheet.locator('[data-act="close"]').first())
      await press(trow("Stretch"))
      await sheet.waitFor()
      await press(sheet.getByTestId("chain-done"))
      await sheet.getByTestId("chain-value").fill("3")
      await sheet.getByTestId("chain-value").press("Tab")
      await sheet.getByTestId("break-value").fill("-2")
      await sheet.getByTestId("break-value").press("Tab")
      await sheet.getByTestId("chain-gap").fill("12h")
      await sheet.getByTestId("chain-gap").press("Tab")
      await sheet.getByTestId("chain-gap").fill("soon")
      await sheet.getByTestId("chain-gap").press("Tab")
      expect((await text(toast)).includes("Type a gap") && await sheet.getByTestId("chain-gap").inputValue() === "12h", step("P22: a bad max gap is refused and the old gap stays"), await text(toast))
      await press(sheet.locator('[data-act="close"]').first())
      // A tap in a Done chain: the second tap says its bonus.
      await tab("main")
      await press(row("Stretch").locator(".vb"))
      await settle()
      expect(!(await text(toast)).includes("chain"), step("P22: the first tap of a chain has no bonus"), await text(toast))
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:05-05:00"))
      await press(row("Stretch").locator(".vb"))
      await settle()
      await page.waitForFunction(() => document.querySelector('[data-testid="toast"]')?.textContent.includes("chain"), null, { timeout: 3000 }).catch(() => {})
      expect((await text(toast)).includes("+5 Stretch, chain +3") && await total() === "53", step("P22: the second tap shows its chain bonus in the Undo bar and counts it"), `${await text(toast)} total ${await total()}`)
      const stretchChain = await chainOf("Stretch")
      expect(stretchChain.length === 1 && stretchChain[0].includes("left"), step("P22: a Done chain shows the time left"), stretchChain.join(","))
      await press(page.getByTestId("toast-undo"))
      await settle()
      await tab("main")
      expect(await total() === "45", step("P22: Undo takes the second tap and its bonus away"), await total())
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      const chips = await page.locator(".day-ruler.main .day-event .ev-chain").allTextContents()
      expect(chips.length === 0, step("P22: no chain chip on the first tap"), chips.join(","))
      await tab("main")
      await press(page.getByTestId("undo"))
      await settle()
      expect(await total() === "40", step("P22: Undo of the first tap leaves the seeded total"), await total())
      // After midnight the Days chain is broken once: -20 at 00:00 on Nov 16.
      await page.clock.setFixedTime(new Date("2026-11-16T00:00:01-05:00"))
      await tab("stats")
      await tab("main")
      expect(await total() === "20" && (await chainOf("Run")).length === 0, step("P22: the break counts once, -20 in the round total, and the chain text goes"), `${await total()} ${(await chainOf("Run")).join(",")}`)
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      const brk = page.getByTestId("day-break")
      await brk.first().scrollIntoViewIfNeeded()
      const brkInfo = await brk.evaluate((el) => ({ n: document.querySelectorAll('[data-testid="day-break"]').length, text: el.textContent.replace(/\s+/g, " ").trim(), h: Math.round(el.getBoundingClientRect().height), tools: el.querySelectorAll(".ev-tools, [data-move-tap], [data-act]").length, editable: el.classList.contains("editable") }))
      expect(brkInfo.n === 1 && brkInfo.text.includes("Run") && brkInfo.text.includes("chain broken") && brkInfo.text.includes("00:00") && /[−-]20/.test(brkInfo.text) && brkInfo.h <= 36 && brkInfo.tools === 0 && !brkInfo.editable, step("P22: Daily shows the break as one worked-out line with no tools"), JSON.stringify(brkInfo))
      await p22Shot("daily-break-dark")
      await tab("calendar")
      const calBreak = page.getByTestId("calendar-break")
      expect(await calBreak.count() === 1 && (await text(calBreak)).includes("chain broken") && /[−-]20/.test(await text(calBreak)), step("P22: the Calendar day list shows the break row"), await calBreak.count() ? await text(calBreak.first()) : "none")
      await tab("stats")
      const logRows = await page.evaluate(() => ({ derived: [...document.querySelectorAll('.log-row.derived[data-kind="chain-break"]')].map((el) => el.textContent.replace(/\s+/g, " ").trim()), notes: [...document.querySelectorAll('[data-testid="log-chain"]')].map((el) => el.textContent.trim()), filter: [...document.querySelectorAll("select option")].some((o) => o.textContent.trim() === "Chain break") }))
      expect(logRows.derived.length === 1 && logRows.derived[0].includes("Run") && logRows.notes.includes("chain +5") && logRows.filter, step("P22: the click log has a derived break row, a chain note and a Chain break filter"), JSON.stringify(logRows))
      await p22Shot("stats-log-dark")
      if (!phone) {
        // Table cells on the Mac: the Days chain shows in its cells. Saving a changed chain value keeps old totals (Q-A 30.6).
        await tab("tasks")
        await press(page.getByTestId("tasks-view-table"))
        await page.getByTestId("task-table").waitFor()
        const runCells = await page.locator('.tt-row[data-name="Run"] [data-cell]').evaluateAll((els) => els.map((e) => e.value))
        expect(/^Run\|\+10\|days\|\+5\|-20\|/.test(runCells.join("|")), step("P22: Table shows the Days chain in cells"), runCells.join("|"))
        const aligned = await page.evaluate(() => { const xs = (col) => [...document.querySelectorAll(`.tt-row:not(.oneoff) [data-cell="${col}"]`)].map((e) => Math.round(e.getBoundingClientRect().left)); return ["value", "chain", "chainValue", "breakValue"].every((c) => new Set(xs(c)).size === 1) })
        expect(aligned, step("P22: each column sits at the same x on every row"))
        await p22Shot("table-columns-dark")
        await page.locator('.tt-row[data-name="Run"] [data-cell="chainValue"]').click()
        await page.locator('.tt-row[data-name="Run"] [data-cell="chainValue"]').fill("+6")
        await page.keyboard.press("Tab")
        expect((await page.evaluate(() => window.__xhabitCheck.logKinds())).at(-1) === "edit" && await page.locator('.tt-row[data-name="Run"] [data-cell="chainValue"]').inputValue() === "+6", step("P22: a changed chain value is one saved cell"))
        await press(page.getByTestId("tasks-view-list"))
        await press(trow("Run"))
        await sheet.waitFor()
        expect((await sheet.getByTestId("chain-value").inputValue()).includes("6"), step("P22: the Edit panel shows the saved chain value"), await sheet.getByTestId("chain-value").inputValue())
        await press(sheet.locator('[data-act="close"]').first())
        await tab("main")
        expect(await total() === "20", step("P22: a changed chain value does not change old points"), await total())
      }
      if (phone) {
        // 360 px at 150%: the chain text and the Edit panel fields stay inside the screen.
        await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("main")
        const fits = await page.evaluate(() => ({ body: document.body.scrollWidth <= innerWidth, row: [...document.querySelectorAll('.row[data-name="Run"]')].every((el) => el.getBoundingClientRect().right <= innerWidth + 1) }))
        expect(fits.body && fits.row, step("P22: at 360px and 150% the row with its chain text fits"), JSON.stringify(fits))
        await p22Shot("main-narrow-dark-150")
        await tab("tasks")
        await press(trow("Run"))
        await sheet.waitFor()
        const inside = await sheet.getByTestId("chain-value").evaluate((el) => { const b = el.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth })
        expect(inside, step("P22: at 360px and 150% the Edit panel chain fields stay inside the screen"))
        await p22Shot("edit-panel-narrow-dark-150")
        await press(sheet.locator('[data-act="close"]').first())
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      // Light theme pictures.
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await p22Shot("main-light")
      await tab("day")
      await p22Shot("daily-light")
      await tab("tasks")
      await p22Shot("tasks-light")
      if (!phone) {
        await press(page.getByTestId("tasks-view-table"))
        await p22Shot("table-columns-light")
        await press(page.getByTestId("tasks-view-list"))
      }
    }
    // ---- P27: the Main value button keeps its number and takes the icon button height (Q-A 27.2, Q-A 26.3) ----
    {
      const p27Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p27-${label}-${name}.png`) })
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 15).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        window.__xhabitCheck.seedStats({ tasks: [task("p27-read", "Read", 20), task("p27-junk", "Junk food", -40), task("p27-big", "Big goal", 1000)], taps: [], rounds: [{ id: "p27-round", number: 1, start, goal: 10000 }], tags: {}, log: [] })
      })
      await settle()
      const sizeOf = async (name) => { const b = await row(name).locator(".vb").boundingBox(); const r = await row(name).boundingBox(); return { w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, row: Math.round(r.height * 10) / 10 } }
      const sizes = {}
      for (const size of ["normal", "compact", "large"]) {
        await settings()
        await press(page.locator(`[data-act="row-size"][data-v="${size}"]`))
        await tab("main")
        sizes[size] = await sizeOf("Read")
        await p27Shot(`main-${size}-light`)
      }
      await settings()
      await press(page.locator('[data-act="row-size"][data-v="normal"]'))
      await tab("main")
      const want = phone ? { normal: 28, compact: 28, large: 28 } : { normal: 24, compact: 20, large: 28 }
      expect(["normal", "compact", "large"].every((k) => Math.abs(sizes[k].h - want[k]) < 0.6), step(phone ? "P27: the value button is 28 px high at every row size on the phone" : "P27: the value button is 24 px at Normal, 20 px at Compact and 28 px at Large"), JSON.stringify(sizes))
      const wantRow = phone ? { normal: 50, compact: 50, large: 60 } : { normal: 46, compact: 38, large: 54 }
      expect(["normal", "compact", "large"].every((k) => Math.abs(sizes[k].row - wantRow[k]) < 0.6), step("P27: the row heights of the Display sizes do not change"), JSON.stringify({ got: Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, v.row])), want: wantRow }))
      const wide = { read: await sizeOf("Read"), junk: await sizeOf("Junk food"), big: await sizeOf("Big goal") }
      const cut = await page.evaluate(() => [...document.querySelectorAll(".row .vb")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent))
      expect(wide.big.w > wide.read.w && wide.read.w < 60 && cut.length === 0, step("P27: the width follows the text, stays tight and cuts no number"), JSON.stringify({ wide, cut }))
      // Colors: green for good, red for bad, readable in Light and Dark.
      const contrast = () => page.evaluate(() => {
        const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
        const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
        const probe = (name) => { const el = document.createElement("i"); el.style.color = `var(--${name})`; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c }
        const read = (name) => { const el = document.querySelector(`.row[data-name="${name}"] .vb`); const cs = getComputedStyle(el); return { bg: cs.backgroundColor, fg: cs.color, ratio: Math.round(ratio(cs.backgroundColor, cs.color) * 100) / 100 } }
        return { good: read("Read"), bad: read("Junk food"), pos: probe("pos"), neg: probe("neg") }
      })
      const light = await contrast()
      const near = (x, y) => x.match(/\d+/g).slice(0, 3).every((v, i) => Math.abs(Number(v) - Number(y.match(/\d+/g)[i])) <= 12)
      expect(near(light.good.bg, light.pos) && light.bad.bg === light.neg && light.good.ratio >= 4.5 && light.bad.ratio >= 4.5, step("P27: Light keeps green for good and red for bad with a contrast of 4.5 or more"), JSON.stringify(light))
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("main")
      const dark = await contrast()
      expect(dark.good.bg === dark.pos && dark.bad.bg === dark.neg && dark.good.ratio >= 4.5 && dark.bad.ratio >= 4.5, step("P27: Dark keeps green for good and red for bad with a contrast of 4.5 or more"), JSON.stringify(dark))
      await p27Shot("main-normal-dark")
      // One tap still logs one tap.
      const taps = () => page.evaluate(() => window.__xhabitCheck.logKinds().filter((k) => k === "tap").length)
      const before = { total: await total(), taps: await taps() }
      await press(row("Read").locator(".vb"))
      await settle()
      expect(await total() === String(Number(before.total) + 20) && await taps() === before.taps + 1 && (await text(toast)).includes("+20 Read"), step("P27: one press on the small value button logs one tap"), JSON.stringify({ before, total: await total(), taps: await taps() }))
      await press(row("Junk food").locator(".vb"))
      await settle()
      expect((await total()).replace("\u2212", "-") === String(Number(before.total) - 20) && await taps() === before.taps + 2, step("P27: a bad value button lowers the total by its value"), await total())
      await press(page.getByTestId("toast-undo"))
      await press(page.getByTestId("undo"))
      await settle()
      if (!phone) {
        // The row menu and the long press still work on the Mac with a right click.
        await row("Read").click({ button: "right" })
        expect(await page.getByTestId("menu-focus").count() === 1, step("P27: the row menu still opens"))
        await page.keyboard.press("Escape")
      } else {
        const b = await center(row("Read").locator(".nm b"))
        await touch("touchStart", [{ x: b.x, y: b.y }])
        await page.waitForTimeout(650)
        await touch("touchEnd", [])
        expect(await page.getByTestId("menu-focus").count() === 1, step("P27: a long press still opens the row menu"))
        await page.keyboard.press("Escape").catch(() => {})
      }
      if (phone) {
        // 360 px at 150%: the number is not cut and the name keeps room.
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("main")
        const narrow = await page.evaluate(() => [...document.querySelectorAll(".main-list .row")].map((el) => { const v = el.querySelector(".vb").getBoundingClientRect(); const n = el.querySelector(".nm b"); return { name: n.textContent, shown: n.getBoundingClientRect().width, cut: n.scrollWidth > n.clientWidth + 1, pillCut: el.querySelector(".vb").scrollWidth > el.querySelector(".vb").clientWidth + 1, h: Math.round(v.height * 10) / 10, inside: v.right <= innerWidth + 1 && v.left >= 0 } }))
        expect(narrow.length === 3 && narrow.every((r) => r.inside && !r.pillCut && r.h === 42 && r.shown >= 40), step("P27: at 360px and 150% the number is not cut and the name keeps room"), JSON.stringify(narrow))
        await p27Shot("main-narrow-dark-150")
        await settings()
        await press(page.locator('[data-act="theme"][data-v="light"]'))
        await tab("main")
        await p27Shot("main-narrow-light-150")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      } else {
        await settings()
        await press(page.locator('[data-act="row-size"][data-v="compact"]'))
        await tab("main")
        await p27Shot("main-compact-dark")
        await settings()
        await press(page.locator('[data-act="row-size"][data-v="normal"]'))
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await p27Shot("main-light")
    }
    // ---- P28: Daily blocks with an end, a staircase, set the end, no jump to Now on a drag (Q-A 27.1, Q-A 29.1 to 29.3) ----
    {
      const p28Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p28-${label}-${name}.png`) })
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      // The staircase of the user: 12:30 to 13:00, 12:40 to 13:30, and a third block at 12:50. A fourth one at 13:10 reuses the first column.
      await page.evaluate(() => {
        const start = new Date(2026, 10, 15).getTime()
        const at = (h, m) => new Date(2026, 10, 15, h, m, 0).getTime()
        const task = (id, name, value, parentId = null) => ({ id, name, value, parentId, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        const tap = (id, taskId, value, time, end) => ({ id, taskId, value, time, ...(end ? { end } : {}), deviceId: "mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [task("p28-read", "Read", 20), task("p28-walk", "Walk", 10), task("p28-kendo", "Kendo", 30)],
          taps: [tap("p28-a", "p28-read", 20, at(12, 30), at(13, 0)), tap("p28-b", "p28-walk", 10, at(12, 40), at(13, 30)), tap("p28-c", "p28-kendo", 30, at(12, 50), at(13, 15)), tap("p28-f", "p28-walk", 10, at(13, 10)), tap("p28-d", "p28-read", 20, at(9, 0))],
          rounds: [{ id: "p28-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      const node = (id) => page.locator(`[data-testid="day-event"][data-tap-id="${id}"]`)
      const info = (id) => node(id).evaluate((el) => {
        const r = el.getBoundingClientRect()
        const ruler = document.querySelector(".day-ruler.main")
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
        const mins = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes() }
        const endD = new Date(Number(el.dataset.end)), startD = new Date(Number(el.dataset.time))
        return { timeMin: mins(Number(el.dataset.time)), endMin: mins(Number(el.dataset.end)), endsAtMidnight: endD.getTime() === new Date(startD.getFullYear(), startD.getMonth(), startD.getDate() + 1).getTime(), left: Math.round(r.left * 10) / 10, width: Math.round(r.width * 10) / 10, right: r.right, top: r.top, h: Math.round(r.height / rem * 100) / 100, col: Number(el.style.getPropertyValue("--col")), cols: Number(el.style.getPropertyValue("--cols")), time: Number(el.dataset.time), end: Number(el.dataset.end), to: el.querySelector(".ev-to")?.textContent ?? "", rulerRight: ruler.getBoundingClientRect().right, hour: parseFloat(ruler.dataset.hourRem) }
      })
      const minuteOf = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes() }
      await scrollDayTo(12.2)
      const A = await info("p28-a"), B = await info("p28-b"), C = await info("p28-c"), F = await info("p28-f"), D = await info("p28-d")
      expect(Math.abs(A.h - 3) < 0.05 && Math.abs(B.h - 5) < 0.05 && Math.abs(C.h - 2.5) < 0.05 && A.hour === 6, step("P28: a block is as tall as its length: 30, 50 and 25 minutes at 6 rem per hour"), JSON.stringify([A.h, B.h, C.h]))
      expect(Math.abs(D.h - 2) < 0.05 && D.to.includes("09:20") && D.cols === 1, step("P28: a tap without a stored end is a block of 20 minutes, alone in its row"), JSON.stringify(D))
      expect([A.col, B.col, C.col].join() === "0,1,2" && A.cols === 3 && B.cols === 3 && C.cols === 3 && A.left < B.left - 20 && B.left < C.left - 20 && Math.abs(A.width - B.width) < 1.5 && Math.abs(B.width - C.width) < 1.5 && C.right <= C.rulerRight + 1, step("P28: overlapping blocks sit side by side, one column to the right each, like a staircase"), JSON.stringify([A, B, C].map((x) => [x.col, x.cols, x.left, x.width])))
      expect(F.col === 0 && F.cols === 3, step("P28: a block that starts when the first column is free again reuses that column"), JSON.stringify([F.col, F.cols]))
      expect(A.width > 0 && D.width > A.width * 2.5, step("P28: a block that overlaps nothing takes the full width"), JSON.stringify([A.width, D.width]))
      const nodeLine = await node("p28-d").evaluate((el) => { const mid = (r) => r.top + r.height / 2; const shown = [".ev-ico", ".nm", ".ev-meta", ".ev-val"].map((q) => el.querySelector(q).getBoundingClientRect()).filter((r) => r.height > 0); const first = mid(shown[0]); return { line: [".nm", ".ev-meta", ".ev-val"].every((q) => Math.abs(mid(el.querySelector(q).getBoundingClientRect()) - first) < 3), title: el.title } })
      expect(nodeLine.line && nodeLine.title.includes("09:00") && nodeLine.title.includes("09:20"), step("P28: the text stays on one line at the top of a block, and the tooltip names start and end"), JSON.stringify(nodeLine))
      // The tools stay inside a narrow block.
      const showTools = async (id) => { if (phone) { if (!await node(id).locator(".ev-tools").isVisible()) await node(id).dispatchEvent("click") } else await node(id).hover() }
      await showTools("p28-c")
      const toolsIn = await node("p28-c").evaluate((el) => { const r = el.getBoundingClientRect(), t = el.querySelector(".ev-tools").getBoundingClientRect(); return t.width > 0 && t.left >= r.left - 1 && t.right <= r.right + 1 })
      expect(toolsIn, step("P28: the tools of a narrow block stay inside it"))
      await p28Shot("staircase-light")
      // The resize handle is for the mouse only.
      const handleShown = await node("p28-a").locator("[data-resize-tap]").evaluate((el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0)
      expect(handleShown === !phone, step(phone ? "P28: the phone has no bottom edge handle" : "P28: a block of today has a bottom edge handle"))
      const toastQuiet = () => page.waitForFunction(() => { const el = document.querySelector('[data-testid="toast"]'); return !el || (!el.classList.contains("on") && getComputedStyle(el).opacity === "0") })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      if (!phone) {
        expect(await node("p28-a").locator("[data-resize-tap]").evaluate((el) => getComputedStyle(el).cursor) === "row-resize", step("P28: the bottom edge shows a row-resize cursor"))
        // Drag the bottom edge of the first block from 13:00 to 13:30.
        const edgeDrag = async (id, hour, held) => {
          await scrollDayTo(12.2)
          await node(id).hover()
          const handle = await center(node(id).locator("[data-resize-tap]"))
          await page.mouse.move(handle.x, handle.y)
          await page.mouse.down()
          await page.mouse.move(handle.x, handle.y + 14, { steps: 3 })
          const to = await hourPoint(hour)
          await page.mouse.move(to.x, to.y, { steps: 8 })
          if (held) await held()
          await page.mouse.up()
        }
        let ghost = ""
        await edgeDrag("p28-a", 13.5, async () => { ghost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""; await p28Shot("end-drag-light") })
          const A2 = await info("p28-a")
        expect(/Read 12:30 → 13:30$/.test(ghost) && A2.endMin === 13 * 60 + 30 && A2.to.includes("13:30") && A2.time === A.time, step("P28: a drag of the bottom edge sets the end to the quarter under the pointer"), `${ghost} / ${A2.to} / ${A2.endMin} / ${A2.time === A.time}`)
        expect((await logKinds()).includes("tap-end") && (await text(toast)).includes("ends at 13:30"), step("P28: an end change adds a tap-end log row and a message"))
        await press(page.getByTestId("toast-undo"))
        const A3 = await info("p28-a")
        expect(A3.endMin === 13 * 60 && Math.abs(A3.h - 3) < 0.05, step("P28: one Undo takes the end back"), JSON.stringify(A3))
        // An end before the start is refused. A red label says why. Nothing changes.
        let refuse = { text: "", red: false }
        await edgeDrag("p28-a", 12, async () => { refuse = { text: (await page.locator(".tap-drag-ghost").textContent()) ?? "", red: await page.locator(".tap-drag-ghost.refuse").count() === 1 } })
        const A4 = await info("p28-a")
        expect(refuse.red && refuse.text.includes("after the start") && (await text(toast)).includes("Not changed") && A4.endMin === 13 * 60, step("P28: an end before the start shows a red label, says so and changes nothing"), JSON.stringify(refuse))
        // Escape cancels.
        await edgeDrag("p28-a", 13.5, async () => { await page.keyboard.press("Escape") })
        const A5 = await info("p28-a")
        expect(A5.endMin === 13 * 60 && await page.locator(".tap-drag-ghost").count() === 0, step("P28: Escape cancels a drag of the bottom edge"))
      }
      // The pencil has a to field beside the start on the Mac and on the phone.
      const openPencil = async (id) => { try { await showTools(id); await press(node(id).locator('[data-act="tap-edit"]')) } catch (error) { const html = await node(id).evaluate((el) => el.outerHTML.slice(0, 700) + " :: " + el.className).catch((e) => "no node " + e.message.slice(0, 50)); throw new Error(String(error.message).split("\n").slice(0, 14).join(" | ") + " || " + html) } }
      await scrollDayTo(12.2)
      await openPencil("p28-a")
      const toField = page.getByTestId("tap-end"), fromField = page.getByTestId("tap-time")
      await toField.waitFor()
      expect(await toField.inputValue() === "13:00" && await fromField.inputValue() === "12:30", step("P28: the pencil shows the start and the end in two fields"), `${await fromField.inputValue()} ${await toField.inputValue()}`)
      await p28Shot("pencil-to-light")
      await toField.fill("xx")
      await toField.press("Enter")
      expect((await text(toast)).includes("Type an end like") && await toField.isVisible(), step("P28: a bad typed end keeps the field and says what to type"))
      await toField.fill("12:10")
      await toField.press("Enter")
      expect((await text(toast)).includes("Not changed") && (await text(toast)).includes("after the start") && (await info("p28-a")).endMin === 13 * 60, step("P28: a typed end before the start is refused and nothing changes"))
      await toField.fill("13:22")
      await toField.press("Enter")
      const A6 = await info("p28-a")
      expect(A6.endMin === 13 * 60 + 22 && A6.time === A.time && A6.to.includes("13:22"), step("P28: a typed end is exact to the minute"), JSON.stringify([A6.endMin, A6.to]))
      await press(page.getByTestId("toast-undo"))
      expect((await info("p28-a")).endMin === 13 * 60, step("P28: Undo takes the typed end back"))
      // A move with the pencil keeps the length of the tap.
      await openPencil("p28-a")
      await fromField.fill("12:45")
      await fromField.press("Enter")
      const A7 = await info("p28-a")
      expect(A7.timeMin === 12 * 60 + 45 && A7.endMin === 13 * 60 + 15, step("P28: moving the start moves the end with it, so the length stays"), JSON.stringify([A7.timeMin, A7.endMin]))
      await press(page.getByTestId("toast-undo"))
      const A8 = await info("p28-a")
      expect(A8.timeMin === 12 * 60 + 30 && A8.endMin === 13 * 60, step("P28: one Undo puts the start and the end back"))
      // 24:00 is allowed as an end.
      await scrollDayTo(9)
      await openPencil("p28-d")
      await toField.fill("24:00")
      await toField.press("Enter")
      const D2 = await info("p28-d")
      expect(D2.endsAtMidnight, step("P28: 24:00 is a valid end and is the end of the day"), String(D2.end))
      await press(page.getByTestId("toast-undo"))
      expect((await info("p28-d")).endMin === 9 * 60 + 20, step("P28: Undo takes the 24:00 end back"))
      // The click log keeps an End row and the Stats filter lists Change end.
      await tab("stats")
      await page.locator('[data-f="log-action"]').selectOption("tap-end")
      await settle()
      const endRows = await page.locator(".log-row").allTextContents()
      expect(endRows.length >= 1 && endRows.every((r) => r.includes("End +20 Read")) && (await page.locator('[data-f="log-action"] option[value="tap-end"]').textContent()).includes("Change end"), step("P28: the Stats click log has Change end rows like End +20 Read 13:00 → 13:22"), endRows.join(" | ").slice(0, 200))
      await page.locator('[data-f="log-action"]').selectOption("all")
      await tab("day")
      // Dark look.
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("day")
      await scrollDayTo(12.2)
      await p28Shot("staircase-dark")
      // A Pending drag opens Daily where it was, not at Now (Q-A 29.1). The fixture tasks p28-read and p28-walk are in Pending.
      await scrollDayTo(6)
      await page.waitForTimeout(200)
      const savedTop = await page.locator(".day-scroll").evaluate((el) => el.scrollTop)
      await tab("main")
      await openPending()
      let during = -1
      await dragPending("p28-read", async () => { await page.locator(".day-scroll").waitFor(); const b = await page.locator(".day-scroll").boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }, async () => {
        during = await page.locator(".day-scroll").evaluate((el) => el.scrollTop)
        await p28Shot("drag-keeps-scroll-dark")
        await page.keyboard.press("Escape")
      })
      expect(savedTop > 100 && Math.abs(during - savedTop) <= 3, step("P28: a Pending drag opens Daily where it was scrolled and does not jump to Now"), `${savedTop} / ${during}`)
      await tab("main")
      if (phone) {
        // 360 px at 150%: blocks and the pencil fit the screen.
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("day")
        await scrollDayTo(12.2)
        const fit = await page.evaluate(() => {
          const view = document.querySelector(".view")
          const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
          const ev = [...document.querySelectorAll('[data-testid="day-event"]')].filter((el) => ["p28-a", "p28-b", "p28-c", "p28-f"].includes(el.dataset.tapId))
          return { overflow: view.scrollWidth > view.clientWidth + 1, inside: ev.every((el) => el.getBoundingClientRect().right <= innerWidth + 1), n: ev.length, rem }
        })
        expect(!fit.overflow && fit.inside && fit.n === 4, step("P28: at 360px with 150% the blocks fit the screen"), JSON.stringify(fit))
        await p28Shot("staircase-narrow-dark-150")
        await page.locator(".day-scroll").evaluate((el) => el.scrollIntoView({ block: "start" }))
        await scrollDayTo(12.2)
        await openPencil("p28-c")
        const formFit = await page.locator(".ev-edit").evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && el.querySelectorAll("input").length === 2 })
        expect(formFit && await page.getByTestId("tap-end").isVisible(), step("P28: at 360px with 150% the time fields fit and both show"))
        await p28Shot("pencil-narrow-dark-150")
        await page.keyboard.press("Escape")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P29: one card menu, Pending order, one-off plus in Tasks, hold and drag on the phone (Q-A 30.2, Q-A 30.4, Q-A 30.5) ----
    {
      const p29Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p29-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 15).getTime()
        const at = (h, m) => new Date(2026, 10, 15, h, m, 0).getTime()
        const task = (id, name, value, parentId = null) => ({ id, name, value, parentId, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        window.__xhabitCheck.seedStats({
          tasks: [task("p29-grp", "Daily", null), task("p29-read", "Read", 20, "p29-grp"), task("p29-walk", "Walk", 10, "p29-grp"), task("p29-top", "Top", 5)],
          taps: [{ id: "p29-t", taskId: "p29-read", value: 20, time: at(10, 0), end: at(10, 30), deviceId: "mac", device: "Mac", mark: "none" }],
          rounds: [{ id: "p29-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      const menu = page.getByTestId("row-menu")
      const labels = async () => (await menu.locator('[role="menuitem"]').allTextContents()).map((t) => t.trim())
      // Right-click on the Mac. A hold of 520 ms and a lift on the phone (Q-A 30.2).
      const openMenuOn = async (locator) => {
        await waitToast()
        // The floating panel of the phone is short, so the row may sit below its visible part. Scroll it in first.
        await bringIn(locator)
        if (phone) {
          const p = await center(locator)
          await touch("touchStart", [p])
          await page.waitForTimeout(520)
          await touch("touchEnd", [])
        } else await locator.click({ button: "right" })
        await menu.waitFor({ timeout: 3000 }).catch(() => {})
        return menu.isVisible()
      }
      const closeSheet = async () => { await press(page.locator('.sheet [data-act="close"]')); await settle() }
      const closePendingOnPhone = async () => { if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]')) }
      const undoFromHeader = async () => { await closePendingOnPhone(); await press(page.getByTestId("undo")); await settle() }
      const oneIds = () => pendingRoot().locator('[data-group="oneoff"] .pending-row').evaluateAll((els) => els.map((el) => el.dataset.taskId))
      const sectionTop = (g) => pendingRoot().locator(`[data-group="${g}"]`).evaluate((el) => el.getBoundingClientRect().top)
      // P42 (Q-A 43.2): Erase forever is the last item of every task menu.
      const ITEMS6 = ["Edit", "Add subtask", "Start focus", "Hide from Main", "Archive", "Delete (keeps points)", "Erase forever\u2026"]

      // -- Main --
      expect(await openMenuOn(row("Read").locator(".nm b")) && JSON.stringify(await labels()) === JSON.stringify(ITEMS6) && await menu.getAttribute("data-kind") === "task", step("P29: a card menu on Main lists Edit, Add subtask, Start focus, Hide, Archive and Delete in this order"), JSON.stringify(await labels()))
      expect(await menu.locator('[role="menuitem"] svg').count() === 7 && await menu.locator("button").evaluateAll((els) => els.every((el) => !el.matches(".btn") && el.querySelector("span").textContent.trim().length > 2)), step("P29: menu items are text with a small icon at the left"))
      await p29Shot("main-menu-light")
      await press(menu.locator('[data-act="m-edit"]'))
      expect(await page.getByTestId("sheet-title").textContent() === "Edit: Read", step("P29: Edit in the Main menu opens the Edit panel of that task"))
      await closeSheet()
      expect(await openMenuOn(row("Top").locator(".nm b")), step("P29: the menu opens again"))
      await press(menu.locator('[data-act="m-sub"]'))
      const subTitle = await page.getByTestId("sheet-title").textContent()
      await closeSheet()
      expect(subTitle === "Edit: New item" && await row("New item").count() === 1, step("P29: Add subtask makes a new item inside the task and opens its Edit panel"), subTitle)
      await undoFromHeader()
      expect(await row("New item").count() === 0, step("P29: one Undo takes the new subtask away"))
      if (!phone) {
        const btn = row("Read").locator('[data-act="row-menu"]')
        await btn.focus()
        await btn.press("Shift+F10")
        const byKey = await menu.isVisible()
        await page.keyboard.press("Escape")
        await btn.dispatchEvent("keydown", { key: "ContextMenu", bubbles: true })
        const byMenuKey = await menu.isVisible()
        await page.keyboard.press("Escape")
        expect(byKey && byMenuKey && !await menu.count(), step("P29: Shift+F10 and the menu key open the menu of the focused card, and Esc closes it"))
      } else {
        // A quick move is a scroll, and a hold with a move is no menu (Q-A 30.2).
        const p = await center(row("Read").locator(".nm b"))
        await touch("touchStart", [p])
        await touch("touchMove", [{ x: p.x, y: p.y + 30 }])
        await page.waitForTimeout(520)
        await touch("touchEnd", [])
        const quick = await menu.count()
        await touch("touchStart", [p])
        await page.waitForTimeout(520)
        await touch("touchMove", [{ x: p.x, y: p.y + 30 }])
        await touch("touchEnd", [])
        expect(quick === 0 && await menu.count() === 0, step("P29: a quick move scrolls and a hold with a move opens no menu"))
      }
      // -- Pending --
      await openPending()
      expect(await openMenuOn(pendingRow("p29-read").locator(".nm b")) && JSON.stringify(await labels()) === JSON.stringify(ITEMS6), step("P29: a card menu on a Pending row has the same items as Main"), JSON.stringify(await labels()))
      await p29Shot("pending-menu-light")
      await press(menu.locator('[data-act="m-edit"]'))
      expect(await page.getByTestId("sheet-title").textContent() === "Edit: Read" && await page.getByTestId("sheet").locator('[data-f="name"]').isVisible(), step("P29: Edit from Pending opens the same Edit panel as Tasks"))
      await closeSheet()
      await openPending()
      expect(await openMenuOn(pendingRow("p29-walk").locator(".nm b")), step("P29: the Pending menu opens for Walk"))
      await press(menu.locator('[data-act="m-state"][data-v="deleted"]'))
      await settle()
      await openPending()
      expect(await pendingRow("p29-walk").count() === 0 && await pendingRow("p29-read").count() === 1, step("P29: Delete in the Pending menu takes the task out of Pending"))
      await undoFromHeader()
      await openPending()
      expect(await pendingRow("p29-walk").count() === 1, step("P29: Undo brings the deleted task back to Pending"))
      // -- one-off cards --
      for (const text of ["Call bank +10", "Pay rent +15", "Return parcel", "Walk dog", "Mail letter"]) {
        await pendingRoot().locator('[data-f="oneoff"]').fill(text)
        await pendingRoot().locator('[data-f="oneoff"]').press("Enter")
        await oneOffRow(text.replace(/ [+-]\d+$/, "")).waitFor()
      }
      const tapsBefore = (await logKinds()).filter((k) => k === "tap").length
      expect(await openMenuOn(oneOffRow("Return parcel").locator(".nm b")) && JSON.stringify(await labels()) === JSON.stringify(["Edit", "Done", "Delete", "Erase forever\u2026"]) && await menu.getAttribute("data-kind") === "oneoff", step("P29: a one-off card menu has Edit, Done, Delete and Erase forever"), JSON.stringify(await labels()))
      await p29Shot("pending-oneoff-menu-light")
      await press(menu.locator('[data-act="m-done"]'))
      await settle()
      await openPending()
      expect(await oneOffRow("Return parcel").count() === 0 && (await logKinds()).filter((k) => k === "tap").length === tapsBefore + 1, step("P29: Done in the one-off menu logs one tap and the card leaves Pending"))
      expect(await openMenuOn(oneOffRow("Pay rent").locator(".nm b")), step("P29: the one-off menu opens for Pay rent"))
      await press(menu.locator('[data-act="m-state"][data-v="deleted"]'))
      await settle()
      await openPending()
      expect(await oneOffRow("Pay rent").count() === 0 && (await logKinds()).filter((k) => k === "tap").length === tapsBefore + 1, step("P29: Delete in the one-off menu removes the card and logs no tap"))
      // -- order --
      await openPending()
      expect(await sectionTop("oneoff") < await sectionTop("repeated"), step("P29: One-off sits above Repeated in Pending by default"))
      await pendingShot("pending-oneoff-top-light")
      // On the phone the floating panel is short. A user makes it taller to see two groups at once (Q-A 40.3):
      // move it to the top and pull its corner down to the tab bar. Without this, a scroll inside the panel moves the row under the finger.
      if (phone) {
        const float = page.locator(".pending-float:not([hidden])")
        const pull = async (locator, dy) => {
          const from = await center(locator)
          await touch("touchStart", [from])
          for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x, y: from.y + dy * i / 6 }])
          await touch("touchEnd", [])
          await settle()
        }
        await pull(float.locator(".pending-heading h3"), -2000)
        const room = await page.evaluate(() => document.querySelector(".tabs").getBoundingClientRect().top - document.querySelector(".pending-float").getBoundingClientRect().bottom - 8)
        await pull(float.locator(".float-corner"), Math.round(room))
      }
      const reorderDrag = async (id, targetId, place, held) => {
        await waitToast()
        const handle = pendingRoot().locator(`.pending-row[data-task-id="${id}"]`).locator(phone ? ".nm" : ".pending-drag")
        await bringIn(handle)
        const from = await center(handle)
        await bringIn(pendingRoot().locator(`.pending-row[data-task-id="${targetId}"]`))
        const tb = await pendingRoot().locator(`.pending-row[data-task-id="${targetId}"]`).boundingBox()
        const to = { x: tb.x + tb.width / 2, y: tb.y + tb.height * (place === "before" ? 0.2 : 0.8) }
        if (phone) {
          await touch("touchStart", [from])
          await page.waitForTimeout(520)
          for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 }])
          if (held) await held()
          await touch("touchEnd", [])
        } else {
          await page.mouse.move(from.x, from.y)
          await page.mouse.down()
          await page.mouse.move(to.x, to.y, { steps: 8 })
          if (held) await held()
          await page.mouse.up()
        }
        await settle()
      }
      const before = await oneIds()
      const logBefore = (await logKinds()).length
      let lineText = ""
      await reorderDrag(before.at(-1), before[0], "before", async () => {
        lineText = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
        expect(await pendingRoot().locator(".pending-row.drop-before").count() === 1 && lineText.includes("above"), step("P29: a drag inside Pending shows a drop line above the row and a label"), lineText)
        await p29Shot("pending-drag-line-light")
      })
      await openPending()
      const after = await oneIds()
      expect(JSON.stringify(after) === JSON.stringify([before.at(-1), ...before.slice(0, -1)]) && (await logKinds()).length === logBefore && await page.locator(".tap-drag-ghost").count() === 0, step("P29: the drop moves the row, adds no log row and logs no tap"), `${before} -> ${after}`)
      expect((await text(toast)).includes("moved above"), step("P29: a reorder says what moved"), await text(toast))
      // A row never leaves its section: a Repeated row over a one-off row shows no line and changes nothing.
      const oneBefore = await oneIds()
      await reorderDrag("p29-top", oneBefore[0], "before", async () => {
        expect(await pendingRoot().locator(".drop-before, .drop-after").count() === 0, step("P29: a Repeated row over a One-off row shows no drop line"))
      })
      await openPending()
      expect(JSON.stringify(await oneIds()) === JSON.stringify(oneBefore) && await pendingRow("p29-top").count() === 1, step("P29: that drop changes nothing"))
      // Swap the groups by dragging a group header.
      const swapDrag = async (from, to, held) => {
        await waitToast()
        const head = await center(pendingRoot().locator(`.pending-fold[data-v="${from}"]`))
        const tb = await pendingRoot().locator(`[data-group="${to}"]`).boundingBox()
        const target = { x: tb.x + tb.width / 2, y: tb.y + Math.min(tb.height / 2, 40) }
        if (phone) {
          await touch("touchStart", [head])
          await page.waitForTimeout(520)
          for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x: head.x + (target.x - head.x) * i / 8, y: head.y + (target.y - head.y) * i / 8 }])
          if (held) await held()
          await touch("touchEnd", [])
        } else {
          await page.mouse.move(head.x, head.y)
          await page.mouse.down()
          await page.mouse.move(target.x, target.y, { steps: 8 })
          if (held) await held()
          await page.mouse.up()
        }
        await settle()
      }
      await swapDrag("oneoff", "repeated", async () => {
        expect(await pendingRoot().locator(".pending-group.drop-after").count() === 1 && (await page.locator(".tap-drag-ghost").textContent()).includes("Repeated"), step("P29: dragging a group header over the other group shows a line"))
      })
      await openPending()
      expect(await sectionTop("repeated") < await sectionTop("oneoff") && (await logKinds()).length === logBefore, step("P29: the drop swaps the two groups and adds no log row"))
      await pendingShot("pending-swapped-light")
      await page.reload()
      await page.getByTestId("tab-main").waitFor()
      await openPending()
      expect(await sectionTop("repeated") < await sectionTop("oneoff") && JSON.stringify(await oneIds()) === JSON.stringify(after), step("P29: the group order and the row order stay after a reload"))
      await swapDrag("repeated", "oneoff")
      await openPending()
      expect(await sectionTop("oneoff") < await sectionTop("repeated"), step("P29: the groups swap back"))
      if (phone) {
        // Give the phone panel its first-open place again for the later rows.
        await page.evaluate(() => localStorage.removeItem("x-habit.panels"))
        await page.reload()
        await page.getByTestId("tab-main").waitFor()
      }
      await closePendingOnPhone()
      // -- Tasks tab --
      await tab("tasks")
      const head = page.getByTestId("oneoff-group")
      expect(await head.isVisible() && await head.locator('[data-act="addoneoff"]').getAttribute("aria-label") === "Add a one-off task" && (await head.locator(".ib").evaluate((el) => Math.round(el.getBoundingClientRect().width))) === (phone ? 28 : 24), step("P29: the One-off tasks header has a small plus button"))
      const countBefore = await page.locator(".trow.oneoff").count()
      await press(head.locator('[data-act="addoneoff"]'))
      await sheet.waitFor()
      expect(await page.getByTestId("sheet-title").textContent() === "Edit: New one-off" && await page.locator('[data-f="value"]').inputValue() === "0" && await page.locator('[data-act="sign"][data-v="0"]').count() === 0, step("P29: the plus adds a one-off with 0 points and opens its Edit panel"))
      await typeField(name, "Pay later")
      await closeSheet()
      expect(await page.locator(".trow.oneoff").count() === countBefore + 1 && (await text(head)).includes(`One-off tasks (${countBefore + 1})`), step("P29: the new one-off shows in the One-off group of Tasks"))
      await p29Shot("tasks-oneoff-plus-light")
      expect(await openMenuOn(page.locator('.trow.oneoff[data-name="Pay later"] .nm b')) && JSON.stringify(await labels()) === JSON.stringify(["Edit", "Done", "Delete", "Erase forever\u2026"]), step("P29: a one-off row in Tasks has the one-off menu"))
      await page.keyboard.press("Escape").catch(() => {})
      if (await menu.count()) await press(page.locator(".topbar .sp"))
      expect(await openMenuOn(page.locator('.trow[data-name="Read"] .nm b')) && JSON.stringify(await labels()) === JSON.stringify(ITEMS6), step("P29: a task row in Tasks has the same menu as Main"), JSON.stringify(await labels()))
      await p29Shot("tasks-menu-light")
      await press(menu.locator('[data-act="m-edit"]'))
      expect(await page.getByTestId("sheet-title").textContent() === "Edit: Read", step("P29: Edit in the Tasks menu opens the Edit panel"))
      await closeSheet()
      await tab("main")
      await openPending()
      expect(await oneOffRow("Pay later").count() === 1, step("P29: a one-off added in Tasks shows in Pending at once"))
      await closePendingOnPhone()
      // -- Daily --
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      await scrollDayTo(10)
      const block = page.locator('[data-testid="day-event"][data-tap-id="p29-t"]')
      expect(await openMenuOn(block.locator(".nm")) && JSON.stringify(await labels()) === JSON.stringify(["Edit time", "Edit task", "Delete tap"]) && await menu.getAttribute("data-kind") === "tap", step("P29: a Daily block menu has Edit time, Edit task and Delete tap"), JSON.stringify(await labels()))
      await p29Shot("daily-menu-light")
      await press(menu.locator('[data-act="m-tap-time"]'))
      expect(await page.getByTestId("tap-time").isVisible() && await page.getByTestId("tap-time").inputValue() === "10:00" && await page.getByTestId("tap-end").inputValue() === "10:30", step("P29: Edit time opens the from and to fields of the block"))
      await page.keyboard.press("Escape")
      await settle()
      await scrollDayTo(10)
      expect(await openMenuOn(block.locator(".nm")), step("P29: the block menu opens again"))
      await press(menu.locator('[data-act="m-tap-task"]'))
      expect(await page.getByTestId("sheet-title").textContent() === "Edit: Read", step("P29: Edit task opens the Edit panel of the tap task"))
      await closeSheet()
      await scrollDayTo(10)
      expect(await openMenuOn(block.locator(".nm")), step("P29: the block menu opens a third time"))
      await press(menu.locator('[data-act="m-tap-del"]'))
      await settle()
      expect(await block.count() === 0, step("P29: Delete tap takes the block off Daily"))
      await press(page.getByTestId("toast-undo"))
      await settle()
      await scrollDayTo(10)
      expect(await block.count() === 1, step("P29: Undo brings the block back"))
      // -- dark and narrow --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("day")
      await scrollDayTo(10)
      await openMenuOn(block.locator(".nm"))
      await p29Shot("daily-menu-dark")
      if (phone) await press(page.locator(".view .day-scroll, .topbar").first()); else await page.keyboard.press("Escape")
      await tab("main")
      await openMenuOn(row("Read").locator(".nm b"))
      await p29Shot("main-menu-dark")
      if (phone) await press(page.locator(".hd .tot")); else await page.keyboard.press("Escape")
      await openPending()
      await pendingShot("pending-order-dark")
      await closePendingOnPhone()
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("main")
        await openMenuOn(row("Read").locator(".nm b"))
        const rect = await menu.evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight, over: document.body.scrollWidth > innerWidth } })
        expect(rect.l >= 0 && rect.t >= 0 && rect.r <= rect.w && rect.b <= rect.h && !rect.over, step("P29: at 360px with 150% the menu stays inside the screen"), JSON.stringify(rect))
        await p29Shot("menu-narrow-dark-150")
        await press(page.locator(".hd .tot"))
        await openPending()
        await openMenuOn(pendingRow("p29-read").locator(".nm b"))
        // The card menu draws over the floating panel now, so it is not inside a dialog (Q-A 40.3).
        const inSheet = await menu.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && !el.closest("dialog") && Boolean(top?.closest('[data-testid="row-menu"]')) })
        expect(inSheet, step("P29: at 360px with 150% the menu of a Pending row sits over the floating panel and inside the screen"))
        await p29Shot("pending-menu-narrow-dark-150")
        await page.keyboard.press("Escape")
        await closePendingOnPhone()
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P31: Daily scrolls into yesterday, drops and edits work there, the default tap length (Q-A 30.3, Q-A 30.7, Q-A 32.4) ----
    {
      const p31Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p31-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 13).getTime()
        const at = (back, h, m) => new Date(2026, 10, 15 - back, h, m, 0).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        const tap = (id, taskId, time, end) => ({ id, taskId, value: 20, time, ...(end ? { end } : {}), deviceId: "mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [task("p31-read", "Read", 20), task("p31-walk", "Walk", 10)],
          taps: [tap("p31-y", "p31-read", at(1, 22, 20), at(1, 22, 40)), tap("p31-t", "p31-read", at(0, 0, 30), at(0, 1, 0)), tap("p31-old", "p31-read", at(2, 9, 0))],
          rounds: [{ id: "p31-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      const YDAY = "2026-11-14", TODAY = "2026-11-15"
      const sec = (d) => page.locator(`.day-sec[data-day="${d}"]`)
      const blockIn = (d, id) => sec(d).locator(`[data-testid="day-event"][data-tap-id="${id}"]`)
      const scroller = page.locator(".day-scroll")
      const info = (d, id) => blockIn(d, id).evaluate((el) => { const m = (ms) => { const x = new Date(Number(ms)); return x.getHours() * 60 + x.getMinutes() }; return { start: m(el.dataset.time), end: m(el.dataset.end), len: (Number(el.dataset.end) - Number(el.dataset.time)) / 60000 } })
      // Scroll so that an hour of the yesterday ruler (or the today ruler) sits at a fraction of the box.
      const scrollTo = (which, hour, frac = 0.3) => scroller.evaluate((el, a) => { const r = el.querySelector(a.which === "y" ? ".day-ruler:not(.main)" : ".day-ruler.main"); const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); el.scrollTop = r.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop + a.hour * parseFloat(r.dataset.hourRem) * rem - el.clientHeight * a.frac }, { which, hour, frac })
      // Aim 7 minutes into the quarter. A point on the exact edge can snap to the quarter before.
      const yPoint = (hour) => page.locator(".day-ruler:not(.main)").evaluate((el, h) => { const b = el.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize); return { x: b.left + 12, y: b.top + (h + 7 / 60) * parseFloat(el.dataset.hourRem) * rem } }, hour)
      const headRect = () => page.evaluate(() => { const box = document.querySelector(".day-scroll").getBoundingClientRect(); return [...document.querySelectorAll(".day-sec-head")].map((h) => { const r = h.getBoundingClientRect(); return { text: h.textContent.trim(), top: Math.round(r.top - box.top), inside: r.left >= box.left - 1 && r.right <= box.right + 1 } }) })

      // -- the scroll and the header --
      await tab("day")
      await settle()
      await page.locator('[data-act="day-today"]').first().click().catch(() => {})
      const heads = await page.getByTestId("day-head").allTextContents()
      expect(heads.length === 2 && heads[0] === "Yesterday, Sat 14 Nov" && heads[1] === "Today, Sun 15 Nov" && await page.locator(".day-ruler").count() === 2, step("P31: Daily shows a header for yesterday above a header for today in one scroll"), heads.join(" | "))
      await scroller.evaluate((el) => { el.scrollTop = 0 })
      await settle()
      let hr = await headRect()
      expect(hr[0].top <= 2 && hr[0].inside && await scroller.evaluate((el) => el.scrollTop === 0), step("P31: scrolling up past 00:00 reaches yesterday with its header at the top"), JSON.stringify(hr))
      await scrollTo("y", 22, 0.4)
      await settle()
      expect(await blockIn(YDAY, "p31-y").isVisible() && (await blockIn(YDAY, "p31-y").locator("time").textContent()).trim() === "22:20", step("P31: the tap of yesterday shows at 22:20 in the yesterday section"))
      await p31Shot("daily-yesterday-light")
      await scroller.evaluate((el) => { el.scrollTop = el.querySelector(".day-sec:last-child").offsetTop + 40 })
      await settle()
      hr = await headRect()
      expect(hr.find((h) => h.text.startsWith("Today")).top <= 2, step("P31: the header of the day in view sticks to the top while you scroll"), JSON.stringify(hr))

      // -- a drop on yesterday --
      await openPending()
      await scrollTo("y", 9.25)
      await settle()
      await dragPending("p31-walk", () => yPoint(9.25), async () => {
        const ghost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
        expect(/→ 09:15$/.test(ghost) && await page.locator(".tap-drag-ghost.refuse").count() === 0 && await page.locator(".tap-drop").count() === 1, step("P31: a drag over yesterday shows a drop highlight and the time 09:15"), ghost)
      })
      const dropped = sec(YDAY).locator('[data-testid="day-event"]').filter({ hasText: /^Walk/ })
      await dropped.first().waitFor()
      const dTimes = await dropped.first().evaluate((el) => { const x = new Date(Number(el.dataset.time)); return { m: x.getHours() * 60 + x.getMinutes(), len: (Number(el.dataset.end) - Number(el.dataset.time)) / 60000 } })
      expect(dTimes.m === 9 * 60 + 15 && dTimes.len === 20 && await sec(TODAY).locator('[data-testid="day-event"]').filter({ hasText: /^Walk/ }).count() === 0, step("P31: a drop on yesterday logs a normal tap on that day at 09:15 with a saved 20 minute end"), JSON.stringify(dTimes))
      await p31Shot("drop-yesterday-light")
      // A drop after Now on today is still refused.
      await openPending()
      await scrollTo("t", 15.5)
      await settle()
      const before = await page.locator('[data-testid="day-event"]').count()
      await dragPending("p31-walk", () => page.locator(".day-ruler.main").evaluate((el) => { const b = el.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize); return { x: b.left + 12, y: b.top + (15.5 + 7 / 60) * parseFloat(el.dataset.hourRem) * rem } }), async () => {
        expect(await page.locator(".tap-drag-ghost.refuse").count() === 1 && /After now/.test((await page.locator(".tap-drag-ghost").textContent()) ?? ""), step("P31: a drag after Now shows a red label that says After now"))
      })
      await page.getByTestId("toast").filter({ hasText: "Not logged" }).waitFor()
      expect((await text(toast)).includes("Not logged: After now") && await page.locator('[data-testid="day-event"]').count() === before, step("P31: a drop after Now records nothing and says why"), await text(toast))

      // -- edit a tap of yesterday: end by pencil, delete, Undo --
      await waitToast()
      // A refused drag puts the phone sheet back. Close it so that the timeline is reachable.
      if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]'))
      await scrollTo("y", 22.3, 0.4)
      await settle()
      const reveal = async (locator) => { if (phone) { if (!await locator.locator(".ev-tools").isVisible()) await press(locator.locator(".nm")) } else await locator.hover() }
      await reveal(blockIn(YDAY, "p31-y"))
      await press(blockIn(YDAY, "p31-y").locator('[data-act="tap-edit"]'))
      const toField = page.getByTestId("tap-end")
      await toField.waitFor()
      await toField.fill("22:50")
      await toField.press("Enter")
      await settle()
      const ended = await info(YDAY, "p31-y")
      expect(ended.start === 22 * 60 + 20 && ended.end === 22 * 60 + 50 && (await logKinds()).includes("tap-end"), step("P31: the pencil sets the end of a tap of yesterday to 22:50 and adds a log row"), JSON.stringify(ended))
      await press(page.getByTestId("toast-undo"))
      expect((await info(YDAY, "p31-y")).end === 22 * 60 + 40, step("P31: one Undo takes the end of yesterday back"))
      await waitToast()
      await reveal(blockIn(YDAY, "p31-y"))
      await press(blockIn(YDAY, "p31-y").locator('[data-act="tap-del"]'))
      expect(await blockIn(YDAY, "p31-y").count() === 0, step("P31: the trash deletes a tap of yesterday"))
      await press(page.getByTestId("toast-undo"))
      expect(await blockIn(YDAY, "p31-y").count() === 1, step("P31: Undo brings the deleted tap of yesterday back"))

      // -- a move from today into yesterday, across midnight --
      await waitToast()
      await scroller.evaluate((el) => { const r = el.querySelector(".day-ruler.main"); const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); el.scrollTop = r.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - el.clientHeight * 0.6 + 0.5 * parseFloat(r.dataset.hourRem) * rem })
      await settle()
      const mover = blockIn(TODAY, "p31-t")
      const from = await (async () => { if (!phone) await mover.hover(); return center(phone ? mover.locator(".nm") : mover.locator("[data-move-tap]")) })()
      const to = await yPoint(23.25)
      let moveGhost = ""
      if (phone) {
        await touch("touchStart", [from])
        await page.waitForTimeout(520)
        await touch("touchMove", [{ x: from.x + 2, y: from.y + 2 }])
        for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }])
        moveGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
        await touch("touchEnd", [])
      } else {
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(from.x - 20, from.y - 10, { steps: 4 })
        await page.mouse.move(to.x, to.y, { steps: 8 })
        moveGhost = (await page.locator(".tap-drag-ghost").textContent()) ?? ""
        await page.mouse.up()
      }
      await page.getByTestId("toast").filter({ hasText: "Moved" }).waitFor()
      const crossed = await info(YDAY, "p31-t")
      expect(/→ 23:15$/.test(moveGhost) && crossed.start === 23 * 60 + 15 && crossed.end === 23 * 60 + 45 && await blockIn(TODAY, "p31-t").count() === 0, step("P31: a drag moves a block from today to yesterday at 23:15 and keeps its 30 minute length"), `${moveGhost} ${JSON.stringify(crossed)}`)
      expect((await logKinds()).includes("tap-move"), step("P31: the move adds a tap-move log row"))
      await p31Shot("moved-yesterday-light")
      await press(page.getByTestId("toast-undo"))
      const back = await info(TODAY, "p31-t")
      expect(back.start === 30 && back.end === 60, step("P31: one Undo puts the block back in today at 00:30"), JSON.stringify(back))

      // -- other dates stay read-only --
      await press(page.locator('[data-act="day-move"][data-v="-1"]'))
      await settle()
      expect(await page.getByTestId("day-head").count() === 0 && await page.locator('.day-sec[data-day="2026-11-14"] [data-move-tap]').count() >= 1, step("P31: the arrow to yesterday shows that day alone and its taps still take edits"))
      await press(page.locator('[data-act="day-move"][data-v="-1"]'))
      await settle()
      expect(await page.getByTestId("day-head").count() === 0 && await blockIn("2026-11-13", "p31-old").count() === 1 && await page.locator("[data-move-tap]").count() === 0 && await page.locator('[data-act="tap-del"]').count() === 0, step("P31: two days back is read-only, with no move grip and no trash"))
      await press(page.locator('[data-act="day-today"]'))
      await settle()

      // -- Fit day fits today, yesterday is one scroll up --
      const fit = page.getByTestId("day-fit")
      if (await fit.getAttribute("aria-pressed") !== "true") await press(fit)
      await settle()
      const fitGeo = await page.evaluate(() => { const box = document.querySelector(".day-scroll"), b = box.getBoundingClientRect(); const today = box.querySelector(".day-ruler.main").parentElement.getBoundingClientRect(); const head = box.querySelector(".day-sec-head.today").getBoundingClientRect(); return { fits: today.height <= box.clientHeight + 1, headTop: Math.round(head.top - b.top), scrolls: box.scrollHeight > box.clientHeight + 1 } })
      expect(fitGeo.fits && fitGeo.headTop <= 8 && fitGeo.scrolls, step("P31: Fit day fits today in the box, and yesterday is one scroll up"), JSON.stringify(fitGeo))
      await press(fit)
      await settle()

      // -- the default tap length --
      await settings("daily")
      const len = page.getByTestId("tap-len")
      expect((await text(len)) === "20 min" && await page.locator('[data-setting="tapMin"]').count() === 1, step("P31: Settings has a Daily section with Default tap length at 20 min"), await text(len))
      await p31Shot("settings-daily-light")
      for (let i = 0; i < 5; i++) await press(page.locator('[data-act="tap-len-step"][data-v="1"]'))
      expect((await text(len)) === "45 min" && (await logKinds()).includes("setting"), step("P31: the stepper raises the length in steps of 5 and logs a Settings row"), await text(len))
      await page.locator('[data-f="settings-search"]').fill("tap length")
      expect(await page.locator('[data-setting="tapMin"]').count() === 1, step("P31: the Settings search finds Default tap length"))
      await page.locator('[data-f="settings-search"]').fill("")
      await tab("main")
      await press(row("Read").locator(".vb"))
      await tab("day")
      await settle()
      const lens = await page.locator('[data-testid="day-event"]').evaluateAll((els) => els.map((el) => ({ id: el.dataset.tapId, len: (Number(el.dataset.end) - Number(el.dataset.time)) / 60000 })))
      const fresh = lens.filter((l) => !["p31-y", "p31-t", "p31-old"].includes(l.id) && l.len === 45)
      expect(fresh.length === 1 && lens.find((l) => l.id === "p31-t").len === 30 && lens.find((l) => l.id === "p31-y").len === 20 && lens.filter((l) => l.len === 20).length >= 2, step("P31: a new tap gets the new length and old taps keep theirs"), JSON.stringify(lens))
      await settings("daily")
      for (let i = 0; i < 5; i++) await press(page.locator('[data-act="tap-len-step"][data-v="-1"]'))
      expect((await text(len)) === "20 min", step("P31: the stepper lowers the length back to 20 min"))
      await tab("day")

      // -- dark --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("day")
      await scrollTo("y", 21.5, 0.35)
      await settle()
      await p31Shot("daily-yesterday-dark")
      await settings("daily")
      await p31Shot("settings-daily-dark")
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("day")
        await scrollTo("y", 22, 0.4)
        await settle()
        const narrow = await page.evaluate(() => { const box = document.querySelector(".day-scroll").getBoundingClientRect(); const heads = [...document.querySelectorAll(".day-sec-head")].map((h) => { const r = h.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1 && r.height > 20 }); return { over: document.body.scrollWidth > innerWidth, heads } })
        expect(!narrow.over && narrow.heads.every(Boolean) && await page.getByTestId("day-head").count() === 2, step("P31: at 360px with 150% the day headers fit and the page does not overflow"), JSON.stringify(narrow))
        await p31Shot("daily-narrow-dark-150")
        await settings("daily")
        await p31Shot("settings-daily-narrow-dark-150")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P32: the 7-day weather forecast on Calendar (Q-A 36.7 to 36.10). Both Open-Meteo hosts are mocked. ----
    {
      const p32Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p32-${label}-${name}.png`) })
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 15).getTime()
        const at = (d, h) => new Date(2026, 10, d, h, 0, 0).getTime()
        const tap = (id, time, value) => ({ id, taskId: "p32-read", value, time, deviceId: "mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [{ id: "p32-read", name: "Read", value: 20, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] }],
          taps: [tap("p32-a", at(15, 9), 20), tap("p32-b", at(15, 10), 20), tap("p32-c", at(14, 9), 20)],
          rounds: [{ id: "p32-round", number: 1, start: start - 86_400_000 * 3, goal: 10000 }], tags: {},
          log: [],
        })
      })
      await settle()
      // Every request to the outside goes to the mock. Nothing reaches the real internet.
      // WHY the page answers itself: the service worker lets Playwright WebKit miss cross-origin requests, so a route can not mock them there.
      const mockSource = () => {
        const real = window.fetch.bind(window)
        window.__wx = window.__wx ?? { geo: 0, forecast: 0, names: [], units: [], other: [], offline: false }
        window.fetch = async (input, init) => {
          const u = new URL(typeof input === "string" ? input : input.url, location.href)
          const wx = window.__wx
          const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
          if (u.hostname === "geocoding-api.open-meteo.com") {
            wx.geo++
            const name = u.searchParams.get("name")
            wx.names.push(name)
            const found = { "Ho Chi Minh City": { name: "Ho Chi Minh City", latitude: 10.82, longitude: 106.63, timezone: "Asia/Ho_Chi_Minh" }, Hue: { name: "Hue", latitude: 16.46, longitude: 107.59, timezone: "Asia/Ho_Chi_Minh" }, Evil: { name: "<i>Evil</i> Town", latitude: 1, longitude: 2, timezone: "UTC" } }[name]
            return json(found ? { results: [found] } : { generationtime_ms: 0.2 })
          }
          if (u.hostname === "api.open-meteo.com") {
            wx.forecast++
            wx.units.push(u.searchParams.get("temperature_unit"))
            if (wx.offline) throw new TypeError("Failed to fetch")
            const f = u.searchParams.get("temperature_unit") === "fahrenheit"
            const t = (c) => Math.round((f ? c * 9 / 5 + 32 : c) * 10) / 10
            const days = [15, 16, 17, 18, 19, 20, 21].map((d) => `2026-11-${d}`)
            const hours = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`))
            return json({
              daily: { time: days, weather_code: [0, 2, 3, 61, 71, 95, 45], temperature_2m_max: [18.4, 19, 20, 17.6, 2, 21, 22].map(t), temperature_2m_min: [9.2, 10, 11, 12, -3, 14, 15].map(t), precipitation_probability_max: [0, 10, 29, 60, 80, 30, null] },
              // P33: 17:00 is light rain with 40%, 18:00 and 19:00 are showers with 70% and 29%. `bump` moves each temperature, so a new answer is visible.
              hourly: { time: hours, weather_code: hours.map((_, i) => [61, 80, 80][i % 24 - 17] ?? 1), temperature_2m: hours.map((_, i) => t(i % 24) + (wx.bump ?? 0)), precipitation_probability: hours.map((_, i) => [40, 70, 29][i % 24 - 17] ?? 5) },
            })
          }
          if (/open-meteo/.test(u.hostname)) wx.other.push(u.href)
          return real(input, init)
        }
      }
      await page.addInitScript(mockSource)
      await page.evaluate(mockSource)
      const wxs = () => page.evaluate(() => window.__wx)
      const wxOffline = (on) => page.evaluate((v) => { window.__wx.offline = v }, on)
      const cells = () => page.locator('[data-testid="cal-weather"]')
      const chip = page.getByTestId("weather-chip")
      const calendar = async (view = "month") => {
        await tab("calendar")
        await press(page.locator('[data-act="calendar-today"]'))
        await press(page.locator(`[data-act="calendar-view"][data-v="${view}"]`))
      }
      const tip = (date) => page.locator(`.cal-day[data-date="${date}"] .cal-weather`).getAttribute("title")
      const place = page.getByTestId("weather-place")
      const note = page.getByTestId("weather-place-note")
      const setPlace = async (name) => { await settings("calendar"); await place.fill(name); await place.press("Enter") }
      const tried = () => page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.weather") ?? "{}").tried ?? 0)

      // Weather is off at first: Calendar shows no weather and the app makes no request.
      await calendar()
      expect(await cells().count() === 0 && await chip.count() === 0 && (await wxs()).forecast === 0 && (await wxs()).geo === 0 && await page.locator(".has-wx").count() === 0, step("P32: with the weather off, Calendar shows no weather and no request is made"))
      // Settings, Calendar section.
      await settings("calendar")
      const sectionNames = await page.locator('[data-act="settings-section"]').allTextContents()
      expect(sectionNames.some((x) => x.includes("Calendar")) && await page.locator('[data-setting="weather"], [data-setting="place"], [data-setting="units"]').count() === 3 && await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "false" && await page.getByTestId("weather-unit-c").getAttribute("aria-pressed") === "true", step("P32: Settings has a Calendar section with Weather off, a Place and the units"), sectionNames.join())
      await p32Shot("settings-off-light")
      // The Settings search finds the three rows.
      const search = page.locator('[data-f="settings-search"]')
      for (const [q, key] of [["celsius", "units"], ["city", "place"], ["forecast", "weather"]]) {
        await search.fill(q)
        expect(await page.locator(`[data-setting="${key}"]`).count() === 1, step(`P32: the Settings search "${q}" finds the ${key} row`))
      }
      await search.fill("")
      await settings("calendar")
      // A place that is not found.
      await place.fill("Atlantis")
      await place.press("Enter")
      await page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent === "Place not found")
      expect(await place.inputValue() === "Atlantis" && await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "false" && (await wxs()).geo === 1 && (await wxs()).forecast === 0, step("P32: a place that is not found says so, keeps the text and starts no forecast request"), `${(await wxs()).geo} ${(await wxs()).forecast}`)
      await p32Shot("settings-not-found-light")
      // A place name with HTML is only text.
      await place.fill("Evil")
      await place.press("Enter")
      await page.waitForFunction(() => document.querySelector('[data-testid="weather-switch"]')?.getAttribute("aria-pressed") === "true")
      expect((await note.textContent()) === "<i>Evil</i> Town" && await page.locator(".place-note i").count() === 0, step("P32: the place name from the geocoding answer is escaped"), await note.textContent())
      await calendar()
      await cells().first().waitFor()
      expect((await chip.textContent()).includes("<i>Evil</i> Town") && await page.locator(".wx-chip i").count() === 0, step("P32: the chip escapes the place name too"), await chip.textContent())
      // A found place: it turns the weather on, one request.
      await setPlace("Ho Chi Minh City")
      await page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent === "Ho Chi Minh City")
      expect(await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "true" && await place.inputValue() === "Ho Chi Minh City", step("P32: a found place shows its name under the field and turns the weather on"))
      await p32Shot("settings-found-light")
      await calendar()
      await cells().first().waitFor()
      const forecasts = (await wxs()).forecast
      // Month: the 7 days from today, with the rain chance from 30%.
      const dates = await page.locator(".cal-day:has(.cal-weather)").evaluateAll((els) => els.map((el) => el.dataset.date))
      expect(dates.join() === "2026-11-15,2026-11-16,2026-11-17,2026-11-18,2026-11-19,2026-11-20,2026-11-21", step("P32: Month shows weather on today and the next 6 days, none before and none after"), dates.join())
      expect(await page.locator(".cal-rain").count() === 3 && (await page.locator(".cal-rain").allTextContents()).join() === "60%,80%,30%", step("P32: the rain chance shows only when it is 30% or more"), (await page.locator(".cal-rain").allTextContents()).join())
      expect(await tip("2026-11-18") === "Light rain, high 18°, low 12°, rain 60%" && await tip("2026-11-15") === "Clear sky, high 18°, low 9°", step("P32: the hover tip gives the full words"), `${await tip("2026-11-18")} | ${await tip("2026-11-15")}`)
      const chipLine = (await chip.textContent()).trim()
      expect(chipLine === "Forecast for Ho Chi Minh City, updated 14:30", step("P32: the Month header chip names the place and the time of the answer"), chipLine)
      expect(await page.locator('.cal-day[data-date="2026-11-18"]').getAttribute("aria-label").then((x) => x.includes("Light rain, high 18°")), step("P32: the day button keeps its name and adds the weather words"))
      expect(await page.locator('.cal-day[data-date="2026-11-15"] .cal-wx svg').count() === 1 && await page.locator(".cal-wx.wx-clear").count() === 1 && await page.locator(".cal-wx.wx-rain").count() === 1 && await page.locator(".cal-wx.wx-thunder").count() === 1, step("P32: each kind of weather has its own colored icon"))
      // The cell keeps the number, the net and the flame next to the weather.
      const inside = await page.locator('.cal-day[data-date="2026-11-15"]').evaluate((el) => {
        const box = el.getBoundingClientRect()
        const parts = [".cal-number", ":scope > b", ".cal-wx", ".stk"].map((q) => el.querySelector(q)?.getBoundingClientRect())
        const ok = parts.every((r) => r && r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1)
        const [num, net, wxr] = parts
        const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
        return { ok, overlap: overlap(num, wxr) || overlap(net, wxr) || overlap(num, net), net: el.querySelector(":scope > b").textContent, scroll: el.scrollWidth <= el.clientWidth + 1 }
      })
      expect(inside.ok && !inside.overlap && inside.scroll && /^\+?40$/.test(inside.net), step("P32: the day number, the net, the flame and the weather fit in the cell without overlap"), JSON.stringify(inside))
      const rainVisible = await page.locator(".cal-rain").first().isVisible()
      expect(rainVisible === !phone, step(phone ? "P32: the phone drops the rain line first" : "P32: the Mac shows the rain line"))
      const cellH = await page.locator('.cal-day[data-date="2026-11-15"]').evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(document.documentElement).fontSize) * 10) / 10)
      expect(cellH <= (phone ? 7.5 : 6.5), step("P32: the cell stays tight"), String(cellH))
      await p32Shot("month-light")
      // No request on a repeated draw inside the hour.
      for (const name of ["main", "calendar", "stats", "calendar"]) await tab(name)
      await settle()
      expect((await wxs()).forecast === forecasts, step("P32: a redraw inside the hour makes no request"), `${(await wxs()).forecast} / ${forecasts}`)
      // Week: the same weather in the day headers that fall in the 7 days.
      await calendar("week")
      expect(await cells().count() === 1 && await page.locator('.cal-day[data-date="2026-11-15"] .cal-weather').count() === 1, step("P32: Week 9 to 15 Nov shows weather only on today"))
      await press(page.locator('[data-act="calendar-move"][data-v="1"]'))
      const weekDates = await page.locator(".cal-day:has(.cal-weather)").evaluateAll((els) => els.map((el) => el.dataset.date))
      expect(weekDates.join() === "2026-11-16,2026-11-17,2026-11-18,2026-11-19,2026-11-20,2026-11-21" && await chip.count() === 1, step("P32: Week 16 to 22 Nov shows weather on 6 day headers and the chip"), weekDates.join())
      await p32Shot("week-light")
      expect(await page.locator(".cal-day:not(.has-wx)").count() === 1, step("P32: the 22nd, after the 7 days, has no weather"))
      // Units: a change fetches again at once.
      await settings("calendar")
      await press(page.getByTestId("weather-unit-f"))
      await calendar()
      await page.waitForFunction(() => document.querySelector('.cal-day[data-date="2026-11-18"] .cal-weather')?.title.includes("64°"))
      expect(await tip("2026-11-18") === "Light rain, high 64°, low 54°, rain 60%" && (await wxs()).units.at(-1) === "fahrenheit" && (await wxs()).forecast === forecasts + 1, step("P32: a change to °F fetches at once and shows Fahrenheit"), `${await tip("2026-11-18")} ${(await wxs()).units.join()}`)
      await settings("calendar")
      await press(page.getByTestId("weather-unit-c"))
      await calendar()
      await page.waitForFunction(() => document.querySelector('.cal-day[data-date="2026-11-18"] .cal-weather')?.title.includes("18°"))
      expect((await wxs()).forecast === forecasts + 2 && (await wxs()).units.at(-1) === "celsius", step("P32: a change back to °C fetches again at once"), (await wxs()).units.join())
      // The forecast is not habit data.
      const log = await page.evaluate(() => window.__xhabitCheck.logKinds())
      const store = await page.evaluate(() => JSON.stringify([localStorage.getItem("x-habit.weather")?.length > 100]))
      expect(log.filter((k) => k === "setting").length >= 4 && store === "[true]" && await page.evaluate(() => !JSON.stringify(window.__xhabitCheck.logKinds()).includes("weather")), step("P32: the forecast is kept on this device only and makes no points"))
      expect(await text(page.getByTestId("tab-main")) !== "" && await page.evaluate(() => Object.keys(localStorage).includes("x-habit.weather")), step("P32: the last answer is saved in localStorage"))
      // Offline: the last answer stays, with its time.
      await wxOffline(true)
      await page.clock.setFixedTime(new Date("2026-11-15T16:30:00-05:00"))
      const offlineAt = new Date("2026-11-15T16:30:00-05:00").getTime()
      await tab("main")
      await calendar()
      await page.waitForFunction((t) => JSON.parse(localStorage.getItem("x-habit.weather")).tried === t, offlineAt)
      expect(await cells().count() === 7 && (await chip.textContent()).trim() === "Forecast for Ho Chi Minh City, updated 14:30" && !(await chip.getAttribute("class")).includes("muted"), step("P32: offline, Calendar shows the last answer and its time"), (await chip.textContent()).trim())
      await p32Shot("month-offline-light")
      // A new place with no answer yet: nothing in the cells and a muted chip.
      await setPlace("Hue")
      await page.waitForFunction((t) => JSON.parse(localStorage.getItem("x-habit.weather")).key.startsWith("16.46"), null)
      await calendar()
      expect(await cells().count() === 0 && (await chip.textContent()).trim() === "No forecast yet" && (await chip.getAttribute("class")).includes("muted"), step("P32: with no answer yet Calendar shows no weather and a muted chip No forecast yet"), (await chip.textContent()).trim())
      await p32Shot("month-no-forecast-light")
      // Back online: the device asks again at once.
      await wxOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event("online")))
      await cells().first().waitFor()
      expect(await cells().count() === 7 && (await chip.textContent()).trim() === "Forecast for Hue, updated 16:30", step("P32: back online the device asks again and shows the new answer"), (await chip.textContent()).trim())
      // Switch off: nothing shows and nothing is asked.
      await settings("calendar")
      await press(page.getByTestId("weather-switch"))
      const asked = (await wxs()).forecast
      await page.clock.setFixedTime(new Date("2026-11-15T19:30:00-05:00"))
      await calendar()
      await settle()
      expect(await cells().count() === 0 && await chip.count() === 0 && await page.locator(".has-wx").count() === 0 && (await wxs()).forecast === asked, step("P32: switching the weather off hides it and asks nothing, also hours later"), `${(await wxs()).forecast} / ${asked}`)
      expect((await wxs()).other.length === 0, step("P32: no request leaves the mocked Open-Meteo hosts"), (await wxs()).other.join())
      // Switch on again: the answer is older than one hour, so it is asked again.
      await settings("calendar")
      await press(page.getByTestId("weather-switch"))
      await calendar()
      await cells().first().waitFor()
      expect((await wxs()).forecast === asked + 1 && await cells().count() === 7, step("P32: switching the weather on again asks once, because the answer is older than an hour"), `${(await wxs()).forecast} / ${asked}`)
      // Dark.
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await calendar()
      await p32Shot("month-dark")
      await calendar("week")
      await press(page.locator('[data-act="calendar-move"][data-v="1"]'))
      await p32Shot("week-dark")
      await settings("calendar")
      await p32Shot("settings-dark")
      if (phone) {
        // 360 px at 150%: the cells keep the number, the net and the icon with the high.
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await calendar()
        const narrow = await page.locator(".cal-day.has-wx").evaluateAll((els) => els.map((el) => {
          const box = el.getBoundingClientRect()
          return [".cal-number", ":scope > b", ".cal-wx"].every((q) => { const r = el.querySelector(q).getBoundingClientRect(); return r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 })
        }))
        const page360 = await page.evaluate(() => ({ over: document.querySelector(".view").scrollWidth > document.querySelector(".view").clientWidth + 1, rain: [...document.querySelectorAll(".cal-rain")].every((el) => getComputedStyle(el).display === "none") }))
        expect(narrow.length === 7 && narrow.every(Boolean) && !page360.over && page360.rain, step("P32: at 360px with 150% the cells fit, the rain line is gone and the page does not overflow"), JSON.stringify({ narrow, page360 }))
        await p32Shot("month-narrow-dark-150")
        await settings("calendar")
        await p32Shot("settings-narrow-dark-150")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P33: the hours of the selected day in Calendar (Q-A 36.10, Q-A 37.2). The P32 mock answers; no request leaves it. ----
    {
      // The picture shows the day panel, so the view scrolls to its end first.
      const p33Shot = async (name) => { await page.locator(".view").evaluate((el) => { el.scrollTop = el.scrollHeight }); await page.screenshot({ path: path.join(LOG_DIR, `p33-${label}-${name}.png`) }) }
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      const seed33 = () => page.evaluate(() => {
        const start = new Date(2026, 10, 12).getTime()
        const at = (d, h) => new Date(2026, 10, d, h, 0, 0).getTime()
        const tap = (id, time) => ({ id, taskId: "p33-read", value: 20, time, deviceId: "mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [{ id: "p33-read", name: "Read", value: 20, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] }],
          taps: [tap("p33-a", at(15, 9)), tap("p33-b", at(15, 10)), tap("p33-c", at(18, 8))],
          rounds: [{ id: "p33-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await seed33()
      await settle()
      const wxs = () => page.evaluate(() => window.__wx)
      const calendar = async (view = "month") => {
        await tab("calendar")
        await press(page.locator('[data-act="calendar-today"]'))
        await press(page.locator(`[data-act="calendar-view"][data-v="${view}"]`))
      }
      const strip = page.getByTestId("hour-strip")
      const hcells = page.getByTestId("hour-cell")
      const labels = () => hcells.locator(".hr-t").allTextContents()
      const pick = async (date) => { await press(page.locator(`.cal-day[data-date="${date}"]`)); await settle() }
      const cell = (hour) => page.locator(`.hour-strip .hr-cell[data-hour="${hour}"]`)
      // The weather is on from the P32 block. Make sure the answer comes from the mock at 14:30.
      await calendar()
      await strip.waitFor()
      const asked0 = (await wxs()).forecast

      // -- today --
      const todayLabels = await labels()
      expect(todayLabels.length === 10 && todayLabels[0] === "14:00" && todayLabels.at(-1) === "23:00", step("P33: today starts at the current hour 14:00 and ends at 23:00"), todayLabels.join())
      const nowCells = await page.locator(".hr-cell.now").evaluateAll((els) => els.map((el) => ({ hour: el.dataset.hour, w: getComputedStyle(el).borderTopWidth, cur: el.getAttribute("aria-current") })))
      const otherW = await cell(15).evaluate((el) => getComputedStyle(el).borderTopWidth)
      expect(nowCells.length === 1 && nowCells[0].hour === "14" && nowCells[0].w === "2px" && nowCells[0].cur === "time" && otherW === "1px", step("P33: only the current hour has the accent outline"), JSON.stringify({ nowCells, otherW }))
      const shape = await cell(14).evaluate((el) => ({ t: el.querySelector(".hr-t").textContent, svg: el.querySelectorAll(".hr-wx svg").length, temp: el.querySelector(".hr-temp").textContent, color: getComputedStyle(el.querySelector(".hr-wx")).color }))
      expect(shape.t === "14:00" && shape.svg === 1 && shape.temp === "14°", step("P33: a cell shows the time, one icon and the temperature"), JSON.stringify(shape))
      const kinds = await page.locator(".hour-strip .hr-wx").evaluateAll((els) => els.map((el) => el.className.replace("hr-wx ", "")))
      const colors = await cell(14).evaluate((el) => getComputedStyle(el.querySelector(".hr-wx")).color) !== await cell(17).evaluate((el) => getComputedStyle(el.querySelector(".hr-wx")).color)
      expect(kinds[0] === "wx-clear" && kinds[3] === "wx-rain" && kinds[4] === "wx-rain" && colors, step("P33: each hour has its colored weather icon"), kinds.join())
      // Rain from 30% only, in blue.
      const rainTexts = await page.getByTestId("hour-rain").allTextContents()
      const rainColor = await page.getByTestId("hour-rain").first().evaluate((el) => getComputedStyle(el).color.match(/\d+/g).map(Number))
      expect(rainTexts.join() === "40%,70%" && await cell(19).locator('[data-testid="hour-rain"]').count() === 0 && rainColor[2] > rainColor[0] + 40, step("P33: the rain chance shows from 30% only, in blue (17:00 40%, 18:00 70%, not 19:00 at 29%)"), `${rainTexts.join()} ${rainColor}`)
      const tips = await Promise.all([14, 17, 18, 19].map((h) => cell(h).getAttribute("title")))
      expect(tips.join(" | ") === "14:00, mainly clear, 14° | 17:00, light rain, 17°, rain 40% | 18:00, light showers, 18°, rain 70% | 19:00, light showers, 19°", step("P33: the tooltip gives the time, the words, the temperature and the rain chance"), tips.join(" | "))
      expect(await cell(17).getAttribute("aria-label") === "17:00, light rain, 17°, rain 40%", step("P33: the cell has the same text as its aria-label"))
      // Place: under the header, taps below.
      const geo = await page.evaluate(() => {
        const r = (q) => document.querySelector(q)?.getBoundingClientRect()
        const panel = r('[data-testid="calendar-detail"]'), head = r('[data-testid="calendar-detail"] .panel-head'), st = r(".hour-strip"), tap = r('[data-testid="calendar-tap"]')
        return { inside: st.left >= panel.left - 1 && st.right <= panel.right + 1, below: st.top >= head.bottom - 1, tapsBelow: !!tap && tap.top >= st.bottom - 1 }
      })
      expect(geo.inside && geo.below && geo.tapsBelow, step("P33: the strip sits under the day header, inside the panel, with the taps below it"), JSON.stringify(geo))
      expect(await page.getByTestId("calendar-tap").count() === 2 && await page.getByTestId("calendar-open").count() === 1, step("P33: the taps and Open in Daily stay as before"))
      await p33Shot("today-light")

      // -- a later day, Month and Week --
      await pick("2026-11-18")
      const later = await labels()
      expect(later.length === 24 && later[0] === "00:00" && later.at(-1) === "23:00" && await page.locator(".hr-cell.now").count() === 0, step("P33: a later day of the 7 shows 00:00 to 23:00 with no outline"), `${later.length} ${later[0]} ${later.at(-1)}`)
      expect(await page.getByTestId("calendar-tap").count() === 1 && await page.getByTestId("hour-strip").getAttribute("data-date") === "2026-11-18", step("P33: the strip follows the selected date and its tap stays below"))
      await p33Shot("later-day-light")
      await press(page.locator('[data-act="calendar-view"][data-v="week"]'))
      await settle()
      expect(await strip.count() === 1 && (await labels()).length === 24, step("P33: Week shows the same strip for the selected day"))
      await press(page.locator('[data-act="calendar-view"][data-v="month"]'))
      await settle()

      // -- no strip outside the 7 days --
      for (const date of ["2026-11-14", "2026-11-22"]) {
        await pick(date)
        expect(await page.locator(".hour-strip").count() === 0 && await page.getByTestId("calendar-detail").isVisible() && await page.getByTestId("calendar-open").count() === 1, step(`P33: ${date} is outside the 7 days, so there is no strip and no empty box`))
      }
      const noGap = await page.evaluate(() => { const p = document.querySelector('[data-testid="calendar-detail"]'); return p.querySelectorAll("[class*=hour], [class*=hr-]").length })
      expect(noGap === 0, step("P33: nothing of the strip stays in the panel for such a day"))

      // -- sideways scroll --
      await pick("2026-11-18")
      const sc0 = await strip.evaluate((el) => ({ w: el.scrollWidth, c: el.clientWidth, x: el.scrollLeft, ox: getComputedStyle(el).overflowX }))
      expect(sc0.w > sc0.c + 50 && sc0.x === 0 && sc0.ox === "auto", step("P33: 24 cells are wider than the strip, which scrolls sideways"), JSON.stringify(sc0))
      // The strip sits well inside the view, away from the top bar, so the wheel reaches it (P34).
      await strip.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }))
      const viewTop = await page.locator(".view").evaluate((el) => el.scrollTop)
      const sb = await strip.boundingBox()
      await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
      await page.mouse.wheel(0, 240)
      await page.waitForFunction(() => document.querySelector(".hour-strip").scrollLeft > 100, null, { timeout: 4000 }).catch(() => {})
      const sc1 = await strip.evaluate((el) => el.scrollLeft)
      const viewTop1 = await page.locator(".view").evaluate((el) => el.scrollTop)
      // WHY a lower bar on the phone: its emulated wheel is scaled. The Mac must move at least 100 px.
      expect(sc1 > (phone ? 40 : 100) && viewTop1 === viewTop, step("P33: the wheel scrolls the strip sideways and the page keeps still"), `${sc1} ${viewTop} ${viewTop1}`)
      // A redraw keeps the place in the strip.
      const firstSeen = () => strip.evaluate((el) => { const b = el.getBoundingClientRect(); const c = [...el.querySelectorAll(".hr-cell")].find((x) => x.getBoundingClientRect().right > b.left + 1); return { hour: c.dataset.hour, off: Math.round(c.getBoundingClientRect().left - b.left) } })
      const seen0 = await firstSeen()
      await seed33()
      await settle()
      const seen1 = await firstSeen()
      expect(seen0.hour === seen1.hour && Math.abs(seen0.off - seen1.off) <= 1 && seen1.hour !== "0", step("P33: a redraw keeps the place in the strip"), `${JSON.stringify(seen0)} ${JSON.stringify(seen1)}`)
      await p33Shot("scrolled-light")

      // -- the clock and the cache move: the strip follows, no request from the strip itself --
      await pick("2026-11-15")
      const asked1 = (await wxs()).forecast
      expect(asked1 === asked0, step("P33: showing, scrolling and picking days makes no request"), `${asked0} -> ${asked1}`)
      await page.evaluate(() => { window.__wx.bump = 10 })
      await page.clock.setFixedTime(new Date("2026-11-15T15:45:00-05:00"))
      await seed33()
      await page.waitForFunction(() => document.querySelector('.hour-strip .hr-cell.now')?.dataset.hour === "15" && document.querySelector('.hour-strip .hr-cell.now .hr-temp')?.textContent === "25°", null, { timeout: 8000 }).catch(() => {})
      const moved = await labels()
      const nowTemp = await page.locator(".hr-cell.now .hr-temp").textContent()
      expect(moved[0] === "15:00" && moved.length === 9 && nowTemp === "25°" && (await wxs()).forecast === asked1 + 1, step("P33: when the clock and the saved answer move on, the strip starts at 15:00 with the new temperature"), `${moved[0]} ${moved.length} ${nowTemp} ${(await wxs()).forecast}`)
      await page.evaluate(() => { window.__wx.bump = 0 })

      // -- weather off, then on --
      await settings("calendar")
      await press(page.getByTestId("weather-switch"))
      await calendar()
      await settle()
      expect(await page.locator(".hour-strip").count() === 0 && await page.getByTestId("calendar-detail").isVisible(), step("P33: with the weather off there is no strip"))
      await settings("calendar")
      await press(page.getByTestId("weather-switch"))
      await calendar()
      await strip.waitFor()
      expect(await hcells.count() >= 8, step("P33: with the weather on again the strip is back"))
      expect((await wxs()).other.length === 0, step("P33: no request leaves the two mocked Open-Meteo hosts"), (await wxs()).other.join())

      // -- dark and the phone at 360 px and 150% --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await calendar()
      await strip.waitFor()
      await p33Shot("today-dark")
      await pick("2026-11-18")
      await p33Shot("later-day-dark")
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await calendar()
        await strip.waitFor()
        const narrow = await page.evaluate(() => {
          const view = document.querySelector(".view"), st = document.querySelector(".hour-strip"), panel = document.querySelector('[data-testid="calendar-detail"]').getBoundingClientRect()
          const b = st.getBoundingClientRect(), c = st.querySelector(".hr-cell").getBoundingClientRect()
          return { over: view.scrollWidth > view.clientWidth + 1, inside: b.left >= panel.left - 1 && b.right <= panel.right + 1, cellW: Math.round(c.width), cellVisible: c.left >= b.left - 1 && c.right <= b.right + 1, sideways: st.scrollWidth > st.clientWidth }
        })
        expect(!narrow.over && narrow.inside && narrow.cellVisible && narrow.cellW >= 40 && narrow.sideways, step("P33: at 360px with 150% the strip fits the panel, the cells are readable and the page does not overflow"), JSON.stringify(narrow))
        await p33Shot("today-narrow-dark-150")
        await pick("2026-11-18")
        await p33Shot("later-day-narrow-dark-150")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P10: notifications. Settings section, the rules, the alerts of an open app. Notification and the service worker are mocked. ----
    {
      const p10Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p10-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 13).getTime()
        const at = (back, h) => new Date(2026, 10, 15 - back, h, 0, 0).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: id === "p10-read" ? "#1f4fbf" : "#16824b", goal: null, tags: [] })
        const tap = (id, time) => ({ id, taskId: "p10-read", value: 20, time, end: time + 20 * 60_000, deviceId: "mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [task("p10-read", "Read", 20), task("p10-walk", "Walk", 10)],
          taps: [tap("p10-t1", at(1, 9)), tap("p10-t2", at(2, 9))],
          rounds: [{ id: "p10-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      // Notification and the service worker of the page are replaced. __notes records each alert. No real alert is made.
      const mockFn = () => {
        const w = window
        w.__notes = []
        w.__perm = { state: "default", next: "granted", asked: 0 }
        function N(title, o) { w.__notes.push({ title, ...(o || {}), via: "ctor" }) }
        Object.defineProperty(N, "permission", { get: () => w.__perm.state })
        N.requestPermission = async () => { w.__perm.asked++; w.__perm.state = w.__perm.next; return w.__perm.next }
        w.Notification = N
        const reg = { showNotification: async (title, o) => { w.__notes.push({ title, ...(o || {}), via: "sw" }) } }
        Object.defineProperty(navigator, "serviceWorker", { value: { getRegistration: async () => reg }, configurable: true })
      }
      await page.evaluate(`(${mockFn.toString()})()`)
      const notes = () => page.evaluate(() => window.__notes)
      const perm = () => page.evaluate(() => window.__perm)
      const poke = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      const clockTo = async (iso) => { await page.clock.setFixedTime(new Date(iso)); await poke(); await settle() }
      const dev = page.getByTestId("alerts-device")
      const noteLine = page.getByTestId("alerts-note")
      // Task reminders live in the Edit panel of the task (Q-A 40.5). Settings has no list.
      const editSheetEl = page.getByTestId("sheet")
      const remLines = () => editSheetEl.getByTestId("reminder-line")
      const form = page.getByTestId("reminder-form")
      const pressed = async (id) => (await page.getByTestId(id).getAttribute("aria-pressed")) === "true"
      const openEditOf = async (taskName) => {
        await tab("tasks")
        await press(trow(taskName).locator(".nm"))
        await editSheetEl.waitFor()
        await settle()
      }
      const closeEdit = async () => {
        await press(editSheetEl.locator('[data-act="close"]'))
        await settle()
      }
      const addReminder = async (taskName, time, off = []) => {
        await openEditOf(taskName)
        await press(page.getByTestId("reminder-add"))
        await form.waitFor()
        await page.getByTestId("rem-time").fill(time)
        for (const day of off) await press(form.locator(`[data-act="rem-day"][data-v="${day}"]`))
        await press(page.getByTestId("rem-save"))
        await settle()
        await closeEdit()
      }

      // -- the section --
      await settings("notifications")
      const names = (await page.locator('[data-act="settings-section"]').allTextContents()).map((x) => x.trim())
      expect(names.length === 9 && names.indexOf("Notifications") === names.indexOf("Pomodoro") + 1, step("P10: Notifications is the ninth section, right after Pomodoro"), names.join(", "))
      expect((await text(page.locator('[data-setting="alerts-device"] .lab'))).startsWith(phone ? "Alerts on this phone" : "Alerts on this Mac") && !await pressed("alerts-device"), step("P10: the first row names this device and its switch is off"))
      expect(await page.getByTestId("alert-streak-time").inputValue() === "20:00" && await pressed("alert-streak") && await pressed("alert-focus") && await pressed("alert-goal") && !await pressed("alert-record") && await page.getByTestId("reminders-hint").count() === 1 && await page.getByTestId("reminder-add").count() === 0, step("P10: the defaults are streak 20:00 on, Pomodoro on, goal on, record off and no reminder list in Settings"))
      expect((await text(page.locator(".alert-foot"))).includes("the Mac must be awake and online"), step("P10: the footnote says that the hub on the Mac sends alerts for a closed phone app"))
      const bare = await page.locator('[data-setting^="alert"] button.ib').evaluateAll((els) => els.every((el) => (el.textContent ?? "").trim() === ""))
      expect(bare, step("P10: the buttons of the section are icons with no text"))
      await p10Shot("notifications-defaults-light")

      // -- search --
      const search = page.locator('[data-f="settings-search"]')
      await search.fill("reminder")
      expect(await page.getByTestId("reminders-hint").count() === 1 && await page.locator('[data-setting="alert-streak"]').count() === 1, step("P10: the Settings search finds the streak reminder and the line about task reminders"))
      await search.fill("pomodoro alerts")
      expect(await page.locator('[data-setting="alert-focus"]').count() === 1, step("P10: the Settings search finds the Pomodoro alert row"))
      await search.fill("")
      await settings("notifications")

      // -- the permission --
      await page.evaluate(() => { window.__perm.next = "denied" })
      await press(dev)
      expect(!await pressed("alerts-device") && await noteLine.count() === 1 && (await text(noteLine)).startsWith("Alerts are blocked") && (await perm()).asked === 1 && (await notes()).length === 0, step("P10: a refused permission keeps the switch off and shows one plain line"), await text(noteLine).catch(() => ""))
      await p10Shot("denied-light")
      await page.evaluate(() => { window.__perm.state = "default"; window.__perm.next = "granted" })
      await press(dev)
      expect(await pressed("alerts-device") && await noteLine.count() === 0 && (await perm()).asked === 2 && (await notes()).length === 0, step("P10: a granted permission turns the switch on and shows no alert before the time"))

      // -- the streak reminder at its time --
      await clockTo("2026-11-15T19:59:00-05:00")
      expect((await notes()).length === 0, step("P10: at 19:59 the streak reminder does not show"))
      await clockTo("2026-11-15T20:05:00-05:00")
      const first = await notes()
      expect(first.length === 1 && first[0].title === "Keep your streak" && first[0].body === "No good tap yet today. Your streak is 2 days." && first[0].tag === "streak:2026-11-15" && first[0].via === "sw", step("P10: at 20:05 the open app shows Keep your streak with the streak length"), JSON.stringify(first))
      await poke()
      await clockTo("2026-11-15T20:20:00-05:00")
      expect((await notes()).length === 1, step("P10: the same alert never shows twice"))

      // -- task reminders in the Edit panel: add, refuse, edit, delete (Q-A 40.5) --
      await openEditOf("Read")
      await press(page.getByTestId("reminder-add"))
      await form.waitFor()
      for (let day = 0; day < 7; day++) await press(form.locator(`[data-act="rem-day"][data-v="${day}"]`))
      await press(page.getByTestId("rem-save"))
      expect((await text(page.getByTestId("rem-note"))) === "Pick at least one day" && await remLines().count() === 0, step("P10: a reminder with no day is refused with one line"))
      await press(page.getByTestId("rem-cancel"))
      expect(await form.count() === 0, step("P10: the cross closes the form"))
      await closeEdit()
      await addReminder("Read", "21:00", [1])
      await openEditOf("Read")
      expect(await remLines().count() === 1 && (await text(remLines().first())).includes("21:00") && (await text(remLines().first())).includes("Tue to Sun") && (await text(remLines().first())).includes("skip if done today") && (await logKinds()).includes("setting"), step("P10: a saved reminder shows time, days and skip in the Edit panel, and adds a Settings log row"), await text(remLines().first()))
      await press(remLines().first().locator('[data-testid="reminder-edit"]'))
      await page.getByTestId("rem-time").fill("21:30")
      await press(page.getByTestId("rem-save"))
      await settle()
      expect(await remLines().count() === 1 && (await text(remLines().first())).includes("21:30"), step("P10: the pencil edits the time of a reminder"))
      await closeEdit()
      await addReminder("Walk", "08:00")
      await openEditOf("Walk")
      expect(await remLines().count() === 1, step("P10: a second reminder is added to another task"))
      await press(remLines().first().locator('[data-testid="reminder-del"]'))
      await settle()
      expect(await remLines().count() === 0, step("P10: the trash deletes a reminder"))
      await closeEdit()
      await openEditOf("Read")
      expect(await remLines().count() === 1, step("P10: the reminder of Read is still there after the one of Walk is deleted"))
      await closeEdit()

      // -- a task reminder at its time --
      await clockTo("2026-11-15T21:25:00-05:00")
      expect((await notes()).length === 1, step("P10: at 21:25 the 21:30 reminder does not show"))
      await clockTo("2026-11-15T21:35:00-05:00")
      const second = await notes()
      expect(second.length === 2 && second[1].title === "Read" && /^task:.+:2026-11-15$/.test(second[1].tag), step("P10: at 21:35 the open app shows the task reminder"), JSON.stringify(second[1]))

      // -- skip if done today --
      await tab("main")
      await press(row("Walk").locator(".vb"))
      await settle()
      await addReminder("Walk", "21:00")
      expect((await notes()).length === 2, step("P10: a reminder with skip on stays silent when the task is done today"))
      await openEditOf("Walk")
      await press(remLines().last().locator('[data-testid="reminder-edit"]'))
      await press(page.getByTestId("rem-skip"))
      await press(page.getByTestId("rem-save"))
      await settle()
      await closeEdit()
      const third = await notes()
      expect(third.length === 3 && third[2].title === "Walk", step("P10: with skip off the same reminder shows"), JSON.stringify(third[2]))

      // -- the other rules --
      await settings("notifications")
      await press(page.getByTestId("alert-record"))
      await press(page.getByTestId("alert-streak"))
      expect(await pressed("alert-record") && !await pressed("alert-streak"), step("P10: the rule switches change at once"))
      // Today has a good tap and the streak is 3 days, which beats the best streak before today (2 days).
      await page.waitForFunction(() => window.__notes.length >= 4)
      const recordNote = (await notes())[3]
      expect(recordNote.title === "New record" && recordNote.body === "Best streak: 3 days." && recordNote.tag === "record:2026-11-15:streak", step("P10: the record alert shows once when the switch is on and today beats the best streak"), JSON.stringify(recordNote))
      await page.getByTestId("alert-streak-time").fill("20:30")
      await page.getByTestId("alert-streak-time").blur()
      await settle()
      expect(await page.getByTestId("alert-streak-time").inputValue() === "20:30", step("P10: the streak time field keeps its new value"))
      await press(page.getByTestId("alert-streak"))
      await press(page.getByTestId("alert-record"))

      // -- Pomodoro: an alert only when the window is not in front --
      await page.evaluate(() => { document.hasFocus = () => false })
      await tab("main")
      await clockTo("2026-11-15T21:36:00-05:00")
      await press(row("Read").getByTestId("timer-button"))
      await page.getByTestId("focus-strip").waitFor()
      await page.clock.setFixedTime(new Date("2026-11-15T22:02:00-05:00"))
      await page.waitForFunction(() => document.querySelector('[data-testid="focus-strip"]')?.dataset.phase === "short")
      await page.waitForFunction(() => window.__notes.length >= 5)
      const focusNote = (await notes())[4]
      expect(focusNote.title === "Focus done" && focusNote.body === "25 min, Read. Time for a break." && /^focus:/.test(focusNote.tag), step("P10: a focus block that ends while the window is not in front shows a system alert"), JSON.stringify(focusNote))
      await page.evaluate(() => { document.hasFocus = () => true })
      await page.clock.setFixedTime(new Date("2026-11-15T22:07:00-05:00"))
      await page.waitForFunction(() => document.querySelector('[data-testid="focus-strip"]')?.dataset.phase === "focus")
      await settle()
      expect((await notes()).length === 5, step("P10: a break that ends in the front window only beeps and shows the toast, with no system alert"))

      // -- looks --
      await settings("notifications")
      await page.locator(".settings-content").evaluate((el) => { el.scrollTop = 0 })
      await p10Shot("notifications-light")
      await page.locator(".settings-content").evaluate((el) => { el.scrollTop = el.scrollHeight })
      await p10Shot("notifications-reminders-light")
      await press(page.locator('[data-act="settings-section"][data-v="display"]'))
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await press(page.locator('[data-act="settings-section"][data-v="notifications"]'))
      await page.locator(".settings-content").evaluate((el) => { el.scrollTop = 0 })
      await p10Shot("notifications-dark")
      await page.locator(".settings-content").evaluate((el) => { el.scrollTop = el.scrollHeight })
      await p10Shot("notifications-reminders-dark")
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await press(page.locator('[data-act="settings-section"][data-v="display"]'))
        await setZoom(150)
        await press(page.locator('[data-act="settings-section"][data-v="notifications"]'))
        const narrow = await page.evaluate(() => { const pane = document.querySelector(".settings-content"); const box = pane.getBoundingClientRect(); const bad = [...pane.querySelectorAll(".settings-row, .rem-grid > *, .settings-control > *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1) }).length; return { bad, over: pane.scrollWidth > pane.clientWidth + 1 } })
        expect(narrow.bad === 0 && !narrow.over, step("P10: at 360px with 150% nothing in Notifications is cut off sideways"), JSON.stringify(narrow))
        await page.locator(".settings-content").evaluate((el) => { el.scrollTop = 0 })
        await p10Shot("notifications-narrow-dark-150")
        await press(page.locator('[data-act="settings-section"][data-v="display"]'))
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
        await press(page.locator('[data-act="settings-section"][data-v="notifications"]')).catch(() => {})
      }

      // -- off --
      await settings("notifications")
      await press(dev)
      expect(!await pressed("alerts-device") && await page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.alerts") ?? "{}").on === false), step("P10: the switch off turns the alerts of this device off"))
      const count = (await notes()).length
      await addReminder("Walk", "22:00")
      await clockTo("2026-11-15T22:20:00-05:00")
      expect((await notes()).length === count, step("P10: with the switch off a due reminder shows no alert"))
      await page.evaluate(() => { delete document.hasFocus })
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P36: a mouse drags a Pending row from anywhere on it, and the phone Pending floats and resizes (Q-A 40.2, Q-A 40.3) ----
    {
      const p36Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p36-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      const tapCount = async () => (await logKinds()).filter((k) => k === "tap").length
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 13).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        window.__xhabitCheck.seedStats({
          tasks: [task("p36-read", "Read", 20), task("p36-walk", "Walk", 10), task("p36-stretch", "Stretching", 5)],
          taps: [], rounds: [{ id: "p36-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      await tab("day")
      await openPending()
      const rowOf = (root, id) => root.locator(`.pending-row[data-task-id="${id}"]`)
      const timeOf = async (name) => (await events(name).first().locator("time").textContent()).trim()

      if (!phone) {
        // -- Mac: press anywhere on the row, move, and the row drags --
        const root = pendingRoot()
        expect(await root.locator(".pending-drag").count() >= 3, step("P36: the grip stays on each Pending row as a hint"))
        const macDrag = async (box, id, part, where, held) => {
          await waitToast()
          const from = await center(rowOf(box, id).locator(part))
          await page.mouse.move(from.x, from.y)
          await page.mouse.down()
          const out = await leavePoint(box, from)
          await page.mouse.move(out.x, out.y, { steps: 4 })
          await page.locator(".day-ruler.main").waitFor()
          const to = await where()
          await page.mouse.move(to.x, to.y, { steps: 8 })
          const end = await aimAt(where, (p) => page.mouse.move(p.x, p.y))
          if (held) await held(end)
          await page.mouse.up()
        }
        await scrollDayTo(9.25)
        let dropInfo = ""
        await macDrag(root, "p36-read", ".nm", () => hourPoint(9.25), async () => { dropInfo = await page.evaluate(() => { const box = document.querySelector(".day-scroll"), r = document.querySelector(".day-ruler.main").getBoundingClientRect(); return `ghost "${document.querySelector(".tap-drag-ghost")?.textContent}" scrollTop ${Math.round(box.scrollTop)} boxTop ${Math.round(box.getBoundingClientRect().top)} rulerTop ${Math.round(r.top)} hourRem ${document.querySelector(".day-ruler.main").dataset.hourRem}` }); await holdCheck("time")(); await p36Shot("row-drag-light") })
        await events("Read").first().waitFor()
        expect((await timeOf("Read")).startsWith("09:15") && await tapCount() === 1, step("P36: pressing the name of a Pending row and moving drags it, and the drop logs a tap at 09:15"), `${await timeOf("Read")} ${dropInfo}`)
        await scrollDayTo(10.5)
        await macDrag(root, "p36-walk", ".pending-task > b", () => hourPoint(10.5), holdCheck("time"))
        await events("Walk").first().waitFor()
        expect((await timeOf("Walk")).startsWith("10:30") && await tapCount() === 2, step("P36: pressing the value of a row drags it too (10:30)"), await timeOf("Walk"))
        await scrollDayTo(11.75)
        await macDrag(root, "p36-stretch", ".pending-drag", () => hourPoint(11.75), holdCheck("time"))
        await events("Stretching").first().waitFor()
        expect((await timeOf("Stretching")).startsWith("11:45") && await tapCount() === 3, step("P36: the grip drags as before (11:45)"), await timeOf("Stretching"))
        // -- a click is not a drag --
        const nm = rowOf(root, "p36-read").locator(".nm")
        const shape = async () => JSON.stringify({ taps: await tapCount(), rows: (await logKinds()).length, events: await page.getByTestId("day-event").count() })
        const still = await shape()
        await nm.click()
        expect(await shape() === still && await page.locator(".tap-drag-ghost").count() === 0 && await root.isVisible(), step("P36: a click on a row without a move logs nothing and starts no drag"))
        const c = await center(nm)
        await page.mouse.move(c.x, c.y)
        await page.mouse.down()
        await page.mouse.move(c.x + 5, c.y)
        const small = await page.locator(".tap-drag-ghost").count()
        await page.mouse.up()
        expect(small === 0 && await shape() === still, step("P36: a move of 5 px is still a click"))
        await page.mouse.move(c.x, c.y)
        await page.mouse.down()
        await page.mouse.move(c.x + 7, c.y)
        const started = await page.locator(".tap-drag-ghost").count()
        await page.keyboard.press("Escape")
        const cancelled = await page.locator(".tap-drag-ghost").count()
        await page.mouse.up()
        expect(started === 1 && cancelled === 0 && await shape() === still, step("P36: a move of 7 px starts the drag and Esc cancels it with nothing logged"))
        // -- buttons and fields keep their click --
        for (const text of ["Call bank +10", "Think"]) {
          await root.locator('[data-f="oneoff"]').fill(text)
          await root.locator('[data-f="oneoff"]').press("Enter")
          await oneOffRow(text.replace(/ [+-]\d+$/, "")).waitFor()
        }
        const bank = oneOffRow("Call bank")
        await press(bank.locator('[data-act="pending-edit"]'))
        const editForm = root.getByTestId("pending-edit-form")
        expect(await editForm.isVisible() && await root.locator('.pending-row.editing .pending-drag').count() === 0, step("P36: the pencil of a one-off row still opens its edit form"))
        await press(root.getByTestId("pending-edit-cancel"))
        const tapsBeforeDone = await tapCount()
        await press(bank.locator('[data-act="pending-done"]'))
        await settle()
        expect(await tapCount() === tapsBeforeDone + 1 && await oneOffRow("Call bank").count() === 0, step("P36: the tick of a one-off row still logs one tap and the row leaves"))
        await tab("main")
        await press(page.getByTestId("undo"))
        await tab("day")
        await openPending()
        expect(await oneOffRow("Call bank").count() === 1, step("P36: Undo brings the one-off back"))
        // -- right-click still opens the card menu --
        await rowOf(root, "p36-read").locator(".nm b").click({ button: "right" })
        const rowMenu = page.getByTestId("row-menu")
        await rowMenu.waitFor()
        expect(await rowMenu.isVisible() && await page.locator(".tap-drag-ghost").count() === 0, step("P36: a right-click on a row still opens the card menu"))
        await page.keyboard.press("Escape")
        // -- the same drag reorders inside Pending --
        const oneIdsNow = () => root.locator('[data-group="oneoff"] .pending-row').evaluateAll((els) => els.map((el) => el.dataset.taskId))
        const order0 = await oneIdsNow()
        const rowsBefore = (await logKinds()).length
        const tapsBefore = await tapCount()
        const last = order0.at(-1)
        const fromRow = await center(rowOf(root, last).locator(".nm"))
        const toBox = await rowOf(root, order0[0]).boundingBox()
        await page.mouse.move(fromRow.x, fromRow.y)
        await page.mouse.down()
        await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height * 0.2, { steps: 8 })
        const line = await root.locator(".pending-row.drop-before").count()
        await page.mouse.up()
        await settle()
        const order1 = await oneIdsNow()
        expect(line === 1 && order1[0] === last && (await logKinds()).length === rowsBefore && await tapCount() === tapsBefore, step("P36: dragging a row by its name over another row moves it, with no log row and no tap"), `${order0} -> ${order1}`)
        // -- the floating Mac panel drags from the row too --
        await press(root.locator('[data-act="pending-float"]'))
        const floatBox = page.locator(".pending-float:not([hidden])")
        await floatBox.waitFor()
        await scrollDayTo(12.25)
        await macDrag(floatBox, "p36-read", ".nm", () => hourPoint(12.25), holdCheck("time"))
        await events("Read").nth(1).waitFor()
        expect(await tapCount() === tapsBefore + 1 && await page.locator(".pending-float:not([hidden])").isVisible(), step("P36: a row of the floating Mac panel drags to Daily (12:15) and the panel stays"))
        // -- dark picture of a drag --
        await settings()
        await press(page.locator('[data-act="theme"][data-v="dark"]'))
        await tab("day")
        await scrollDayTo(13.25)
        await macDrag(floatBox, "p36-walk", ".nm", () => hourPoint(13.25), async () => { await holdCheck("time")(); await p36Shot("row-drag-dark") })
        await events("Walk").nth(1).waitFor()
        await press(floatBox.locator('[data-act="pending-dock"]'))
        await page.locator(".pending-panel.is-open").waitFor()
        await p36Shot("docked-dark")
        await settings()
        await press(page.locator('[data-act="theme"][data-v="light"]'))
        await tab("main")
      } else {
        // -- phone: the panel floats over every tab (Q-A 40.3) --
        if (await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]'))
        await page.evaluate(() => { localStorage.removeItem("x-habit.panels"); localStorage.removeItem("x-habit.pending-open") })
        await page.reload()
        await page.getByTestId("tab-main").waitFor()
        await tab("day")
        await settle()
        await press(page.getByTestId("pending-toolbar-btn"))
        const float = page.locator(".pending-float:not([hidden])")
        await float.waitFor()
        const geo = () => page.evaluate(() => {
          const f = document.querySelector(".pending-float"), r = f.getBoundingClientRect()
          const bar = document.querySelector(".tabs").getBoundingClientRect()
          const hit = document.elementFromPoint(bar.left + bar.width / 2, bar.top + bar.height / 2)
          return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), iw: innerWidth, ih: innerHeight, bar: Math.round(bar.top), barHit: Boolean(hit?.closest(".tabs")) }
        })
        const g0 = await geo()
        expect(Math.abs(g0.x - 8) <= 1 && Math.abs(g0.w - (g0.iw - 16)) <= 1 && Math.abs(g0.y - g0.ih / 2) <= 2 && g0.b <= g0.bar && g0.barHit, step("P36: the first open is a floating panel in the lower half, full width minus a small gap, above the tab bar"), JSON.stringify(g0))
        expect(await page.locator("dialog.pending-sheet, dialog[open]").count() === 0 && await page.getByTestId("pending-sheet").count() === 0 && await page.locator(".pending-sheet").count() === 0, step("P36: the phone has no bottom sheet for Pending any more"))
        await p36Shot("float-light")
        await tab("stats")
        expect(await float.isVisible(), step("P36: the floating panel stays over another tab"))
        await tab("day")
        // -- move by the title --
        const dragBy = async (locator, dx, dy) => {
          const from = await center(locator)
          await touch("touchStart", [from])
          for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x + dx * i / 6, y: from.y + dy * i / 6 }])
          await touch("touchEnd", [])
          await settle()
        }
        await dragBy(float.locator(".pending-heading h3"), 0, -120)
        const g1 = await geo()
        const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("x-habit.panels") ?? "{}"))
        const s1 = await saved()
        expect(Math.abs(g1.y - (g0.y - 120)) <= 3 && g1.x === g0.x && s1.phoneBox && Math.abs(s1.phoneBox.y - g1.y) <= 1, step("P36: a finger moves the panel by its title and the place is saved for the phone"), JSON.stringify({ g1, saved: s1.phoneBox }))
        await dragBy(float.locator(".pending-heading h3"), 0, -2000)
        const g2 = await geo()
        expect(g2.y === 0 && g2.b <= g2.ih, step("P36: the panel cannot leave the screen"), JSON.stringify(g2))
        // The panel stops above the tab bar, so the tabs stay reachable.
        await dragBy(float.locator(".pending-heading h3"), 0, 3000)
        const g2b = await geo()
        expect(g2b.b <= g2b.bar + 1 && g2b.barHit && g2b.y > g2.y, step("P36: the panel cannot cover the tab bar"), JSON.stringify(g2b))
        await dragBy(float.locator(".pending-heading h3"), 0, -3000)
        await dragBy(float.locator(".pending-heading h3"), 0, Math.round(g0.y - 40))
        // -- resize by the corner --
        const corner = float.locator(".float-corner")
        const cb = await corner.boundingBox()
        const g3 = await geo()
        await dragBy(corner, -40, -60)
        const g4 = await geo()
        expect(cb.width >= 28 && cb.height >= 28 && Math.abs(g4.w - (g3.w - 40)) <= 3 && Math.abs(g4.h - (g3.h - 60)) <= 3 && g4.x === g3.x && g4.y === g3.y, step("P36: the corner handle is at least 28 px and a finger resizes the panel with it"), JSON.stringify({ corner: [cb.width, cb.height], g3, g4 }))
        await dragBy(corner, 0, 60)
        const g5 = await geo()
        expect(Math.abs(g5.h - g3.h) <= 3 && g5.b <= g5.bar + 1, step("P36: the corner also makes the panel taller"), JSON.stringify(g5))
        // -- fold to the square, move the square, open again --
        const sq = page.getByTestId("pending-square")
        await press(float.locator('[data-act="pending-close"]'))
        const sq0 = await sq.boundingBox()
        const left = await sq.locator(".pending-badge").textContent()
        expect(!await float.isVisible() && await sq.isVisible() && sq0.width === 52 && sq0.height === 52 && Number(left) >= 3 && sq0.y + sq0.height <= g0.bar, step("P36: the fold button turns the panel into the square with the open count, above the tab bar"), JSON.stringify({ sq0, left }))
        await p36Shot("square-light")
        await dragBy(sq, -120, -150)
        const sq1 = await sq.boundingBox()
        expect(Math.abs(sq1.x - (sq0.x - 120)) <= 2 && Math.abs(sq1.y - (sq0.y - 150)) <= 2 && !await float.isVisible(), step("P36: a finger moves the square and it does not open the panel"), JSON.stringify([sq0, sq1]))
        await press(sq)
        await float.waitFor()
        const g6 = await geo()
        expect(g6.x === g5.x && g6.y === g5.y && g6.w === g5.w && g6.h === g5.h && await sq.isHidden(), step("P36: a tap on the square opens the panel at the place it had"), JSON.stringify({ g5, g6 }))
        // -- the place is kept after a reload --
        await page.reload()
        await page.getByTestId("tab-main").waitFor()
        await tab("day")
        await settle()
        const g7 = await geo()
        expect(g7.x === g6.x && g7.y === g6.y && g7.w === g6.w && g7.h === g6.h, step("P36: the phone keeps the place and size of the panel after a reload"), JSON.stringify({ g6, g7 }))
        // -- hold then move drops on a Daily hour, and the panel is see-through during the drag --
        const holdDrop = async (id, point, held) => {
          await waitToast()
          const handle = rowOf(float, id).locator(".nm")
          await bringIn(handle)
          const from = await center(handle)
          await touch("touchStart", [from])
          await page.waitForTimeout(520)
          await touch("touchMove", [{ x: from.x, y: from.y - 12 }])
          const to = await point()
          for (let i = 1; i <= 6; i++) await touch("touchMove", [{ x: from.x + (to.x - from.x) * i / 6, y: from.y - 12 + (to.y - from.y + 12) * i / 6 }])
          if (held) await held()
          await touch("touchEnd", [])
          await settle()
        }
        await dragBy(float.locator(".pending-heading h3"), 0, Math.round(g0.y - g7.y))
        await scrollDayTo(9.25)
        const before = await tapCount()
        await holdDrop("p36-read", () => hourPoint(9.25), async () => {
          const look = await page.evaluate(() => { const f = getComputedStyle(document.querySelector(".pending-float")); return { events: f.pointerEvents, opacity: Number(f.opacity), on: document.documentElement.classList.contains("tap-dragging") } })
          expect(look.events === "none" && look.opacity < 0.8 && look.on, step("P36: while a drag runs the panel is see-through to the pointer"), JSON.stringify(look))
          await holdCheck("time")()
          await p36Shot("drag-light")
        })
        await events("Read").first().waitFor()
        const after = await page.evaluate(() => { const f = getComputedStyle(document.querySelector(".pending-float")); return { events: f.pointerEvents, opacity: Number(f.opacity), on: document.documentElement.classList.contains("tap-dragging") } })
        expect((await timeOf("Read")).startsWith("09:15") && await tapCount() === before + 1 && await float.isVisible() && after.events !== "none" && after.opacity === 1 && !after.on, step("P36: a hold then a move from the floating panel logs one tap at 09:15, the panel stays and is solid again"), JSON.stringify({ after, time: await timeOf("Read") }))
        // -- a drop on an hour that sits under the panel --
        const underPanel = await page.evaluate(() => { const f = document.querySelector(".pending-float").getBoundingClientRect(); return { x: f.left + f.width / 2, y: f.top + 16 } })
        await page.locator(".day-scroll").evaluate((el, a) => {
          const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), r = el.querySelector(".day-ruler.main")
          el.scrollTop += r.getBoundingClientRect().top + (a.hour + 7 / 60) * parseFloat(r.dataset.hourRem) * rem - a.y
        }, { hour: 10.25, y: underPanel.y })
        await settle()
        const walkBefore = await events("Walk").count()
        await holdDrop("p36-walk", async () => underPanel, async () => {
          expect(/→ 10:15$/.test((await page.locator(".tap-drag-ghost").textContent()) ?? "") && await page.locator(".tap-drop").count() === 1, step("P36: the hour under the see-through panel takes the drop (10:15)"), (await page.locator(".tap-drag-ghost").textContent()) ?? "")
        })
        await events("Walk").first().waitFor()
        expect(await events("Walk").count() === walkBefore + 1 && (await timeOf("Walk")).startsWith("10:15"), step("P36: that drop logs the tap at 10:15"), await timeOf("Walk"))
        // -- a hold without a move still opens nothing but the menu, and a short tap starts no drag --
        expect(await page.locator(".tap-drag-ghost").count() === 0 && await float.isVisible(), step("P36: no ghost stays after the drops"))
        // -- dark --
        await settings()
        await press(page.locator('[data-act="theme"][data-v="dark"]'))
        await tab("day")
        await p36Shot("float-dark")
        await press(float.locator('[data-act="pending-close"]'))
        await p36Shot("square-dark")
        await press(sq)
        // -- 360 px at 150% --
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("day")
        await settle()
        const n = await page.evaluate(() => {
          const f = document.querySelector(".pending-float").getBoundingClientRect(), c = document.querySelector(".float-corner").getBoundingClientRect()
          const buttons = [...document.querySelectorAll(".pending-float .pending-heading button")].map((el) => { const b = el.getBoundingClientRect(); return b.width >= 26 && b.height >= 26 && b.right <= innerWidth })
          return { inside: f.left >= 0 && f.top >= 0 && f.right <= innerWidth + 0.5 && f.bottom <= innerHeight + 0.5, corner: c.width >= 28 && c.height >= 28 && c.right <= innerWidth + 0.5 && c.bottom <= innerHeight + 0.5, buttons, over: document.body.scrollWidth > innerWidth }
        })
        expect(n.inside && n.corner && n.buttons.length >= 1 && n.buttons.every(Boolean) && !n.over, step("P36: at 360px with 150% zoom the panel stays on the screen, its corner is reachable and the page does not overflow"), JSON.stringify(n))
        await p36Shot("float-narrow-dark-150")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await press(page.locator('[data-act="theme"][data-v="light"]'))
        await page.setViewportSize({ width: 393, height: 851 })
        // Close Settings first: its window covers the page. Then fold the panel again for the later rows.
        await tab("day")
        await settle()
        if (await float.isVisible()) await press(float.locator('[data-act="pending-close"]'))
        await tab("main")
      }
    }
    // ---- P34: the top bar on every tab, the zoom number field, the phone keyboard (Q-A 40.4, Q-A 40.6) ----
    {
      const p34Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p34-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 13).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] })
        window.__xhabitCheck.seedStats({ tasks: [task("p34-read", "Read", 20), task("p34-walk", "Walk", 10)], taps: [], rounds: [{ id: "p34-round", number: 1, start, goal: 10000 }], tags: {}, log: [] })
      })
      await settle()
      const bar = page.locator(".topbar")
      const names = { main: "Main", day: "Daily", tasks: "Tasks", calendar: "Calendar", stats: "Stats" }
      const ib = phone ? 28 : 24

      // -- the bar on every tab --
      for (const [key, name] of Object.entries(names)) {
        await tab(key)
        await settle()
        const geo = await page.evaluate(() => {
          const b = document.querySelector(".topbar").getBoundingClientRect()
          const one = (sel) => document.querySelectorAll(sel).length
          const box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= b.left - 0.5 && r.right <= b.right + 0.5 } : null }
          return { top: Math.round(b.top), h: Math.round(b.height), w: Math.round(b.width), title: document.querySelector('[data-testid="top-title"]').textContent, date: document.querySelector('[data-testid="top-date"]').textContent,
            counts: [one('[data-testid="top-sync"]'), one('[data-act="undo"]'), one('[data-act="redo"]'), one('[data-act="settings"]')], undo: box('[data-act="undo"]'), redo: box('[data-act="redo"]'), cog: box('[data-act="settings"]'), sync: box('[data-testid="top-sync"]'), scrolls: document.querySelector(".topbar").scrollWidth > document.querySelector(".topbar").clientWidth }
        })
        expect(geo.top === 0 && geo.title === name && geo.date === "Sun 15 Nov" && geo.counts.every((c) => c === 1) && geo.undo.w === ib && geo.undo.h === ib && geo.redo.w === ib && geo.cog.w === ib && geo.cog.h === ib && geo.undo.inside && geo.redo.inside && geo.cog.inside && geo.sync.inside && !geo.scrolls, step(`P34: the top bar on ${name} shows its name, the date, the sync dot, Undo, Redo and the cog`), JSON.stringify(geo))
        expect(phone ? geo.h >= 34 && geo.h <= 46 : geo.h >= 30 && geo.h <= 40, step(`P34: the bar on ${name} is thin (${phone ? "phone" : "Mac"})`), String(geo.h))
        if (key === "day") await p34Shot("bar-daily-light")
      }
      await tab("main")
      expect(await page.locator('.tabs [data-act="settings"]').count() === 0 && await page.locator('.view [data-act="settings"], .view [data-act="undo"], .view [data-act="redo"]').count() === 0 && await page.locator('[data-act="settings"]').count() === 1, step("P34: the cog is not in the sidebar, and the cog, Undo and Redo are not in the Main header"))
      expect(await page.locator(".view h2, .view .vh").count() === 0, step("P34: the tab rows no longer repeat the tab name"))
      await p34Shot("bar-main-light")

      // -- Undo and Redo from the bar, after a tap made on Daily --
      await tab("day")
      await settle()
      const events = () => page.locator('[data-testid="day-event"]').count()
      const before = await events()
      await press(page.getByTestId("day-now"))
      const query = page.locator("#day-query")
      await query.waitFor()
      await query.fill("Read")
      await query.press("ArrowDown")
      await query.press("Enter")
      await press(page.getByTestId("day-submit"))
      await settle()
      const made = await events()
      expect(made === before + 1, step("P34: a tap from the Daily Now entry shows on Daily"), `${before} -> ${made}`)
      await waitToast()
      await press(page.getByTestId("undo"))
      await settle()
      const undone = await events()
      expect(undone === before && await page.getByTestId("redo").isEnabled() && (await logKinds()).includes("undo"), step("P34: Undo in the bar on Daily takes back the tap made on Daily"), `${before} ${made} ${undone}`)
      await press(page.getByTestId("redo"))
      await settle()
      expect(await events() === made && await page.getByTestId("redo").isDisabled() && await page.getByTestId("undo").isEnabled(), step("P34: Redo in the bar brings it back and Redo is disabled again"))
      await press(page.getByTestId("undo"))
      await settle()
      await waitToast()

      // -- the cog on every tab, and Cmd+, --
      await tab("stats")
      await press(page.getByTestId("top-settings"))
      expect(await page.getByTestId("settings-window").isVisible(), step("P34: the cog on Stats opens Settings"))
      await press(page.locator('[data-act="settings-close"]'))
      if (!phone) {
        await page.keyboard.press("Meta+,")
        expect(await page.getByTestId("settings-window").isVisible(), step("P34: Cmd+, still opens Settings"))
        await page.keyboard.press("Escape")
      }

      // -- the sync dot --
      const dot = page.getByTestId("top-sync")
      expect(await dot.getAttribute("data-state") === "off" && (await text(dot)).includes("Off"), step("P34: with the hub off the sync dot says Off"), `${await dot.getAttribute("data-state")} ${await text(dot)}`)
      await press(dot)
      expect(await page.getByTestId("settings-window").isVisible() && await page.getByTestId("sync-row").isVisible(), step("P34: a click on the sync dot opens Settings at Sync"))
      await p34Shot("settings-sync-light")
      await press(page.locator('[data-act="settings-close"]'))

      // -- the zoom number field --
      await settings("display")
      const field = page.getByTestId("zoom-field")
      const slider = page.locator('[data-f="ui-zoom"]')
      const fontNow = () => page.locator("html").evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
      const typeZoom = async (value, how = "Enter") => { await field.fill(value); await field.press(how === "Enter" ? "Enter" : "Tab") }
      expect(await field.inputValue() === "100" && await slider.inputValue() === "100", step("P34: Overall zoom shows 100 in the slider and in the number field"))
      await typeZoom("120")
      expect(await slider.inputValue() === "120" && await field.inputValue() === "120" && Math.abs(await fontNow() - 19.2) < 0.01, step("P34: typing 120 and Enter sets the zoom, and the slider follows"), `${await slider.inputValue()} ${await fontNow()}`)
      await typeZoom("200", "Tab")
      expect(await slider.inputValue() === "150" && await field.inputValue() === "150" && Math.abs(await fontNow() - 24) < 0.01, step("P34: 200 snaps to 150 when you leave the field"), `${await slider.inputValue()} ${await field.inputValue()}`)
      await typeZoom("abc")
      expect(await slider.inputValue() === "150" && await field.inputValue() === "150" && Math.abs(await fontNow() - 24) < 0.01, step("P34: text keeps the old value"))
      await typeZoom("", "Tab")
      expect(await field.inputValue() === "150", step("P34: an empty field keeps the old value"))
      await typeZoom("50")
      expect(await slider.inputValue() === "80" && await field.inputValue() === "80" && Math.abs(await fontNow() - 12.8) < 0.01, step("P34: 50 snaps to 80"))
      await setZoom(110)
      expect(await field.inputValue() === "110" && Math.abs(await fontNow() - 17.6) < 0.01, step("P34: the slider moves the number"), await field.inputValue())
      await typeZoom("117%")
      expect(await field.inputValue() === "115" && await slider.inputValue() === "115", step("P34: 117% rounds to the 5% step 115"), await field.inputValue())
      await p34Shot("settings-zoom-light")
      await press(page.locator('[data-act="sizes-reset"]'))
      expect(await field.inputValue() === "100" && await slider.inputValue() === "100", step("P34: Reset sizes puts the number back to 100"))
      await press(page.locator('[data-act="settings-close"]'))

      // -- the keyboard --
      expect((await page.locator('meta[name="viewport"]').getAttribute("content")).includes("interactive-widget=resizes-content"), step("P34: the viewport asks the page to shrink above the keyboard"))
      if (phone) {
        await tab("tasks")
        await page.evaluate(() => { const i = document.createElement("input"); i.id = "kbd-probe"; i.type = "text"; i.style.cssText = "display:block;margin:1400px 0 1400px;height:40px"; document.querySelector(".view").append(i) })
        await page.setViewportSize({ width: 393, height: 380 })
        await settle()
        await page.locator("#kbd-probe").focus()
        await page.waitForFunction(() => { const r = document.querySelector("#kbd-probe").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })
        const probe = await page.locator("#kbd-probe").evaluate((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight } })
        expect(probe.top >= 0 && probe.bottom <= probe.h && Math.abs((probe.top + probe.bottom) / 2 - probe.h / 2) < probe.h * 0.25, step("P34: a field that gets the focus scrolls to the middle of the shrunk page"), JSON.stringify(probe))
        await page.evaluate(() => document.querySelector("#kbd-probe").remove())
        await page.setViewportSize({ width: 393, height: 851 })
        await tab("main")
        await openPending()
        await page.setViewportSize({ width: 393, height: 380 })
        await settle()
        const quick = pendingRoot().locator('[data-f="oneoff"]')
        await quick.focus()
        const inScreen = await page.evaluate(() => { const f = document.querySelector(".pending-float:not([hidden])").getBoundingClientRect(), i = document.querySelector('.pending-float [data-f="oneoff"]').getBoundingClientRect(); return { panel: f.top >= 0 && f.bottom <= innerHeight && f.left >= 0 && f.right <= innerWidth, input: i.top >= f.top - 1 && i.bottom <= f.bottom + 1 && i.top >= 0 && i.bottom <= innerHeight } })
        expect(inScreen.panel && inScreen.input, step("P34: with a keyboard the floating Pending panel stays on screen and its quick-add field is visible"), JSON.stringify(inScreen))
        await page.setViewportSize({ width: 393, height: 851 })
        await settle()
        await press(pendingRoot().locator('[data-act="pending-close"]'))
      }

      // -- dark, and the narrow phone at 150% --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("calendar")
      await settle()
      await p34Shot("bar-calendar-dark")
      await settings("display")
      await p34Shot("settings-zoom-dark")
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await setZoom(150)
        await press(page.locator('[data-act="settings-close"]'))
        const narrow = []
        for (const key of ["main", "day", "tasks", "calendar", "stats"]) {
          await tab(key)
          await settle()
          narrow.push(await page.evaluate(() => {
            const b = document.querySelector(".topbar").getBoundingClientRect()
            const r = (sel) => document.querySelector(sel).getBoundingClientRect()
            const inside = (sel) => { const x = r(sel); return x.width > 0 && x.left >= b.left - 0.5 && x.right <= b.right + 0.5 }
            // P40 (Q-A 43.3): on the phone the tab name leaves the bar, because the bottom tab bar shows it. The slot buttons stay.
            const title = document.querySelector('[data-testid="top-title"]')
            return { title: title.textContent, whole: title.getBoundingClientRect().width <= 2, buttons: ['[data-act="undo"]', '[data-act="redo"]', '[data-act="settings"]', '[data-testid="top-sync"]'].every(inside) && [...document.querySelectorAll(".top-slot > *")].every((el) => { const x = el.getBoundingClientRect(); return x.width > 0 && x.left >= b.left - 0.5 && x.right <= b.right + 0.5 }), noScroll: document.querySelector(".topbar").scrollWidth <= document.querySelector(".topbar").clientWidth && document.body.scrollWidth <= innerWidth, date: getComputedStyle(document.querySelector('[data-testid="top-date"]')).display, word: getComputedStyle(document.querySelector(".top-sync-word")).display, dot: r(".top-sync .dot").width > 0 }
          }))
        }
        expect(narrow.every((n) => n.whole && n.buttons && n.noScroll && n.dot && n.date === "none" && n.word === "none"), step("P34: at 360 px and 150% the bar hides the name, keeps the slot buttons, the dot and three icons, and drops the date and the word"), JSON.stringify(narrow))
        await tab("calendar")
        await p34Shot("bar-narrow-dark-150")
        await settings("display")
        await p34Shot("settings-zoom-narrow-dark-150")
        await press(page.locator('[data-act="sizes-reset"]'))
        await press(page.locator('[data-act="settings-close"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P35: task reminders live in the Edit panel, Settings keeps the app-wide alerts (Q-A 39.3, Q-A 40.5) ----
    {
      const p35Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p35-${label}-${name}.png`) })
      const logKinds = () => page.evaluate(() => window.__xhabitCheck.logKinds())
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      await page.evaluate(() => {
        const start = new Date(2026, 10, 13).getTime()
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "book", color: id === "p35-read" ? "#1f4fbf" : "#16824b", goal: null, tags: [] })
        window.__xhabitCheck.seedStats({
          tasks: [task("p35-read", "Read", 20), task("p35-walk", "Walk", 10)],
          taps: [], rounds: [{ id: "p35-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      const sheetEl = page.getByTestId("sheet")
      const group = page.getByTestId("task-reminders")
      const lines = () => sheetEl.getByTestId("reminder-line")
      const form = page.getByTestId("reminder-form")
      const openEditOf = async (taskName) => {
        await tab("tasks")
        await press(trow(taskName).locator(".nm"))
        await sheetEl.waitFor()
        await settle()
      }
      const closeEdit = async () => {
        await press(sheetEl.locator('[data-act="close"]'))
        await settle()
      }
      const showGroup = () => group.scrollIntoViewIfNeeded()

      // -- the group in the panel --
      await openEditOf("Read")
      await showGroup()
      const placed = await page.evaluate(() => {
        const top = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? -1
        const g = document.querySelector('[data-testid="task-reminders"]')
        return { after: Boolean(document.querySelector('[data-testid="task-pomodoro"]')) && top("task-reminders") > top("task-pomodoro"), label: g?.querySelector("label")?.textContent?.trim(), bare: [...g.querySelectorAll("button")].every((b) => (b.textContent ?? "").trim() === "") }
      })
      expect(placed.after && placed.label === "Reminders" && placed.bare && await lines().count() === 0 && await page.getByTestId("reminder-add").count() === 1, step("P35: the Edit panel has a Reminders group under Pomodoro with one plus icon and no reminder yet"), JSON.stringify(placed))
      await press(page.getByTestId("reminder-add"))
      await form.waitFor()
      const fresh = await page.evaluate(() => ({ time: document.querySelector('[data-testid="rem-time"]').value, days: [...document.querySelectorAll('[data-act="rem-day"]')].map((b) => b.getAttribute("aria-pressed")), skip: document.querySelector('[data-testid="rem-skip"]').getAttribute("aria-pressed"), select: document.querySelectorAll('[data-testid="task-reminders"] select').length }))
      expect(fresh.time === "09:00" && fresh.days.length === 7 && fresh.days.every((x) => x === "true") && fresh.skip === "true" && fresh.select === 0 && await page.getByTestId("reminder-add").count() === 0, step("P35: the plus opens one form with 09:00, every day and skip on, with no task field"), JSON.stringify(fresh))
      await showGroup()
      await p35Shot("reminder-form-light")
      await page.getByTestId("rem-time").fill("10:05")
      await press(form.locator('[data-act="rem-day"][data-v="0"]'))
      const kept = await page.evaluate(() => ({ time: document.querySelector('[data-testid="rem-time"]').value, sun: document.querySelector('[data-act="rem-day"][data-v="0"]').getAttribute("aria-pressed") }))
      expect(kept.time === "10:05" && kept.sun === "false", step("P35: a typed time stays when a day chip redraws the panel"), JSON.stringify(kept))
      await page.getByTestId("rem-time").press("Enter")
      await settle()
      const saved = await text(lines().first())
      expect(await lines().count() === 1 && await form.count() === 0 && saved.includes("10:05") && saved.includes("Mon to Sat") && saved.includes("skip if done today") && (await logKinds()).includes("setting"), step("P35: Enter in the time field saves one line, and the log has one Settings row"), saved)
      await showGroup()
      await p35Shot("edit-reminders-light")
      await closeEdit()
      await openEditOf("Walk")
      expect(await lines().count() === 0, step("P35: a reminder shows in the Edit panel of its own task only"))
      await closeEdit()

      // -- Settings keeps the app-wide alerts --
      await settings("notifications")
      const body = await text(page.locator(".settings-content"))
      const rows = await page.locator('[data-setting^="alert"]').count()
      expect((await text(page.getByTestId("reminders-hint"))) === "Task reminders are in each task's Edit panel." && !body.includes("10:05") && await page.locator('[data-testid="reminder-add"], [data-testid="reminder-edit"], [data-testid="reminder-del"], [data-testid="reminder-form"]').count() === 0 && rows === 5, step("P35: Settings, Notifications has no task list. It has the five app-wide rows and one line that points to the Edit panel"), `${rows} rows`)
      await tab("tasks")

      // -- the saved reminder survives a reload --
      await page.reload()
      await page.getByTestId("tab-main").waitFor()
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settle()
      await openEditOf("Read")
      expect(await lines().count() === 1 && (await text(lines().first())).includes("10:05"), step("P35: the reminder is still in the Edit panel after a reload"))

      // -- the phone keyboard fix reaches the time field (Q-A 40.6) --
      if (phone) {
        await press(lines().first().locator('[data-testid="reminder-edit"]'))
        await form.waitFor()
        await sheetEl.evaluate((el) => { el.scrollTop = 0 })
        await page.setViewportSize({ width: 393, height: 380 })
        await settle()
        const inView = () => page.evaluate(() => { const r = document.querySelector('[data-testid="rem-time"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })
        const before = await inView()
        await page.getByTestId("rem-time").focus()
        const after = await page.waitForFunction(() => { const r = document.querySelector('[data-testid="rem-time"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight }, null, { timeout: 4000 }).then(() => true, () => false)
        expect(after, step("P35: with the keyboard up (a short window) the focused time field scrolls into view"), `in view before the focus: ${before}`)
        await page.setViewportSize({ width: 393, height: 851 })
        await settle()
        await press(page.getByTestId("rem-cancel"))
      }
      await closeEdit()

      // -- dark --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await openEditOf("Read")
      await showGroup()
      await p35Shot("edit-reminders-dark")
      await closeEdit()
      await settings("notifications")
      await page.locator(".settings-content").evaluate((el) => { el.scrollTop = 0 })
      await p35Shot("notifications-dark")

      // -- 360 px at 150% --
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await openEditOf("Read")
        await press(lines().first().locator('[data-testid="reminder-edit"]'))
        await form.waitFor()
        await showGroup()
        const narrow = await page.evaluate(() => { const sheet = document.querySelector('[data-testid="sheet"]'); const box = sheet.getBoundingClientRect(); const bad = [...sheet.querySelectorAll(".reminder-form, .rem-grid > *, .rem-grid .day-chip")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1) }).length; return { bad, over: sheet.scrollWidth > sheet.clientWidth + 1 } })
        expect(narrow.bad === 0 && !narrow.over, step("P35: at 360px with 150% the reminder form is not cut off sideways"), JSON.stringify(narrow))
        await p35Shot("reminder-form-narrow-dark-150")
        await press(page.getByTestId("rem-cancel"))
        await closeEdit()
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }

      // -- the trash, and back to the light theme --
      await openEditOf("Read")
      await press(lines().first().locator('[data-testid="reminder-del"]'))
      await settle()
      expect(await lines().count() === 0, step("P35: the trash deletes the reminder in the Edit panel"))
      await closeEdit()
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P38: the update button of the top bar. Build A is served, then build B, then build C (Q-A 40.8). ----
    {
      const p38Shot = (name) => p.screenshot({ path: path.join(LOG_DIR, `p38-${label}-${name}.png`) })
      const builds = { A: makeBuild("A"), B: makeBuild("B"), C: makeBuild("C") }
      const srv = await serveBuilds(builds.A)
      const p = await context.newPage()
      p.setDefaultTimeout(10_000)
      // A short log of the worker events of this page. A failed row prints it, so the cause is visible.
      await p.addInitScript(() => {
        window.__swlog = []
        const t0 = performance.now()
        const sw = navigator.serviceWorker
        if (!sw) return
        const log = (m) => window.__swlog.push(`${Math.round(performance.now() - t0)} ${m}`)
        const follow = (w, name) => { if (w) { log(`${name} is ${w.state}`); w.addEventListener("statechange", () => log(`${name} ${w.state} ctrl=${Boolean(sw.controller)}`)) } }
        sw.addEventListener("controllerchange", () => log(`controllerchange ctrl=${Boolean(sw.controller)}`))
        document.addEventListener("visibilitychange", () => log(`visibility ${document.visibilityState}`))
        const register = sw.register.bind(sw)
        sw.register = async (...args) => {
          const reg = await register(...args)
          log(`registered installing=${reg.installing?.state} waiting=${reg.waiting?.state} active=${reg.active?.state}`)
          follow(reg.installing, "first")
          reg.addEventListener("updatefound", () => { log("updatefound"); follow(reg.installing, "next") })
          const update = reg.update.bind(reg)
          reg.update = () => { log(`update() ctrl=${Boolean(sw.controller)} installing=${reg.installing?.state}`); return update() }
          return reg
        }
      })
      const swState = () => p.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); return JSON.stringify({ ctrl: Boolean(navigator.serviceWorker.controller), waiting: reg?.waiting?.state ?? null, installing: reg?.installing?.state ?? null, active: reg?.active?.state ?? null, buttons: document.querySelectorAll('[data-testid="app-update"]').length, now: new Date().toISOString(), log: window.__swlog }) }).catch((e) => `no state ${e.message.slice(0, 60)}`)
      const p38Errors = []
      p.on("pageerror", (e) => p38Errors.push(e.message))
      let loads = 0
      p.on("framenavigated", (f) => { if (f === p.mainFrame()) loads++ })
      const tapp = (locator) => (phone ? locator.tap() : locator.click())
      const url = `http://127.0.0.1:${srv.port}/index.html?hub=off&check=app`
      const marker = () => p.evaluate(() => document.querySelector('meta[name="x-build"]')?.getAttribute("content") ?? "none").catch(() => "reloading")
      const waitMarker = async (want) => { for (let i = 0; i < 40; i++) { if (await marker() === want) return true; await p.waitForTimeout(250) } return false }
      const button = p.getByTestId("app-update")
      const buttonShows = (n) => button.waitFor({ state: n ? "visible" : "hidden", timeout: 8000 }).then(() => true, () => false)
      const asksNow = () => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      const totalText = async () => ((await p.getByTestId("total").textContent()) ?? "").trim()
      const tapCount = () => p.evaluate(() => window.__xhabitCheck.logKinds().filter((k) => k === "tap").length)
      try {
        await p.goto(url)
        await p.getByTestId("tab-main").waitFor()
        const workerOk = await p.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 6000))])).catch(() => false)
        if (!workerOk) {
          // The browser has no service worker on this page. Then it has no update to show, and the bar has no button.
          expect(await button.count() === 0 && await p.getByTestId("top-settings").isVisible(), step("P38: with no service worker in the browser there is no update button and the bar works"))
        } else {
          await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
          await p.evaluate(() => {
            const start = Date.now() - 2 * 86_400_000
            window.__xhabitCheck.seedStats({
              tasks: [{ id: "p38-read", name: "Read", value: 20, parentId: null, state: "active", created: start, order: 0, icon: "book", color: "#1f4fbf", goal: null, tags: [] }],
              taps: [], rounds: [{ id: "p38-round", number: 1, start, goal: 10000 }], tags: {}, log: [],
            })
          })
          await p.waitForTimeout(150)
          expect(await marker() === "A" && await button.count() === 0, step("P38: the first install of build A shows no update button"), `${await marker()} ${await swState()}`)
          await tapp(p.locator('.row[data-name="Read"] .vb'))
          const total1 = await totalText()

          // -- a new build on the server --
          srv.state.root = builds.B
          await asksNow()
          expect(await buttonShows(true), step("P38: when the app comes to the front and a new build is on the server, the update button shows"))
          const geo = await p.evaluate(() => {
            // P40: the buttons of the tab sit in the slot, so only the direct icon buttons of the bar count here.
            const kids = [...document.querySelectorAll(".topbar > .ib")].map((el) => el.getAttribute("data-act"))
            const u = document.querySelector('[data-testid="app-update"]'), c = document.querySelector('[data-testid="top-settings"]')
            return { kids, uw: u.getBoundingClientRect().width, cw: c.getBoundingClientRect().width, tip: u.getAttribute("title"), label: u.getAttribute("aria-label"), text: u.textContent.trim(), tone: u.className }
          })
          expect(await p.locator('[data-act="app-update"]').count() === 1 && geo.kids.join() === "undo,redo,app-update,settings", step("P38: one update button sits between Redo and the Settings cog"), geo.kids.join())
          expect(geo.tip === "New version ready. Tap to update." && geo.label === "New version ready. Tap to update.", step("P38: the update button has the tip and the name New version ready. Tap to update."), `${geo.tip} | ${geo.label}`)
          expect(geo.text === "" && Math.abs(geo.uw - geo.cw) < 1 && /t-warn/.test(geo.tone), step("P38: the update button is a small amber icon button as big as the cog, with no text"), JSON.stringify(geo))
          await p38Shot("update-button-light")

          // -- a tap right before the update stays --
          await tapp(p.locator('.row[data-name="Read"] .vb'))
          const total2 = await totalText()
          const loadsBefore = loads
          await tapp(button)
          expect(await waitMarker("B"), step("P38: a tap on the button reloads the app into build B"), `${await marker()} ${await swState()}`)
          await p.getByTestId("tab-main").waitFor()
          await p.waitForTimeout(800)
          expect(loads - loadsBefore === 1, step("P38: the page reloads once"), `loads ${loads - loadsBefore}`)
          expect(await totalText() === total2 && total2 !== total1 && await tapCount() === 2, step("P38: both taps are still there after the reload, the one right before the tap on the button too"), `${total1} -> ${total2} -> ${await totalText()}, taps ${await tapCount()}`)
          expect(await button.count() === 0, step("P38: after the reload the button is gone"))

          // -- the server is gone: a check makes no error and no button --
          srv.state.down = true
          await asksNow()
          await p.waitForTimeout(600)
          expect(await button.count() === 0 && p38Errors.length === 0, step("P38: with the hub gone, a check for a new build makes no error and no button"), p38Errors.join(" | "))
          srv.state.down = false

          // -- the app opens while a new build is there --
          srv.state.root = builds.C
          await p.reload()
          await p.getByTestId("tab-main").waitFor()
          expect(await buttonShows(true), step("P38: when the app opens and a new build is on the server, the update button shows"))
          await p.reload()
          await p.getByTestId("tab-main").waitFor()
          expect(await buttonShows(true) && await marker() === "B", step("P38: a reload with a new build waiting shows the button again, and the page still runs build B"), await marker())

          // -- Settings, About, dark and the narrow phone --
          await tapp(p.getByTestId("top-settings"))
          await tapp(p.locator('[data-act="settings-section"][data-v="about"]'))
          const about = ((await p.locator(".build-id").textContent()) ?? "").trim()
          expect(/^Build [0-9a-f]{7}/.test(about) || about === "Build unknown", step("P38: Settings, About shows the build"), about)
          await tapp(p.locator('[data-act="settings-section"][data-v="display"]'))
          await tapp(p.locator('[data-act="theme"][data-v="dark"]'))
          await tapp(p.locator('[data-act="settings-close"]'))
          await p38Shot("update-button-dark")
          if (phone) {
            await p.setViewportSize({ width: 360, height: 780 })
            await tapp(p.getByTestId("top-settings"))
            const zoom = p.getByTestId("zoom-field")
            await zoom.fill("150")
            await zoom.press("Enter")
            await tapp(p.locator('[data-act="settings-close"]'))
            await p.waitForTimeout(200)
            const narrow = await p.evaluate(() => {
              const bar = document.querySelector(".topbar"), b = bar.getBoundingClientRect()
              const shown = [...bar.children].filter((el) => getComputedStyle(el).display !== "none").map((el) => el.getBoundingClientRect())
              const slot = [...bar.querySelectorAll(".top-slot > *")].map((el) => el.getBoundingClientRect())
              return { inside: shown.every((r) => r.left >= b.left - 1 && r.right <= b.right + 1) && slot.every((r) => r.width > 0 && r.left >= b.left - 1 && r.right <= b.right + 1), over: bar.scrollWidth > bar.clientWidth + 1 || document.body.scrollWidth > innerWidth, buttons: bar.querySelectorAll(":scope > .ib").length, slot: slot.length, visible: document.querySelector('[data-testid="app-update"]').getBoundingClientRect().width > 20 }
            })
            expect(narrow.inside && !narrow.over && narrow.buttons === 4 && narrow.slot >= 1 && narrow.visible, step("P38: at 360 px and 150% the slot button and the four icon buttons fit in the bar (the name is hidden on the phone)"), JSON.stringify(narrow))
            await p38Shot("update-button-narrow-dark-150")
          }
        }
      } finally {
        await p.close().catch(() => {})
        srv.server.close()
        for (const dir of Object.values(builds)) rmSync(dir, { recursive: true, force: true })
      }
    }
    // ---- P37: a new round hides the data of earlier rounds on every screen (Q-A 40.7) ----
    {
      const p37Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p37-${label}-${name}.png`) })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      // Round 1 has a chain of four Push-ups days (the last one this morning, 20 + 20 + 20 + 20 and +15 chain), one bad tap, 65 points.
      await page.evaluate(() => {
        const at = (back, h, m) => new Date(2026, 10, 15 - back, h, m, 0).getTime()
        const start = at(14, 8, 0)
        const task = (id, name, value, extra = {}) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "spark", color: "#1f4fbf", goal: null, tags: [], ...extra })
        const chain = { type: "days", value: 5, brk: -20, gap: 0 }
        const tap = (id, taskId, value, time, extra = {}) => ({ id, taskId, value, time, deviceId: "check-mac", device: "Mac", mark: "none", ...extra })
        const taps = [tap("p37-a", "p37-push", 20, at(3, 8, 0), { chain }), tap("p37-b", "p37-push", 20, at(2, 8, 0), { chain }), tap("p37-c", "p37-push", 20, at(1, 8, 0), { chain }), tap("p37-d", "p37-push", 20, at(0, 9, 0), { chain }), tap("p37-s", "p37-sugar", -30, at(5, 8, 0))]
        window.__xhabitCheck.seedStats({
          tasks: [task("p37-push", "Push-ups", 20, { chain: "days", chainValue: 5, breakValue: -20 }), task("p37-sugar", "Sugar", -30)],
          taps,
          rounds: [{ id: "p37-r1", number: 1, start, goal: 10000 }],
          tags: {},
          log: taps.map((t) => ({ id: t.id, time: t.time, deviceId: t.deviceId, device: "Mac", kind: "tap", text: `${t.value < 0 ? "−" : "+"}${Math.abs(t.value)} ${t.taskId === "p37-push" ? "Push-ups" : "Sugar"}`, tapId: t.id })),
        })
      })
      await settle()
      const floatLayout = phone || page.viewportSize().width < 1000
      const pend = () => page.locator(".pending-panel.is-open, .pending-float:not([hidden])").first()
      const openPend = async () => { if (!await pend().count()) await press(floatLayout ? page.getByTestId("pending-toolbar-btn") : page.locator('[data-act="pending-toggle"]')); await pend().waitFor() }
      const foldPend = async () => { if (await pend().count()) await press(pend().locator('[data-act="pending-close"]')) }
      const zero = (t) => /^[+−-]?0$/.test(t.trim())
      const secEvents = (d) => page.locator(`.day-sec[data-day="${d}"] [data-testid="day-event"]`).count()
      const pickDay = async (d) => { await press(page.locator(`.cal-day[data-date="${d}"]`)); await settle() }

      // -- before: the old round shows --
      expect(await total() === "65" && (await text(page.getByTestId("streak"))).includes("4 day streak") && (await text(row("Sugar").getByTestId("clean"))).includes("5 days clean"), step("P37: before New round, Main shows 65 points, a 4 day streak and 5 days clean"), `${await total()} | ${await text(page.getByTestId("streak"))}`)
      await openPend()
      expect(await pend().locator(".pending-row").filter({ hasText: "Push-ups" }).locator(".pending-count").count() === 1 && /^1 left/.test((await text(pend().locator(".pending-heading small"))).trim()), step("P37: before New round, Pending shows Push-ups done today and 1 left"), await text(pend().locator(".pending-heading small")))
      await foldPend()
      await tab("day")
      await settle()
      expect(await secEvents("2026-11-15") === 1 && await secEvents("2026-11-14") === 1, step("P37: before New round, Daily shows one tap today and one yesterday"))
      await tab("calendar")
      await pickDay("2026-11-14")
      expect(await page.getByTestId("calendar-tap").count() === 1 && await page.locator('.cal-day[data-date="2026-11-14"] .stk').count() === 1, step("P37: before New round, Calendar shows the tap and the flame of yesterday"))
      await tab("stats")
      expect(await text(page.getByTestId("stats-round")) === "65" && await text(page.getByTestId("stats-streak")) === "4 days", step("P37: before New round, Stats shows 65 points and a 4 day streak"), (await page.locator(".stat-big").allTextContents()).join(", "))

      // -- New round --
      await press(page.getByTestId("round-history").locator('[data-act="newround"]'))
      await page.getByTestId("ask-ok").waitFor()
      await press(page.getByTestId("ask-ok"))
      await settle()
      await waitToast()
      // New round opens Main. Go back to Stats.
      await tab("stats")
      await settle()
      const cards = (await page.locator(".stat-card h3").allTextContents()).join(" | ")
      const big = (await page.locator(".stat-big").allTextContents()).join(", ")
      expect(zero(await text(page.getByTestId("stats-today"))) && zero(await text(page.getByTestId("stats-round"))) && await page.getByTestId("stats-all").count() === 0 && await page.locator(".stat-card").count() === 3 && await text(page.getByTestId("stats-streak")) === "0 days" && !cards.includes("This round") && !cards.includes("All time"), step("P37: after New round, the three Stats cards show 0 and the twin This round card is gone (Q-A 42.4)"), `${cards} :: ${big}`)
      expect(await page.locator(".heat-cell svg").count() === 0 && (await page.locator('.heat-cell[data-date="2026-11-14"]').getAttribute("class")).includes("empty-day") && await page.getByTestId("task-points").count() === 0, step("P37: after New round, the heat map and the breakdowns are empty"))
      const history = await text(page.getByTestId("round-history"))
      expect(await page.locator(".round-row").count() === 2 && history.includes("Round 2 · Current") && history.includes("Round 1") && history.includes("+65"), step("P37: after New round, the round list keeps Round 1 with its total"), history)
      const logRows = await page.getByTestId("click-log").locator(".log-row").allTextContents()
      expect(logRows.length === 1 && logRows[0].includes("Round 1 ended at 65. Round 2 started"), step("P37: after New round, the click log starts with the New round row"), logRows.join(" | "))
      await page.locator(".view").evaluate((el) => { el.scrollTop = 0 })
      await p37Shot("stats-after-round-light")
      await tab("main")
      await settle()
      expect(await total() === "0" && (await text(page.getByTestId("streak"))).includes("0 day streak") && (await text(row("Push-ups"))).includes("0 this round") && (await text(row("Sugar").getByTestId("clean"))).includes("1 day clean"), step("P37: after New round, Main shows 0 points, a 0 day streak and 1 day clean"), `${await total()} | ${await text(page.getByTestId("streak"))}`)
      await p37Shot("main-after-round-light")
      await openPend()
      expect(await pend().locator(".pending-count").count() === 0 && /^2 left/.test((await text(pend().locator(".pending-heading small"))).trim()), step("P37: after New round, Pending shows no done count and 2 left"), await text(pend().locator(".pending-heading small")))
      await foldPend()
      await tab("day")
      await settle()
      expect(await secEvents("2026-11-15") === 0 && await secEvents("2026-11-14") === 0 && await page.getByText("No taps on this day.").count() >= 1, step("P37: after New round, Daily shows no tap today and none yesterday"), `${await secEvents("2026-11-15")} ${await secEvents("2026-11-14")} ${await page.getByText("No taps on this day.").count()}`)
      await p37Shot("daily-after-round-light")
      await tab("calendar")
      await pickDay("2026-11-14")
      const oldDay = await text(page.getByTestId("calendar-detail"))
      expect(await page.getByTestId("calendar-tap").count() === 0 && zero(await text(page.getByTestId("calendar-net"))) && oldDay.includes("No taps on this day.") && await page.locator('.cal-day[data-date="2026-11-14"] .stk').count() === 0, step("P37: after New round, Calendar shows an empty day for a day of Round 1"), oldDay)
      await pickDay("2026-11-15")
      expect(await page.getByTestId("calendar-tap").count() === 0 && zero(await text(page.getByTestId("calendar-net"))), step("P37: after New round, Calendar shows an empty day for today before the round start"))
      await p37Shot("calendar-after-round-light")

      // -- a new tap counts, and the chain starts again --
      await tab("main")
      await settle()
      await press(row("Push-ups").locator(".vb"))
      await settle()
      expect(await total() === "20" && (await text(page.getByTestId("streak"))).includes("1 day streak") && (await text(page.getByTestId("today"))).includes("+20"), step("P37: a new tap counts 20 in Round 2, with a 1 day streak and no chain bonus"), `${await total()} | ${await text(page.getByTestId("streak"))}`)
      await waitToast()
      await page.clock.setFixedTime(new Date("2026-11-16T10:00:00-05:00"))
      await settle()
      await press(row("Push-ups").locator(".vb"))
      await settle()
      const second = await text(toast)
      expect(await total() === "45" && second.includes("chain +5") && (await text(page.getByTestId("streak"))).includes("2 day streak"), step("P37: the next day the chain is link 2 of Round 2: bonus +5, total 45, 2 day streak"), `${await total()} | ${second}`)
      await waitToast()
      await tab("stats")
      const history2 = await text(page.getByTestId("round-history"))
      expect(await text(page.getByTestId("stats-round")) === "45" && history2.includes("Round 1") && history2.includes("+65") && history2.includes("+45") && await page.getByTestId("click-log").locator(".log-row").count() === 3, step("P37: Stats shows 45 for this round, keeps +65 for Round 1 and 3 log rows"), history2)

      // -- dark, and the phone at 360 px with 150% zoom --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("stats")
      await page.locator(".view").evaluate((el) => { el.scrollTop = 0 })
      await p37Shot("stats-after-round-dark")
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await tab("stats")
        await settle()
        await page.locator(".view").evaluate((el) => { el.scrollTop = 0 })
        const narrow = await page.evaluate(() => { const view = document.querySelector(".view").getBoundingClientRect(); const cards = [...document.querySelectorAll(".stat-card")].map((c) => c.getBoundingClientRect()); return { over: document.body.scrollWidth > innerWidth, inside: cards.every((r) => r.left >= view.left - 1 && r.right <= view.right + 1), cards: cards.length } })
        expect(!narrow.over && narrow.inside && narrow.cards === 3, step("P37: at 360px with 150% the three Stats cards of Round 2 fit"), JSON.stringify(narrow))
        await p37Shot("stats-narrow-dark-150")
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await tab("main")
    }
    // ---- P40: each tab puts its buttons at the left of the top bar, the old head rows are gone (Q-A 42.6, Q-A 43.3) ----
    {
      const p40Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p40-${label}-${name}.png`) })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      // Today (15 Nov): +20, +10, -5 = +25. Yesterday: -30.
      await page.evaluate(() => {
        const at = (back, h, m) => new Date(2026, 10, 15 - back, h, m, 0).getTime()
        const start = at(10, 8, 0)
        const task = (id, name, value) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "spark", color: "#1f4fbf", goal: null, tags: [] })
        const tap = (id, taskId, value, time) => ({ id, taskId, value, time, deviceId: "check-mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [task("p40-read", "Read", 20), task("p40-walk", "Walk", 10), task("p40-sugar", "Sugar", -5), task("p40-junk", "Junk", -30)],
          taps: [tap("p40-a", "p40-read", 20, at(0, 9, 0)), tap("p40-b", "p40-walk", 10, at(0, 10, 0)), tap("p40-c", "p40-sugar", -5, at(0, 11, 0)), tap("p40-d", "p40-junk", -30, at(1, 9, 0))],
          rounds: [{ id: "p40-r1", number: 1, start, goal: 10000 }], tags: {}, log: [],
        })
      })
      await settle()
      const ib = phone ? 28 : 24
      const pendingFloat = () => page.locator(".pending-float:not([hidden])")
      const pillText = () => page.getByTestId("day-points").evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(""))
      // The slot of the open tab: its buttons, their size, their place in the bar, and the old head rows.
      const slotNow = () => page.evaluate(() => {
        const bar = document.querySelector(".topbar"), b = bar.getBoundingClientRect()
        const slot = document.querySelector(".top-slot")
        const parts = [...slot.children].flatMap((el) => el.matches(".ibg") ? [...el.children] : [el])
        const rect = (el) => el.getBoundingClientRect()
        const sync = rect(document.querySelector('[data-testid="top-sync"]'))
        const title = rect(document.querySelector('[data-testid="top-title"]')), date = rect(document.querySelector('[data-testid="top-date"]'))
        const view = document.querySelector(".view"), first = view.querySelector(".planning-content > :first-child") ?? view.firstElementChild
        const buttons = parts.filter((el) => el.tagName === "BUTTON")
        return {
          acts: buttons.map((el) => el.dataset.act + (el.dataset.v ? `:${el.dataset.v}` : "")).join(),
          pill: parts.filter((el) => el.classList.contains("pill")).map((el) => Math.round(rect(el).height)),
          sizes: buttons.map((el) => `${Math.round(rect(el).width)}x${Math.round(rect(el).height)}`),
          inside: parts.every((el) => { const r = rect(el); return r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 }),
          beforeSync: parts.every((el) => rect(el).right <= sync.left + 0.5),
          named: buttons.every((el) => el.getAttribute("title") && el.getAttribute("aria-label")) && buttons.every((el) => el.textContent.trim() === ""),
          nameShown: title.width > 2, nameThenDate: title.right <= date.left + 0.5, slotAfterDate: !slot.children.length || date.width === 0 || rect(slot).left >= date.right - 0.5, slotBeforeDate: !slot.children.length || date.width === 0 || rect(slot).right <= date.left + 0.5,
          slotLeft: Math.round(rect(slot).left - b.left), barH: Math.round(b.height),
          old: document.querySelectorAll(".th, .pending-toolbar, .calendar-head, .day-head.th").length,
          firstTop: first ? Math.round(rect(first).top - rect(view).top) : -1,
        }
      })
      const want = phone
        ? { main: "pending-toggle", day: "pending-toggle", calendar: "calendar-view:month,calendar-view:week", tasks: "addtask", stats: "" }
        : { main: "", day: "", calendar: "calendar-view:month,calendar-view:week", tasks: "addtask,tasks-view:list,tasks-view:table", stats: "" }
      const slots = {}
      for (const [key, acts] of Object.entries(want)) {
        await tab(key)
        if (key === "tasks" && !phone && await page.getByTestId("tasks-view-table").getAttribute("aria-pressed") === "true") await press(page.getByTestId("tasks-view-list"))
        await settle()
        slots[key] = await slotNow()
        const s = slots[key]
        const sizesOk = s.sizes.every((v) => v === `${ib}x${ib}`) && s.pill.every((h) => h === ib)
        expect(s.acts === acts && s.inside && s.beforeSync && sizesOk && s.named && s.old === 0, step(`P40: the ${key} tab shows ${acts === "" ? "no button" : "its buttons"} in the top bar slot, as ${ib}px icon buttons, and no old head row`), JSON.stringify(s))
        if (phone) expect(!s.nameShown && s.slotLeft <= 12 && (key === "stats" || s.firstTop <= 16), step(`P40: on the phone the ${key} bar has no tab name, the slot starts at the left, and no head row sits above the content`), JSON.stringify({ shown: s.nameShown, left: s.slotLeft, top: s.firstTop }))
        else expect(s.nameShown && s.nameThenDate && s.slotAfterDate && s.barH >= 30 && s.barH <= 40, step(`P40: on the Mac the ${key} bar keeps the name and the date, then the slot`), JSON.stringify(s))
        await p40Shot(`bar-${key}-light`)
      }
      const ordered = await page.evaluate(() => [...document.querySelectorAll(".topbar > *")].filter((el) => getComputedStyle(el).display !== "none").map((el) => el.className.split(" ")[0] || el.tagName).join())
      if (phone) expect(slots.day.slotBeforeDate && slots.calendar.slotBeforeDate, step("P40: the slot comes before the date on a wide phone"), ordered)

      // -- Calendar: Month and Week as two icons --
      await tab("calendar")
      await press(page.locator('[data-act="calendar-view"][data-v="month"]'))
      const monthPressed = [await page.getByTestId("calendar-view-month").getAttribute("aria-pressed"), await page.getByTestId("calendar-view-week").getAttribute("aria-pressed"), await page.locator(".cal-day").count()]
      await press(page.getByTestId("calendar-view-week"))
      const weekPressed = [await page.getByTestId("calendar-view-month").getAttribute("aria-pressed"), await page.getByTestId("calendar-view-week").getAttribute("aria-pressed"), await page.locator(".cal-day").count()]
      expect(monthPressed[0] === "true" && monthPressed[1] === "false" && monthPressed[2] > 7 && weekPressed[0] === "false" && weekPressed[1] === "true" && weekPressed[2] === 7, step("P40: the Month and Week icons switch the Calendar and show which one is open"), JSON.stringify({ monthPressed, weekPressed }))
      await p40Shot("calendar-week-light")
      await press(page.getByTestId("calendar-view-month"))

      // -- Tasks: New task from the bar --
      await tab("tasks")
      const taskRows = () => page.locator(".trow:not(.oneoff-head)").count()
      const rowsBefore = await taskRows()
      await press(page.locator('.topbar [data-act="addtask"]'))
      const sheetOpen = await page.getByTestId("sheet").isVisible()
      await press(page.getByTestId("sheet").locator('[data-act="close"]'))
      await settle()
      const rowsAfter = await taskRows()
      await press(page.getByTestId("undo"))
      await settle()
      expect(sheetOpen && rowsAfter === rowsBefore + 1 && await taskRows() === rowsBefore, step("P40: New task in the bar opens the Edit panel on a new task, and Undo takes the task back"), `${rowsBefore} ${rowsAfter} ${await taskRows()}`)
      if (!phone) {
        // The Mac keeps List and Table in the bar. New task adds a row to the Table.
        await press(page.getByTestId("tasks-view-table"))
        await page.getByTestId("task-table").waitFor()
        const tableOn = [await page.getByTestId("tasks-view-table").getAttribute("aria-pressed"), await page.getByTestId("tasks-view-list").getAttribute("aria-pressed")]
        const tableRows = () => page.locator(".tt-row:not(.oneoff)").count()
        const before = await tableRows()
        await press(page.getByTestId("tt-add-top"))
        await settle()
        const added = await tableRows()
        const focused = await page.evaluate(() => document.activeElement?.dataset?.cell ?? "")
        await press(page.getByTestId("undo"))
        await settle()
        expect(tableOn.join() === "true,false" && added === before + 1 && focused === "name" && await tableRows() === before && await page.locator(".topbar .th, .task-table-view .th").count() === 0, step("P40: in the Table, New task in the bar adds a row with the cursor in its name, and Undo takes it back"), JSON.stringify({ tableOn, before, added, focused }))
        await p40Shot("tasks-table-light")
        await press(page.getByTestId("tasks-view-list"))
        expect(await page.getByTestId("task-table").count() === 0 && await page.getByTestId("tasks-view-list").getAttribute("aria-pressed") === "true", step("P40: the List icon in the bar brings the List back"))
      } else {
        expect(await page.getByTestId("tasks-view").count() === 0 && await page.getByTestId("tt-add-top").count() === 0, step("P40: the phone bar has no List and Table switch"))
      }

      // -- Pending: the phone button sits in the bar, the Mac has the square only --
      for (const key of ["main", "day"]) {
        await tab(key)
        await settle()
        if (phone) {
          const button = page.getByTestId("pending-toolbar-btn")
          if (await button.getAttribute("aria-expanded") === "true") { await press(button); await settle() }
          const closed = [await button.count(), await button.getAttribute("aria-expanded"), await pendingFloat().count()]
          await press(button)
          await pendingFloat().waitFor()
          const opened = [await button.getAttribute("aria-expanded"), await pendingFloat().count()]
          await p40Shot(`pending-open-${key}-light`)
          await press(button)
          await settle()
          const folded = [await button.getAttribute("aria-expanded"), await pendingFloat().count()]
          expect(closed.join() === "1,false,0" && opened.join() === "true,1" && folded.join() === "false,0" && await page.locator(".view .pending-toolbar").count() === 0, step(`P40: the Pending button in the ${key} bar opens and folds the floating panel`), JSON.stringify({ closed, opened, folded }))
        } else {
          expect(await page.getByTestId("pending-toolbar-btn").count() === 0 && await page.locator('.topbar [data-act="pending-toggle"]').count() === 0, step(`P40: the Mac ${key} bar has no Pending button`))
        }
      }

      // -- the points pill on Daily matches the day --
      await tab("day")
      await settle()
      const todayPill = [await pillText(), await page.getByTestId("day-points").getAttribute("class"), await page.getByTestId("day-points").getAttribute("title"), (await page.getByTestId("day-points").textContent()).trim()]
      expect(todayPill[0] === "+25" && todayPill[1].includes("pos") && todayPill[2] === "Net points of this day" && todayPill[3] === "+25 points", step("P40: the Daily bar shows +25 for today, with the title Net points of this day"), JSON.stringify(todayPill))
      await tab("calendar")
      const todayNet = await text(page.getByTestId("calendar-net"))
      await tab("day")
      await press(page.locator('[data-act="day-move"][data-v="-1"]'))
      await settle()
      const dayBefore = [await pillText(), await page.getByTestId("day-points").getAttribute("class")]
      await tab("calendar")
      const yesterdayNet = await text(page.getByTestId("calendar-net"))
      expect(todayNet === "+25" && yesterdayNet === "−30" && dayBefore[0] === "−30" && dayBefore[1].includes("neg"), step("P40: the pill and the Calendar show the same net for today (+25) and for yesterday (−30, red)"), JSON.stringify({ todayNet, yesterdayNet, dayBefore }))
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      await settle()
      expect(await pillText() === "+25", step("P40: Today brings the pill back to +25"), await pillText())
      await p40Shot("bar-daily-light-again")

      // -- Compact and Large: the slot buttons follow the row size (Mac 20 and 28, phone 28) --
      for (const [size, mac] of [["compact", 20], ["large", 28]]) {
        await settings()
        await press(page.locator(`[data-act="row-size"][data-v="${size}"]`))
        await tab("calendar")
        const small = await slotNow()
        await tab("day")
        const dayPill = await slotNow()
        const want = phone ? 28 : mac
        expect(small.sizes.every((v) => v === `${want}x${want}`) && dayPill.pill.every((h) => h === want) && small.inside && dayPill.inside && small.old === 0, step(`P40: with ${size} rows the slot icons are ${want}px and the pill has the same height`), JSON.stringify({ small: small.sizes, pill: dayPill.pill }))
        if (size === "large") await p40Shot("bar-daily-large-light")
      }
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))

      // -- dark --
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("day")
      await p40Shot("bar-daily-dark")
      await tab("calendar")
      await p40Shot("bar-calendar-dark")
      await tab("tasks")
      await p40Shot("bar-tasks-dark")

      // -- the narrow phone: 360 px and 150% zoom, one line, with and without the update button --
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await press(page.locator('[data-act="settings-close"]'))
        const narrowFit = () => page.evaluate(() => {
          const bar = document.querySelector(".topbar"), b = bar.getBoundingClientRect()
          const parts = () => [...bar.children].filter((el) => getComputedStyle(el).display !== "none" && !el.classList.contains("top-title")).flatMap((el) => el.classList.contains("top-slot") ? [...el.children].flatMap((k) => k.matches(".ibg") ? [...k.children] : [k]) : [el]).map((el) => el.getBoundingClientRect())
          const undo = bar.querySelector('[data-act="undo"]').getBoundingClientRect()
          const fit = () => { const rs = parts(); return rs.every((r) => r.left >= b.left - 0.5 && r.right <= b.right + 0.5) && bar.scrollWidth <= bar.clientWidth && document.body.scrollWidth <= innerWidth && b.height <= undo.height + 20 && rs.every((r) => Math.abs((r.top + r.bottom) / 2 - (b.top + b.bottom) / 2) < 4) }
          const plain = fit()
          // The reserve for the update button: one more icon button, like the cog, before the cog.
          const cog = bar.querySelector('[data-act="settings"]')
          const copy = cog.cloneNode(true)
          copy.removeAttribute("data-act")
          copy.removeAttribute("data-testid")
          cog.before(copy)
          const withUpdate = fit()
          copy.remove()
          return { plain, withUpdate, h: Math.round(b.height), ib: Math.round(undo.width), date: getComputedStyle(document.querySelector('[data-testid="top-date"]')).display, word: getComputedStyle(document.querySelector(".top-sync-word")).display }
        })
        for (const theme of ["light", "dark"]) {
          await settings()
          await press(page.locator(`[data-act="theme"][data-v="${theme}"]`))
          await press(page.locator('[data-act="settings-close"]'))
          const results = {}
          for (const key of ["main", "day", "calendar", "tasks", "stats"]) {
            await tab(key)
            await settle()
            results[key] = await narrowFit()
          }
          expect(Object.values(results).every((r) => r.plain && r.withUpdate && r.ib === 42 && r.date === "none" && r.word === "none"), step(`P40: at 360 px and 150% the ${theme} bar of every tab fits on one line, also with the update button`), JSON.stringify(results))
          await tab("day")
          await p40Shot(`narrow-daily-${theme}-150`)
          await tab("calendar")
          await p40Shot(`narrow-calendar-${theme}-150`)
        }
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await press(page.locator('[data-act="settings-close"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }

    // ---- P42: Erase forever from the card menu, with one Undo step (Q-A 42.8, Q-A 43.2) ----
    {
      const p42Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p42-${label}-${name}.png`) })
      await page.clock.setFixedTime(new Date("2026-11-15T14:30:00-05:00"))
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      const NAME = "Zebra Quartz Test", GROUP = "Zebra Quartz Group", KID = "Zebra Quartz Kid", GONE = "Zebra Quartz Gone", ONE = "Zebra Quartz Parcel"
      // Two rounds. Round 2 starts today at 06:00. Today the Main total is 40: Test +20, Keeper +10, Gone +5, Kid +5.
      const seed = () => page.evaluate(([NAME, GROUP, KID, GONE, ONE]) => {
        const at = (back, h, m) => new Date(2026, 10, 15 - back, h, m, 0).getTime()
        const r1 = at(10, 8, 0)
        const task = (id, name, value, extra = {}) => ({ id, name, value, parentId: null, state: "active", created: r1, order: 0, icon: "spark", color: "#1f4fbf", goal: null, tags: [], ...extra })
        const tap = (id, taskId, value, time) => ({ id, taskId, value, time, deviceId: "check-mac", device: "Mac", mark: "none" })
        const row = (id, kind, text, time, extra = {}) => ({ id, time, deviceId: "check-mac", device: "Mac", kind, text, ...extra })
        window.__xhabitCheck.seedStats({
          tasks: [task("p42-test", NAME, 20, { order: 1 }), task("p42-keep", "Keeper", 10, { order: 2 }), task("p42-grp", GROUP, null, { order: 3 }), task("p42-kid", KID, 5, { parentId: "p42-grp" }), task("p42-gone", GONE, 5, { state: "deleted", order: 4 }), task("p42-one", ONE, 0, { oneOff: true, order: 5 })],
          taps: [tap("p42-ta", "p42-test", 20, at(5, 9, 0)), tap("p42-tb", "p42-test", 20, at(4, 9, 0)), tap("p42-tc", "p42-test", 20, at(0, 9, 0)), tap("p42-ka", "p42-keep", 10, at(0, 10, 0)), tap("p42-ga", "p42-gone", 5, at(0, 11, 0)), tap("p42-kida", "p42-kid", 5, at(3, 9, 0)), tap("p42-kidb", "p42-kid", 5, at(0, 12, 0))],
          rounds: [{ id: "p42-r1", number: 1, start: r1, goal: 10000 }, { id: "p42-r2", number: 2, start: at(0, 6, 0), goal: 10000 }], tags: {},
          focus: [{ id: "p42-f1", taskId: "p42-test", minutes: 25, end: at(0, 9, 30), how: "done", deviceId: "check-mac", device: "Mac" }],
          alerts: { streak: { on: true, time: "20:00" }, focus: true, goal: true, record: false, tasks: [{ id: "p42-rem-a", taskId: "p42-test", time: "21:00", days: [1, 2, 3, 4, 5], skip: true }, { id: "p42-rem-k", taskId: "p42-keep", time: "08:00", days: [1], skip: false }] },
          pending: { "rows:p:root": ["p42-test", "p42-keep"], "rows:p:p42-grp": ["p42-kid"], "rows:oneoff": ["p42-one"] },
          // The rows of Test: 3 tap rows by tap id, 2 old rows by name, 1 new row by task id, 1 focus row, 1 reminder row = 8.
          log: [
            row("p42-l-ta", "tap", "+20 " + NAME, at(5, 9, 0), { tapId: "p42-ta" }), row("p42-l-tb", "tap", "+20 " + NAME, at(4, 9, 0), { tapId: "p42-tb" }), row("p42-l-tc", "tap", "+20 " + NAME, at(0, 9, 0), { tapId: "p42-tc" }),
            row("p42-l-old1", "edit", NAME + ": value", at(0, 9, 5)), row("p42-l-old2", "tap", "+20 " + NAME, at(0, 9, 6)),
            row("p42-l-new", "hide", NAME + ": hidden", at(0, 9, 7), { taskId: "p42-test" }), row("focus-p42-f1", "focus", "Focus 25 min, " + NAME, at(0, 9, 30)),
            row("p42-l-rem", "setting", "Task reminder added: " + NAME + " 21:00 Mon to Fri, skip if done", at(0, 9, 8), { taskId: "p42-test" }),
            // Rows that stay.
            row("p42-l-k1", "edit", "Keeper: value", at(0, 9, 9)), row("p42-l-k2", "tap", "+10 Keeper", at(0, 10, 0), { tapId: "p42-ka" }), row("p42-l-w", "setting", "Weather place Zebra City", at(0, 9, 10)),
            // Gone (deleted task): 2 rows. Group and Kid: 4 rows.
            row("p42-l-ga", "tap", "+5 " + GONE, at(0, 11, 0), { tapId: "p42-ga" }), row("p42-l-g2", "delete", GONE + ": deleted", at(0, 11, 1), { taskId: "p42-gone" }),
            row("p42-l-kida", "tap", "+5 " + KID, at(3, 9, 0), { tapId: "p42-kida" }), row("p42-l-kidb", "tap", "+5 " + KID, at(0, 12, 0), { tapId: "p42-kidb" }), row("p42-l-kadd", "add", KID + " in " + GROUP, at(0, 12, 1)), row("p42-l-grp", "add", GROUP, at(0, 12, 2)),
          ],
        })
      }, [NAME, GROUP, KID, GONE, ONE])
      await seed()
      await settle()
      const menu = page.getByTestId("row-menu")
      const dialog = page.getByTestId("erase-dialog")
      const counts = () => page.evaluate(() => window.__xhabitCheck.docCounts())
      const mentions = (text) => page.evaluate((t) => window.__xhabitCheck.docMentions(t), text)
      // Right-click on the Mac. A hold of 520 ms and a lift on the phone (Q-A 30.2).
      const openMenuOn = async (locator) => {
        await waitToast()
        await bringIn(locator)
        if (phone) {
          const p = await center(locator)
          await touch("touchStart", [p])
          await page.waitForTimeout(520)
          await touch("touchEnd", [])
        } else await locator.click({ button: "right" })
        await menu.waitFor({ timeout: 3000 }).catch(() => {})
        return menu.isVisible()
      }
      const labels = async () => (await menu.locator('[role="menuitem"]').allTextContents()).map((t) => t.trim())
      // The saved updates of this device, as text. A name in any update shows up in it.
      const idbHas = (names) => page.evaluate(async (list) => {
        const db = await new Promise((res, rej) => { const r = indexedDB.open("x-habit"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        const rows = await new Promise((res, rej) => { const q = db.transaction("updates", "readonly").objectStore("updates").getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
        db.close()
        const text = rows.map((u) => { let s = ""; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return s }).join("\n")
        return { records: rows.length, ...Object.fromEntries(list.map((n) => [n, text.includes(n)])) }
      }, names)
      // The store is compacted a moment after the erase. Wait until the names are gone, or give up after 6 s.
      const idbGone = async (names) => {
        let last = await idbHas(names)
        for (let i = 0; i < 24 && names.some((n) => last[n]); i++) { await page.waitForTimeout(250); last = await idbHas(names) }
        return last
      }
      const askDialog = async (locator, from) => {
        if (!await openMenuOn(locator)) throw new Error(`no menu on ${from}`)
        await press(menu.locator('[data-act="m-erase"]'))
        await dialog.waitFor({ timeout: 3000 })
      }
      const confirmLines = () => dialog.locator("li").evaluateAll((els) => els.map((el) => `${el.dataset.count}=${el.textContent.trim()}`))
      const outside = async () => { if (phone) await page.touchscreen.tap(3, 3); else await page.mouse.click(3, 3); await settle() }
      const closePendingOnPhone = async () => { if (phone && await pendingRoot().isVisible()) await press(pendingRoot().locator('[data-act="pending-close"]')) }
      const mainTotal = async () => { await tab("main"); return total() }
      // The rows of one task in the Pending panel. The panel is docked on a wide Mac and floats on the phone.
      const pendingCount = async (id) => {
        await tab("main")
        await openPending()
        const n = await pendingRoot().locator(`.pending-row[data-task-id="${id}"]`).count()
        await closePendingOnPhone()
        return n
      }

      // -- the menu item --
      await tab("main")
      expect(await total() === "40", step("P42: the seeded Main total is 40"), await total())
      // Start focus on the task, so that the erase also has a running timer to remove.
      expect(await openMenuOn(row(NAME).locator(".nm b")), step("P42: a card menu opens on a Main row"))
      await press(menu.locator('[data-act="m-focus"]'))
      await page.getByTestId("focus-strip").waitFor()
      const before = await counts()
      expect(before.tasks === 6 && before.taps === 7 && before.timers === 1 && before.focus === 1 && before.reminders === 2 && before.pending === 3 && before.log === 17, step("P42: the seeded data holds 6 tasks, 7 taps, 1 timer, 1 focus block, 2 reminders, 3 Pending lists and 17 log rows"), JSON.stringify(before))
      expect(await openMenuOn(row(NAME).locator(".nm b")), step("P42: the menu opens again"))
      const items = await labels()
      const erase = menu.locator('[data-testid="menu-erase"]')
      const look = await page.evaluate(() => {
        const e = document.querySelector('[data-testid="menu-erase"]'), d = document.querySelector('[data-testid="menu-delete"]')
        return { color: getComputedStyle(e).color === getComputedStyle(d).color, sep: e.classList.contains("sep") && getComputedStyle(e, "::before").borderTopWidth === "1px", last: e === e.parentElement.lastElementChild }
      })
      expect(JSON.stringify(items) === JSON.stringify(["Edit", "Add subtask", "Pause focus", "Hide from Main", "Archive", "Delete (keeps points)", "Erase forever\u2026"]) && look.color && look.sep && look.last && await erase.locator("svg").count() === 1, step("P42: Erase forever is the last item of the card menu, in red, after a divider, with an icon"), JSON.stringify({ items, look }))
      await p42Shot("menu-light")

      // -- the confirm window --
      await press(erase)
      await dialog.waitFor()
      const win = await page.evaluate(() => {
        const d = document.querySelector('[data-testid="erase-dialog"]'), b = d.getBoundingClientRect()
        const ok = document.querySelector('[data-testid="erase-ok"]'), cancel = document.querySelector('[data-testid="erase-cancel"]')
        const box = (el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}` }
        const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom }
        return {
          title: document.querySelector('[data-testid="erase-title"]').textContent, warning: document.querySelector('[data-testid="erase-warning"]').textContent,
          focus: document.activeElement?.dataset?.testid, cancel: box(cancel), ok: box(ok), noText: cancel.textContent.trim() === "" && ok.textContent.trim() === "", named: ok.getAttribute("aria-label") === "Erase forever" && cancel.getAttribute("aria-label") === "Cancel",
          cancelFirst: cancel.getBoundingClientRect().right <= ok.getBoundingClientRect().left, pos: [cancel, ok].map((el) => `${Math.round(el.getBoundingClientRect().left)}-${Math.round(el.getBoundingClientRect().right)}`).join(" "), inside: inside(ok) && inside(cancel), fits: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight,
          okRed: getComputedStyle(ok).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue("--neg").trim() || getComputedStyle(ok).backgroundColor !== getComputedStyle(cancel).backgroundColor, modal: document.querySelector("dialog.erase-dialog").matches(":modal"),
        }
      })
      const lines = await confirmLines()
      const ib = phone ? 28 : 24
      expect(win.title === `Erase "${NAME}" and all its data?` && JSON.stringify(lines) === JSON.stringify(["taps=3 taps, worth +60 points in 2 rounds", "focus=1 focus block, 1 reminder", "log=8 click-log rows"]), step("P42: the confirm window names the task and counts the taps (all rounds), points, rounds, focus blocks, reminders and log rows"), JSON.stringify({ title: win.title, lines }))
      expect(win.warning === "Round totals change. Undo brings it back until you close the app." && win.modal, step("P42: the confirm window warns that totals change and says that Undo brings it back"), win.warning)
      expect(win.focus === "erase-cancel" && win.cancelFirst && win.noText && win.named && win.inside && win.fits && win.cancel === `${ib}x${ib}` && win.ok === `${ib}x${ib}` && win.okRed, step(`P42: the window has two ${ib}px icon buttons, cancel at the left with the focus and a red erase at the right, no text`), JSON.stringify(win))
      await p42Shot("confirm-light")

      // -- cancel, Esc and a click outside keep everything --
      await press(page.getByTestId("erase-cancel"))
      await settle()
      const afterCancel = [await dialog.count(), JSON.stringify(await counts()) === JSON.stringify(before), await row(NAME).count(), await total()]
      await askDialog(row(NAME).locator(".nm b"), "Esc")
      await page.keyboard.press("Escape")
      await settle()
      const afterEsc = [await dialog.count(), JSON.stringify(await counts()) === JSON.stringify(before), await row(NAME).count()]
      await askDialog(row(NAME).locator(".nm b"), "outside")
      await outside()
      const afterOutside = [await dialog.count(), JSON.stringify(await counts()) === JSON.stringify(before), await row(NAME).count()]
      expect(afterCancel.join() === "0,true,1,40" && afterEsc.join() === "0,true,1" && afterOutside.join() === "0,true,1", step("P42: Cancel, Esc and a click outside the window close it and change nothing"), JSON.stringify({ afterCancel, afterEsc, afterOutside }))

      // -- what the screens show before the erase --
      await tab("stats")
      const roundsBefore = await text(page.getByTestId("round-history"))
      const logBefore = await page.getByTestId("click-log").locator(".log-row").filter({ hasText: NAME }).count()
      await tab("calendar")
      const netBefore = await text(page.getByTestId("calendar-net"))
      const pendingBefore = await pendingCount("p42-test")
      const savedBefore = await idbHas([NAME, GROUP])
      expect(logBefore === 6 && netBefore === "+40" && pendingBefore === 1 && savedBefore[NAME] === true, step("P42: before the erase the name shows in the Stats log (6 rows in this round), Calendar (+40), Pending and the saved updates"), JSON.stringify({ logBefore, netBefore, pendingBefore, savedBefore }))

      // -- erase --
      await tab("main")
      await askDialog(row(NAME).locator(".nm b"), "erase")
      await press(page.getByTestId("erase-ok"))
      await settle()
      const toastNow = await text(toast)
      const after = await counts()
      const stillThere = await page.evaluate(() => document.querySelector('[data-testid="focus-strip"]') !== null)
      expect(await dialog.count() === 0 && await row(NAME).count() === 0 && await total() === "20" && toastNow.includes(`Erased ${NAME} forever`) && await page.getByTestId("toast-undo").isVisible(), step("P42: Erase removes the row from Main, the total goes from 40 to 20 and the message offers Undo"), JSON.stringify({ toastNow, total: await total() }))
      expect(after.tasks === 5 && after.taps === 4 && after.timers === 0 && after.focus === 0 && after.reminders === 1 && after.pending === 3 && after.log === 9 && !stillThere, step("P42: the document lost the task, 3 taps, the timer, the focus block, 1 reminder and 8 log rows, and the focus strip is gone"), JSON.stringify({ after, stillThere }))
      expect(!await mentions(NAME) && !await mentions("p42-test") && !await mentions("p42-tc") && await mentions("Keeper") && await mentions("p42-ka"), step("P42: no live record holds the name, the task id or a tap id of the erased task, and the other task is untouched"))
      await p42Shot("after-erase-light")

      // -- every screen --
      await tab("tasks")
      const shown = {}
      for (const f of ["active", "hidden", "archived", "deleted"]) {
        await press(page.locator(`[data-act="filter"][data-v="${f}"]`))
        shown[f] = await page.locator(`.trow[data-name="${NAME}"]`).count()
      }
      await press(page.locator('[data-act="filter"][data-v="active"]'))
      await tab("day")
      const dayBlocks = [await page.locator('.day-event[data-tap-id="p42-tc"]').count(), await page.locator('.day-event[data-tap-id="p42-ka"]').count()]
      await tab("calendar")
      const netAfter = await text(page.getByTestId("calendar-net"))
      const pendingAfter = await pendingCount("p42-test")
      await tab("stats")
      const roundsAfter = await text(page.getByTestId("round-history"))
      const logAfter = await page.getByTestId("click-log").locator(".log-row").filter({ hasText: NAME }).count()
      const statsText = await page.locator(".view").innerText()
      expect(Object.values(shown).every((n) => n === 0) && dayBlocks.join() === "0,1" && netAfter === "+20" && pendingAfter === 0 && logAfter === 0 && roundsAfter !== roundsBefore && !statsText.includes(NAME), step("P42: after the erase the task shows in no Tasks filter, Daily, Calendar (+20), Pending or Stats, and the round list changed"), JSON.stringify({ shown, dayBlocks, netAfter, pendingAfter, logAfter, sameRounds: roundsAfter === roundsBefore }))
      await p42Shot("stats-after-erase-light")

      // -- no copy in the app storage --
      const savedAfter = await idbGone([NAME])
      expect(savedAfter[NAME] === false, step("P42: after the erase the saved updates of this device hold no copy of the task name"), JSON.stringify(savedAfter))

      // -- Undo --
      // The message with its Undo button leaves after 5 seconds, so Undo is the button of the top bar. The message itself was checked above.
      await tab("main")
      await press(page.getByTestId("undo"))
      await settle()
      const undone = await counts()
      const same = Object.keys(before).every((k) => k === "log" ? undone.log === before.log + 1 : undone[k] === before[k])
      const kindsUndo = await page.evaluate(() => window.__xhabitCheck.logKinds().slice(-1)[0])
      expect(await row(NAME).count() === 1 && await row(NAME).getAttribute("data-id") === "p42-test" && await total() === "40" && same && kindsUndo === "undo" && await mentions(NAME) && await page.getByTestId("focus-strip").isVisible(), step("P42: Undo brings back the same task id, its taps, timer, focus block, reminder, Pending place and log rows, the total is 40, and one Undo row is added"), JSON.stringify({ before, undone, kindsUndo }))
      await p42Shot("after-undo-light")
      await tab("stats")
      const undoRow = await page.getByTestId("click-log").locator('.log-row[data-kind="undo"]').first().textContent()
      expect(undoRow.includes("Undo: Erase forever") && !undoRow.includes(NAME) && await page.getByTestId("click-log").locator(".log-row").filter({ hasText: NAME }).count() === 6, step("P42: the Undo row reads Undo: Erase forever with no task name, and the 6 log rows of this round are back"), undoRow.replace(/\s+/g, " ").trim())
      expect((await idbHas([NAME]))[NAME] === true, step("P42: the restored task is saved on this device again"))

      // -- Redo --
      await tab("main")
      await press(page.getByTestId("redo"))
      await settle()
      const redone = await counts()
      const lastKind = await page.evaluate(() => window.__xhabitCheck.logKinds().slice(-1)[0])
      const redoRow = await page.evaluate((n) => window.__xhabitCheck.docMentions(n), NAME)
      expect(await row(NAME).count() === 0 && await total() === "20" && redone.tasks === 5 && redone.taps === 4 && redone.timers === 0 && redone.log === after.log + 2 && lastKind === "redo" && !redoRow, step("P42: Redo erases the task again, and the log gets one Redo row that names no task"), JSON.stringify({ redone, after, lastKind }))
      expect((await idbGone([NAME]))[NAME] === false, step("P42: after Redo the saved updates hold no copy of the name again"))

      // -- a deleted task --
      await tab("tasks")
      await press(page.locator('[data-act="filter"][data-v="deleted"]'))
      await askDialog(page.locator(`.trow[data-name="${GONE}"] .nm b`), "deleted")
      const goneLines = await confirmLines()
      expect(JSON.stringify(goneLines) === JSON.stringify(["taps=1 tap, worth +5 points in 1 round", "focus=0 focus blocks, 0 reminders", "log=2 click-log rows"]), step("P42: the menu of a deleted task has Erase forever, and the window counts its tap and rows"), JSON.stringify(goneLines))
      await press(page.getByTestId("erase-ok"))
      await settle()
      await press(page.locator('[data-act="filter"][data-v="active"]'))
      const afterGone = await counts()
      expect(await page.locator(`.trow[data-name="${GONE}"]`).count() === 0 && afterGone.tasks === 4 && afterGone.taps === 3 && await mainTotal() === "15", step("P42: Erase on a deleted task removes it and its points (the Main total goes 20 to 15)"), JSON.stringify({ afterGone, total: await total() }))

      // -- a group --
      await tab("tasks")
      await askDialog(page.locator(`.trow[data-name="${GROUP}"] .nm b`), "group")
      const groupLines = await confirmLines()
      expect(JSON.stringify(groupLines) === JSON.stringify(["children=1 task inside it", "taps=2 taps, worth +10 points in 2 rounds", "focus=0 focus blocks, 0 reminders", "log=4 click-log rows"]), step("P42: the window of a group also counts the tasks inside it"), JSON.stringify(groupLines))
      await press(page.getByTestId("erase-ok"))
      await settle()
      const afterGroup = await counts()
      expect(await page.locator(`.trow[data-name="${GROUP}"], .trow[data-name="${KID}"]`).count() === 0 && afterGroup.tasks === 2 && afterGroup.taps === 1 && afterGroup.pending === 2 && await mainTotal() === "10" && !await mentions(GROUP) && !await mentions(KID), step("P42: Erase on a group removes it, its item, their taps, rows and Pending list (the Main total goes 15 to 10)"), JSON.stringify(afterGroup))

      // -- a one-off task --
      await tab("tasks")
      await askDialog(page.locator(`.trow.oneoff[data-name="${ONE}"] .nm b`), "one-off")
      const oneLines = await confirmLines()
      await press(page.getByTestId("erase-ok"))
      await settle()
      const afterOne = await counts()
      expect(oneLines[0] === "taps=0 taps, worth +0 points in 0 rounds" && await page.locator(`.trow[data-name="${ONE}"]`).count() === 0 && afterOne.tasks === 1 && afterOne.pending === 1, step("P42: Erase on a one-off task works and drops its Pending list"), JSON.stringify({ oneLines, afterOne }))
      const savedAll = await idbGone([NAME, GROUP, KID, GONE, ONE])
      expect([NAME, GROUP, KID, GONE, ONE].every((n) => savedAll[n] === false), step("P42: after all erases the saved updates of this device hold none of the five erased names"), JSON.stringify(savedAll))

      // -- dark --
      await seed()
      await settle()
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("main")
      await openMenuOn(row(NAME).locator(".nm b"))
      await p42Shot("menu-dark")
      await press(menu.locator('[data-act="m-erase"]'))
      await dialog.waitFor()
      await p42Shot("confirm-dark")
      await press(page.getByTestId("erase-cancel"))
      await settle()

      // -- the narrow phone: 360 px and 150% zoom --
      if (phone) {
        await page.setViewportSize({ width: 360, height: 780 })
        await settings()
        await setZoom(150)
        await press(page.locator('[data-act="settings-close"]'))
        for (const theme of ["dark", "light"]) {
          await settings()
          await press(page.locator(`[data-act="theme"][data-v="${theme}"]`))
          await press(page.locator('[data-act="settings-close"]'))
          await tab("main")
          await openMenuOn(row(NAME).locator(".nm b"))
          const menuBox = await menu.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight })
          await p42Shot(`narrow-menu-${theme}-150`)
          await press(menu.locator('[data-act="m-erase"]'))
          await dialog.waitFor()
          const narrow = await page.evaluate(() => {
            const d = document.querySelector('[data-testid="erase-dialog"]').getBoundingClientRect()
            const ok = document.querySelector('[data-testid="erase-ok"]').getBoundingClientRect(), cancel = document.querySelector('[data-testid="erase-cancel"]').getBoundingClientRect()
            return { fits: d.left >= 0 && d.right <= innerWidth && d.top >= 0 && d.bottom <= innerHeight, buttons: ok.right <= d.right && cancel.left >= d.left && ok.bottom <= d.bottom, page: document.body.scrollWidth <= innerWidth, size: `${Math.round(ok.width)}x${Math.round(ok.height)}` }
          })
          await p42Shot(`narrow-confirm-${theme}-150`)
          expect(menuBox && narrow.fits && narrow.buttons && narrow.page && narrow.size === "42x42", step(`P42: at 360 px and 150% the ${theme} menu and confirm window fit the screen`), JSON.stringify({ menuBox, narrow }))
          await press(page.getByTestId("erase-cancel"))
          await settle()
        }
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await press(page.locator('[data-act="settings-close"]'))
        await page.setViewportSize({ width: 393, height: 851 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
    }
    // ---- P41: Main shows small cards of Daily, Calendar and Stats (Q-A 42.7, Q-A 43.4) ----
    {
      const p41Shot = (name) => page.screenshot({ path: path.join(LOG_DIR, `p41-${label}-${name}.png`) })
      const num = (text) => Number(String(text).replace("\u2212", "-").replace("+", "").replace(/,/g, ""))
      const pressAt = (locator, position) => (phone ? locator.tap({ position }) : locator.click({ position }))
      await page.clock.setFixedTime(new Date("2026-11-18T14:30:00-05:00"))
      await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      await settings()
      await press(page.locator('[data-act="sizes-reset"]'))
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
      // Wednesday 18 Nov. Round 1 holds three old taps (Sat to Mon). Round 2 starts on Tuesday 00:00.
      // Tuesday: +20 -30 = -10. Today: +10 +20 +30 -5 +15 = +70. Best streak 2 days (Tue, Wed). Tags: mind +45, health +30.
      await page.evaluate(() => {
        const at = (day, h, m) => new Date(2026, 10, 18 + day, h, m, 0).getTime()
        const start = at(-9, 8, 0)
        const task = (id, name, value, color, tags) => ({ id, name, value, parentId: null, state: "active", created: start, order: 0, icon: "spark", color, goal: null, tags })
        const tap = (id, taskId, value, time, end) => ({ id, taskId, value, time, ...(end ? { end } : {}), deviceId: "check-mac", device: "Mac", mark: "none" })
        window.__xhabitCheck.seedStats({
          tasks: [task("p41-run", "Run", 20, "#16824b", ["health"]), task("p41-read", "Read", 30, "#1f4fbf", ["mind"]), task("p41-sugar", "Sugar", -5, "#d0222f", ["health"]), task("p41-walk", "Walk", 15, "#c26c00", ["health", "mind"])],
          taps: [
            tap("p41-o1", "p41-run", 20, at(-4, 9, 0)), tap("p41-o2", "p41-run", 20, at(-3, 9, 0)), tap("p41-o3", "p41-run", 20, at(-2, 9, 0)),
            tap("p41-t1", "p41-run", 20, at(-1, 9, 0)), tap("p41-t2", "p41-sugar", -30, at(-1, 12, 0)),
            tap("p41-a", "p41-run", 10, at(0, 4, 30)), tap("p41-b", "p41-run", 20, at(0, 8, 15), at(0, 8, 35)), tap("p41-c", "p41-read", 30, at(0, 10, 0), at(0, 11, 0)), tap("p41-d", "p41-sugar", -5, at(0, 12, 40), at(0, 12, 50)), tap("p41-e", "p41-walk", 15, at(0, 13, 10), at(0, 13, 40)),
          ],
          rounds: [{ id: "p41-r1", number: 1, start, goal: 10000 }, { id: "p41-r2", number: 2, start: at(-1, 0, 0), goal: 10000 }],
          tags: { health: "#0f8a3c", mind: "#8b4fe0" }, log: [],
        })
      })
      await settle()
      const cards = page.getByTestId("main-cards")
      const counts = () => page.evaluate(() => window.__xhabitCheck.docCounts())
      const geom = () => page.evaluate(() => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
        const r = (el) => el.getBoundingClientRect()
        const wrap = document.querySelector('[data-testid="main-cards"]')
        const view = document.querySelector(".view"), vr = r(view), w = r(wrap)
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
          rows: document.querySelectorAll(".main-list .row").length,
          wrapRem: +(w.height / rem).toFixed(2), cardRem: cs.map((c) => +(c.box.height / rem).toFixed(2)).join("/"),
          rowBottom: row ? Math.round(r(row).bottom) : -1, innerH: innerHeight, innerW: innerWidth, bodySW: document.documentElement.scrollWidth,
        }
      })

      // -- where the cards sit, and what they leave as it was --
      const g = await geom()
      expect(g.ids === (phone ? "mini-day,mini-calendar" : "mini-day,mini-calendar,mini-stats") && g.below && g.above && g.rows === 4 && g.page, step(`P41: Main shows ${phone ? "a Today strip and a Week strip" : "the Daily, Calendar and Stats cards"} between the header and the task table, and the four task rows stay`), JSON.stringify(g))
      expect(g.inside && g.partsInside && g.noScroll, step("P41: every part of each card sits inside the card and the card never scrolls sideways"), JSON.stringify(g))
      await p41Shot("main-light")

      // -- Daily: the strip of today --
      const daily = await page.evaluate(() => {
        const strip = document.querySelector('[data-testid="mini-strip"]'), sr = strip.getBoundingClientRect()
        const blocks = [...document.querySelectorAll('[data-testid="mini-block"]')].map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.tapId, left: (r.left - sr.left) / sr.width * 100, color: getComputedStyle(b).backgroundColor, tip: b.title } })
        const now = document.querySelector('[data-testid="mini-now"]').getBoundingClientRect()
        const pill = document.querySelector('[data-testid="mini-points"]')
        return { blocks, now: (now.left + now.width / 2 - sr.left) / sr.width * 100, points: pill ? pill.textContent : null, hdToday: document.querySelector('[data-testid="today"]').textContent, hours: document.querySelector(".mini-hours")?.textContent ?? "", total: document.querySelector('[data-testid="total"]').textContent, streak: document.querySelector('[data-testid="streak"]').textContent }
      })
      const near = (a, b, d = 1.5) => Math.abs(a - b) <= d
      const lefts = daily.blocks.map((b) => b.left)
      expect(daily.blocks.map((b) => b.id).join() === "p41-a,p41-b,p41-c,p41-d,p41-e" && near(lefts[0], 0) && near(lefts[1], 12.5) && near(lefts[2], 22.2) && near(lefts[3], 37) && near(lefts[4], 39.8), step("P41: the Today strip draws one block for each tap of today, from 06:00 to 24:00, and nothing for the old round or yesterday"), JSON.stringify(daily.blocks.map((b) => [b.id, Math.round(b.left * 10) / 10])))
      expect(daily.blocks[1].color === "rgb(22, 130, 75)" && daily.blocks[2].color === "rgb(31, 79, 191)" && daily.blocks[3].color === "rgb(208, 34, 47)" && daily.blocks[2].tip.startsWith("Read 10:00"), step("P41: each block has the color of its task and a tip with the name and the time"), JSON.stringify(daily.blocks.map((b) => [b.color, b.tip])))
      expect(near(daily.now, 47.2), step("P41: the Now line stands at 14:30 on the strip"), String(daily.now))
      expect(daily.hdToday === "+70 today" && daily.total === "60" && (phone ? daily.points === null && daily.hours === "" : daily.points === "+70" && daily.hours === "06121824"), step(`P41: ${phone ? "the phone strip has no pill and no hours" : "the Daily card shows +70 and the hours 06 12 18 24"}, and the header says +70 today`), JSON.stringify({ pill: daily.points, hours: daily.hours, today: daily.hdToday }))

      // -- Calendar: the week --
      const week = await page.evaluate(() => [...document.querySelectorAll('[data-testid="mini-week-day"]')].map((e) => ({ date: e.dataset.date, num: e.querySelector("b").textContent, today: e.getAttribute("aria-current") === "date", cls: e.className, letter: e.querySelector("small")?.textContent ?? null, wx: e.querySelectorAll('[data-testid="mini-wx"]').length })))
      const nums = week.map((c) => c.num).join(" ")
      expect(week.map((c) => c.date).join() === "2026-11-16,2026-11-17,2026-11-18,2026-11-19,2026-11-20,2026-11-21,2026-11-22" && nums === (phone ? "0 \u221210 70 \u00b7 \u00b7 \u00b7 \u00b7" : "0 \u221210 +70 \u00b7 \u00b7 \u00b7 \u00b7"), step("P41: the Week card lists Monday to Sunday with the points of each day, 0 before the round start and a dot for days to come"), `${nums} | ${week.map((c) => c.date.slice(8)).join()}`)
      expect(week.map((c) => c.today).join() === "false,false,true,false,false,false,false" && week[1].cls.includes("negative-day") && week[2].cls.includes("positive-day") && week[0].cls.includes("empty-day") && week[3].cls.includes("future") && (phone ? week.every((c) => c.letter === null) : week.map((c) => c.letter).join("") === "MTWTFSS"), step("P41: today is marked, the days use the Calendar colors, and the Mac shows the weekday letters"), JSON.stringify(week.map((c) => [c.today, c.cls.replace("mini-wd ", ""), c.letter])))
      // The same numbers as Calendar and Daily.
      await tab("calendar")
      await press(page.locator('[data-act="calendar-today"]'))
      await press(page.locator('[data-act="calendar-view"][data-v="week"]'))
      const calNet = {}
      for (const date of ["2026-11-16", "2026-11-17", "2026-11-18"]) {
        await press(page.locator(`.cal-day[data-date="${date}"]`))
        await settle()
        calNet[date] = await text(page.getByTestId("calendar-net"))
      }
      await press(page.locator('[data-act="calendar-view"][data-v="month"]'))
      expect(num(calNet["2026-11-16"]) === num(week[0].num) && num(calNet["2026-11-17"]) === num(week[1].num) && num(calNet["2026-11-18"]) === num(week[2].num), step("P41: each day of the Week card shows the same net as the Calendar day panel"), JSON.stringify(calNet))
      await tab("day")
      await press(page.locator('[data-act="day-today"]'))
      await settle()
      const dayPill = await page.getByTestId("day-points").evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(""))
      expect(num(dayPill) === 70, step("P41: the card number of today equals the points pill of Daily"), dayPill)
      await tab("main")

      // -- Stats: the best streak and the top tags (Mac) --
      if (phone) {
        expect(await page.getByTestId("mini-stats").count() === 0 && (await text(page.getByTestId("streak"))).includes("2 day streak"), step("P41: the phone has no Stats card, the header card keeps the streak"))
      } else {
        const mini = await page.evaluate(() => ({ best: document.querySelector('[data-testid="mini-best"]').textContent, tags: [...document.querySelectorAll('[data-testid="mini-tag"]')].map((e) => [e.dataset.key, e.querySelector("b").textContent, Math.round(parseFloat(e.querySelector("i").style.width))]) }))
        await tab("stats")
        const stats = await page.evaluate(() => ({ best: document.querySelector(".orange-card small").textContent, tags: [...document.querySelectorAll('[data-testid="tag-points"]')].map((e) => [e.dataset.key, e.querySelector("b").textContent]) }))
        expect(mini.best === "2 days" && stats.best === "Best 2 days" && mini.tags.map((t) => `${t[0]} ${t[1]}`).join() === "mind +45,health +30" && stats.tags.map((t) => `${t[0]} ${t[1]}`).join() === "mind +45,health +30", step("P41: the Stats card shows the best streak and the two top tags, the same as the Stats tab, and not the old round"), JSON.stringify({ mini, stats }))
        expect(mini.tags[0][2] === 100 && mini.tags[1][2] === 67, step("P41: the tag bars have the size of their points"), JSON.stringify(mini.tags))
        await tab("main")
      }

      // -- clicks: a card opens its tab, a day opens Calendar on that day, a card writes nothing --
      const before = await counts()
      await pressAt(page.getByTestId("mini-calendar"), { x: 3, y: 3 })
      await settle()
      expect(await page.getByTestId("tab-calendar").getAttribute("aria-current") === "page" && await page.getByTestId("calendar-label").isVisible(), step("P41: a click on the Calendar card opens Calendar"))
      await tab("main")
      await press(page.locator('[data-testid="mini-week-day"][data-date="2026-11-16"]'))
      await settle()
      const onMonday = await page.evaluate(() => ({ tab: document.querySelector('[data-testid="tab-calendar"]').getAttribute("aria-current"), pressed: document.querySelector('.cal-day[aria-pressed="true"]')?.dataset.date, head: document.querySelector('[data-testid="calendar-detail"] h3')?.textContent }))
      expect(onMonday.tab === "page" && onMonday.pressed === "2026-11-16" && onMonday.head === "Monday, 16 Nov 2026", step("P41: a click on a day of the Week card opens Calendar on that day"), JSON.stringify(onMonday))
      await p41Shot("calendar-day-opened")
      await tab("main")
      await press(page.getByTestId("mini-strip"))
      await settle()
      const onDaily = await page.evaluate(() => ({ tab: document.querySelector('[data-testid="tab-day"]').getAttribute("aria-current"), head: [...document.querySelectorAll('[data-testid="day-head"]')].map((e) => e.textContent).join("|") }))
      expect(onDaily.tab === "page" && onDaily.head.includes("Today, Wed 18 Nov"), step("P41: a click on the Daily card opens Daily on today, even after Calendar showed another day"), JSON.stringify(onDaily))
      await tab("main")
      // The head is a real button: the keys reach it.
      const keyed = phone ? "mini-day" : "mini-stats"
      await page.locator(`[data-testid="${keyed}"] .mini-head`).focus()
      await page.keyboard.press("Enter")
      await settle()
      expect(await page.getByTestId(`tab-${phone ? "day" : "stats"}`).getAttribute("aria-current") === "page", step(`P41: the head of the ${phone ? "Today" : "Stats"} card opens its tab with the Enter key`))
      await tab("main")
      const after = await counts()
      expect(JSON.stringify(before) === JSON.stringify(after) && await page.locator(".mini-card [draggable], .mini-card [data-drop], .mini-card input").count() === 0, step("P41: the cards write nothing, take no drops and hold no field"), JSON.stringify({ before, after }))
      const others = []
      for (const key of ["day", "calendar", "stats", "tasks"]) { await tab(key); others.push(await cards.count()) }
      await tab("main")
      expect(others.every((n) => n === 0), step("P41: the cards show on Main only"), others.join())

      // -- a tap changes the cards at once, and Undo changes them back --
      await press(page.locator('.row[data-name="Run"] [data-act="tap"]'))
      await settle()
      const tapped = await page.evaluate(() => ({ blocks: document.querySelectorAll('[data-testid="mini-block"]').length, wed: document.querySelector('[data-testid="mini-week-day"][data-date="2026-11-18"] b').textContent, hd: document.querySelector('[data-testid="today"]').textContent, pill: document.querySelector('[data-testid="mini-points"]')?.textContent ?? null }))
      expect(tapped.blocks === 6 && num(tapped.wed) === 90 && tapped.hd === "+90 today" && (phone || tapped.pill === "+90"), step("P41: a tap on Main adds a block and moves the points of today in the cards"), JSON.stringify(tapped))
      await press(page.getByTestId("undo"))
      await settle()
      const undone = await page.evaluate(() => ({ blocks: document.querySelectorAll('[data-testid="mini-block"]').length, wed: document.querySelector('[data-testid="mini-week-day"][data-date="2026-11-18"] b').textContent }))
      expect(undone.blocks === 5 && num(undone.wed) === 70, step("P41: Undo takes the block and the points back"), JSON.stringify(undone))

      // -- the Now line moves on the tick of 15 seconds, without a redraw of the table --
      // The first tick after the date jump of this block redraws the screen once, because the day changed. The second tick only moves the line.
      await page.waitForFunction(() => !document.querySelector('[data-testid="toast"]').classList.contains("on"), null, { timeout: 9000 })
      await page.clock.setFixedTime(new Date("2026-11-18T16:30:00-05:00"))
      await page.waitForFunction(() => document.querySelector('[data-testid="mini-now"]')?.style.left === "58.33%", null, { timeout: 25000 }).catch(() => {})
      await page.evaluate(() => { document.querySelector(".main-list").dataset.p41 = "same" })
      await page.clock.setFixedTime(new Date("2026-11-18T17:30:00-05:00"))
      await page.waitForFunction(() => document.querySelector('[data-testid="mini-now"]')?.style.left === "63.89%", null, { timeout: 25000 }).catch(() => {})
      const moved = await page.evaluate(() => ({ left: document.querySelector('[data-testid="mini-now"]')?.style.left, same: document.querySelector(".main-list")?.dataset.p41 }))
      expect(moved.left === "63.89%" && moved.same === "same", step("P41: the Now line moves to 17:30 on the next tick and the task table is not redrawn"), JSON.stringify(moved))
      await page.clock.setFixedTime(new Date("2026-11-18T14:30:00-05:00"))
      await tab("day")
      await tab("main")

      // -- weather: icons from the forecast that Calendar holds, no extra request --
      await settings("calendar")
      if (await page.getByTestId("weather-switch").getAttribute("aria-pressed") === "true") await press(page.getByTestId("weather-switch"))
      await tab("main")
      expect(await page.locator('[data-testid="mini-wx"]').count() === 0, step("P41: with the weather off the Week card shows no weather icon"))
      await page.evaluate(() => {
        const real = window.fetch.bind(window)
        window.__p41wx = { forecast: 0 }
        window.fetch = async (input, init) => {
          const u = new URL(typeof input === "string" ? input : input.url, location.href)
          const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
          // Da Nang, not Hue: the P32 block saved a forecast for Hue, and a saved forecast for the same place means no request.
          if (u.hostname === "geocoding-api.open-meteo.com") return json({ results: [{ name: "Da Nang", latitude: 16.05, longitude: 108.2, timezone: "Asia/Ho_Chi_Minh" }] })
          if (u.hostname === "api.open-meteo.com") {
            window.__p41wx.forecast++
            const days = [18, 19, 20, 21, 22, 23, 24].map((d) => `2026-11-${d}`)
            return json({ daily: { time: days, weather_code: [61, 0, 3, 2, 71, 95, 45], temperature_2m_max: [18, 19, 20, 17, 2, 21, 22], temperature_2m_min: [12, 11, 10, 9, -3, 14, 15], precipitation_probability_max: [60, 10, 29, 30, 80, 30, null] }, hourly: { time: [], weather_code: [], temperature_2m: [], precipitation_probability: [] } })
          }
          return real(input, init)
        }
      })
      await settings("calendar")
      await page.getByTestId("weather-place").fill("Da Nang")
      await page.getByTestId("weather-place").press("Enter")
      await page.waitForFunction(() => document.querySelector('[data-testid="weather-place-note"]')?.textContent !== "Looking up\u2026")
      // A found place turns the weather on only when nobody chose the switch before. An earlier block chose it, so press it.
      if (await page.getByTestId("weather-switch").getAttribute("aria-pressed") !== "true") await press(page.getByTestId("weather-switch"))
      await page.waitForFunction(() => document.querySelector('[data-testid="weather-switch"]')?.getAttribute("aria-pressed") === "true")
      await tab("main")
      await page.waitForFunction((isPhone) => isPhone || document.querySelectorAll('[data-testid="mini-wx"]').length === 5, phone).catch(() => {})
      const wx = await page.evaluate(() => ({ icons: [...document.querySelectorAll('[data-testid="mini-wx"]')].map((e) => e.className.replace("mini-wx ", "")), labels: [...document.querySelectorAll('[data-testid="mini-week-day"]')].map((e) => e.getAttribute("aria-label")), requests: window.__p41wx.forecast }))
      expect(phone ? wx.icons.length === 0 : wx.icons.join() === "wx-rain,wx-clear,wx-cloudy,wx-partly,wx-snow", step(`P41: with the weather on the Week card ${phone ? "keeps the phone strip free of icons" : "shows one colored icon for today and each day to come, and none for the days before"}`), wx.icons.join())
      expect(wx.labels[2].includes("Light rain, high 18\u00b0, low 12\u00b0, rain 60%") && wx.labels[3].includes("Clear sky, high 19\u00b0, low 11\u00b0"), step("P41: the name of a day gives the weather words"), wx.labels[2])
      await p41Shot("weather-light")
      await tab("calendar")
      await press(page.locator('[data-act="calendar-view"][data-v="week"]'))
      const calLabels = await page.evaluate(() => ["2026-11-18", "2026-11-19", "2026-11-20"].map((d) => document.querySelector(`.cal-day[data-date="${d}"]`)?.getAttribute("aria-label")))
      expect(calLabels.join("|") === wx.labels.slice(2, 5).join("|"), step("P41: the weather words of the cards are the ones of the Calendar cells"), JSON.stringify(calLabels))
      await tab("main")
      await tab("calendar")
      await tab("main")
      const requests = await page.evaluate(() => window.__p41wx.forecast)
      expect(requests === 1, step("P41: the cards make no weather request of their own"), String(requests))
      await settings("calendar")
      await press(page.getByTestId("weather-switch"))
      await tab("main")

      // -- dark --
      await settings()
      await press(page.locator('[data-act="theme"][data-v="dark"]'))
      await tab("main")
      const dark = await geom()
      expect(dark.inside && dark.partsInside && dark.noScroll && dark.page, step("P41: the cards fit in the dark theme"), JSON.stringify(dark))
      await p41Shot("main-dark")

      // -- Mac sizes: Compact, Normal and Large keep the cards low --
      if (!phone) {
        for (const size of ["compact", "large", "normal"]) {
          await settings()
          await press(page.locator(`[data-act="row-size"][data-v="${size}"]`))
          await tab("main")
          const s = await geom()
          expect(s.ids === "mini-day,mini-calendar,mini-stats" && s.inside && s.partsInside && s.noScroll && s.page && s.wrapRem <= 6.5 && s.rowBottom > 0 && s.rowBottom <= s.innerH, step(`P41: at the ${size} size the three cards fit, stay under 6.5 rem and leave the first task row on the screen`), JSON.stringify(s))
          await p41Shot(`main-${size}-dark`)
        }
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")

      // -- narrow rooms: the phone at 360 px and 150%, the Mac at its smallest window with Pending open --
      for (const theme of ["light", "dark"]) {
        await settings()
        await press(page.locator(`[data-act="theme"][data-v="${theme}"]`))
        await press(page.locator('[data-act="settings-close"]'))
        if (phone) await page.setViewportSize({ width: 360, height: 780 })
        else await page.setViewportSize({ width: 1060, height: 800 })
        await settings()
        await setZoom(150)
        await press(page.locator('[data-act="settings-close"]'))
        await tab("main")
        if (!phone) {
          if (await page.locator(".pending-square:not([hidden])").count()) await press(page.locator(".pending-square:not([hidden])"))
          await settle()
        }
        const n = await geom()
        expect(n.inside && n.partsInside && n.noScroll && n.page, step(`P41: at ${phone ? "360 px" : "1060 px with Pending open"} and 150% the ${theme} cards fit with no overflow`), JSON.stringify(n))
        if (phone) expect(n.cardRem.split("/").every((h) => Number(h) <= 3.9) && n.wrapRem <= 8, step(`P41: at 360 px and 150% the ${theme} strips stay low`), JSON.stringify(n))
        await p41Shot(`narrow-${theme}-150`)
        if (!phone && await page.getByTestId("pending-fold-square").count()) await press(page.getByTestId("pending-fold-square").first())
        await settings()
        await press(page.locator('[data-act="sizes-reset"]'))
        await press(page.locator('[data-act="settings-close"]'))
        await page.setViewportSize(phone ? { width: 393, height: 851 } : { width: 1280, height: 800 })
      }
      await settings()
      await press(page.locator('[data-act="theme"][data-v="light"]'))
      await tab("main")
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
