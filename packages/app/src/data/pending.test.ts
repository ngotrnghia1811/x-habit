import { afterEach, describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { addDays, dayStart, derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { taskChoices, timelineItems } from "./day"
import { canDrop, doneToday, dropCheck, leftCount, minuteText, openOneOffs, parseOneOff, repeatedChoices, snapMinute } from "./pending"
import { tableRows } from "./task-table"
import { dailyStreak } from "./derive"
import { dateKey } from "./stats"
import type { Task } from "./types"
import { pendingPanel } from "../ui/pending-panel"
import { calendarTab, tapName, savedTexts } from "../ui/calendar-tab"
import { dayTab } from "../ui/day-tab"
import { statsTab } from "../ui/stats-tab"
import type { UiState, ViewData } from "../ui/view-state"

const TZ = process.env.TZ
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ })

// 09:01 on Sunday 15 Nov 2026. Round 1 starts at this time unless a test moves the clock before it.
function setup(start = new Date(2026, 10, 15, 9, 1, 10).getTime()) {
  const clock = { t: start }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const task = store.addTask(null)
  store.editTask(task.id, { name: '<Read "book">', value: 20 })
  return { clock, store, task, date: dateKey(clock.t) }
}
const view = (store: Store, now: number, ui: Partial<UiState> = {}): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { calendarDay: dayStart(now), calendarView: "month", ...ui } as UiState, canUndo: true, canRedo: false }
}
const at = (clock: { t: number }, hour: number, minute: number): number => new Date(clock.t).setHours(hour, minute, 0, 0)

describe("one-off text", () => {
  it("reads a trailing or a leading signed number and keeps other numbers in the name", () => {
    expect(parseOneOff("Call bank +10")).toEqual({ name: "Call bank", value: 10 })
    expect(parseOneOff("Pay rent -50")).toEqual({ name: "Pay rent", value: -50 })
    expect(parseOneOff("-5 x")).toEqual({ name: "x", value: -5 })
    expect(parseOneOff("+7 Stretch more")).toEqual({ name: "Stretch more", value: 7 })
    expect(parseOneOff("Read")).toEqual({ name: "Read", value: 0 })
    expect(parseOneOff("  Read   2 chapters ")).toEqual({ name: "Read 2 chapters", value: 0 })
    expect(parseOneOff("Call \u221210")).toEqual({ name: "Call", value: -10 })
    expect(parseOneOff("")).toBeNull()
    expect(parseOneOff("   ")).toBeNull()
    expect(parseOneOff("+10")).toBeNull()
  })
})

describe("Pending: repeated tasks", () => {
  it("matches Main eligibility and keeps a task after its tap, with a done-today count", () => {
    const { store, clock, task } = setup()
    const parent = store.addTask(null)
    const child = store.addTask(parent.id)
    store.editTask(parent.id, { value: null })
    const hidden = store.addTask(null)
    const hiddenChild = store.addTask(hidden.id)
    store.setState(hidden.id, "hidden")
    const archived = store.addTask(null); store.setState(archived.id, "archived")
    const deleted = store.addTask(null); store.setState(deleted.id, "deleted")
    const ids = () => repeatedChoices(snapshot(store.doc)).map((c) => c.task.id).sort()
    expect(ids()).toEqual([task.id, child.id].sort())
    expect(repeatedChoices(snapshot(store.doc)).some((c) => c.task.id === hiddenChild.id)).toBe(false)
    expect(leftCount(snapshot(store.doc), clock.t)).toBe(2)
    store.tap(task.id)
    store.tap(task.id)
    expect(ids()).toEqual([task.id, child.id].sort())
    expect(doneToday(snapshot(store.doc), clock.t).get(task.id)).toBe(2)
    expect(leftCount(snapshot(store.doc), clock.t)).toBe(1)
    // A deleted tap or an Undo takes the count back.
    store.undo()
    expect(doneToday(snapshot(store.doc), clock.t).get(task.id)).toBe(1)
    clock.t = addDays(clock.t, 1)
    expect(doneToday(snapshot(store.doc), clock.t).size).toBe(0)
    expect(ids()).toEqual([task.id, child.id].sort())
  })
})

