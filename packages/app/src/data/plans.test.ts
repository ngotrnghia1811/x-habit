import { afterEach, describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { addDays, dayStart, derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { CARD_REM, PLAN_REM, timelineItems, timelinePosition } from "./day"
import { BANDS, pendingChoices, planTime, snapMinute, todayPlans } from "./plans"
import { dateKey } from "./stats"
import type { Plan, Tap, Task } from "./types"
import { pendingPanel } from "../ui/pending-panel"
import { dayTab } from "../ui/day-tab"

const TZ = process.env.TZ
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ })
function setup() {
  const clock = { t: new Date(2026, 10, 15, 9, 1, 10).getTime() }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const task = store.addTask(null)
  store.editTask(task.id, { name: '<Read "book">', value: 20 })
  return { clock, store, task, date: dateKey(clock.t) }
}
describe("Pending tasks and plans", () => {
  it("loads old documents without plans and does not create points", () => {
    const { store, clock } = setup()
    expect(snapshot(store.doc).plans).toEqual([])
    const s = snapshot(store.doc)
    delete s.plans
    expect(todayPlans(s, clock.t)).toEqual([])
    expect(derive(s, clock.t).total).toBe(0)
  })
  it("matches Main eligibility and effective own taps today, including negative and zero taps", () => {
    const { store, clock, task } = setup()
    const parent = store.addTask(null)
    const child = store.addTask(parent.id)
    store.editTask(parent.id, { value: null })
    const hidden = store.addTask(null)
    const hiddenChild = store.addTask(hidden.id)
    store.setState(hidden.id, "hidden")
    const archived = store.addTask(null); store.setState(archived.id, "archived")
    const deleted = store.addTask(null); store.setState(deleted.id, "deleted")
    expect(pendingChoices(snapshot(store.doc), clock.t).map((c) => c.task.id).sort()).toEqual([task.id, child.id].sort())
    expect(pendingChoices(snapshot(store.doc), clock.t).some((c) => c.task.id === hiddenChild.id)).toBe(false)
    store.editTask(child.id, { value: -30 }); store.tap(child.id)
    expect(pendingChoices(snapshot(store.doc), clock.t).map((c) => c.task.id)).toEqual([task.id])
    store.undo()
    expect(pendingChoices(snapshot(store.doc), clock.t)).toHaveLength(2)
    store.editTask(task.id, { value: 0 }); const tap = store.tap(task.id)!
    expect(pendingChoices(snapshot(store.doc), clock.t)).toHaveLength(1)
    store.deleteTap(tap.id)
    expect(pendingChoices(snapshot(store.doc), clock.t)).toHaveLength(2)
    clock.t = addDays(clock.t, 1)
    expect(pendingChoices(snapshot(store.doc), clock.t)).toHaveLength(2)
  })
  it("adds, moves and removes one plan with separate append-only logs and Undo steps", () => {
    const { store, task, clock, date } = setup()
    const first = store.planTask(task.id, date, { minute: 615 })!
    const saved = structuredClone(logEntries(store.doc))
    expect(first).toMatchObject({ taskId: task.id, date, minute: 615, mark: "none", deviceId: "mac" })
    const moved = store.planTask(task.id, date, { band: "evening" })!
    expect(moved.id).toBe(first.id)
    expect(moved.minute).toBeUndefined()
    expect(snapshot(store.doc).plans).toHaveLength(1)
    expect(derive(snapshot(store.doc), clock.t).total).toBe(0)
    expect(store.removePlan(first.id)).toBe(true)
    expect(todayPlans(snapshot(store.doc), clock.t)).toHaveLength(0)
    store.undo(); expect(todayPlans(snapshot(store.doc), clock.t)[0]?.band).toBe("evening")
    store.undo(); expect(todayPlans(snapshot(store.doc), clock.t)[0]?.minute).toBe(615)
    store.undo(); expect(todayPlans(snapshot(store.doc), clock.t)).toHaveLength(0)
    store.redo(); store.redo(); store.redo()
    expect(todayPlans(snapshot(store.doc), clock.t)).toHaveLength(0)
    for (const row of saved) expect(logEntries(store.doc).find((e) => e.id === row.id)).toEqual(row)
    expect(logEntries(store.doc).filter((e) => e.kind === "plan")).toHaveLength(3)
  })
  it("Done is one ordinary tap at press time with the current value, undone atomically", () => {
    const { store, task, clock, date } = setup()
    const plan = store.planTask(task.id, date, { minute: 60 })!
    store.editTask(task.id, { value: -35 })
    clock.t += 123_000
    const tap = store.donePlan(plan.id)!
    expect(tap).toMatchObject({ value: -35, time: clock.t, taskId: task.id, mark: "none" })
    expect(store.donePlan(plan.id)).toBeNull()
    const saved = structuredClone(logEntries(store.doc).find((e) => e.tapId === tap.id))
    expect(saved?.kind).toBe("tap")
    expect(derive(snapshot(store.doc), clock.t).total).toBe(-35)
    store.undo()
    expect(map<Tap>(store.doc, "taps").get(tap.id)?.mark).toBe("undone")
    expect(todayPlans(snapshot(store.doc), clock.t)).toHaveLength(1)
    store.redo()
    expect(todayPlans(snapshot(store.doc), clock.t)).toHaveLength(0)
    expect(derive(snapshot(store.doc), clock.t).total).toBe(-35)
    expect(logEntries(store.doc).find((e) => e.id === saved?.id)).toEqual(saved)
    expect(logEntries(store.doc).filter((e) => e.kind === "tap")).toHaveLength(1)
  })
  it("rejects invalid targets, nonpending tasks, stale forms and expired Done without points", () => {
    const { store, task, clock, date } = setup()
    for (const minute of [-15, 1440, 1, NaN, Infinity]) expect(store.planTask(task.id, date, { minute })).toBeNull()
    const plan = store.planTask(task.id, date, { band: "morning" })!
    store.tap(task.id)
    expect(store.donePlan(plan.id)).toBeNull()
    store.undo()
    clock.t = addDays(dayStart(clock.t), 1)
    expect(todayPlans(snapshot(store.doc), clock.t)).toEqual([])
    expect(store.donePlan(plan.id)).toBeNull()
    expect(store.removePlan(plan.id)).toBe(false)
    expect(store.planTask(task.id, date, { minute: 600 })).toBeNull()
    expect(derive(snapshot(store.doc), clock.t).total).toBe(0)
    store.editTask(task.id, { value: null })
    expect(store.planTask(task.id, dateKey(clock.t), { band: "morning" })).toBeNull()
  })
  it("places bands and quarter-hour times with calendar arithmetic across DST and year ends", () => {
    process.env.TZ = "America/New_York"
    expect(BANDS.map((b) => [b.start, b.end])).toEqual([[300, 720], [720, 1020], [1020, 1440]])
    for (const date of ["2026-03-08", "2026-11-01", "2026-12-31"]) {
      expect(new Date(planTime({ date, band: "morning" })).getHours()).toBe(5)
      expect(new Date(planTime({ date, band: "afternoon" })).getHours()).toBe(12)
      expect(new Date(planTime({ date, band: "evening" })).getHours()).toBe(17)
    }
    expect(new Date(planTime({ date: "2026-03-08", minute: 150 })).getHours()).toBe(3)
    const { store, task, clock } = setup()
    clock.t = new Date(2026, 2, 8, 1).getTime()
    expect(store.planTask(task.id, dateKey(clock.t), { minute: 150 })?.minute).toBe(210)
    expect(planTime({ date: "2026-11-01", minute: 90 })).toBe(new Date("2026-11-01T01:30:00-04:00").getTime())
    expect([0, 7, 8, 22, 23, 1439].map(snapMinute)).toEqual([0, 0, 15, 15, 30, 1425])
  })
  it("syncs plans with old clients while leaving totals unchanged", () => {
    const { store, task, date } = setup()
    const peer = newDoc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    const plan = store.planTask(task.id, date, { minute: 600 })!
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    expect(map<Plan>(peer, "plans").get(plan.id)).toEqual(plan)
    // An old client edits tasks and never knows about plans. Its update preserves them.
    map<Task>(peer, "tasks").set(task.id, { ...store.task(task.id)!, name: "Renamed by old app" })
    Y.applyUpdate(store.doc, Y.encodeStateAsUpdate(peer))
    expect(snapshot(store.doc).plans).toEqual([plan])
    expect(snapshot(store.doc).taps).toEqual([])
  })
  it("uses one Done press-time sample even if logging crosses midnight", () => {
    let time = new Date(2026, 10, 15, 23, 59, 59, 999).getTime()
    let advance = false
    const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => advance ? time++ : time)
    const task = store.addTask(null)
    const plan = store.planTask(task.id, dateKey(time), { minute: 600 })!
    const pressed = time
    advance = true
    expect(store.donePlan(plan.id)?.time).toBe(pressed)
  })
  it("stacks random and simultaneous plans with recorded taps without overlaps or data mutation", () => {
    const { store, task, clock, date } = setup()
    let seed = 241
    const plans = Array.from({ length: 150 }, (_, i): Plan => { seed = (seed * 1664525 + 1013904223) >>> 0; return { id: String(i), taskId: task.id, date, minute: snapMinute(seed % 1440), created: clock.t, deviceId: "mac", mark: "none" } })
    const tap = store.tap(task.id)!
    const before = structuredClone(plans)
    const items = timelineItems(clock.t, [tap], clock.t, plans)
    expect(items).toHaveLength(152)
    for (let i = 1; i < items.length; i++) expect(items[i]!.top).toBeGreaterThanOrEqual(items[i - 1]!.top + (items[i - 1]!.plan ? PLAN_REM : CARD_REM))
    expect(items.find((i) => i.tap)?.anchor).toBe(timelinePosition(clock.t, tap.time))
    expect(plans).toEqual(before)
  })
  it("escapes panel text, groups by path and keeps planned slots off other days", () => {
    const { store, task, clock, date } = setup()
    store.planTask(task.id, date, { band: "morning" })
    const s = snapshot(store.doc)
    const v = { s, d: derive(s, clock.t), ui: { calendarDay: dayStart(clock.t), calendarView: "month" } as import("../ui/view-state").UiState, canUndo: true, canRedo: false }
    const panel = pendingPanel(v, clock.t, "docked")
    expect(panel).toContain("Planned")
    expect(panel).toContain('data-act="pending-float"')
    expect(panel).not.toContain("plan-menu")
    expect(panel).not.toMatch(/>(Plan|Move)</)
    expect(pendingPanel(v, clock.t, "float")).toContain('data-act="pending-dock"')
    expect(pendingPanel(v, clock.t, "sheet")).not.toMatch(/pending-float|pending-dock/)
    expect(panel).toContain("&lt;Read &quot;book&quot;&gt;")
    expect(panel).not.toContain('<Read "book">')
    expect(dayTab(v, logEntries(store.doc), null, clock.t)).toContain('data-testid="day-plan"')
    v.ui.calendarDay = addDays(v.ui.calendarDay, -1)
    expect(dayTab(v, [], null, clock.t)).not.toContain('data-testid="day-plan"')
  })
})
