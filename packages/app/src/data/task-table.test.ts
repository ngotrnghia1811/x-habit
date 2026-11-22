import { describe, expect, it } from "vitest"
import { Store } from "./actions"
import { DEFAULT_GAP } from "./chain"
import { derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { CELLS, cellText, lockedCell, parseCell, tableRows, type Cell } from "./task-table"
import type { Tap, Task } from "./types"
import { tabSlot } from "../ui/tab-slot"
import { tasksTab } from "../ui/tasks-tab"
import type { UiState, ViewData } from "../ui/view-state"

// Unit P30 (Q-A 30.6): the cells of the Tasks table. A cell is parsed, then saved by the normal edit actions.
const clock = { t: new Date(2026, 10, 15, 9, 0, 0).getTime() }
function setup() {
  clock.t = new Date(2026, 10, 15, 9, 0, 0).getTime()
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const group = store.addTask(null)
  store.editTask(group.id, { name: "Body", value: null })
  const run = store.addTask(group.id)
  store.editTask(run.id, { name: "Run", value: 20 })
  const walk = store.addTask(group.id)
  store.editTask(walk.id, { name: "Walk", value: 10 })
  const read = store.addTask(null)
  store.editTask(read.id, { name: "Read", value: 5 })
  return { store, group, run, walk, read }
}
const task = (store: Store, id: string): Task => store.task(id)!
// What the table does with a typed cell: parse, then save with the same actions as the Edit panel.
function save(store: Store, id: string, cell: Cell, text: string): boolean | string {
  const result = parseCell(task(store, id), cell, text)
  if (!result.ok) return result.message
  return result.tags ? store.setTags(id, result.tags) : store.editTask(id, result.patch)
}
const view = (store: Store): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, clock.t), ui: { tab: "tasks", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set() } as unknown as UiState, canUndo: false, canRedo: false }
}

