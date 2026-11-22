import { describe, expect, it } from "vitest"
import { addDays, dayStart, derive } from "./derive"
import { bestStreak, dailyPoints, dateKey, filterLog, monthDays, monthStart, moveMonth, parseDateKey, pointBins, roundHistory, statsData, weekStart } from "./stats"
import { DEFAULT_SETTINGS, type LogEntry, type Snapshot, type Tap, type Task } from "./types"

const NOW = new Date(2026, 10, 15, 14).getTime()
const day = (offset: number): number => addDays(dayStart(NOW), offset)
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, parentId: null, order: 0, name: id, value: 20, icon: "spark", color: "#123456", tags: [], goal: null, state: "active", created: day(-150), ...extra })
const tap = (id: string, value: number, offset: number, extra: Partial<Tap> = {}): Tap => ({ id, taskId: "child", value, time: day(offset) + 1000, deviceId: "mac-1", device: "Mac", mark: "none", ...extra })
const snapshot = (taps: Tap[] = []): Snapshot => ({
  tasks: [task("group", { value: 5, tags: ["health"] }), task("child", { parentId: "group", tags: ["health", "mind"] }), task("bad", { value: -30, state: "archived", tags: ["mind"] })],
  taps,
  rounds: [{ id: "old", number: 1, start: day(-150), goal: 100 }, { id: "new", number: 2, start: day(-10), goal: 200 }],
  tags: { health: "#123456", mind: "#654321" }, settings: DEFAULT_SETTINGS,
})

describe("local Calendar dates", () => {
  it("starts Month and Week on Monday, including year boundaries", () => {
    const jan = new Date(2027, 0, 1).getTime()
    expect(dateKey(weekStart(jan))).toBe("2026-12-28")
    const dates = monthDays(jan)
    expect(dates.length % 7).toBe(0)
    expect(dateKey(dates[0] as number)).toBe("2026-12-28")
    expect(dateKey(dates.at(-1) as number)).toBe("2027-01-31")
    expect(new Date(weekStart(NOW)).getDay()).toBe(1)
  })

  it("clamps month navigation at short months and handles leap years", () => {
    expect(dateKey(moveMonth(new Date(2028, 0, 31).getTime(), 1))).toBe("2028-02-29")
    expect(dateKey(moveMonth(new Date(2026, 2, 31).getTime(), -1))).toBe("2026-02-28")
    expect(dateKey(monthStart(new Date(2026, 11, 31).getTime(), 1))).toBe("2027-01-01")
    expect(dateKey(parseDateKey("2026-11-15"))).toBe("2026-11-15")
  })

  it("uses local dates near midnight and walks spring and fall DST days", () => {
    const previous = process.env.TZ
    process.env.TZ = "America/New_York"
    try {
      expect(dateKey(new Date("2026-11-15T02:00:00Z").getTime())).toBe("2026-11-14")
      const spring = new Date(2026, 2, 8).getTime()
      const fall = new Date(2026, 10, 1).getTime()
      expect(addDays(spring, 1) - spring).toBe(23 * 3_600_000)
      expect(addDays(fall, 1) - fall).toBe(25 * 3_600_000)
      for (const start of [spring, fall]) {
        const rows = dailyPoints([tap("a", 5, 0, { time: start }), tap("b", 5, 0, { time: addDays(start, 1) })])
        expect(bestStreak(rows, addDays(start, 1))).toBe(2)
        const bins = pointBins(rows, "week", addDays(start, 1))
        expect(bins.reduce((n, b) => n + b.net, 0)).toBe(10)
      }
    } finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  })
})