describe("Pending: one-off tasks", () => {
  it("stores a one-off task that Main, Tasks, Text and the Daily entry never show", () => {
    const { store, clock } = setup()
    const one = store.addOneOff("Call bank +10")!
    expect(one).toMatchObject({ name: "Call bank", value: 10, oneOff: true, state: "active", parentId: null })
    const s = snapshot(store.doc)
    expect(openOneOffs(s).map((t) => t.id)).toEqual([one.id])
    expect(taskChoices(s.tasks, "").some((c) => c.task.id === one.id)).toBe(false)
    expect(repeatedChoices(s).some((c) => c.task.id === one.id)).toBe(false)
    expect(derive(s, clock.t).kids.get(null)?.some((t) => t.id === one.id)).toBe(false)
    expect(tableRows(s.tasks).map((r) => r.task.id)).not.toContain(one.id)
    expect(store.addOneOff("   ")).toBeNull()
    expect(store.addOneOff("Read")?.value).toBe(0)
  })
  it("leaves Pending after its tap and comes back after Undo and again after Redo", () => {
    const { store } = setup()
    const one = store.addOneOff("Call bank +10")!
    const open = () => openOneOffs(snapshot(store.doc)).map((t) => t.id)
    expect(store.tap(one.id)?.value).toBe(10)
    expect(open()).toEqual([])
    expect(store.tap(one.id)).toBeNull()
    expect(derive(snapshot(store.doc), 0).total).toBeDefined()
    store.undo()
    expect(open()).toEqual([one.id])
    store.redo()
    expect(open()).toEqual([])
    // The history stays: the task and its tap are still in the document.
    expect(snapshot(store.doc).tasks.some((t) => t.id === one.id)).toBe(true)
    expect(snapshot(store.doc).taps.filter((t) => t.taskId === one.id)).toHaveLength(1)
  })
  it("never expires, also across midnight and many days", () => {
    const { store, clock } = setup()
    const one = store.addOneOff("Call bank +10")!
    for (const days of [1, 2, 40]) {
      clock.t = addDays(dayStart(clock.t), days)
      expect(openOneOffs(snapshot(store.doc)).map((t) => t.id)).toEqual([one.id])
      expect(canDrop(snapshot(store.doc), one.id)).toBe(true)
    }
  })
  it("adds a one-off as one Undo step with one log row", () => {
    const { store } = setup()
    const before = logEntries(store.doc).length
    const one = store.addOneOff("Call bank +10")!
    expect(logEntries(store.doc).length).toBe(before + 1)
    store.undo()
    expect(openOneOffs(snapshot(store.doc))).toEqual([])
    expect(store.task(one.id)).toBeUndefined()
  })
})

// A day at 14:37 with Round 1 that started at 06:00, so earlier hours of today are inside the round.
function day() {
  const first = new Store(newDoc(), { id: "mac", name: "Mac" }, () => new Date(2026, 10, 15, 6, 0, 0).getTime())
  first.ensureFirstRound()
  const now = { t: new Date(2026, 10, 15, 14, 37, 0).getTime() }
  const store = new Store(first.doc, { id: "mac", name: "Mac" }, () => now.t)
  const task = store.addTask(null)
  store.editTask(task.id, { name: "Kendo", value: 20 })
  return { store, now, task, date: dateKey(now.t) }
}

