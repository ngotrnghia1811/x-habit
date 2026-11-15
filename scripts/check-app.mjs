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
  const page = await context.newPage()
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
  } catch (error) {
    report("FAIL", step("the run could not finish"), error instanceof Error ? error.message.split("\n")[0] : String(error))
    await shot("failure").catch(() => {})
  } finally {
    expect(errors.length === 0, step("no page error and no console error"), errors.slice(0, 3).join(" | "))
    await browser.close()
  }
}

let served = null
try {
  mkdirSync(LOG_DIR, { recursive: true })
  execFileSync("pnpm", ["--filter", "@x-habit/app", "build"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] })
  served = await serve()
  // WHY ?hub=off: this server has no sync socket. check:sync tests the hub.
  const url = `http://127.0.0.1:${served.port}/?hub=off`
  console.log(`Serving packages/app/dist on ${url}`)
  await runBrowser("chromium", chromium, { ...devices["Pixel 7"] }, true, url)
  await runBrowser("webkit", webkit, { viewport: { width: 1280, height: 800 } }, false, url)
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
