import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { addDays, dayStart, derive } from "./derive"
import { DEFAULT_TAP_MIN, dayEndOf, endCheck, endClock, endFromText, MAX_COLS, NODE_REM, tapEnd, timelineItems } from "./day"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { endAtOffset } from "./pending"
import { dateKey } from "./stats"
import type { Tap } from "./types"
import { dayTimeline } from "../ui/day-timeline"
import { statsTab } from "../ui/stats-tab"
import type { UiState, ViewData } from "../ui/view-state"

// Unit P28 (Q-A 29.2, Q-A 29.3): the end of a tap, blocks on Daily, columns that form a staircase.
const MIN = 60_000
function setup(hour = 14, minute = 30) {
  const clock = { t: new Date(2026, 10, 15, hour, minute, 0).getTime() }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  clock.t = new Date(2026, 10, 15, 6, 0, 0).getTime()
  store.ensureFirstRound()
  clock.t = new Date(2026, 10, 15, hour, minute, 0).getTime()
  const task = store.addTask(null)
  store.editTask(task.id, { name: "Read <b>", value: 20 })
  return { clock, store, task, date: dateKey(clock.t) }
}
const at = (h: number, m = 0): number => new Date(2026, 10, 15, h, m, 0).getTime()
const tapOf = (store: Store, id: string): Tap => map<Tap>(store.doc, "taps").get(id)!
const rawTap = (id: string, time: number, patch: Partial<Tap> = {}): Tap => ({ id, taskId: "t", value: 20, time, deviceId: "mac", device: "Mac", mark: "none", ...patch })
const view = (store: Store, now: number, ui: Partial<UiState> = {}): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { tab: "day", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: dayStart(now), ...ui } as UiState, canUndo: true, canRedo: false }
}

describe("the end of a tap", () => {
  it("is the start plus 20 minutes when none is stored, and old taps need no migration", () => {
    const tap = rawTap("a", at(12, 30))
    expect(DEFAULT_TAP_MIN).toBe(20)
    expect(tapEnd(tap)).toBe(at(12, 50))
    expect("end" in tap).toBe(false)
  })
  it("uses a stored end, and ignores a stored end that is not after the start", () => {
    expect(tapEnd(rawTap("a", at(12, 30), { end: at(13, 15) }))).toBe(at(13, 15))
    expect(tapEnd(rawTap("a", at(12, 30), { end: at(12, 30) }))).toBe(at(12, 50))
    expect(tapEnd(rawTap("a", at(12, 30), { end: at(11, 0) }))).toBe(at(12, 50))
    expect(tapEnd(rawTap("a", at(12, 30), { end: NaN }))).toBe(at(12, 50))
  })
  it("never passes 24:00 of the day of the tap", () => {
    expect(tapEnd(rawTap("a", at(23, 50)))).toBe(dayEndOf(at(23, 50)))
    expect(tapEnd(rawTap("a", at(23, 0), { end: at(23, 0) + 3 * 3600_000 }))).toBe(dayEndOf(at(23, 0)))
  })
  it("reads and prints end times, with 24:00 as the end of the day", () => {
    const day = at(0)
    expect(endFromText("13:00", day)).toBe(at(13, 0))
    expect(endFromText(" 9.05 ", day)).toBe(at(9, 5))
    expect(endFromText("24:00", day)).toBe(dayEndOf(day))
    for (const bad of ["", "24:01", "25:00", "12:60", "abc", "1200"]) expect(endFromText(bad, day)).toBeNull()
    expect(endClock(at(13, 5), day)).toBe("13:05")
    expect(endClock(dayEndOf(day), day)).toBe("24:00")
  })
  it("checks that the end is after the start, within the day, and not the same", () => {
    const tap = rawTap("a", at(12, 30))
    expect(endCheck(tap, tap.time, at(12, 30))).toEqual({ ok: false, reason: "The end must be after the start" })
    expect(endCheck(tap, tap.time, at(12, 0))).toMatchObject({ ok: false })
    expect(endCheck(tap, tap.time, dayEndOf(tap.time) + MIN)).toEqual({ ok: false, reason: "The end must be before 24:00" })
    expect(endCheck(tap, tap.time, at(12, 50))).toEqual({ ok: false, reason: "Same end" })
    expect(endCheck(tap, tap.time, at(13, 0))).toEqual({ ok: true })
    expect(endCheck(tap, tap.time, dayEndOf(tap.time))).toEqual({ ok: true })
  })
  it("snaps the end under a point of the ruler to 15 minutes and stops at 24:00", () => {
    const rem = 16
    for (const hour of [2, 3.37, 6, 10]) {
      const end = (hours: number): number => endAtOffset(at(0), hours * hour * rem, rem, hour)
      expect(end(13)).toBe(at(13, 0))
      expect(end(13.3)).toBe(at(13, 15))
      expect(end(13.4)).toBe(at(13, 30))
      expect(end(-1)).toBe(at(0))
      expect(end(30)).toBe(dayEndOf(at(0)))
    }
  })
})

