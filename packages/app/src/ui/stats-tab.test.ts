import { describe, expect, it } from "vitest"
import { derive } from "../data/derive"
import { DEFAULT_SETTINGS, type LogEntry, type Snapshot } from "../data/types"
import { calendarTab } from "./calendar-tab"
import { dayTab } from "./day-tab"
import { statsTab } from "./stats-tab"
import { mainTab } from "./main-tab"
import type { ViewData } from "./view-state"

const NOW = new Date(2026, 10, 15, 14).getTime()
const TEXT = '<img src=x onerror="alert(1)"> & \'saved\''
function view(): ViewData {
  const s: Snapshot = {
    tasks: [{ id: "task", name: "Renamed", parentId: null, order: 0, value: 20, icon: "spark", color: "#123456", tags: [TEXT], goal: null, state: "deleted", created: NOW }],
    taps: [{ id: "tap", taskId: "task", time: NOW, value: 20, deviceId: "one", device: TEXT, mark: "none" }],
    rounds: [{ id: "round", number: 1, start: NOW - 1, goal: 10000 }], tags: { [TEXT]: "#123456" }, settings: DEFAULT_SETTINGS,
  }
  return { s, d: derive(s, NOW), ui: { tab: "stats", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: NOW }, canUndo: true, canRedo: false }
}
const LOG: LogEntry[] = [{ id: "log", time: NOW, deviceId: "one", device: TEXT, kind: "tap", text: `+20 ${TEXT}`, tapId: "tap" }]

describe("Stats and Calendar rendering", () => {
  it("renders Main column values from taps, with safe names and one task goal bar", () => {
    const v = view()
    v.s.tasks[0]!.state = "active"
    v.s.tasks[0]!.name = TEXT
    v.s.tasks[0]!.goal = 100
    v.d = derive(v.s, NOW)
    const { html, pct } = mainTab(v)
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
    expect(html).toContain("Streak / goal")
    expect(html).toContain('aria-label="Actions for &lt;img')
    expect(html.match(/data-testid="task-bar"/g)).toHaveLength(1)
    expect(html.match(/class="tick/g)).toHaveLength(9)
    expect(html).toContain('data-testid="total">20</b>')
    expect(pct).toBe(20)
    expect(v.s.taps).toHaveLength(1)
  })

  it("keeps Main negative totals, tag filtering and collapsed children derived", () => {
    const v = view()
    const parent = v.s.tasks[0]!
    parent.state = "active"
    parent.value = null
    v.s.tasks.push({ ...parent, id: "child", parentId: parent.id, name: "Child", value: -30, tags: [] })
    v.s.taps.push({ ...v.s.taps[0]!, id: "bad", taskId: "child", value: -30 })
    v.d = derive(v.s, NOW)
    v.ui.closed.add(parent.id)
    const { html, pct } = mainTab(v)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('data-name="Child"')
    expect(html).toContain('data-testid="total">−10</b>')
    expect(pct).toBe(0)
    v.ui.closed.clear()
    expect(mainTab(v).html).toContain("0 days clean")
    v.ui.tag = "missing"
    expect(mainTab(v).html).toContain("No task with this tag.")
  })
  it("escapes saved text, device names, tags, and task names", () => {
    const v = view()
    v.s.tasks[0]!.name = TEXT
    v.d = derive(v.s, NOW)
    for (const html of [statsTab(v, LOG, NOW), calendarTab(v, LOG)]) {
      expect(html).not.toContain("<img")
      expect(html).toContain("&lt;img")
      expect(html).toContain("&quot;alert(1)&quot;")
    }
  })

  it("shows saved Calendar names and tap devices, not the renamed task or local device", () => {
    const html = calendarTab(view(), LOG)
    expect(html).toContain("&lt;img")
    expect(html).not.toContain("Renamed")
    expect(html).toContain('data-testid="calendar-tap"')
  })

  it("does not change saved log row markup when the effective tap changes", () => {
    const v = view()
    const row = (html: string): string => html.slice(html.indexOf('<div class="log-row"'))
    const before = row(statsTab(v, LOG, NOW))
    v.s.taps[0]!.mark = "undone"
    v.d = derive(v.s, NOW)
    expect(row(statsTab(v, LOG, NOW))).toBe(before)
    expect(calendarTab(v, LOG)).not.toContain('data-testid="calendar-tap"')
    v.s.taps[0]!.mark = "deleted"
    v.d = derive(v.s, NOW)
    expect(row(statsTab(v, LOG, NOW))).toBe(before)
    expect(calendarTab(v, LOG)).toContain("No taps on this day.")
  })

  it("keeps Day out of Calendar and gives the Day tab its own date header (Q-A 17.5)", () => {
    const v = view()
    const cal = calendarTab(v, LOG)
    expect(cal).not.toContain('data-v="day"')
    expect(cal).not.toContain("day-scroll")
    expect(cal).toContain('data-act="calendar-open"')
    const day = dayTab(v, LOG, null, NOW)
    expect(day).toContain('data-act="day-move"')
    expect(day).toContain('data-act="day-today"')
    // The points pill and the Month / Week switch live in the top bar slot (Q-A 43.3).
    expect(day).not.toContain('data-testid="day-points"')
    expect(day).not.toContain('class="th')
    expect(cal).not.toContain('data-act="calendar-view"')
    expect(cal).not.toContain('class="th')
    expect(day).not.toContain('data-act="calendar-open"')
    expect(day).not.toContain("calendar-grid")
  })

  it("renders Day with escaped historical taps, an hourly ruler and Today-only entry", () => {
    const v = view()
    const html = dayTab(v, LOG, null, NOW)
    expect(html).toContain('data-testid="day-event"')
    expect(html).toContain('data-testid="day-now"')
    // Today shows yesterday above it, so there are two rulers of 25 hour lines (Q-A 30.7).
    expect(html.match(/class="day-hour"/g)).toHaveLength(50)
    expect(html.match(/data-testid="day-head"/g)).toHaveLength(2)
    expect(html).toContain("14:00:00")
    expect(html).toContain("&lt;img")
    expect(html).not.toContain("<img")
    expect(html).not.toContain("Renamed")
    expect(dayTab(v, LOG, null, NOW + 86400000)).not.toContain('data-testid="day-now"')
  })

  it("escapes autocomplete paths, requires selection, and excludes valueless or deleted choices", () => {
    const v = view()
    v.s.tasks[0]!.state = "active"
    v.s.tasks[0]!.name = TEXT
    v.d = derive(v.s, NOW)
    const draft = { day: new Date(2026, 10, 15).getTime(), query: TEXT, selectedId: null, value: null, active: 0 }
    const html = dayTab(v, LOG, draft, NOW)
    expect(html).not.toContain("<img")
    expect(html).toContain('data-id="task"')
    expect(html).toMatch(/data-testid="day-submit"[^>]* disabled/)
    const chosen = dayTab(v, LOG, { ...draft, selectedId: "task", value: 20 }, NOW)
    expect(chosen).toContain("Record +20")
    v.s.tasks[0]!.value = null
    expect(dayTab(v, LOG, draft, NOW)).toContain("No matching tappable task.")
  })
})
