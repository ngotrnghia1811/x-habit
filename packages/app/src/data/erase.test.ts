import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { Store } from "./actions"
import { derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { ERASE_LABEL, eraseLines } from "./erase"
import type { FocusBlock, LogEntry, MapName, Tap, Task, Timer } from "./types"

// Erase forever (Q-A 42.8, Q-A 43.2).

const MAPS: MapName[] = ["tasks", "taps", "rounds", "tags", "log", "settings", "timers", "focus", "pending"]
const MIN = 60_000

function setup(): { store: Store; clock: { t: number }; tick: (ms?: number) => void } {
  const clock = { t: new Date(2026, 10, 15, 9, 0).getTime() }
  const store = new Store(newDoc(), { id: "dev1", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  clock.t += 1000
  return { store, clock, tick: (ms = 5 * MIN) => void (clock.t += ms) }
}

function makeTask(store: Store, parentId: string | null, name: string, value: number | null): Task {
  const t = store.addTask(parentId)
  store.editTask(t.id, { name, value })
  return store.task(t.id) as Task
}

// Every map of the document as plain JSON, to compare two states.
const dump = (store: Store): Record<string, unknown> => Object.fromEntries(MAPS.map((name) => [name, Object.fromEntries(map<unknown>(store.doc, name).entries())]))

// The bytes of the whole document as text. A name or an id in any record shows up in it.
const wire = (doc: Y.Doc): string => Buffer.from(Y.encodeStateAsUpdate(doc)).toString("latin1")

const taps = (store: Store, taskId: string): Tap[] => snapshot(store.doc).taps.filter((t) => t.taskId === taskId)

// A task with taps in two rounds, one undone tap, a focus block, a reminder and a place in Pending.
function busy(ctx: ReturnType<typeof setup>, name: string): Task {
  const { store, tick } = ctx
  const t = makeTask(store, null, name, 20)
  store.tap(t.id)
  tick()
  store.tap(t.id)
  tick()
  const undone = store.tap(t.id) as Tap
  store.undo()
  expect(map<Tap>(store.doc, "taps").get(undone.id)?.mark).toBe("undone")
  tick()
  store.newRound()
  tick()
  store.tap(t.id)
  tick()
  store.startFocus(t.id)
  tick(7 * MIN)
  store.stopFocus()
  store.saveTaskReminder({ taskId: t.id, time: "21:00", days: [1, 2, 3], skip: true })
  return t
}

describe("Store.eraseTask counts", () => {
  it("counts the taps of every round, their net points, the rounds, focus blocks, reminders and log rows", () => {
    const ctx = setup()
    const t = busy(ctx, "Test push")
    const before = dump(ctx.store)
    const plan = ctx.store.erasePreview(t.id)!
    expect(plan.name).toBe("Test push")
    expect(plan.ids).toEqual([t.id])
    // 3 counted taps (the undone one does not count), 2 rounds, 20 points each.
    expect(plan.counts).toMatchObject({ tasks: 1, taps: 3, points: 60, rounds: 2, focus: 1, reminders: 1 })
    expect(plan.counts.log).toBeGreaterThan(8)
    // A preview writes nothing.
    expect(dump(ctx.store)).toEqual(before)
  })

  it("counts the tasks inside a group", () => {
    const { store } = setup()
    const g = makeTask(store, null, "Group", null)
    const a = makeTask(store, g.id, "Alpha", 5)
    const b = makeTask(store, a.id, "Beta", 5)
    store.tap(b.id)
    const plan = store.erasePreview(g.id)!
    expect(plan.ids.sort()).toEqual([g.id, a.id, b.id].sort())
    expect(plan.counts).toMatchObject({ tasks: 3, taps: 1 })
    expect(eraseLines(plan.counts).map((l) => l.key)).toEqual(["children", "taps", "focus", "log"])
    expect(eraseLines(plan.counts)[0]?.text).toBe("2 tasks inside it")
  })

  it("returns null for a task that does not exist", () => {
    const { store } = setup()
    const before = dump(store)
    expect(store.erasePreview("nope")).toBeNull()
    expect(store.eraseTask("nope")).toBeNull()
    expect(dump(store)).toEqual(before)
    expect(store.history.canUndo).toBe(false)
  })

  it("words the lines of the confirm window with singular and plural counts", () => {
    expect(eraseLines({ tasks: 1, taps: 1, points: 20, rounds: 1, focus: 1, reminders: 1, log: 1 }).map((l) => l.text)).toEqual([
      "1 tap, worth +20 points in 1 round",
      "1 focus block, 1 reminder",
      "1 click-log row",
    ])
    expect(eraseLines({ tasks: 4, taps: 12, points: -30, rounds: 2, focus: 3, reminders: 0, log: 15 }).map((l) => l.text)).toEqual([
      "3 tasks inside it",
      "12 taps, worth \u221230 points in 2 rounds",
      "3 focus blocks, 0 reminders",
      "15 click-log rows",
    ])
  })
})

describe("Store.eraseTask removes every record", () => {
  it("removes the task, its taps of every round, its focus blocks, its timer, its reminders, its Pending place and its log rows", () => {
    const ctx = setup()
    const { store } = ctx
    const keep = makeTask(store, null, "Keep me", 10)
    const t = busy(ctx, "Test push")
    store.tap(keep.id)
    // A place in Pending for both tasks.
    expect(store.reorderPending(t.id, keep.id, "before")).toBe(true)
    expect(map<unknown>(store.doc, "pending").get("rows:p:root")).toEqual([t.id, keep.id])
    // A reminder of the other task stays.
    store.saveTaskReminder({ taskId: keep.id, time: "08:00", days: [1], skip: false })
    const keepTaps = taps(store, keep.id)

    const plan = store.eraseTask(t.id)!
    expect(plan.counts.taps).toBe(3)

    const s = snapshot(store.doc)
    expect(s.tasks.map((x) => x.id)).toEqual([keep.id])
    expect(s.taps).toEqual(keepTaps)
    expect(s.timers).toEqual([])
    expect(s.focus).toEqual([])
    expect(s.settings.alerts.tasks.map((r) => r.taskId)).toEqual([keep.id])
    expect(map<unknown>(store.doc, "pending").get("rows:p:root")).toEqual([keep.id])
    for (const e of logEntries(store.doc)) {
      expect(e.taskId === t.id || e.text.includes("Test push")).toBe(false)
    }
    // Rounds, tags and the rows of the other task stay.
    expect(s.rounds).toHaveLength(2)
    expect(logEntries(store.doc).some((e) => e.taskId === keep.id)).toBe(true)
  })

  it("drops a Pending list that becomes empty, and the list of an erased group", () => {
    const { store } = setup()
    const g = makeTask(store, null, "Group", null)
    const a = makeTask(store, g.id, "Alpha", 5)
    const b = makeTask(store, g.id, "Beta", 5)
    store.reorderPending(b.id, a.id, "before")
    expect(map<unknown>(store.doc, "pending").get(`rows:p:${g.id}`)).toEqual([b.id, a.id])
    const one = store.addOneOff("Call bank +10")!
    const two = store.addOneOff("Send mail +5")!
    // The default order shows the newest first, so one of the two moves changes the order.
    expect(store.reorderPending(one.id, two.id, "before") || store.reorderPending(two.id, one.id, "before")).toBe(true)
    const saved = map<unknown>(store.doc, "pending").get("rows:oneoff") as string[]
    expect([...saved].sort()).toEqual([one.id, two.id].sort())

    store.eraseTask(g.id)
    expect(map<unknown>(store.doc, "pending").has(`rows:p:${g.id}`)).toBe(false)
    store.eraseTask(one.id)
    expect(map<unknown>(store.doc, "pending").get("rows:oneoff")).toEqual([two.id])
    store.eraseTask(two.id)
    expect(map<unknown>(store.doc, "pending").has("rows:oneoff")).toBe(false)
  })

  it("erases a group with its children at every depth, and everything that belongs to them", () => {
    const ctx = setup()
    const { store, tick } = ctx
    const other = makeTask(store, null, "Other", 10)
    const g = makeTask(store, null, "Fitness group", null)
    const a = makeTask(store, g.id, "Push-ups", 20)
    const b = makeTask(store, a.id, "Slow push-ups", 10)
    const c = makeTask(store, g.id, "Sit-ups", -5)
    for (const x of [a, b, c, other]) { store.tap(x.id); tick() }
    store.saveTaskReminder({ taskId: a.id, time: "07:00", days: [1], skip: true })
    store.saveTaskReminder({ taskId: g.id, time: "07:30", days: [1], skip: true })
    store.startFocus(b.id)
    tick(3 * MIN)
    store.stopFocus()
    const total = derive(snapshot(store.doc), ctx.clock.t).total
    expect(total).toBe(35)

    const plan = store.eraseTask(g.id)!
    expect(plan.counts).toMatchObject({ tasks: 4, taps: 3, points: 25, focus: 1, reminders: 2 })
    const s = snapshot(store.doc)
    expect(s.tasks.map((x) => x.id)).toEqual([other.id])
    expect(s.taps.map((x) => x.taskId)).toEqual([other.id])
    expect(s.focus).toEqual([])
    expect(s.timers).toEqual([])
    expect(s.settings.alerts.tasks).toEqual([])
    // The totals come from the taps that stay.
    expect(derive(s, ctx.clock.t).total).toBe(10)
    for (const e of logEntries(store.doc)) {
      for (const name of ["Fitness group", "Push-ups", "Slow push-ups", "Sit-ups"]) expect(e.text).not.toContain(name)
    }
  })

  it("erases a task in any state: hidden, archived and deleted", () => {
    const { store } = setup()
    for (const state of ["hidden", "archived", "deleted"] as const) {
      const t = makeTask(store, null, `Was ${state}`, 10)
      store.tap(t.id)
      store.setState(t.id, state)
      expect(store.eraseTask(t.id)?.counts.taps).toBe(1)
      expect(store.task(t.id)).toBeUndefined()
    }
    expect(snapshot(store.doc).taps).toEqual([])
  })

  it("leaves Delete as it was: the points stay (Q-A 2.4)", () => {
    const { store, clock } = setup()
    const t = makeTask(store, null, "Old habit", 50)
    store.tap(t.id)
    store.setState(t.id, "deleted")
    expect(derive(snapshot(store.doc), clock.t).total).toBe(50)
    expect(snapshot(store.doc).taps).toHaveLength(1)
  })
})

describe("the log rows of an erase", () => {
  const row = (id: string, text: string, extra: Partial<LogEntry> = {}): LogEntry => ({ id, time: 1, deviceId: "dev1", device: "Mac", kind: "edit", text, ...extra })

  it("finds new rows by task id and tap id, and old rows by the exact texts of the actions", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Test push", 20)
    const other = makeTask(store, null, "Plain", 5)
    const tap = store.tap(t.id) as Tap
    const log = map<LogEntry>(store.doc, "log")
    // Old rows have no task id. These are the texts of actions.ts.
    const old = [
      "Test push", "Test push: value", "Test push: hidden", "Test push: tag x", "Test push to top level", "Test push (one-off, +10)",
      "+20 Test push", "+20 Test push at 09:15", "\u221220 Test push at 23:30 yesterday", "delete +20 Test push",
      "Moved +20 Test push 09:15 \u2192 10:30", "End +20 Test push 12:50 \u2192 13:00", "Focus 25 min, Test push", "Focus 3 min, Test push (stopped)",
      "Task reminder added: Test push 21:00 Mon, Tue, skip if done", "Task reminder removed: Test push 21:00",
      "Undo: +20 Test push", "Redo: Test push: hidden",
      // The name is the group of the row.
      "New item in Test push", "Push-ups to Test push",
    ]
    old.forEach((text, i) => log.set(`old${i}`, row(`old${i}`, text)))
    // Rows that must stay: another task, a prefix of the name, and text that only holds the name.
    const stay = ["Plain: value", "Test pushups", "Test push-ups: value", "+5 Plain", "Round 1 ended at 20. Round 2 started", "Weather place Test push City", "Note about Test push"]
    stay.forEach((text, i) => log.set(`stay${i}`, row(`stay${i}`, text)))
    log.set("tapRow", row("tapRow", "anything", { kind: "tap", tapId: tap.id }))
    log.set("otherTap", row("otherTap", "+5 Test push", { kind: "tap", tapId: "tap-of-other-task" }))

    store.eraseTask(t.id)
    const left = new Set(logEntries(store.doc).map((e) => e.id))
    for (let i = 0; i < old.length; i++) expect(left.has(`old${i}`), old[i]).toBe(false)
    for (let i = 0; i < stay.length; i++) expect(left.has(`stay${i}`), stay[i]).toBe(true)
    expect(left.has("tapRow")).toBe(false)
    // A row with a tap id of another tap is not clear, so it stays, even when its text holds the name.
    expect(left.has("otherTap")).toBe(true)
    expect(logEntries(store.doc).some((e) => e.taskId === other.id)).toBe(true)
  })

  it("keeps an old row that fits two tasks with the same name, but removes the rows that name the task exactly", () => {
    const { store } = setup()
    const a = makeTask(store, null, "Twin", 20)
    const b = makeTask(store, null, "Twin", 30)
    const tapA = store.tap(a.id) as Tap
    const tapB = store.tap(b.id) as Tap
    const log = map<LogEntry>(store.doc, "log")
    log.set("old", { id: "old", time: 1, deviceId: "d", device: "Mac", kind: "edit", text: "Twin: value" })
    store.eraseTask(a.id)
    const rows = logEntries(store.doc)
    // The old row could be of either task, so it stays.
    expect(rows.some((e) => e.id === "old")).toBe(true)
    // Rows with a task id or a tap id are exact.
    expect(rows.some((e) => e.tapId === tapA.id || e.taskId === a.id)).toBe(false)
    expect(rows.some((e) => e.tapId === tapB.id)).toBe(true)
    expect(rows.some((e) => e.taskId === b.id)).toBe(true)
  })

  it("matches a name with special characters exactly", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Run (5k) + stretch?", 10)
    makeTask(store, null, "Run", 10)
    const log = map<LogEntry>(store.doc, "log")
    log.set("old", { id: "old", time: 1, deviceId: "d", device: "Mac", kind: "edit", text: "Run (5k) + stretch?: value" })
    store.eraseTask(t.id)
    expect(logEntries(store.doc).some((e) => e.id === "old")).toBe(false)
  })

  it("writes no log row for the erase", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Test push", 20)
    store.tap(t.id)
    const before = logEntries(store.doc).filter((e) => e.taskId !== t.id && e.tapId === undefined).map((e) => e.id)
    store.eraseTask(t.id)
    expect(logEntries(store.doc).map((e) => e.id)).toEqual(before)
    expect(logEntries(store.doc).some((e) => /erase/i.test(e.text))).toBe(false)
  })

  it("gives new rows the task id", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Test push", 20)
    store.tap(t.id)
    store.saveTaskReminder({ taskId: t.id, time: "21:00", days: [1], skip: true })
    store.setState(t.id, "hidden")
    store.addTag(t.id, "work")
    store.undo()
    const rows = logEntries(store.doc).filter((e) => e.text.includes("Test push") || e.kind === "add")
    expect(rows.map((e) => e.kind).sort()).toEqual(["add", "edit", "edit", "hide", "setting", "tap", "undo"])
    for (const e of rows) expect(e.taskId, e.text).toBe(t.id)
    // The Undo row carries the id of the step.
    expect(logEntries(store.doc).find((e) => e.kind === "undo")?.taskId).toBe(t.id)
  })
})

