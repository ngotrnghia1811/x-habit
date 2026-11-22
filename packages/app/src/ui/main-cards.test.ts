import { describe, expect, it } from "vitest"
import { Store } from "../data/actions"
import { derive } from "../data/derive"
import { newDoc, snapshot } from "../data/doc"
import { dailyPoints } from "../data/stats"
import type { WeatherView } from "../data/weather-feed"
import { mainCards } from "./main-cards"
import { mainTab } from "./main-tab"
import { tabSlot } from "./tab-slot"
import type { UiState, ViewData } from "./view-state"

// Unit P41 (Q-A 42.7, Q-A 43.4): the small cards of Daily, Calendar and Stats under the header of Main.
// Wednesday 2026-11-18, 14:30.
const at = (day: number, hour = 12, minute = 0): number => new Date(2026, 10, 18 + day, hour, minute, 0).getTime()
const NOW = at(0, 14, 30)
const MAC = { desktop: true, weather: null }
const PHONE = { desktop: false, weather: null }

function setup() {
  const clock = { t: at(-10, 8) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const make = (name: string, value: number, tags: string[] = []) => {
    const task = store.addTask(null)
    store.editTask(task.id, { name, value, color: "#16824b" })
    for (const tag of tags) store.addTag(task.id, tag)
    return task
  }
  const tapAt = (id: string, time: number): void => {
    clock.t = time
    store.tap(id)
  }
  const view = (ui: Partial<UiState> = {}): ViewData => {
    const s = snapshot(store.doc)
    return { s, d: derive(s, NOW), ui: { tab: "main", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: NOW, ...ui } as UiState, canUndo: false, canRedo: false }
  }
  return { store, make, tapAt, view }
}
const acts = (html: string): string[] => [...html.matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]!)
const testids = (html: string, id: string): number => [...html.matchAll(new RegExp(`data-testid="${id}"`, "g"))].length

const weather = (): WeatherView => ({
  place: "Hue",
  fetched: NOW,
  unit: "c",
  days: new Map([["2026-11-18", { date: "2026-11-18", code: 61, max: 18, min: 12, rain: 60 }], ["2026-11-19", { date: "2026-11-19", code: 0, max: 20, min: 11, rain: null }]]),
})