describe("set the end in the store", () => {
  it("saves the end of a new tap, keeps the value and adds one log row and one Undo step", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    // A new tap saves its end at tap time with the default length (Q-A 32.4).
    expect(tapOf(store, tap.id).end).toBe(at(12, 50))
    const rows = logEntries(store.doc).length
    const result = store.setTapEnd(tap.id, at(13, 0))
    expect(typeof result).toBe("object")
    expect(tapOf(store, tap.id).end).toBe(at(13, 0))
    expect(tapOf(store, tap.id).value).toBe(20)
    expect(tapOf(store, tap.id).time).toBe(at(12, 30))
    expect(logEntries(store.doc)).toHaveLength(rows + 1)
    const added = logEntries(store.doc).filter((e) => e.kind === "tap-end")
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ kind: "tap-end", tapId: tap.id, text: "End +20 Read <b> 12:50 \u2192 13:00" })
  })
  it("changes no points, no total and no streak", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    const before = derive(snapshot(store.doc), clock.t)
    store.setTapEnd(tap.id, at(14, 0))
    const after = derive(snapshot(store.doc), clock.t)
    expect([after.total, after.today, after.streak]).toEqual([before.total, before.today, before.streak])
  })
  it("allows an end after Now", () => {
    const { store, task, clock } = setup()
    clock.t = at(14, 20)
    const tap = store.tap(task.id)!
    expect(typeof store.setTapEnd(tap.id, at(15, 0))).toBe("object")
    expect(tapEnd(tapOf(store, tap.id))).toBe(at(15, 0))
  })
  it("refuses an end before the start, the same end, an old tap, an undone tap and a deleted tap", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    const rows = logEntries(store.doc).length
    expect(store.setTapEnd(tap.id, at(12, 0))).toBe("The end must be after the start")
    expect(store.setTapEnd(tap.id, at(12, 50))).toBe("Same end")
    expect(store.setTapEnd(tap.id, dayEndOf(tap.time) + MIN)).toBe("The end must be before 24:00")
    expect(logEntries(store.doc)).toHaveLength(rows)
    const gone = store.tap(task.id)!
    store.deleteTap(gone.id)
    expect(store.setTapEnd(gone.id, at(13, 30))).toBe("Not a counted tap")
    clock.t = at(12, 40)
    const undone = store.tap(task.id)!
    store.undo()
    expect(store.setTapEnd(undone.id, at(13, 30))).toBe("Not a counted tap")
    // Yesterday is still inside the window. Two days back is not (Q-A 30.7).
    clock.t = addDays(at(12, 30), 2)
    expect(store.setTapEnd(tap.id, at(13, 0))).toBe("Yesterday and today only")
  })
  it("Undo takes the end back, Redo sets it again, and each appends a row", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    store.setTapEnd(tap.id, at(13, 0))
    store.undo()
    expect(tapOf(store, tap.id).end).toBe(at(12, 50))
    expect(tapEnd(tapOf(store, tap.id))).toBe(at(12, 50))
    store.redo()
    expect(tapOf(store, tap.id).end).toBe(at(13, 0))
    const kinds = logEntries(store.doc).map((e) => e.kind)
    expect(kinds.filter((k) => k === "tap-end")).toHaveLength(1)
    expect(kinds.filter((k) => k === "undo")).toHaveLength(1)
    expect(kinds.filter((k) => k === "redo")).toHaveLength(1)
  })
  it("a move keeps the length of a stored end, and an old tap with no end follows the start", () => {
    const { store, task, clock, date } = setup()
    clock.t = at(12, 30)
    const a = store.tap(task.id)!
    store.setTapEnd(a.id, at(13, 30))
    store.moveTap(a.id, date, 9 * 60)
    expect(tapOf(store, a.id).time).toBe(at(9, 0))
    expect(tapOf(store, a.id).end).toBe(at(10, 0))
    clock.t = at(12, 35)
    const b = store.tap(task.id)!
    store.moveTap(b.id, date, 10 * 60)
    expect(tapOf(store, b.id).end).toBe(at(10, 20))
    expect(tapEnd(tapOf(store, b.id))).toBe(at(10, 20))
    // An old tap has no stored end. It keeps no end and shows 20 minutes after its start (Q-A 32.4).
    const old = rawTap("old", at(8, 0))
    map<Tap>(store.doc, "taps").set(old.id, old)
    store.moveTap(old.id, date, 9 * 60)
    expect(tapOf(store, old.id).end).toBeUndefined()
    expect(tapEnd(tapOf(store, old.id))).toBe(at(9, 20))
  })
  it("a move late in the day caps a stored end at 24:00", () => {
    const { store, task, clock, date } = setup(23, 50)
    clock.t = at(9, 0)
    const a = store.tap(task.id)!
    store.setTapEnd(a.id, at(12, 0))
    clock.t = at(23, 50)
    store.moveTap(a.id, date, 23 * 60 + 30)
    expect(tapOf(store, a.id).end).toBe(dayEndOf(a.time))
    expect(tapOf(store, a.id).end!).toBeGreaterThan(tapOf(store, a.id).time)
  })
  it("an end set on one device shows on the other, and an old app that spreads the tap keeps it", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    const peer = newDoc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    store.setTapEnd(tap.id, at(13, 0))
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    expect(snapshot(peer).taps.find((t) => t.id === tap.id)?.end).toBe(at(13, 0))
    // An old version writes {...tap, mark} on Undo. The new field stays.
    const old = { ...tapOf(store, tap.id), mark: "undone" as const }
    expect(old.end).toBe(at(13, 0))
  })
  it("shows Change end rows in the Stats log filter and keeps the original rows", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    const first = logEntries(store.doc).find((e) => e.kind === "tap")!
    store.setTapEnd(tap.id, at(13, 0))
    expect(logEntries(store.doc).find((e) => e.id === first.id)).toEqual(first)
    const html = statsTab(view(store, clock.t, { tab: "stats" }), logEntries(store.doc), clock.t)
    expect(html).toContain("Change end")
    expect(html).toContain("End +20")
  })
})

