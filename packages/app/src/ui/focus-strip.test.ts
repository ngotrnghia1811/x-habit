import { describe, expect, it } from "vitest"
import { derive } from "../data/derive"
import { MINUTE } from "../data/focus"
import { DEFAULT_SETTINGS, type Snapshot, type Timer } from "../data/types"
import { focusStrip } from "./focus-strip"
import { mainTab } from "./main-tab"
import { settingsContent } from "./settings-window"
import { statsTab } from "./stats-tab"
import type { ViewData } from "./view-state"

const NOW = new Date(2026, 10, 17, 10).getTime()
const TEXT = '<img src=x onerror="alert(1)">'

function view(timer: Timer | null): ViewData {
  const s: Snapshot = {
    tasks: [
      { id: "group", name: "Work", parentId: null, order: 0, value: null, icon: "spark", color: "#123456", tags: ["job"], goal: null, state: "active", created: NOW },
      { id: "task", name: TEXT, parentId: "group", order: 0, value: 20, icon: "spark", color: "#123456", tags: [], goal: null, state: "active", created: NOW },
      { id: "gone", name: "Old", parentId: null, order: 1, value: 5, icon: "spark", color: "#123456", tags: [], goal: null, state: "deleted", created: NOW },
    ],
    taps: [],
    timers: timer ? [timer] : [],
    focus: [
      { id: "a:1", taskId: "task", minutes: 25, end: NOW - 2 * 3_600_000, how: "done", deviceId: "d", device: "Mac" },
      { id: "b:1", taskId: "gone", minutes: 75, end: NOW - 3_600_000, how: "stopped", deviceId: "d", device: "Mac" },
    ],
    rounds: [{ id: "round", number: 1, start: NOW - 24 * 3_600_000, goal: 10000 }], tags: { job: "#123456" }, settings: DEFAULT_SETTINGS,
  }
  return { s, d: derive(s, NOW), ui: { tab: "main", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: NOW }, canUndo: false, canRedo: false }
}

const running: Timer = { id: "t", taskId: "task", created: NOW - MINUTE, seq: 3, phase: "focus", block: 2, length: 25 * MINUTE, start: NOW - MINUTE, left: 25 * MINUTE, status: "running" }

describe("Pomodoro screens", () => {
  it("shows the strip with the time left, the safe task path and Pause, Skip and Stop", () => {
    const v = view(running)
    const html = focusStrip(running, v.d.byId, v.s.settings, NOW)
    expect(html).toContain(">24:00<")
    expect(html).toContain("Focus 2 of 4")
    expect(html).toContain("Work \u203a &lt;img")
    expect(html).not.toContain("<img")
    expect(html).toContain('data-act="focus-pause"')
    expect(html).toContain('data-act="focus-skip"')
    expect(html).toContain('data-act="focus-stop"')
  })

  it("shows Resume when paused and Start focus when the next block waits", () => {
    const v = view(null)
    expect(focusStrip({ ...running, status: "paused", left: 90_000 }, v.d.byId, v.s.settings, NOW)).toMatch(/data-act="focus-resume"[\s\S]*>01:30<|>01:30<[\s\S]*data-act="focus-resume"/)
    const waiting = focusStrip({ ...running, status: "waiting", left: 25 * MINUTE }, v.d.byId, v.s.settings, NOW)
    expect(waiting).toContain("Start focus")
    expect(waiting).not.toContain('data-act="focus-skip"')
    expect(focusStrip(null, v.d.byId, v.s.settings, NOW)).toBe("")
  })

  it("marks the active row, gives value tasks a timer button and shows today's minutes", () => {
    const html = mainTab(view(running), NOW).html
    expect(html).toContain('data-testid="focus-strip"')
    expect(html.match(/data-testid="timer-button"/g)).toHaveLength(1)
    expect(html).toContain('class="tb on"')
    expect(html).toContain("focus-on")
    expect(html).toContain("<span>Focus</span>")
    expect(html).toMatch(/data-testid="focus-min">25 min</)
    expect(mainTab(view(null), NOW).html).not.toContain('data-testid="focus-strip"')
  })

  it("Stats Focus card keeps a deleted task and follows the tag filter for task bars", () => {
    const v = view(null)
    const html = statsTab(v, [], NOW)
    expect(html).toContain('data-testid="focus-today">1 h 40<')
    expect(html).toContain('data-testid="focus-blocks">1<')
    expect(html).toContain("Old (deleted)")
    v.ui.statsTag = "job"
    const tagged = statsTab(v, [], NOW)
    expect(tagged).toContain('data-testid="focus-today">1 h 40<')
    expect(tagged).not.toContain("Old (deleted)")
    expect(tagged.match(/data-testid="focus-task"/g)).toHaveLength(1)
  })

  it("Settings has a Pomodoro section that search finds", () => {
    const v = view(null)
    const look = { theme: "light", displaySizes: { text: "normal", rows: "normal", zoom: 1 } } as const
    const sync = { state: "off", address: null } as never
    const html = settingsContent(v, look as never, sync, "pomodoro", "")
    expect(html).toContain('data-testid="pomo-focusMin">25 min<')
    expect(html).toContain('data-testid="pomo-longEvery">4 blocks<')
    expect(html).toContain('data-act="pomo-switch" data-v="autoBreak"')
    expect(settingsContent(v, look as never, sync, "display", "break")).toContain("Short break")
  })
})
