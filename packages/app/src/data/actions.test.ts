import { describe, expect, it } from "vitest"
import { LOCAL, Store } from "./actions"
import { derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { HISTORY_LIMIT } from "./history"
import type { Tap, Task } from "./types"

function setup(): { store: Store; clock: { t: number } } {
  const clock = { t: new Date(2026, 10, 15, 9, 0).getTime() }
  const store = new Store(newDoc(), { id: "dev1", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  clock.t += 1000
  return { store, clock }
}

function makeTask(store: Store, parentId: string | null, name: string, value: number | null): Task {
  const t = store.addTask(parentId)
  store.editTask(t.id, { name, value })
  return store.task(t.id) as Task
}

const total = (store: Store, now: number): number => derive(snapshot(store.doc), now).total

describe("Store", () => {
  it("makes Round 1 with goal 10,000 once", () => {
    const { store, clock } = setup()
    store.ensureFirstRound()
    const rounds = snapshot(store.doc).rounds
    expect(rounds).toHaveLength(1)
    expect(rounds[0]).toMatchObject({ number: 1, goal: 10_000 })
    expect(rounds[0]?.start).toBeLessThan(clock.t)
  })

  it("writes each action in one transaction with the local origin", () => {
    const { store } = setup()
    const origins: unknown[] = []
    store.doc.on("afterTransaction", (tr) => origins.push(tr.origin))
    const t = makeTask(store, null, "Push-ups", 20)
    store.tap(t.id)
    expect(origins).toHaveLength(3)
    expect(origins.every((o) => o === LOCAL)).toBe(true)
  })

  it("undoes a tap with the mark undone and redoes it", () => {
    const { store, clock } = setup()
    const t = makeTask(store, null, "Push-ups", 20)
    const tap = store.tap(t.id) as Tap
    expect(total(store, clock.t)).toBe(20)
    store.undo()
    const taps = map<Tap>(store.doc, "taps")
    expect(taps.get(tap.id)?.mark).toBe("undone")
    expect(total(store, clock.t)).toBe(0)
    store.redo()
    expect(taps.get(tap.id)?.mark).toBe("none")
    expect(total(store, clock.t)).toBe(20)
  })

  it("undoes a Hide and redoes it", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Water", 5)
    store.setState(t.id, "hidden")
    expect(store.task(t.id)?.state).toBe("hidden")
    store.undo()
    expect(store.task(t.id)?.state).toBe("active")
    store.redo()
    expect(store.task(t.id)?.state).toBe("hidden")
  })

  it("keeps a new value for new taps only", () => {
    const { store, clock } = setup()
    const t = makeTask(store, null, "Run", 50)
    store.tap(t.id)
    store.editTask(t.id, { value: 30 })
    store.tap(t.id)
    expect(total(store, clock.t)).toBe(80)
  })

  it("counts a bad tap below 0", () => {
    const { store, clock } = setup()
    const t = makeTask(store, null, "Junk food", -30)
    store.tap(t.id)
    expect(total(store, clock.t)).toBe(-30)
  })

  it("keeps the points of a deleted task in the round", () => {
    const { store, clock } = setup()
    const t = makeTask(store, null, "Push-ups", 20)
    store.tap(t.id)
    store.setState(t.id, "deleted")
    expect(total(store, clock.t)).toBe(20)
  })

  it("starts a new round only on request, at 0, and undoes it", () => {
    const { store, clock } = setup()
    const t = makeTask(store, null, "Push-ups", 20)
    store.tap(t.id)
    clock.t += 1000
    expect(store.newRound().number).toBe(2)
    expect(total(store, clock.t)).toBe(0)
    store.undo()
    expect(derive(snapshot(store.doc), clock.t).round?.number).toBe(1)
    expect(total(store, clock.t)).toBe(20)
  })

  it("applies a goal change to the current round", () => {
    const { store, clock } = setup()
    store.setGoal(2_000)
    const d = derive(snapshot(store.doc), clock.t)
    expect(d.goal).toBe(2_000)
    expect(d.scale).toBe(20)
    store.undo()
    expect(derive(snapshot(store.doc), clock.t).goal).toBe(10_000)
  })

  it("moves a task into a group and refuses a move into its own child", () => {
    const { store } = setup()
    const ex = makeTask(store, null, "Exercise", null)
    const pu = makeTask(store, ex.id, "Push-ups", 20)
    const wat = makeTask(store, null, "Water", 5)
    expect(store.moveTask(wat.id, ex.id, "inside")).toBe(true)
    expect(store.task(wat.id)?.parentId).toBe(ex.id)
    expect(store.moveTask(ex.id, pu.id, "inside")).toBe(false)
    expect(store.setParent(ex.id, pu.id)).toBe(false)
    store.undo()
    expect(store.task(wat.id)?.parentId).toBeNull()
  })

  it("gives a new tag the next color and keeps one tag color", () => {
    const { store } = setup()
    const a = makeTask(store, null, "A", 5)
    const b = makeTask(store, null, "B", 5)
    store.addTag(a.id, "Health")
    store.addTag(b.id, "health")
    store.addTag(b.id, "mind")
    const tags = Object.fromEntries(map<string>(store.doc, "tags").entries())
    expect(tags).toEqual({ health: "#f07a1a", mind: "#2f6fec" })
    expect(store.task(b.id)?.tags).toEqual(["health", "mind"])
  })

  it("logs each tap and change with the time and the device, and keeps 100 steps", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Push-ups", 20)
    store.tap(t.id)
    store.undo()
    store.redo()
    store.setState(t.id, "hidden")
    const kinds = logEntries(store.doc).map((e) => e.kind)
    expect(kinds).toEqual(["round", "add", "edit", "tap", "undo", "redo", "hide"])
    const tapEntry = logEntries(store.doc).find((e) => e.kind === "tap")
    expect(tapEntry).toMatchObject({ deviceId: "dev1", device: "Mac", text: "+20 Push-ups" })
    expect(tapEntry?.tapId).toBeTruthy()
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) store.tap(t.id)
    let undone = 0
    while (store.undo()) undone++
    expect(undone).toBe(HISTORY_LIMIT)
  })

  it("clears Redo after a new action", () => {
    const { store } = setup()
    const t = makeTask(store, null, "Push-ups", 20)
    store.tap(t.id)
    store.undo()
    expect(store.history.canRedo).toBe(true)
    store.tap(t.id)
    expect(store.history.canRedo).toBe(false)
  })

  it("keeps original saved log rows unchanged after Undo, Redo, rename and tap deletion", () => {
    const { store } = setup()
    const task = makeTask(store, null, "Original name", 20)
    const tap = store.tap(task.id) as Tap
    const original = structuredClone(logEntries(store.doc))
    store.undo()
    store.redo()
    store.editTask(task.id, { name: "Renamed" })
    store.deleteTap(tap.id)
    store.undo()
    store.redo()
    for (const entry of original) expect(map(store.doc, "log").get(entry.id)).toEqual(entry)
    expect(logEntries(store.doc).filter((e) => e.kind === "undo")).toHaveLength(2)
    expect(logEntries(store.doc).filter((e) => e.kind === "redo")).toHaveLength(2)
    expect(map<Tap>(store.doc, "taps").get(tap.id)?.mark).toBe("deleted")
  })
})
