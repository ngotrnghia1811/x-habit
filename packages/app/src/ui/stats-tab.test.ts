import { describe, expect, it } from "vitest"
import { derive } from "../data/derive"
import { DEFAULT_SETTINGS, type LogEntry, type Snapshot } from "../data/types"
import { calendarTab } from "./calendar-tab"
import { statsTab } from "./stats-tab"
import type { ViewData } from "./view-state"

const NOW = new Date(2026, 10, 15, 14).getTime()
const TEXT = '<img src=x onerror="alert(1)"> & \'saved\''
function view(): ViewData {
  const s: Snapshot = {
    tasks: [{ id: "task", name: "Renamed", parentId: null, order: 0, value: 20, icon: "spark", color: "#123456", tags: [TEXT], goal: null, state: "deleted", created: NOW }],
    taps: [{ id: "tap", taskId: "task", time: NOW, value: 20, deviceId: "one", device: TEXT, mark: "none" }],
    rounds: [{ id: "round", number: 1, start: NOW - 1, goal: 10000 }], tags: { [TEXT]: "#123456" }, settings: DEFAULT_SETTINGS,
  }
  return { s, d: derive(s, NOW), ui: { tab: "stats", tag: "all", filter: "active", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: NOW }, canUndo: true, canRedo: false }
}
const LOG: LogEntry[] = [{ id: "log", time: NOW, deviceId: "one", device: TEXT, kind: "tap", text: `+20 ${TEXT}`, tapId: "tap" }]

describe("Stats and Calendar rendering", () => {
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
})