describe("the cells of the Tasks table (Q-A 30.6)", () => {
  it("has the eight columns in the approved order", () => {
    expect([...CELLS]).toEqual(["name", "value", "chain", "chainValue", "breakValue", "chainGap", "goal", "tags"])
  })
  it("shows each task as text, signed for values", () => {
    const { store, run } = setup()
    store.editTask(run.id, { chain: "done", chainGap: 2 * 3_600_000, chainValue: 5, breakValue: -20, goal: 600 })
    store.addTag(run.id, "health")
    const t = task(store, run.id)
    expect(CELLS.map((c) => cellText(t, c))).toEqual(["Run", "+20", "done", "+5", "-20", "2h", "600", "#health"])
    expect(cellText(task(store, run.id), "chainGap")).toBe("2h")
  })
  it("parses a name, and refuses an empty name", () => {
    const { store, run } = setup()
    expect(parseCell(task(store, run.id), "name", "  Jog  ")).toEqual({ ok: true, patch: { name: "Jog" } })
    expect(parseCell(task(store, run.id), "name", "   ")).toMatchObject({ ok: false })
  })
  it("parses a value, refuses text, and keeps a group without a value empty", () => {
    const { store, run, group } = setup()
    expect(parseCell(task(store, run.id), "value", "+30")).toEqual({ ok: true, patch: { value: 30 } })
    expect(parseCell(task(store, run.id), "value", "-15")).toEqual({ ok: true, patch: { value: -15 } })
    expect(parseCell(task(store, run.id), "value", "12")).toEqual({ ok: true, patch: { value: 12 } })
    expect(parseCell(task(store, run.id), "value", "abc")).toMatchObject({ ok: false })
    expect(parseCell(task(store, run.id), "value", "1.5")).toMatchObject({ ok: false })
    expect(parseCell(task(store, group.id), "value", "")).toEqual({ ok: true, patch: { value: null } })
    store.editTask(run.id, { chain: "days" })
    expect(parseCell(task(store, run.id), "value", "")).toMatchObject({ ok: false })
  })
  it("parses the chain type, gives Done its default gap, and refuses a chain on a group", () => {
    const { store, run, group } = setup()
    expect(parseCell(task(store, run.id), "chain", "days")).toEqual({ ok: true, patch: { chain: "days" } })
    expect(parseCell(task(store, run.id), "chain", "Done")).toEqual({ ok: true, patch: { chain: "done", chainGap: DEFAULT_GAP } })
    expect(parseCell(task(store, run.id), "chain", "weekly")).toMatchObject({ ok: false })
    expect(parseCell(task(store, group.id), "chain", "days")).toMatchObject({ ok: false })
    expect(parseCell(task(store, run.id), "chain", "off")).toEqual({ ok: true, patch: {} })
  })
  it("parses the chain value and the break value, empty clears them", () => {
    const { store, run } = setup()
    expect(parseCell(task(store, run.id), "chainValue", "+5")).toEqual({ ok: true, patch: { chainValue: 5 } })
    expect(parseCell(task(store, run.id), "breakValue", "-20")).toEqual({ ok: true, patch: { breakValue: -20 } })
    expect(parseCell(task(store, run.id), "breakValue", "x")).toMatchObject({ ok: false })
    store.editTask(run.id, { chainValue: 5 })
    expect(parseCell(task(store, run.id), "chainValue", "")).toEqual({ ok: true, patch: { chainValue: null } })
    expect(parseCell(task(store, run.id), "chainValue", "+5")).toEqual({ ok: true, patch: {} })
  })
  it("parses the max gap as 12h, 2d or 90m, and only for a Done chain", () => {
    const { store, run } = setup()
    expect(lockedCell(task(store, run.id), "chainGap")).toBe(true)
    store.editTask(run.id, { chain: "done" })
    expect(lockedCell(task(store, run.id), "chainGap")).toBe(false)
    expect(parseCell(task(store, run.id), "chainGap", "12h")).toEqual({ ok: true, patch: { chainGap: 12 * 3_600_000 } })
    expect(parseCell(task(store, run.id), "chainGap", "2d")).toEqual({ ok: true, patch: { chainGap: 2 * 86_400_000 } })
    expect(parseCell(task(store, run.id), "chainGap", "90m")).toEqual({ ok: true, patch: { chainGap: 90 * 60_000 } })
    expect(parseCell(task(store, run.id), "chainGap", "soon")).toMatchObject({ ok: false })
    expect(parseCell(task(store, run.id), "chainGap", "0h")).toMatchObject({ ok: false })
  })
  it("parses the goal, empty means none", () => {
    const { store, run } = setup()
    expect(parseCell(task(store, run.id), "goal", "600")).toEqual({ ok: true, patch: { goal: 600 } })
    expect(parseCell(task(store, run.id), "goal", "0")).toMatchObject({ ok: false })
    expect(parseCell(task(store, run.id), "goal", "-3")).toMatchObject({ ok: false })
    expect(parseCell(task(store, run.id), "goal", "")).toEqual({ ok: true, patch: {} })
    store.editTask(run.id, { goal: 50 })
    expect(parseCell(task(store, run.id), "goal", "")).toEqual({ ok: true, patch: { goal: null } })
  })
  it("parses tags as #words, lowercase, with no duplicates", () => {
    const { store, run } = setup()
    expect(parseCell(task(store, run.id), "tags", "#Health #body, fit #health")).toEqual({ ok: true, tags: ["health", "body", "fit"] })
    expect(parseCell(task(store, run.id), "tags", "")).toEqual({ ok: true, tags: [] })
    expect(parseCell(task(store, run.id), "tags", "#")).toMatchObject({ ok: false })
  })
  it("locks the cells that mean nothing for a group and for a one-off", () => {
    const { store, group, run } = setup()
    const one = store.addOneOff("Call bank +10")!
    for (const c of ["chain", "chainValue", "breakValue", "chainGap"] as const) expect(lockedCell(task(store, group.id), c)).toBe(true)
    expect(lockedCell(task(store, group.id), "goal")).toBe(false)
    expect(lockedCell(task(store, run.id), "chain")).toBe(false)
    for (const c of ["chain", "chainValue", "breakValue", "chainGap", "goal", "tags"] as const) expect(lockedCell(task(store, one.id), c)).toBe(true)
    expect(lockedCell(task(store, one.id), "name")).toBe(false)
    expect(lockedCell(task(store, one.id), "value")).toBe(false)
  })
})