describe("blocks on Daily", () => {
  const day = at(0)
  it("draws a block from the start for the length of the tap, at least one line", () => {
    const tap = rawTap("a", at(12, 30), { end: at(14, 30) })
    for (const hour of [2, 6, 10]) {
      const [item] = timelineItems(day, [tap], at(23, 0), hour)
      expect(item!.top).toBeCloseTo(12.5 * hour)
      expect(item!.height).toBeCloseTo(2 * hour)
    }
    const short = timelineItems(day, [rawTap("b", at(9, 0))], at(23, 0), 2)[0]!
    expect(short.height).toBe(NODE_REM)
    const long = timelineItems(day, [rawTap("c", at(9, 0))], at(23, 0), 10)[0]!
    expect(long.height).toBeCloseTo(10 / 3)
  })
  it("gives blocks that do not overlap the full width", () => {
    const items = timelineItems(day, [rawTap("a", at(9, 0)), rawTap("b", at(10, 0))], at(23, 0))
    expect(items.map((i) => [i.col, i.cols])).toEqual([[0, 1], [0, 1], [0, 1]])
    // Back to back: one ends where the next starts. They do not overlap.
    const touching = timelineItems(day, [rawTap("a", at(9, 0), { end: at(9, 30) }), rawTap("b", at(9, 30))], at(23, 0))
    expect(touching.map((i) => i.col)).toEqual([0, 0, 0])
  })
  it("puts overlapping blocks side by side, one column to the right each, in time order", () => {
    const taps = [rawTap("a", at(12, 30), { end: at(13, 0) }), rawTap("b", at(12, 40), { end: at(13, 30) }), rawTap("c", at(12, 50), { end: at(13, 15) })]
    const items = timelineItems(day, [...taps].reverse(), at(23, 0), 6)
    expect(items.map((i) => i.id)).toEqual(["a", "b", "c", "now"])
    expect(items.slice(0, 3).map((i) => [i.col, i.cols])).toEqual([[0, 3], [1, 3], [2, 3]])
    for (const item of items.slice(0, 3)) expect(item.top).toBeCloseTo(item.anchor)
  })
  it("reuses a column when it is free again, and the columns of one cluster share the width", () => {
    const taps = [rawTap("a", at(12, 0), { end: at(12, 30) }), rawTap("b", at(12, 10), { end: at(13, 30) }), rawTap("c", at(12, 40), { end: at(13, 0) })]
    const items = timelineItems(day, taps, at(23, 0), 6)
    expect(items.slice(0, 3).map((i) => [i.col, i.cols])).toEqual([[0, 2], [1, 2], [0, 2]])
    // A later block that touches nothing is a new cluster with the full width.
    const later = timelineItems(day, [...taps, rawTap("d", at(15, 0))], at(23, 0), 6).find((i) => i.id === "d")!
    expect([later.col, later.cols]).toEqual([0, 1])
  })
  it("uses the visible extent: a short block that is one line high still overlaps a neighbour", () => {
    // At 2 rem per hour a 20 minute tap is 0.67 rem, but it shows 1.75 rem. A tap 30 minutes later starts at 1 rem: overlap.
    const items = timelineItems(day, [rawTap("a", at(9, 0)), rawTap("b", at(9, 30))], at(23, 0), 2)
    expect(items.slice(0, 2).map((i) => [i.col, i.cols])).toEqual([[0, 2], [1, 2]])
    // Two hours apart at 2 rem per hour: 4 rem apart, no overlap.
    const apart = timelineItems(day, [rawTap("a", at(9, 0)), rawTap("b", at(11, 0))], at(23, 0), 2)
    expect(apart.slice(0, 2).map((i) => i.cols)).toEqual([1, 1])
  })
  it("steps down when all columns are busy, so no more than 6 columns are ever used", () => {
    const taps = Array.from({ length: 9 }, (_, i) => rawTap(`t${i}`, at(12, 0) + i * 1000, { end: at(13, 0) }))
    const items = timelineItems(day, taps, at(23, 0), 6).filter((i) => i.tap)
    expect(Math.max(...items.map((i) => i.cols))).toBe(MAX_COLS)
    expect(items.slice(6).every((i) => i.top > i.anchor)).toBe(true)
  })
  it("treats a chain break as one line with no end", () => {
    const brk = rawTap("brk", at(0), { chainBreak: true, deviceId: "", device: "" })
    const [item] = timelineItems(day, [brk], at(23, 0), 6)
    expect(item!.height).toBe(NODE_REM)
  })
  it("keeps the Now button in the same column logic and puts it last", () => {
    const items = timelineItems(day, [rawTap("a", at(14, 20), { end: at(15, 0) })], at(14, 30), 6)
    expect(items.map((i) => i.id)).toEqual(["a", "now"])
    expect(items[1]!.col).toBe(1)
  })
})