describe("Undo and Redo of an erase", () => {
  it("Undo restores every record exactly, with the same ids, and adds only its own Undo row", () => {
    const ctx = setup()
    const { store } = ctx
    makeTask(store, null, "Keep me", 10)
    const g = makeTask(store, null, "Group", null)
    const t = busy(ctx, "Test push")
    store.editTask(t.id, { name: "Test push" })
    const inside = makeTask(store, g.id, "Inside", 5)
    store.tap(inside.id)
    store.reorderPending(t.id, inside.id, "before")
    const before = dump(store)
    const rowsBefore = logEntries(store.doc).length

    const plan = store.eraseTask(g.id)!
    expect(plan.counts.tasks).toBe(2)
    store.eraseTask(t.id)
    expect(dump(store)).not.toEqual(before)

    expect(store.undo()?.label).toBe(ERASE_LABEL)
    expect(store.undo()?.label).toBe(ERASE_LABEL)
    const after = dump(store)
    const { log: logAfter, ...rest } = after as { log: Record<string, LogEntry> }
    const { log: logBefore, ...restBefore } = before as { log: Record<string, LogEntry> }
    expect(rest).toEqual(restBefore)
    // Every old log row is back, unchanged. Two Undo rows are new.
    for (const [id, e] of Object.entries(logBefore)) expect(logAfter[id], id).toEqual(e)
    const added = Object.values(logAfter).filter((e) => !(e.id in logBefore))
    expect(added.map((e) => e.text)).toEqual(["Undo: Erase forever", "Undo: Erase forever"])
    expect(Object.keys(logAfter)).toHaveLength(rowsBefore + 2)
    // The Undo rows name no task.
    for (const e of added) expect(e.taskId).toBeUndefined()
  })

  it("Redo erases again and writes a Redo row that names no task", () => {
    const ctx = setup()
    const { store } = ctx
    const t = busy(ctx, "Test push")
    const rows = logEntries(store.doc).length
    const plan = store.eraseTask(t.id)!
    const erasedRows = logEntries(store.doc).length
    expect(erasedRows).toBe(rows - plan.counts.log)
    store.undo()
    expect(store.task(t.id)?.name).toBe("Test push")
    expect(store.redo()?.label).toBe(ERASE_LABEL)
    expect(store.task(t.id)).toBeUndefined()
    expect(taps(store, t.id)).toEqual([])
    const texts = logEntries(store.doc).map((e) => e.text)
    expect(texts).toContain("Redo: Erase forever")
    expect(texts.filter((x) => x.includes("Test push"))).toEqual([])
    expect(logEntries(store.doc)).toHaveLength(erasedRows + 2)
  })

  it("restores the totals", () => {
    const ctx = setup()
    const t = busy(ctx, "Test push")
    const total = (): number => derive(snapshot(ctx.store.doc), ctx.clock.t).total
    const before = total()
    expect(before).toBe(20)
    ctx.store.eraseTask(t.id)
    expect(total()).toBe(0)
    ctx.store.undo()
    expect(total()).toBe(before)
  })

  it("is one Undo step on top of the history, and a new action clears Redo", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Test push", 20)
    const other = makeTask(store, null, "Other", 5)
    store.eraseTask(t.id)
    store.undo()
    expect(store.history.canRedo).toBe(true)
    store.tap(other.id)
    expect(store.history.canRedo).toBe(false)
  })
})