describe("saving a cell (Q-A 30.6)", () => {
  it("is one Undo step and one log row, and Undo takes it back", () => {
    const { store, run } = setup()
    const rows = logEntries(store.doc).length
    expect(save(store, run.id, "name", "Jog")).toBe(true)
    expect(task(store, run.id).name).toBe("Jog")
    expect(logEntries(store.doc)).toHaveLength(rows + 1)
    expect(logEntries(store.doc).at(-1)?.kind).toBe("edit")
    store.undo()
    expect(task(store, run.id).name).toBe("Run")
    expect(logEntries(store.doc).at(-1)?.kind).not.toBe("edit")
    store.redo()
    expect(task(store, run.id).name).toBe("Jog")
  })
  it("writes nothing for a cell that did not change", () => {
    const { store, run } = setup()
    const rows = logEntries(store.doc).length
    for (const [cell, text] of [["name", "Run"], ["value", "+20"], ["chain", "off"], ["chainValue", ""], ["breakValue", ""], ["goal", ""], ["tags", ""]] as const) expect(save(store, run.id, cell, text)).toBe(false)
    expect(logEntries(store.doc)).toHaveLength(rows)
  })
  it("does not save a bad cell and leaves the task as it was", () => {
    const { store, run } = setup()
    const rows = logEntries(store.doc).length
    const before = JSON.stringify(task(store, run.id))
    for (const [cell, text] of [["name", ""], ["value", "abc"], ["chain", "weekly"], ["chainValue", "1.5"], ["goal", "0"], ["tags", "#"]] as const) expect(typeof save(store, run.id, cell, text)).toBe("string")
    expect(JSON.stringify(task(store, run.id))).toBe(before)
    expect(logEntries(store.doc)).toHaveLength(rows)
  })
  it("saves a Done chain with its gap in one step, and a tag list in one step with a new tag color", () => {
    const { store, run } = setup()
    expect(save(store, run.id, "chain", "done")).toBe(true)
    expect(task(store, run.id)).toMatchObject({ chain: "done", chainGap: DEFAULT_GAP })
    expect(save(store, run.id, "chainGap", "12h")).toBe(true)
    expect(task(store, run.id).chainGap).toBe(12 * 3_600_000)
    const rows = logEntries(store.doc).length
    expect(save(store, run.id, "tags", "#health #fit")).toBe(true)
    expect(task(store, run.id).tags).toEqual(["health", "fit"])
    expect(logEntries(store.doc)).toHaveLength(rows + 1)
    expect(Object.keys(snapshot(store.doc).tags)).toEqual(expect.arrayContaining(["health", "fit"]))
    store.undo()
    expect(task(store, run.id).tags).toEqual([])
    expect(save(store, run.id, "tags", "#health #fit")).toBe(true)
    expect(save(store, run.id, "tags", "#health #fit")).toBe(false)
  })
  it("counts a changed value, chain value or break value for new taps only", () => {
    const { store, run } = setup()
    store.editTask(run.id, { chain: "days", chainValue: 5 })
    const first = store.tap(run.id)!
    expect(save(store, run.id, "value", "+50")).toBe(true)
    expect(save(store, run.id, "chainValue", "+9")).toBe(true)
    expect(save(store, run.id, "breakValue", "-30")).toBe(true)
    const old = map<Tap>(store.doc, "taps").get(first.id)!
    expect(old.value).toBe(20)
    expect(old.chain).toMatchObject({ type: "days", value: 5 })
    clock.t += 60_000
    const next = store.tap(run.id)!
    expect(next.value).toBe(50)
    expect(next.chain).toMatchObject({ type: "days", value: 9, brk: -30 })
  })
})

