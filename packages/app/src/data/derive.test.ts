import { describe, expect, it } from "vitest"
import {
  addDays,
  barScale,
  canMoveInto,
  cleanDays,
  dailyStreak,
  dayStart,
  derive,
  fillPercent,
  placeTask,
  roundOf,
  tagsOf,
  taskStreak,
} from "./derive"
import { DEFAULT_SETTINGS, type Round, type Snapshot, type Tap, type Task } from "./types"

const NOW = new Date(2026, 10, 15, 14, 30).getTime()
const day = (n: number, hour = 12): number => addDays(dayStart(NOW), n) + hour * 3_600_000

function task(id: string, parentId: string | null, value: number | null, extra: Partial<Task> = {}): Task {
  return { id, parentId, order: 0, name: id, value, icon: "spark", color: "#2f6fec", tags: [], goal: null, state: "active", created: day(-30), ...extra }
}

let n = 0
function tap(taskId: string, value: number, time: number, mark: Tap["mark"] = "none"): Tap {
  n++
  return { id: `t${n}`, taskId, value, time, deviceId: "d", device: "Mac", mark }
}

const R1: Round = { id: "r1", number: 1, start: day(-20), goal: 10_000 }
const R2: Round = { id: "r2", number: 2, start: day(-5), goal: 10_000 }

describe("rounds", () => {
  it("puts a tap in the round with the latest start at or before the tap time", () => {
    expect(roundOf([R1, R2], day(-10))?.id).toBe("r1")
    expect(roundOf([R2, R1], day(-5))?.id).toBe("r2")
    expect(roundOf([R2, R1], day(-5) - 1)?.id).toBe("r1")
    expect(roundOf([R1, R2], day(0))?.id).toBe("r2")
    expect(roundOf([R1, R2], day(-25))).toBeNull()
  })

  it("adds good and bad taps of the round and skips undone and deleted taps", () => {
    const s: Snapshot = {
      tasks: [task("a", null, 20), task("b", null, -30)],
      taps: [
        tap("a", 20, day(-10)), // round 1
        tap("a", 20, day(-1)),
        tap("a", 20, day(0)),
        tap("b", -30, day(0)),
        tap("a", 20, day(0), "undone"),
        tap("a", 20, day(0), "deleted"),
      ],
      rounds: [R1, R2],
      tags: {},
      settings: DEFAULT_SETTINGS,
    }
    const d = derive(s, NOW)
    expect(d.round?.number).toBe(2)
    expect(d.total).toBe(10)
    expect(d.today).toBe(-10)
  })

  it("lets a tap that syncs late land in its own round", () => {
    const late = tap("a", 50, day(-8))
    expect(roundOf([R1, R2], late.time)?.number).toBe(1)
  })
})

describe("bar scale", () => {
  it("zooms in steps of goal/100, goal/10 and goal", () => {
    expect(barScale(0, 10_000, true)).toBe(100)
    expect(barScale(99, 10_000, true)).toBe(100)
    expect(barScale(100, 10_000, true)).toBe(1_000)
    expect(barScale(999, 10_000, true)).toBe(1_000)
    expect(barScale(1_000, 10_000, true)).toBe(10_000)
    expect(barScale(25_000, 10_000, true)).toBe(10_000)
    expect(barScale(-50, 10_000, true)).toBe(100)
  })

  it("uses the goal when the switch is off", () => {
    expect(barScale(5, 10_000, false)).toBe(10_000)
  })

  it("follows the goal of Setting", () => {
    expect(barScale(40, 2_000, true)).toBe(200)
  })

  it("stops the fill at 0 and at 100", () => {
    expect(fillPercent(-30, 100)).toBe(0)
    expect(fillPercent(50, 100)).toBe(50)
    expect(fillPercent(12_000, 10_000)).toBe(100)
  })
})

describe("daily streak", () => {
  it("counts days in a row with a good tap, today included", () => {
    const taps = [tap("a", 5, day(-2)), tap("a", 5, day(-1)), tap("a", 5, day(0))]
    expect(dailyStreak(taps, NOW)).toBe(3)
  })

  it("counts up to yesterday when today has no good tap yet", () => {
    const taps = [tap("a", 5, day(-3)), tap("a", 5, day(-2)), tap("a", 5, day(-1))]
    expect(dailyStreak(taps, NOW)).toBe(3)
  })

  it("breaks after a full day with no good tap, and skips bad and undone taps", () => {
    const taps = [tap("a", 5, day(-3)), tap("b", -30, day(-2)), tap("a", 5, day(-1), "undone"), tap("a", 5, day(0))]
    expect(dailyStreak(taps, NOW)).toBe(1)
    expect(dailyStreak([tap("a", 5, day(-2))], NOW)).toBe(0)
  })

  it("uses the local calendar day", () => {
    const lateNight = addDays(dayStart(NOW), -1) + 23 * 3_600_000 + 59 * 60_000
    const early = dayStart(NOW) + 60_000
    expect(dailyStreak([tap("a", 5, lateNight), tap("a", 5, early)], NOW)).toBe(2)
  })
})