describe("Drop on a Daily hour", () => {
  it("snaps to 15 minutes", () => {
    expect([0, 7, 8, 22, 23, 1439].map(snapMinute)).toEqual([0, 0, 15, 15, 30, 1425])
    expect(minuteText(555)).toBe("09:15")
  })
  it("logs a normal tap at an earlier hour of today with one log row", () => {
    const { store, now, task, date } = day()
    const before = logEntries(store.doc).length
    const tap = store.dropTap(task.id, date, 9 * 60 + 15)
    if (typeof tap === "string") throw new Error(tap)
    expect(tap.time).toBe(at(now, 9, 15))
    expect(tap.value).toBe(20)
    expect(tap.mark).toBe("none")
    const rows = logEntries(store.doc)
    expect(rows.length).toBe(before + 1)
    const row = rows.find((e) => e.tapId === tap.id)!
    expect(row.kind).toBe("tap")
    expect(row.text).toBe("+20 Kendo at 09:15")
    // The log row has the moment of the drop. The tap has the dropped time.
    expect(row.time).toBe(now.t)
  })
  it("refuses a time after Now, two days back and a time before the round, and records nothing", () => {
    const { store, now, task, date } = day()
    const state = () => ({ taps: snapshot(store.doc).taps.length, logs: logEntries(store.doc).length, undo: store.history.canUndo })
    const before = state()
    expect(store.dropTap(task.id, date, 15 * 60)).toBe("After now (14:37)")
    // Yesterday is inside the window (Q-A 30.7). It is before this round, so it is refused for that reason. Two days back is outside.
    expect(store.dropTap(task.id, "2026-11-14", 9 * 60)).toBe("Before this round started")
    expect(store.dropTap(task.id, "2026-11-13", 9 * 60)).toBe("Yesterday and today only")
    expect(store.dropTap(task.id, date, 5 * 60)).toBe("Before this round started")
    expect(store.dropTap("missing", date, 9 * 60)).toBe("Not in Pending")
    expect(state()).toEqual(before)
    // At the last quarter before Now it works. The same minute as Now rounds to a time after Now and is refused.
    expect(typeof store.dropTap(task.id, date, 14 * 60 + 30)).toBe("object")
    expect(dropCheck(snapshot(store.doc), date, 14 * 60 + 45, now.t)).toMatchObject({ ok: false })
    expect(dropCheck(snapshot(store.doc), date, 6 * 60, now.t)).toMatchObject({ ok: true })
  })
  it("counts a dropped tap in totals and streaks like a normal tap, and Undo and Redo work", () => {
    const { store, now, task, date } = day()
    const before = derive(snapshot(store.doc), now.t)
    expect(typeof store.dropTap(task.id, date, 9 * 60)).toBe("object")
    const s = snapshot(store.doc)
    const d = derive(s, now.t)
    expect(d.total).toBe(before.total + 20)
    expect(d.today).toBe(before.today + 20)
    expect(d.info.get(task.id)?.todayCount).toBe(1)
    expect(dailyStreak(s.taps.filter((t) => t.mark === "none"), now.t)).toBe(1)
    expect(d.info.get(task.id)?.streak).toBe(1)
    expect(doneToday(s, now.t).get(task.id)).toBe(1)
    // A repeated task stays in Pending.
    expect(repeatedChoices(s).some((c) => c.task.id === task.id)).toBe(true)
    store.undo()
    expect(derive(snapshot(store.doc), now.t).total).toBe(before.total)
    expect(logEntries(store.doc).at(-1)?.kind).toBe("undo")
    store.redo()
    expect(derive(snapshot(store.doc), now.t).total).toBe(before.total + 20)
    expect(logEntries(store.doc).at(-1)?.kind).toBe("redo")
    // The original log row of the tap stays unchanged (Q-A 7.2).
    expect(logEntries(store.doc).filter((e) => e.kind === "tap").map((e) => e.text)).toEqual(["+20 Kendo at 09:00"])
  })
  it("drops a one-off at an earlier hour: it leaves Pending and Undo brings it back", () => {
    const { store, now, date } = day()
    const one = store.addOneOff("Call bank +10")!
    expect(typeof store.dropTap(one.id, date, 8 * 60 + 45)).toBe("object")
    expect(openOneOffs(snapshot(store.doc))).toEqual([])
    expect(store.dropTap(one.id, date, 9 * 60)).toBe("Not in Pending")
    store.undo()
    expect(openOneOffs(snapshot(store.doc)).map((t) => t.id)).toEqual([one.id])
    expect(now.t).toBeGreaterThan(0)
  })
  it("shows the saved name without the time suffix in Calendar and Daily lists", () => {
    const { store, now, task, date } = day()
    const tap = store.dropTap(task.id, date, 14 * 60 + 15)
    if (typeof tap === "string") throw new Error(tap)
    expect(tapName(tap, view(store, now.t), savedTexts(logEntries(store.doc)))).toBe("Kendo")
    // A task whose own name ends in a time keeps it when the time is not the tap minute.
    const odd = store.addTask(null)
    store.editTask(odd.id, { name: "Call at 10:00", value: 5 })
    const oddTap = store.tap(odd.id)!
    expect(tapName(oddTap, view(store, now.t), savedTexts(logEntries(store.doc)))).toBe("Call at 10:00")
  })
  it("places the dropped tap on the Daily timeline at its own hour", () => {
    const { store, now, task, date } = day()
    const tap = store.dropTap(task.id, date, 9 * 60)
    if (typeof tap === "string") throw new Error(tap)
    const items = timelineItems(now.t, snapshot(store.doc).taps, now.t)
    expect(items.find((i) => i.tap?.id === tap.id)?.time).toBe(at(now, 9, 0))
  })
})

describe("Old plans", () => {
  it("clears every stored plan once, writes no log row and no Undo step, and keeps other maps", () => {
    const { store, task } = setup()
    store.tap(task.id)
    const plans = map<unknown>(store.doc, "plans")
    plans.set("a", { id: "a", taskId: task.id, date: "2026-11-15", minute: 600, created: 1, deviceId: "mac", mark: "none" })
    plans.set("b", { id: "b", taskId: task.id, date: "2026-11-14", band: "evening", created: 1, deviceId: "mac", mark: "done" })
    const counts = () => ["tasks", "taps", "rounds", "tags", "log", "settings", "timers", "focus"].map((n) => map(store.doc, n as never).size)
    const before = counts()
    const undoSteps = store.history.canUndo
    const rowsBefore = logEntries(store.doc).map((e) => e.id)
    expect(store.clearPlans()).toBe(2)
    expect(plans.size).toBe(0)
    expect(counts()).toEqual(before)
    expect(logEntries(store.doc).map((e) => e.id)).toEqual(rowsBefore)
    expect(store.history.canUndo).toBe(undoSteps)
    // A second run finds nothing and writes nothing.
    let updates = 0
    store.doc.on("update", () => { updates++ })
    expect(store.clearPlans()).toBe(0)
    expect(updates).toBe(0)
  })
  it("loads an old document with no plans and reaches a peer", () => {
    const { store, task } = setup()
    expect(store.clearPlans()).toBe(0)
    const peer = newDoc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    map<unknown>(peer, "plans").set("x", { id: "x", taskId: task.id })
    Y.applyUpdate(store.doc, Y.encodeStateAsUpdate(peer))
    expect(store.clearPlans()).toBe(1)
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    expect(map(peer, "plans").size).toBe(0)
    expect(snapshot(store.doc)).not.toHaveProperty("plans")
  })
  it("keeps old plan rows in the click log, and the filter shows Plan only while such rows exist", () => {
    const { store, clock } = setup()
    const rows = (kind: "plan" | "tap") => [{ id: "p1", time: clock.t, deviceId: "mac", device: "Mac", kind, text: "Read: plan for 10:00" }]
    const v = view(store, clock.t, { logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, statsTag: "all", statsRange: "day" } as Partial<UiState>)
    const withPlan = statsTab(v, rows("plan"), clock.t)
    expect(withPlan).toContain('data-kind="plan"')
    expect(withPlan).toContain('<option value="plan"')
    expect(statsTab(v, rows("tap"), clock.t)).not.toContain('<option value="plan"')
  })
})

