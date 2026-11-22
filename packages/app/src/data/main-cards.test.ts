import { describe, expect, it } from "vitest"
import { Store } from "./actions"
import { dayStart, derive } from "./derive"
import { newDoc, snapshot } from "./doc"
import { miniStats, stripPercent, todayStrip, weekCells } from "./main-cards"
import { dailyPoints, statsData } from "./stats"
import type { Tap } from "./types"

// Unit P41 (Q-A 42.7, Q-A 43.4): the data of the small cards of Main.
// Wednesday 2026-11-18, 14:30. The week runs from Monday 2026-11-16 to Sunday 2026-11-22.
const at = (day: number, hour = 12, minute = 0): number => new Date(2026, 10, 18 + day, hour, minute, 0).getTime()
const NOW = at(0, 14, 30)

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
  const tapAt = (id: string, time: number): Tap => {
    clock.t = time
    return store.tap(id)!
  }
  const view = (now = NOW) => {
    const s = snapshot(store.doc)
    return { s, d: derive(s, now) }
  }
  return { clock, store, make, tapAt, view }
}

describe("stripPercent", () => {
  it("runs from 06:00 to 24:00", () => {
    expect(stripPercent(at(0, 6), at(0))).toBe(0)
    expect(stripPercent(at(0, 15), at(0))).toBe(50)
    expect(stripPercent(at(1, 0), at(0))).toBe(100)
  })
  it("puts a time before 06:00 at the left edge and a time after the day at the right edge", () => {
    expect(stripPercent(at(0, 3), at(0))).toBe(0)
    expect(stripPercent(at(2, 3), at(0))).toBe(100)
  })
  it("uses real time on a day with 23 hours", () => {
    // Clocks go forward on 2026-03-08 in New York, but any zone is fine: the test reads the local day length.
    const day = new Date(2026, 2, 8).getTime()
    const from = new Date(2026, 2, 8, 6).getTime()
    const to = new Date(2026, 2, 9).getTime()
    expect(stripPercent((from + to) / 2, day)).toBeCloseTo(50, 1)
  })
})

describe("todayStrip", () => {
  it("makes one block for each tap of today, in the order of the time, from the start to the end of the tap", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    const walk = make("Walk", 15)
    tapAt(walk.id, at(0, 12, 0))
    tapAt(read.id, at(0, 9, 0))
    const { d } = view()
    const strip = todayStrip(d.points, NOW)
    expect(strip.blocks.map((b) => b.taskId)).toEqual([read.id, walk.id])
    const first = strip.blocks[0]!
    expect(first.start).toBe(at(0, 9, 0))
    expect(first.end).toBeGreaterThan(first.start)
    // 09:00 is 3 hours into an 18 hour strip.
    expect(first.left).toBeCloseTo(16.67, 1)
    expect(first.width).toBeGreaterThan(0)
    expect(first.bad).toBe(false)
  })

  it("marks a bad tap, and leaves out taps of other days", () => {
    const { make, tapAt, view } = setup()
    const sugar = make("Sugar", -5)
    const read = make("Read", 20)
    tapAt(sugar.id, at(0, 10, 0))
    tapAt(read.id, at(-1, 10, 0))
    tapAt(read.id, at(1, 10, 0))
    const strip = todayStrip(view(at(1, 11, 0)).d.points, NOW)
    expect(strip.blocks).toHaveLength(1)
    expect(strip.blocks[0]!.bad).toBe(true)
  })

  it("sums the net points of today like Daily does", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    const sugar = make("Sugar", -5)
    tapAt(read.id, at(0, 8, 0))
    tapAt(read.id, at(0, 9, 0))
    tapAt(sugar.id, at(0, 10, 0))
    const { d } = view()
    const strip = todayStrip(d.points, NOW)
    expect(strip.net).toBe(35)
    expect(strip.net).toBe(dailyPoints(d.points).get(dayStart(NOW))?.net)
  })

  it("puts the Now line at the time of now", () => {
    const strip = todayStrip([], at(0, 15, 0))
    expect(strip.now).toBe(50)
    expect(strip.net).toBe(0)
    expect(strip.blocks).toEqual([])
  })

  it("puts a tap before 06:00 at the left edge with a width of 0 or more", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    tapAt(read.id, at(0, 4, 30))
    const block = todayStrip(view().d.points, NOW).blocks[0]!
    expect(block.left).toBe(0)
    expect(block.width).toBe(0)
  })

  it("gives no block to an undone tap or a deleted tap, and no points either", () => {
    const { make, tapAt, store, view } = setup()
    const read = make("Read", 20)
    const walk = make("Walk", 15)
    tapAt(read.id, at(0, 9, 0))
    const gone = tapAt(walk.id, at(0, 10, 0))
    store.deleteTap(gone.id)
    tapAt(read.id, at(0, 11, 0))
    store.undo()
    const { d } = view()
    // d.points keeps the marked taps. The strip must skip them.
    expect(d.points.some((t) => t.mark !== "none")).toBe(true)
    const strip = todayStrip(d.points, NOW)
    expect(strip.blocks).toHaveLength(1)
    expect(strip.blocks[0]!.start).toBe(at(0, 9, 0))
    expect(strip.net).toBe(20)
  })

  it("gives no block to a tap that a new round hides", () => {
    const { make, tapAt, store, clock, view } = setup()
    const read = make("Read", 20)
    tapAt(read.id, at(0, 8, 0))
    clock.t = at(0, 9, 0)
    store.newRound()
    tapAt(read.id, at(0, 10, 0))
    const strip = todayStrip(view().d.points, NOW)
    expect(strip.blocks.map((b) => b.start)).toEqual([at(0, 10, 0)])
    expect(strip.net).toBe(20)
  })
})