describe("task streak and days clean", () => {
  it("counts a good task and a group from the taps inside it", () => {
    const taps = [tap("pu", 20, day(-2)), tap("run", 50, day(-1)), tap("pu", 20, day(0))]
    expect(taskStreak(taps, new Set(["pu"]), NOW)).toBe(1)
    expect(taskStreak(taps, new Set(["ex", "pu", "run"]), NOW)).toBe(3)
  })

  it("counts the days clean of a bad task from the day after its last tap", () => {
    const junk = task("junk", null, -30, { created: day(-30) })
    expect(cleanDays(junk, [tap("junk", -30, day(-3))], NOW)).toBe(3)
    expect(cleanDays(junk, [tap("junk", -30, day(0))], NOW)).toBe(0)
    expect(cleanDays(junk, [tap("junk", -30, day(-1)), tap("junk", -30, day(0), "undone")], NOW)).toBe(1)
  })

  it("counts from the created day when the bad task has no tap", () => {
    expect(cleanDays(task("x", null, -10, { created: day(-4, 8) }), [], NOW)).toBe(5)
    expect(cleanDays(task("x", null, -10, { created: NOW }), [], NOW)).toBe(1)
  })

  it("gives each row its streak, days clean, subtotal and task bar value", () => {
    const s: Snapshot = {
      tasks: [task("ex", null, null), task("pu", "ex", 20, { goal: 100 }), task("junk", "ex", -30)],
      taps: [tap("pu", 20, day(-1)), tap("pu", 20, day(0)), tap("pu", 20, day(0)), tap("junk", -30, day(-2))],
      rounds: [{ ...R2, start: day(-10) }],
      tags: {},
      settings: DEFAULT_SETTINGS,
    }
    const d = derive(s, NOW)
    expect(d.info.get("pu")).toMatchObject({ subtotal: 60, todayCount: 2, streak: 2, clean: null })
    expect(d.info.get("junk")).toMatchObject({ subtotal: -30, streak: 0, clean: 2 })
    expect(d.info.get("ex")).toMatchObject({ subtotal: 30, streak: 2 })
    // The task bar of Push-ups: 60 of its goal 100.
    expect(fillPercent(d.info.get("pu")?.subtotal ?? 0, 100)).toBe(60)
    expect(d.total).toBe(30)
    expect(d.streak).toBe(2)
  })
})

describe("tags and moves", () => {
  const tasks = [
    task("ex", null, null, { tags: ["health"], order: 0 }),
    task("yo", "ex", null, { tags: ["mind"], order: 0 }),
    task("sun", "yo", 15, { order: 0 }),
    task("pu", "ex", 20, { order: 1 }),
    task("wat", null, 5, { order: 1 }),
    task("med", null, 25, { order: 2 }),
  ]

  it("gives a task the tags of all its groups", () => {
    const byId = new Map(tasks.map((t) => [t.id, t]))
    expect(tagsOf(byId, byId.get("sun") as Task).sort()).toEqual(["health", "mind"])
    expect(tagsOf(byId, byId.get("wat") as Task)).toEqual([])
  })

  it("moves a task into a group, at the end", () => {
    expect(placeTask(tasks, "wat", "ex", "inside")).toEqual({ parentId: "ex", order: 2 })
  })

  it("reorders a task between its new neighbors", () => {
    expect(placeTask(tasks, "med", "wat", "before")).toEqual({ parentId: null, order: 0.5 })
    expect(placeTask(tasks, "ex", "med", "after")).toEqual({ parentId: null, order: 3 })
  })

  it("refuses a move into the task itself or into its own child", () => {
    expect(placeTask(tasks, "ex", "ex", "inside")).toBeNull()
    expect(placeTask(tasks, "ex", "yo", "inside")).toBeNull()
    expect(placeTask(tasks, "ex", "sun", "before")).toBeNull()
    expect(canMoveInto(tasks, "ex", "sun")).toBe(false)
    expect(canMoveInto(tasks, "sun", "ex")).toBe(true)
    expect(canMoveInto(tasks, "sun", null)).toBe(true)
  })
})
