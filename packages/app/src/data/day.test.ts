import { afterEach, describe, expect, it } from "vitest"
import { addDays, dayStart } from "./derive"
import { clampHour, dayHours, entryTask, MAX_COLS, fitHourRem, hourRemFor, HOUR_RANGE, NODE_REM, NOW_REM, parseDayView, RULER_PAD_REM, taskChoices, timelineItems, timelinePosition, type DayEntry } from "./day"
import { minuteAtOffset } from "./pending"
import type { Tap, Task } from "./types"

const NOW = new Date(2026, 10, 15, 14, 30).getTime()
const task = (id: string, patch: Partial<Task> = {}): Task => ({ id, name: "Read", parentId: null, order: 0, value: 20, state: "active", created: NOW, tags: [], icon: "spark", color: "#123456", goal: null, ...patch })
const tap = (id: string, time: number, patch: Partial<Tap> = {}): Tap => ({ id, time, taskId: "one", value: 20, device: "Mac", deviceId: "mac", mark: "none", ...patch })
const entry = (patch: Partial<DayEntry> = {}): DayEntry => ({ day: dayStart(NOW), query: "Read", selectedId: "one", value: 20, active: 0, ...patch })
const oldTZ = process.env.TZ
afterEach(() => {
  if (oldTZ === undefined) delete process.env.TZ
  else process.env.TZ = oldTZ
})

describe("Day task entry", () => {
  it("matches words in parent paths and keeps duplicate names tied to concrete ids", () => {
    const tasks = [task("one", { parentId: "work" }), task("two", { parentId: "home", value: -30 }), task("work", { name: "Work", value: null }), task("home", { name: "Home", value: null })]
    expect(taskChoices(tasks, "read").map((c) => [c.task.id, c.path, c.task.value])).toEqual([["two", "Home / Read", -30], ["one", "Work / Read", 20]])
    expect(taskChoices(tasks, "READ work").map((c) => c.task.id)).toEqual(["one"])
    expect(taskChoices(tasks, "unknown")).toEqual([])
  })

  it("matches active Main conventions, excluding hidden branches, missing parents and cycles", () => {
    const tasks = [task("one"), task("hidden", { state: "hidden" }), task("child", { parentId: "hidden" }), task("archived", { state: "archived" }), task("deleted", { state: "deleted" }), task("group", { value: null }), task("orphan", { parentId: "gone" }), task("cycle", { parentId: "cycle" }), task("negative", { value: -30 }), task("zero", { value: 0 })]
    expect(taskChoices(tasks, "").map((c) => c.task.id).sort()).toEqual(["negative", "one", "zero"])
  })

  it("requires explicit selection, unchanged configured value, and a currently tappable task", () => {
    expect(entryTask([task("one")], entry(), NOW, NOW)?.id).toBe("one")
    expect(entryTask([task("one")], entry({ selectedId: null }), NOW, NOW)).toBeUndefined()
    expect(entryTask([task("one", { value: -30 })], entry(), NOW, NOW)).toBeUndefined()
    expect(entryTask([task("one", { state: "hidden" })], entry(), NOW, NOW)).toBeUndefined()
    expect(entryTask([], entry(), NOW, NOW)).toBeUndefined()
    expect(entryTask([task("one", { value: null })], entry(), NOW, NOW)).toBeUndefined()
  })

  it("rejects midnight, historical selection and future selection without changing data", () => {
    const tasks = [task("one")]
    const before = structuredClone(tasks)
    expect(entryTask(tasks, entry(), addDays(NOW, -1), NOW)).toBeUndefined()
    expect(entryTask(tasks, entry(), addDays(NOW, 1), NOW)).toBeUndefined()
    expect(entryTask(tasks, entry(), NOW, addDays(dayStart(NOW), 1))).toBeUndefined()
    expect(tasks).toEqual(before)
  })
})