describe("the small cards on the Mac", () => {
  it("shows Daily, Calendar and Stats in one row", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Read", 20).id, at(0, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    expect(testids(html, "main-cards")).toBe(1)
    expect(testids(html, "mini-day")).toBe(1)
    expect(testids(html, "mini-calendar")).toBe(1)
    expect(testids(html, "mini-stats")).toBe(1)
    expect(html.indexOf("mini-day")).toBeLessThan(html.indexOf("mini-calendar"))
    expect(html.indexOf("mini-calendar")).toBeLessThan(html.indexOf("mini-stats"))
  })

  it("shows the points of today in the Daily card, the same number as the Daily pill and Calendar", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    tapAt(read.id, at(0, 9, 0))
    tapAt(read.id, at(0, 10, 0))
    tapAt(make("Sugar", -5).id, at(0, 11, 0))
    const v = view({ tab: "day" })
    const html = mainCards(v, MAC, NOW)
    expect(html).toMatch(/data-testid="mini-points"[^>]*>\+35</)
    expect(tabSlot(v, { desktop: true, pendingOpen: false })).toMatch(/>\+35</)
    expect(dailyPoints(v.d.points).get(at(0, 0))?.net).toBe(35)
  })

  it("draws one block for each tap of today with the name and the times in its tip", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    tapAt(read.id, at(0, 9, 0))
    tapAt(read.id, at(-1, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    expect(testids(html, "mini-block")).toBe(1)
    expect(html).toMatch(/title="Read 09:00 \u2192 \d\d:\d\d"/)
    expect(html).toContain("--c:#16824b")
  })

  it("draws the Now line and the hours 06, 12, 18 and 24", () => {
    const { view } = setup()
    const html = mainCards(view(), MAC, NOW)
    expect(html).toMatch(/data-testid="mini-now" style="left:47\.22%"/)
    expect(html).toContain("<span>06</span><span>12</span><span>18</span><span>24</span>")
  })

  it("shows the week with the signed points of each day, today marked, days to come as a dot", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    tapAt(read.id, at(-2, 9, 0))
    tapAt(make("Sugar", -30).id, at(-1, 9, 0))
    tapAt(read.id, at(0, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    const cells = [...html.matchAll(/<button class="mini-wd ([^"]*)"[^>]*data-date="([^"]+)"[^>]*>(.*?)<\/button>/g)]
    expect(cells.map((m) => m[2])).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"])
    expect(cells.map((m) => m[3]!.match(/<b>(.*?)<\/b>/)![1])).toEqual(["+20", "\u221230", "+20", "\u00b7", "\u00b7", "\u00b7", "\u00b7"])
    expect(cells.map((m) => m[1]!.includes("today"))).toEqual([false, false, true, false, false, false, false])
    expect(cells[0]![1]).toContain("positive-day")
    expect(cells[1]![1]).toContain("negative-day")
    expect(cells[3]![1]).toContain("empty-day future")
    expect(html).toContain('aria-current="date"')
  })

  it("writes 0 for a day with no taps in this round, and a weekday letter on each cell", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Read", 20).id, at(0, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    const monday = html.match(/data-date="2026-11-16"[^>]*>(.*?)<\/button>/)![1]!
    expect(monday).toContain("<small>M</small>")
    expect(monday).toContain("<b>0</b>")
  })

  it("gives each day a name that a screen reader can read, with the weather words", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Read", 20).id, at(0, 9, 0))
    const html = mainCards(view(), { desktop: true, weather: weather() }, NOW)
    expect(html).toMatch(/aria-label="Wednesday, 18 Nov 2026: \+20 net points, 1 taps, good tap\. Light rain, high 18\u00b0, low 12\u00b0, rain 60%"/)
  })

  it("shows the weather icon of each day that has a forecast, and none for the other days", () => {
    const { view } = setup()
    const html = mainCards(view(), { desktop: true, weather: weather() }, NOW)
    expect(testids(html, "mini-wx")).toBe(2)
    expect(html).toContain("mini-wx wx-rain")
    expect(html).toContain("mini-wx wx-clear")
    expect(testids(mainCards(view(), MAC, NOW), "mini-wx")).toBe(0)
  })

  it("shows the best streak and the two top tags, with a bar for each", () => {
    const { make, tapAt, view } = setup()
    const run = make("Run", 20, ["health"])
    for (const day of [-2, -1, 0]) tapAt(run.id, at(day, 8, 0))
    tapAt(make("Read", 30, ["mind"]).id, at(0, 9, 0))
    tapAt(make("Sugar", -5, ["food"]).id, at(0, 10, 0))
    tapAt(make("Walk", 5, ["fit"]).id, at(0, 11, 0))
    const html = mainCards(view(), MAC, NOW)
    expect(html).toMatch(/data-testid="mini-best">3 days</)
    expect(testids(html, "mini-tag")).toBe(2)
    expect(html).toMatch(/data-key="health"[\s\S]*data-key="mind"/)
    expect(html).toContain('style="width:100%"')
  })

  it("writes 1 day, not 1 days, and a line when no tag has points", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Read", 20).id, at(0, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    expect(html).toContain('data-testid="mini-best">1 day<')
    expect(html).toContain('data-testid="mini-no-tags"')
    expect(testids(html, "mini-tag")).toBe(0)
  })

  it("keeps a bad tag in red", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Sugar", -5, ["food"]).id, at(0, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    expect(html).toContain("negative-fill")
    expect(html).toMatch(/class="neg">\u22125</)
  })

  it("escapes a task name and a tag name", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("<b>x</b>", 20, ["<i>"]).id, at(0, 9, 0))
    const html = mainCards(view(), MAC, NOW)
    expect(html).not.toContain("<b>x</b>")
    expect(html).not.toContain("<i>\"")
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
  })
})