describe("weekCells", () => {
  it("lists seven days, Monday first, and marks today and the days to come", () => {
    const cells = weekCells([], NOW)
    expect(cells.map((c) => c.key)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"])
    expect(cells.map((c) => c.today)).toEqual([false, false, true, false, false, false, false])
    expect(cells.map((c) => c.future)).toEqual([false, false, false, true, true, true, true])
  })

  it("gives the same net as Calendar for each day", () => {
    const { make, tapAt, view } = setup()
    const read = make("Read", 20)
    const sugar = make("Sugar", -30)
    tapAt(read.id, at(-2, 9, 0))
    tapAt(read.id, at(-2, 10, 0))
    tapAt(sugar.id, at(-1, 9, 0))
    tapAt(read.id, at(0, 9, 0))
    const { d } = view()
    const days = dailyPoints(d.points)
    const cells = weekCells(d.points, NOW)
    for (const cell of cells) expect(cell.net).toBe(days.get(cell.day)?.net ?? 0)
    expect(cells.map((c) => c.net)).toEqual([40, -30, 20, 0, 0, 0, 0])
    expect(cells.map((c) => c.taps)).toEqual([2, 1, 1, 0, 0, 0, 0])
  })

  it("shows 0 for a day before the round start, because those taps no longer count", () => {
    const { make, tapAt, store, clock, view } = setup()
    const read = make("Read", 20)
    tapAt(read.id, at(-2, 9, 0))
    clock.t = at(-1, 8, 0)
    store.newRound()
    tapAt(read.id, at(0, 9, 0))
    const { d } = view()
    const cells = weekCells(d.points, NOW)
    expect(cells[0]!.net).toBe(0)
    expect(cells[0]!.row).toBeUndefined()
    expect(cells[2]!.net).toBe(20)
  })

  it("starts the week on the Monday before a Sunday", () => {
    const sunday = new Date(2026, 10, 22, 10).getTime()
    const cells = weekCells([], sunday)
    expect(cells[0]!.key).toBe("2026-11-16")
    expect(cells[6]!.today).toBe(true)
    expect(cells.some((c) => c.future)).toBe(false)
  })
})

describe("miniStats", () => {
  it("gives the best streak and the tags with the most points of this round, as Stats does", () => {
    const { make, tapAt, view } = setup()
    const run = make("Run", 20, ["health"])
    const read = make("Read", 30, ["mind"])
    const sugar = make("Sugar", -5, ["health"])
    for (const day of [-3, -2, -1, 0]) tapAt(run.id, at(day, 8, 0))
    tapAt(read.id, at(0, 9, 0))
    tapAt(sugar.id, at(0, 10, 0))
    const { s, d } = view()
    const mini = miniStats(s, d.points, NOW)
    const stats = statsData({ ...s, taps: d.points }, NOW, "all")
    expect(mini.best).toBe(4)
    expect(mini.best).toBe(stats.best)
    expect(mini.tags).toEqual([{ name: "health", value: 75 }, { name: "mind", value: 30 }])
    expect(mini.max).toBe(75)
  })

  it("keeps the two tags with the most points, by size and then by name", () => {
    const { make, tapAt, view } = setup()
    const a = make("A", 10, ["alpha"])
    const b = make("B", 10, ["beta"])
    const c = make("C", 40, ["gamma"])
    tapAt(a.id, at(0, 8, 0))
    tapAt(b.id, at(0, 9, 0))
    tapAt(c.id, at(0, 10, 0))
    const { s, d } = view()
    expect(miniStats(s, d.points, NOW).tags.map((t) => t.name)).toEqual(["gamma", "alpha"])
    expect(miniStats(s, d.points, NOW, 3).tags.map((t) => t.name)).toEqual(["gamma", "alpha", "beta"])
  })

  it("counts the current round only: a new round restarts the streak and the tag points", () => {
    const { make, tapAt, store, clock, view } = setup()
    const run = make("Run", 20, ["health"])
    for (const day of [-3, -2, -1]) tapAt(run.id, at(day, 8, 0))
    clock.t = at(0, 7, 0)
    store.newRound()
    const { s, d } = view()
    const mini = miniStats(s, d.points, NOW)
    expect(mini.best).toBe(0)
    expect(mini.tags).toEqual([])
    expect(mini.max).toBe(1)
  })

  it("keeps a bad tag as a negative value", () => {
    const { make, tapAt, view } = setup()
    const sugar = make("Sugar", -5, ["food"])
    tapAt(sugar.id, at(0, 10, 0))
    const { s, d } = view()
    expect(miniStats(s, d.points, NOW).tags).toEqual([{ name: "food", value: -5 }])
  })
})