describe("Pending panel", () => {
  it("has the quick-add form, two foldable groups, escaped text and no Plan feature", () => {
    const { store, clock } = setup()
    store.addOneOff("Call <bank> +10")
    const v = view(store, clock.t)
    const panel = pendingPanel(v, clock.t, "docked", new Set(), "my <draft>")
    expect(panel).toContain('data-testid="pending-add"')
    expect(panel).toContain('data-f="oneoff"')
    expect(panel).toContain("my &lt;draft&gt;")
    expect(panel).toContain("Repeated tasks")
    expect(panel).toContain("One-off tasks")
    expect(panel).toContain("2 left")
    expect(panel).toContain("&lt;Read &quot;book&quot;&gt;")
    expect(panel).not.toContain('<Read "book">')
    expect(panel).toContain("Call &lt;bank&gt;")
    expect(panel).toContain('data-act="pending-done"')
    expect(panel).toContain('data-act="pending-float"')
    expect(panel).not.toMatch(/plan-|Planned|>(Plan|Move)</i)
    expect(pendingPanel(v, clock.t, "float", new Set(), "")).toContain('data-act="pending-dock"')
    expect(pendingPanel(v, clock.t, "phone", new Set(), "")).not.toMatch(/pending-float|pending-dock/)
  })
  it("hides the rows of a folded group and keeps the fold button", () => {
    const { store, clock, task } = setup()
    store.addOneOff("Call bank +10")
    const v = view(store, clock.t)
    const open = pendingPanel(v, clock.t, "docked", new Set(), "")
    expect(open).toContain(`data-task-id="${task.id}"`)
    expect(open).toContain('aria-expanded="true"')
    const folded = pendingPanel(v, clock.t, "docked", new Set(["repeated", "oneoff"]), "")
    expect(folded).not.toContain("data-task-id=")
    expect(folded).toContain('data-v="repeated"')
    expect(folded).toContain('aria-expanded="false"')
    const sub = pendingPanel(v, clock.t, "docked", new Set(["r:Tasks"]), "")
    expect(sub).toContain('data-v="r:Tasks"')
    expect(sub).not.toContain(`data-task-id="${task.id}"`)
  })
  it("shows the done-today count of a repeated task and no Done button on it", () => {
    const { store, clock, task } = setup()
    store.tap(task.id)
    store.tap(task.id)
    const panel = pendingPanel(view(store, clock.t), clock.t, "docked", new Set(), "")
    expect(panel).toContain("✓ 2")
    expect(panel).toContain(`data-task-id="${task.id}"`)
    expect(panel).not.toContain('data-act="pending-done"')
  })
  it("names the tab Daily and the Calendar button Open in Daily", () => {
    const { store, clock } = setup()
    const v = view(store, clock.t)
    // The tab name is in the top bar now (Q-A 40.4), so the Daily row has no title of its own.
    expect(dayTab(v, logEntries(store.doc), null, clock.t)).not.toContain("<h2")
    expect(dayTab(v, logEntries(store.doc), null, clock.t)).not.toMatch(/day-plan|day-band|plan-/)
    expect(calendarTab({ ...v, ui: { ...v.ui, calendarView: "month" } }, logEntries(store.doc))).toContain("Open in Daily")
  })
})

describe("Task type", () => {
  it("accepts the oneOff flag", () => {
    const t: Task = { id: "1", parentId: null, order: 0, name: "x", value: 0, icon: "spark", color: "#000", tags: [], goal: null, state: "active", created: 0, oneOff: true }
    expect(t.oneOff).toBe(true)
  })
})