describe("the strips on the phone", () => {
  it("shows a Today strip and a Week strip, and no Stats card", () => {
    const { view } = setup()
    const html = mainCards(view(), PHONE, NOW)
    expect(testids(html, "mini-day")).toBe(1)
    expect(testids(html, "mini-calendar")).toBe(1)
    expect(testids(html, "mini-stats")).toBe(0)
    expect(html).toContain('class="mini-row phone"')
    expect(html).toContain("Today</b>")
    expect(html).toContain("Week</b>")
  })

  it("keeps the height low: no points pill, no hours, no weekday letters, no weather icons", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Read", 20).id, at(0, 9, 0))
    const html = mainCards(view(), { desktop: false, weather: weather() }, NOW)
    expect(html).not.toContain("mini-points")
    expect(html).not.toContain("mini-hours")
    expect(html).not.toContain("<small>")
    expect(html).not.toContain("mini-wx")
  })

  it("shows the points of a day without a plus sign, like the Calendar cells", () => {
    const { make, tapAt, view } = setup()
    tapAt(make("Read", 20).id, at(0, 9, 0))
    tapAt(make("Sugar", -30).id, at(-1, 9, 0))
    const html = mainCards(view(), PHONE, NOW)
    expect([...html.matchAll(/<button class="mini-wd[^>]*>.*?<b>(.*?)<\/b>/g)].map((m) => m[1])).toEqual(["0", "\u221230", "20", "\u00b7", "\u00b7", "\u00b7", "\u00b7"])
  })
})

describe("clicks and look-only", () => {
  it("opens a tab from a card and from its head, and a day from a day cell", () => {
    const { view } = setup()
    const html = mainCards(view(), MAC, NOW)
    const list = acts(html)
    expect(list.filter((a) => a === "mini-open")).toHaveLength(6)
    expect(list.filter((a) => a === "mini-day")).toHaveLength(7)
    expect(new Set(list)).toEqual(new Set(["mini-open", "mini-day"]))
    expect([...html.matchAll(/data-act="mini-open" data-v="(\w+)"/g)].map((m) => m[1])).toEqual(["day", "day", "calendar", "calendar", "stats", "stats"])
  })

  it("gives each day cell the start of its day in the data-v, so Calendar opens on that day", () => {
    const { view } = setup()
    const html = mainCards(view(), MAC, NOW)
    const first = html.match(/data-act="mini-day" data-v="(\d+)" data-date="2026-11-16"/)!
    expect(Number(first[1])).toBe(at(-2, 0, 0))
  })

  it("takes no drops and has no button of its own: every control is a card head or a day", () => {
    const { view } = setup()
    const html = mainCards(view(), MAC, NOW)
    expect(html).not.toMatch(/data-drop|draggable|data-edge|data-move-tap|class="ib/)
    const buttons = [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0])
    expect(buttons.every((b) => /class="mini-head"/.test(b) || /class="mini-wd/.test(b))).toBe(true)
  })

  it("gives each head and each day a name", () => {
    const { view } = setup()
    const html = mainCards(view(), MAC, NOW)
    for (const b of html.matchAll(/<button[^>]*>/g)) expect(b[0]).toMatch(/aria-label="[^"]+"/)
    expect(html).toContain('aria-label="Open Daily"')
    expect(html).toContain('aria-label="Open Calendar"')
    expect(html).toContain('aria-label="Open Stats"')
  })
})

describe("Main with the cards", () => {
  it("draws the cards under the header and before the task table, only when it gets a look", () => {
    const { make, view } = setup()
    make("Read", 20)
    const v = view()
    const without = mainTab(v, NOW).html
    expect(without).not.toContain("main-cards")
    const html = mainTab(v, NOW, MAC).html
    expect(html.indexOf('class="hd"')).toBeLessThan(html.indexOf("main-cards"))
    expect(html.indexOf("main-cards")).toBeLessThan(html.indexOf("main-table-scroll"))
  })

  it("leaves the number of task rows as it was", () => {
    const { make, view } = setup()
    make("Read", 20)
    make("Walk", 10)
    const v = view()
    const rows = (html: string): number => [...html.matchAll(/class="row[ "]/g)].length
    expect(rows(mainTab(v, NOW, MAC).html)).toBe(rows(mainTab(v, NOW).html))
  })
})