describe("the markup of a block", () => {
  it("shows start to end in a tall block, the end in the tooltip, a resize handle for today, and the to field", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    const tap = store.tap(task.id)!
    store.setTapEnd(tap.id, at(13, 15))
    const v = view(store, clock.t)
    const html = dayTimeline(v, snapshot(store.doc).taps, () => "Read", null, clock.t, 6)
    expect(html).toContain("\u2192 13:15")
    expect(html).toContain('data-end="')
    expect(html).toContain('data-resize-tap="' + tap.id + '"')
    expect(html).toContain("--col:0;--cols:")
    expect(html).toContain("12:30 \u2192 13:15")
    const form = dayTimeline(v, snapshot(store.doc).taps, () => "Read", null, clock.t, 6, { edit: { id: tap.id, value: "12:30", to: "13:15" }, sel: tap.id })
    expect(form).toContain('data-f="tap-end"')
    expect(form).toContain('value="13:15"')
    expect(form).not.toContain("data-resize-tap")
    const past = dayTimeline(view(store, clock.t, { calendarDay: addDays(dayStart(clock.t), -1) }), snapshot(store.doc).taps, () => "Read", null, clock.t, 6)
    expect(past).not.toContain("data-resize-tap")
  })
  it("marks columns of a staircase and escapes the name", () => {
    const { store, task, clock } = setup()
    clock.t = at(12, 30)
    store.tap(task.id)
    clock.t = at(12, 40)
    store.tap(task.id)
    clock.t = at(15, 0)
    const html = dayTimeline(view(store, clock.t), snapshot(store.doc).taps, () => "<i>Read</i>", null, clock.t, 6)
    expect(html).toContain("day-event editable stair")
    expect(html).toContain("--col:1;--cols:2")
    expect(html).not.toContain("<i>Read</i>")
  })
})
