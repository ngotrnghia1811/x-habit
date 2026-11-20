import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { pendingView, shownIds } from "./pending"
import { cleanGroups, moveRow, orderRows, sectionOf, swapGroups } from "./pending-order"
import { pendingPanel } from "../ui/pending-panel"
import { derive } from "./derive"
import type { UiState, ViewData } from "../ui/view-state"

const row = (id: string): { id: string } => ({ id })

describe("order rules (Q-A 30.5)", () => {
  it("keeps the default order when nothing is saved", () => {
    expect(orderRows([row("a"), row("b")], undefined).map((r) => r.id)).toEqual(["a", "b"])
    expect(orderRows([row("a"), row("b")], []).map((r) => r.id)).toEqual(["a", "b"])
  })
  it("follows the saved order, skips ids that are gone and puts new rows at the end", () => {
    expect(orderRows([row("a"), row("b"), row("c"), row("n")], ["c", "gone", "a"]).map((r) => r.id)).toEqual(["c", "a", "b", "n"])
  })
  it("moves a row before or after a sibling", () => {
    expect(moveRow(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"])
    expect(moveRow(["a", "b", "c"], "a", "c", "after")).toEqual(["b", "c", "a"])
    expect(moveRow(["a", "b", "c"], "a", "c", "before")).toEqual(["b", "a", "c"])
  })
  it("refuses a move that changes nothing or names a row that is not shown", () => {
    expect(moveRow(["a", "b", "c"], "b", "a", "after")).toBeNull()
    expect(moveRow(["a", "b", "c"], "a", "a", "after")).toBeNull()
    expect(moveRow(["a", "b"], "x", "a", "before")).toBeNull()
    expect(moveRow(["a", "b"], "a", "x", "before")).toBeNull()
  })
  it("swaps the two groups and refuses a drop on the same group", () => {
    expect(swapGroups(["oneoff", "repeated"], "oneoff", "repeated")).toEqual(["repeated", "oneoff"])
    expect(swapGroups(["repeated", "oneoff"], "repeated", "oneoff")).toEqual(["oneoff", "repeated"])
    expect(swapGroups(["oneoff", "repeated"], "oneoff", "oneoff")).toBeNull()
  })
  it("reads a bad saved group list as the default", () => {
    expect(cleanGroups(undefined)).toEqual(["oneoff", "repeated"])
    expect(cleanGroups(["repeated", "repeated"])).toEqual(["oneoff", "repeated"])
    expect(cleanGroups(["x", "y"])).toEqual(["oneoff", "repeated"])
    expect(cleanGroups(["repeated", "oneoff"])).toEqual(["repeated", "oneoff"])
  })
  it("puts one-offs in their own section and repeated tasks in the section of the parent", () => {
    expect(sectionOf({ oneOff: true, parentId: null })).toBe("oneoff")
    expect(sectionOf({ parentId: null })).toBe("p:root")
    expect(sectionOf({ parentId: "g" })).toBe("p:g")
  })
})

// Pending sorts repeated tasks by path and one-offs by their creation time. A clock that moves makes both stable.
function fixture() {
  let t = 1_700_000_000_000
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => (t += 1000))
  store.ensureFirstRound()
  const group = store.addTask(null)
  store.editTask(group.id, { name: "Daily", value: null })
  const a = store.addTask(group.id)
  store.editTask(a.id, { name: "A read" })
  const b = store.addTask(group.id)
  store.editTask(b.id, { name: "B walk" })
  const c = store.addTask(group.id)
  store.editTask(c.id, { name: "C stretch" })
  const top = store.addTask(null)
  store.editTask(top.id, { name: "Top" })
  const one1 = store.addOneOff("Call bank +10")!
  const one2 = store.addOneOff("Pay rent")!
  const one3 = store.addOneOff("Return parcel")!
  return { store, group, a, b, c, top, one1, one2, one3 }
}

describe("Pending order in the store (Q-A 30.5)", () => {
  it("loads an old document with no saved order: One-off above Repeated, default row order", () => {
    const { store, a, b, c, one1, one2, one3 } = fixture()
    expect(map(store.doc, "pending").size).toBe(0)
    const v = pendingView(snapshot(store.doc))
    expect(v.groups).toEqual(["oneoff", "repeated"])
    expect(v.oneOffs.map((t) => t.id)).toEqual([one1.id, one2.id, one3.id])
    expect(v.sections.find((x) => x.key === `p:${a.parentId}`)?.rows.map((r) => r.task.id)).toEqual([a.id, b.id, c.id])
  })
  it("reorders a row among its siblings and shows the new order", () => {
    const { store, a, b, c, group } = fixture()
    expect(store.reorderPending(c.id, a.id, "before")).toBe(true)
    expect(shownIds(snapshot(store.doc), `p:${group.id}`)).toEqual([c.id, a.id, b.id])
    expect(store.reorderPending(c.id, b.id, "after")).toBe(true)
    expect(shownIds(snapshot(store.doc), `p:${group.id}`)).toEqual([a.id, b.id, c.id])
  })
  it("reorders one-offs", () => {
    const { store, one1, one2, one3 } = fixture()
    expect(store.reorderPending(one3.id, one1.id, "before")).toBe(true)
    expect(pendingView(snapshot(store.doc)).oneOffs.map((t) => t.id)).toEqual([one3.id, one1.id, one2.id])
  })
  it("refuses a move to a row of another section", () => {
    const { store, a, one1, top } = fixture()
    expect(store.reorderPending(a.id, one1.id, "before")).toBe(false)
    expect(store.reorderPending(one1.id, a.id, "after")).toBe(false)
    expect(store.reorderPending(a.id, top.id, "before")).toBe(false)
    expect(map(store.doc, "pending").size).toBe(0)
  })
  it("swaps the two groups", () => {
    const { store } = fixture()
    expect(store.swapPendingGroups("oneoff", "repeated")).toBe(true)
    expect(pendingView(snapshot(store.doc)).groups).toEqual(["repeated", "oneoff"])
    expect(store.swapPendingGroups("repeated", "oneoff")).toBe(true)
    expect(pendingView(snapshot(store.doc)).groups).toEqual(["oneoff", "repeated"])
    expect(store.swapPendingGroups("oneoff", "oneoff")).toBe(false)
  })
  it("puts a new task at the end of its section", () => {
    const { store, a, b, c, group, one1, one2, one3 } = fixture()
    store.reorderPending(c.id, a.id, "before")
    store.reorderPending(one3.id, one1.id, "before")
    const d = store.addTask(group.id)
    store.editTask(d.id, { name: "A first" })
    const four = store.addOneOff("Walk")!
    expect(shownIds(snapshot(store.doc), `p:${group.id}`)).toEqual([c.id, a.id, b.id, d.id])
    expect(shownIds(snapshot(store.doc), "oneoff")).toEqual([one3.id, one1.id, one2.id, four.id])
  })
  it("keeps the place of a one-off after a tap and an Undo", () => {
    const { store, one1, one2, one3 } = fixture()
    store.reorderPending(one3.id, one1.id, "before")
    store.tap(one3.id)
    expect(shownIds(snapshot(store.doc), "oneoff")).toEqual([one1.id, one2.id])
    store.undo()
    expect(shownIds(snapshot(store.doc), "oneoff")).toEqual([one3.id, one1.id, one2.id])
  })
  it("makes no Undo step, no log row and no change to the task tree", () => {
    const { store, a, c, one1, one3 } = fixture()
    const rows = logEntries(store.doc).length
    const canUndo = store.history.canUndo
    const tasks = JSON.stringify(snapshot(store.doc).tasks.sort((x, y) => x.id.localeCompare(y.id)))
    store.reorderPending(c.id, a.id, "before")
    store.reorderPending(one3.id, one1.id, "before")
    store.swapPendingGroups("oneoff", "repeated")
    expect(logEntries(store.doc).length).toBe(rows)
    expect(store.history.canUndo).toBe(canUndo)
    expect(JSON.stringify(snapshot(store.doc).tasks.sort((x, y) => x.id.localeCompare(y.id)))).toBe(tasks)
    const last = store.undo()
    expect(last?.label).not.toMatch(/moved|order/i)
    expect(pendingView(snapshot(store.doc)).groups).toEqual(["repeated", "oneoff"])
  })
  it("syncs the order to a second document", () => {
    const { store, a, c, group } = fixture()
    store.reorderPending(c.id, a.id, "before")
    store.swapPendingGroups("oneoff", "repeated")
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    const s = snapshot(peer)
    expect(pendingView(s).groups).toEqual(["repeated", "oneoff"])
    expect(shownIds(s, `p:${group.id}`)[0]).toBe(c.id)
  })
  it("ignores a broken saved order", () => {
    const { store, a, b, c, group } = fixture()
    map<unknown>(store.doc, "pending").set("groups", ["repeated"])
    map<unknown>(store.doc, "pending").set(`rows:p:${group.id}`, "nonsense")
    const v = pendingView(snapshot(store.doc))
    expect(v.groups).toEqual(["oneoff", "repeated"])
    expect(v.sections.find((x) => x.key === `p:${group.id}`)?.rows.map((r) => r.task.id)).toEqual([a.id, b.id, c.id])
  })
})

describe("Pending panel html (Q-A 30.5)", () => {
  const html = (store: Store): string => {
    const s = snapshot(store.doc)
    const v: ViewData = { s, d: derive(s, Date.now()), ui: {} as UiState, canUndo: false, canRedo: false }
    return pendingPanel(v, Date.now(), "docked", new Set(), "")
  }
  it("shows One-off above Repeated by default and swaps them", () => {
    const { store } = fixture()
    const first = html(store)
    expect(first.indexOf('data-group="oneoff"')).toBeLessThan(first.indexOf('data-group="repeated"'))
    store.swapPendingGroups("oneoff", "repeated")
    const second = html(store)
    expect(second.indexOf('data-group="repeated"')).toBeLessThan(second.indexOf('data-group="oneoff"'))
  })
  it("marks each row with its section so a drag can stay among siblings", () => {
    const { store, group, one1 } = fixture()
    const out = html(store)
    expect(out).toContain(`data-task-id="${one1.id}" data-section="oneoff"`)
    expect(out).toContain(`data-section="p:${group.id}"`)
    expect(out).toContain('data-section="p:root"')
  })
})