describe("no copy is left in the document state", () => {
  it("drops the name, the values and the times from the saved state", () => {
    const ctx = setup()
    const t = busy(ctx, "Zebra-Quartz-Name")
    expect(wire(ctx.store.doc)).toContain("Zebra-Quartz-Name")
    ctx.store.eraseTask(t.id)
    expect(wire(ctx.store.doc)).not.toContain("Zebra-Quartz-Name")
    // A new document that loads the saved state has no trace of the task.
    const fresh = newDoc()
    Y.applyUpdate(fresh, Y.encodeStateAsUpdate(ctx.store.doc))
    expect(wire(fresh)).not.toContain("Zebra-Quartz-Name")
    expect(map<Task>(fresh, "tasks").size).toBe(0)
    expect(map<Tap>(fresh, "taps").size).toBe(0)
    expect(map<Timer>(fresh, "timers").size).toBe(0)
    expect(map<FocusBlock>(fresh, "focus").size).toBe(0)
  })

  it("holds no copy on a peer that gets the changes one by one, and after Undo the peer has the task again", () => {
    const ctx = setup()
    const peer = newDoc()
    // The peer needs the first state too. A later update without it would wait unapplied.
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ctx.store.doc))
    ctx.store.doc.on("update", (u: Uint8Array) => Y.applyUpdate(peer, u))
    const t = busy(ctx, "Zebra-Quartz-Name")
    expect(wire(peer)).toContain("Zebra-Quartz-Name")
    ctx.store.eraseTask(t.id)
    expect(wire(peer)).not.toContain("Zebra-Quartz-Name")
    expect(map<Task>(peer, "tasks").size).toBe(0)
    ctx.store.undo()
    expect(map<Task>(peer, "tasks").get(t.id)?.name).toBe("Zebra-Quartz-Name")
    expect(map<Tap>(peer, "taps").size).toBe(taps(ctx.store, t.id).length)
  })
})