describe("the rows of the table (Q-A 30.6)", () => {
  it("lists active and hidden tasks in tree order with their depth, and no archived, deleted or one-off task", () => {
    const { store, group, run, walk, read } = setup()
    store.addOneOff("Call bank")
    store.setState(walk.id, "hidden")
    const hid = store.addTask(null)
    store.setState(hid.id, "archived")
    const gone = store.addTask(null)
    store.setState(gone.id, "deleted")
    const rows = tableRows(snapshot(store.doc).tasks)
    expect(rows.map((r) => [r.task.name, r.depth])).toEqual([["Body", 0], ["Run", 1], ["Walk", 1], ["Read", 0]])
    expect(rows.find((r) => r.task.id === walk.id)?.task.state).toBe("hidden")
    expect(rows.find((r) => r.task.id === run.id)?.prev).toBeNull()
    expect(rows.find((r) => r.task.id === walk.id)?.prev?.id).toBe(run.id)
    expect(rows.find((r) => r.task.id === read.id)?.prev?.id).toBe(group.id)
  })
  it("adds a new row right below a row, in the same group", () => {
    const { store, group, run, walk } = setup()
    const rows = logEntries(store.doc).length
    const added = store.addTask(null, run.id)
    expect(added.parentId).toBe(group.id)
    expect(logEntries(store.doc)).toHaveLength(rows + 1)
    const order = tableRows(snapshot(store.doc).tasks).map((r) => r.task.id)
    expect(order.slice(1, 4)).toEqual([run.id, added.id, walk.id])
    const last = store.addTask(null, walk.id)
    expect(tableRows(snapshot(store.doc).tasks).map((r) => r.task.id).slice(1, 6)).toEqual([run.id, added.id, walk.id, last.id, expect.any(String)])
    store.undo()
    expect(store.task(last.id)).toBeUndefined()
  })
  it("indents into the row above and outdents after the parent, keeping id and points", () => {
    const { store, group, run, walk, read } = setup()
    const tap = store.tap(walk.id)!
    const before = snapshot(store.doc).taps.length
    // Indent Read into Body (its sibling above), then outdent Walk after Body.
    expect(store.moveTask(read.id, group.id, "inside")).toBe(true)
    expect(task(store, read.id).parentId).toBe(group.id)
    expect(store.moveTask(walk.id, group.id, "after")).toBe(true)
    expect(task(store, walk.id)).toMatchObject({ id: walk.id, parentId: null })
    expect(snapshot(store.doc).taps).toHaveLength(before)
    expect(map<Tap>(store.doc, "taps").get(tap.id)?.taskId).toBe(walk.id)
    const names = tableRows(snapshot(store.doc).tasks).map((r) => [r.task.name, r.depth])
    expect(names).toEqual([["Body", 0], ["Run", 1], ["Read", 1], ["Walk", 0]])
    // The first child has no row above, so it cannot indent. The top row cannot outdent.
    const rows = tableRows(snapshot(store.doc).tasks)
    expect(rows.find((r) => r.task.id === run.id)?.prev).toBeNull()
    expect(rows.find((r) => r.task.id === group.id)?.depth).toBe(0)
  })
})

describe("the Mac switch (Q-A 30.6, Q-A 43.3)", () => {
  it("shows List and Table in the top bar slot on the Mac layout and nothing on the phone", () => {
    const { store } = setup()
    const mac = tabSlot(view(store), { desktop: true, pendingOpen: false })
    expect(mac).toContain('data-testid="tasks-view-table"')
    expect(mac).toContain('data-testid="tasks-view-list"')
    expect(mac).not.toContain("tasks-view-text")
    expect(tabSlot(view(store), { desktop: false, pendingOpen: false })).not.toContain('data-testid="tasks-view"')
  })
  it("keeps the switch out of the Tasks tab itself", () => {
    const { store } = setup()
    expect(tasksTab(view(store))).not.toContain('data-testid="tasks-view"')
  })
})