describe("Day hourly placement", () => {
  it("keeps real seconds and hours, stable ids and effective taps only", () => {
    const start = dayStart(NOW)
    const time = new Date(2026, 10, 15, 8, 1, 10).getTime()
    const taps = [tap("b", time), tap("a", time), tap("undone", time, { mark: "undone" }), tap("deleted", time, { mark: "deleted" }), tap("past", start - 1), tap("tomorrow", addDays(start, 1))]
    const before = structuredClone(taps)
    const items = timelineItems(start, taps, NOW)
    expect(items.map((i) => i.id)).toEqual(["a", "b", "now"])
    expect(items[0]!.anchor).toBeCloseTo((8 + 1 / 60 + 10 / 3600) * 6)
    // Two taps at the same second overlap: they sit side by side, each at its true time (Q-A 29.3).
    expect([items[0]!.col, items[1]!.col, items[0]!.cols, items[1]!.cols]).toEqual([0, 1, 2, 2])
    expect(items[1]!.top).toBe(items[1]!.anchor)
    expect(timelinePosition(start, time + 6 * 3_600_000) - timelinePosition(start, time)).toBe(36)
    expect(taps).toEqual(before)
    expect(dayHours(start)).toHaveLength(25)
  })

  it("keeps every one of 500 adversarial close taps readable, including day-end overflow", () => {
    const end = addDays(dayStart(NOW), 1)
    const taps = Array.from({ length: 500 }, (_, i) => tap(String(i).padStart(3, "0"), end - 1000 + i))
    const items = timelineItems(NOW, [...taps].reverse(), end)
    expect(items).toHaveLength(500)
    expect(new Set(items.map((i) => i.anchor)).size).toBe(500)
    // At most MAX_COLS columns. In one column no two blocks overlap, so nothing hides another block.
    expect(Math.max(...items.map((i) => i.col)) + 1).toBeLessThanOrEqual(MAX_COLS)
    for (let c = 0; c < MAX_COLS; c++) {
      const column = items.filter((i) => i.col === c)
      for (let i = 1; i < column.length; i++) expect(column[i]!.top).toBeGreaterThanOrEqual(column[i - 1]!.top + column[i - 1]!.height)
    }
    expect(items.at(-1)!.top).toBeGreaterThan(144)
  })

  it("places seeded random taps against an independent elapsed-time reference", () => {
    const start = dayStart(NOW)
    let seed = 12345
    const taps = Array.from({ length: 300 }, (_, i) => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return tap(String(i), start + seed % 86_400_000)
    })
    const items = timelineItems(start, taps, addDays(start, 1))
    for (const item of items) expect(item.anchor).toBeCloseTo((item.time - start) / 60000 / 60 * 6)
    expect(items.map((i) => i.time)).toEqual(taps.map((t) => t.time).sort((a, b) => a - b))
  })

  it("uses 23 and 25 real hours on DST days and separates repeated local times", () => {
    process.env.TZ = "America/New_York"
    const spring = new Date(2026, 2, 8).getTime()
    const fall = new Date(2026, 10, 1).getTime()
    expect(dayHours(spring)).toHaveLength(24)
    expect(dayHours(spring).map((time) => new Date(time).getHours())).not.toContain(2)
    expect(dayHours(fall)).toHaveLength(26)
    const first = new Date("2026-11-01T01:30:00-04:00").getTime()
    const second = new Date("2026-11-01T01:30:00-05:00").getTime()
    expect(timelinePosition(fall, second) - timelinePosition(fall, first)).toBe(6)
    expect(timelineItems(fall, [tap("first", first), tap("second", second)], fall - 1).map((i) => i.id)).toEqual(["first", "second"])
    expect(dayHours(new Date(2026, 11, 31).getTime()).at(-1)).toBe(new Date(2027, 0, 1).getTime())
  })
})

describe("Daily hour height (Q-A 20.7)", () => {
  const start = dayStart(NOW)
  it("gives Fit day an hour height that fills the box and leaves the ruler padding", () => {
    const rem = 16
    for (const boxRem of [28, 40, 60, 90]) {
      const hour = fitHourRem(boxRem * rem, rem)
      expect(hour * 24 + RULER_PAD_REM).toBeLessThanOrEqual(boxRem)
      expect(hour * 24 + RULER_PAD_REM).toBeGreaterThan(boxRem - 24 * 0.01 - 0.001)
    }
  })
  it("never gives an hour under 1 rem and gives 0 for an unknown box", () => {
    expect(fitHourRem(10, 16)).toBe(1)
    expect(fitHourRem(0, 16)).toBe(0)
    expect(fitHourRem(300, 0)).toBe(0)
    expect(fitHourRem(NaN, 16)).toBe(0)
  })
  it("uses the spacing when Fit day is off or not measured yet", () => {
    expect(hourRemFor({ fit: false, hour: 4 }, 2.5)).toBe(4)
    expect(hourRemFor({ fit: true, hour: 4 }, 2.5)).toBe(2.5)
    expect(hourRemFor({ fit: true, hour: 4 }, 0)).toBe(4)
  })
  it("reads a saved view with bad values as the defaults and clamps the spacing", () => {
    expect(parseDayView(null)).toEqual({ fit: false, hour: 6 })
    expect(parseDayView("x")).toEqual({ fit: false, hour: 6 })
    expect(parseDayView({ fit: "yes", hour: "big" })).toEqual({ fit: false, hour: 6 })
    expect(parseDayView({ fit: true, hour: 1 })).toEqual({ fit: true, hour: HOUR_RANGE.min })
    expect(parseDayView({ fit: true, hour: 99 })).toEqual({ fit: true, hour: HOUR_RANGE.max })
    expect(parseDayView({ fit: true, hour: NaN })).toEqual({ fit: true, hour: 6 })
    expect(clampHour(Infinity)).toBe(6)
  })
  it("scales positions and node stacking with the hour height", () => {
    const time = new Date(2026, 10, 15, 9, 30).getTime()
    for (const hour of [2, 3.37, 6, 10]) {
      expect(timelinePosition(start, time, hour)).toBeCloseTo(9.5 * hour)
      const items = timelineItems(start, [tap("a", time), tap("b", time + 1000)], NOW, hour)
      expect(items[0]!.anchor).toBeCloseTo(9.5 * hour)
      expect(items[0]!.height).toBeCloseTo(Math.max(NODE_REM, hour / 3))
      expect(items[1]!.col).toBe(1)
      expect(items[1]!.top).toBeCloseTo(items[1]!.anchor)
      expect(items.at(-1)!.height).toBe(NOW_REM)
    }
  })
  it("finds the minute under a point at every hour height, snapped to 15 minutes", () => {
    const rem = 16
    for (const hour of [2, 3.37, 6, 10]) {
      const at = (hours: number): number => minuteAtOffset(start, hours * hour * rem, rem, hour)
      expect(at(9)).toBe(9 * 60)
      expect(at(9.25)).toBe(9 * 60 + 15)
      expect(at(9.3)).toBe(9 * 60 + 15)
      expect(at(9.4)).toBe(9 * 60 + 30)
      expect(at(0)).toBe(0)
      expect(at(-1)).toBe(0)
      expect(at(23.99)).toBe(1425)
    }
  })
})