describe("points, charts and streaks", () => {
  it("keeps empty, zero and negative days distinct, with flames from good taps", () => {
    const days = dailyPoints([tap("a", 20, 0), tap("b", -30, 0), tap("c", 5, -1), tap("d", -5, -1), tap("e", 999, 0, { mark: "undone" }), tap("f", 999, 0, { mark: "deleted" })])
    expect(days.get(day(0))).toMatchObject({ net: -10, positive: 20, negative: 30, good: true })
    expect(days.get(day(-1))).toMatchObject({ net: 0, good: true })
    expect(days.has(day(-2))).toBe(false)
    expect(days.get(day(0))?.taps).toHaveLength(2)
    expect(bestStreak(days, NOW)).toBe(2)
  })

  it("sorts identical timestamps by id and does not mutate input taps", () => {
    const taps = [tap("z", 2, 0), tap("a", 3, 0)]
    const saved = structuredClone(taps)
    expect(dailyPoints(taps).get(day(0))?.taps.map((t) => t.id)).toEqual(["a", "z"])
    expect(taps).toEqual(saved)
  })

  it("counts all task states and missing tasks without counting group subtotals twice", () => {
    const s = snapshot([tap("a", 20, 0), tap("b", 5, 0, { taskId: "group" }), tap("c", -30, 0, { taskId: "bad" }), tap("d", 7, -20, { taskId: "missing" })])
    s.tasks[1]!.state = "deleted"
    const stats = statsData(s, NOW, "all")
    expect(stats.all).toBe(2)
    expect([...stats.own.values()].reduce((n, v) => n + v, 0)).toBe(2)
    expect(stats.own.get("group")).toBe(5)
    expect(stats.own.get("child")).toBe(20)
    expect(stats.own.get("missing")).toBe(7)
    expect(stats.byTag.get("health")).toBe(25)
    expect(stats.byTag.get("mind")).toBe(-10)
    for (const state of ["hidden", "archived", "deleted"] as const) {
      s.tasks[1]!.state = state
      expect(statsData(s, NOW, "all").all).toBe(2)
    }
  })

  it("filters inherited tags once, while keeping cards global and overlapping tag totals explicit", () => {
    const s = snapshot([tap("a", 20, 0), tap("b", 5, 0, { taskId: "group" }), tap("c", -30, 0, { taskId: "bad" })])
    const health = statsData(s, NOW, "health")
    expect(health.days.get(day(0))?.net).toBe(25)
    expect(health.byTag.get("health")).toBe(25)
    expect(health.byTag.get("mind")).toBe(20)
    expect(health.all).toBe(-5)
    expect(statsData(s, NOW, "mind").days.get(day(0))?.net).toBe(-10)
    expect(statsData(s, NOW, "absent").days.size).toBe(0)
  })

  it("builds 30 daily, 12 Monday weekly and 6 monthly bins with real negative magnitudes", () => {
    const days = dailyPoints([tap("a", 20, 0), tap("b", -30, 0), tap("c", 40, -6), tap("d", -5, -40)])
    const daily = pointBins(days, "day", NOW)
    expect(daily).toHaveLength(30)
    expect(daily.at(-1)).toMatchObject({ positive: 20, negative: 30, net: -10 })
    const weekly = pointBins(days, "week", NOW)
    expect(weekly).toHaveLength(12)
    expect(weekly.every((b) => new Date(b.start).getDay() === 1)).toBe(true)
    expect(weekly.at(-1)?.net).toBe(30)
    const monthly = pointBins(days, "month", NOW)
    expect(monthly).toHaveLength(6)
    expect(monthly.every((b) => new Date(b.start).getDate() === 1)).toBe(true)
    expect(monthly.reduce((n, b) => n + b.net, 0)).toBe(25)
  })

  it("handles empty data and streak gaps, and ignores future days for best streak", () => {
    expect(statsData(snapshot(), NOW, "all")).toMatchObject({ all: 0, best: 0, streak: 0 })
    expect(pointBins(new Map(), "day", NOW).every((b) => b.net === 0)).toBe(true)
    const days = dailyPoints([-7, -6, -5, -3, -1, 0, 1, 2].map((offset) => tap(String(offset), 5, offset)))
    expect(bestStreak(days, NOW)).toBe(3)
  })

  it("keeps established group streaks and bad-task clean days", () => {
    const s = snapshot([tap("a", 20, -2), tap("b", 20, -1), tap("c", 20, 0), tap("d", -30, -3, { taskId: "bad" })])
    const derived = derive(s, NOW)
    expect(derived.info.get("group")?.streak).toBe(3)
    expect(derived.info.get("child")?.streak).toBe(3)
    expect(derived.info.get("bad")?.clean).toBe(3)
  })

  it("retains rounds and assigns late arrivals and boundary taps by their saved times", () => {
    const s = snapshot([tap("late", 20, -11), tap("boundary", -30, -10, { time: day(-10) }), tap("before", 7, -10, { time: day(-10) - 1 }), tap("off", 99, 0, { mark: "undone" })])
    expect(roundHistory(s, NOW).map((r) => [r.round.number, r.total, r.end])).toEqual([[2, -30, null], [1, 27, day(-10)]])
    s.taps.push(tap("later-arrival", 5, -30))
    expect(roundHistory(s, NOW)[1]?.total).toBe(32)
    expect(s.rounds).toHaveLength(2)
  })

  it("agrees with a direct reference across deterministic random and reversed histories", () => {
    let seed = 12345
    const random = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32 }
    const taps = Array.from({ length: 1000 }, (_, i) => tap(String(i), Math.floor(random() * 201) - 100, -Math.floor(random() * 180), { taskId: random() < .5 ? "child" : "bad", mark: random() < .2 ? "undone" : "none" }))
    const original = structuredClone(taps)
    const days = dailyPoints(taps)
    const expected = taps.filter((t) => t.mark === "none").reduce((n, t) => n + t.value, 0)
    expect([...days.values()].reduce((n, d) => n + d.net, 0)).toBe(expected)
    expect(statsData(snapshot(taps), NOW, "all").all).toBe(expected)
    expect([...dailyPoints([...taps].reverse()).entries()].sort()).toEqual([...days.entries()].sort())
    expect(taps).toEqual(original)
  })
})

describe("immutable log queries", () => {
  it("filters actions, local dates and device ids, not shared display names", () => {
    const log: LogEntry[] = [
      { id: "z", time: NOW, deviceId: "one", device: "Mac", kind: "tap", text: "+20 Saved name", tapId: "tap" },
      { id: "a", time: NOW, deviceId: "two", device: "Mac", kind: "undo", text: "Undo: +20 Saved name" },
      { id: "b", time: day(-1), deviceId: "one", device: "Mac", kind: "redo", text: "Redo: +20 Saved name" },
    ]
    const saved = structuredClone(log)
    expect(filterLog(log, { action: "all", date: "", device: "all" }).map((e) => e.id)).toEqual(["a", "z", "b"])
    expect(filterLog(log, { action: "tap", date: dateKey(NOW), device: "one" })).toEqual([log[0]])
    expect(filterLog(log, { action: "all", date: "", device: "two" })).toEqual([log[1]])
    expect(filterLog(log, { action: "redo", date: dateKey(NOW), device: "all" })).toEqual([])
    expect(log).toEqual(saved)
  })
})
