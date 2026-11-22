import { describe, expect, it } from "vitest"
import { Store } from "../data/actions"
import { derive } from "../data/derive"
import { newDoc, snapshot } from "../data/doc"
import type { Timer } from "../data/types"
import { cardMenu, focusLabel, menuItems } from "./row-menu"
import type { UiState, ViewData } from "./view-state"

const labels = (kind: Parameters<typeof menuItems>[0], o?: Parameters<typeof menuItems>[1]): string[] => menuItems(kind, o).map((i) => i.label)

const ERASE = "Erase forever\u2026"

describe("card menu items (Q-A 30.4)", () => {
  it("gives an active task Edit, Add subtask, Start focus, Hide, Archive, Delete and Erase forever in this order", () => {
    expect(labels("task", { state: "active", focus: "Start focus" })).toEqual(["Edit", "Add subtask", "Start focus", "Hide from Main", "Archive", "Delete (keeps points)", ERASE])
  })
  it("leaves out the focus item for a task with no value", () => {
    expect(labels("task", { state: "active", focus: "" })).toEqual(["Edit", "Add subtask", "Hide from Main", "Archive", "Delete (keeps points)", ERASE])
  })
  it("names Pause focus and Resume focus for the task of the timer", () => {
    const timer = { taskId: "a", status: "running" } as Timer
    expect(focusLabel({ id: "a", value: 10 }, timer)).toBe("Pause focus")
    expect(focusLabel({ id: "a", value: 10 }, { ...timer, status: "paused" })).toBe("Resume focus")
    expect(focusLabel({ id: "b", value: 10 }, timer)).toBe("Start focus")
    expect(focusLabel({ id: "a", value: null }, timer)).toBe("")
  })
  it("offers Show on Main for a hidden task and Restore for an archived or deleted one", () => {
    expect(labels("task", { state: "hidden", focus: "Start focus" })).toEqual(["Edit", "Show on Main", "Archive", "Delete (keeps points)", ERASE])
    expect(labels("task", { state: "archived" })).toEqual(["Edit", "Restore", "Delete (keeps points)", ERASE])
    expect(labels("task", { state: "deleted" })).toEqual(["Edit", "Restore", ERASE])
  })
  it("gives a one-off card Edit, Done, Delete and Erase forever", () => {
    expect(labels("oneoff")).toEqual(["Edit", "Done", "Delete", ERASE])
    expect(menuItems("oneoff").find((i) => i.label === "Done")?.icon).toBe("tick")
  })
  it("puts Erase forever last on every task card, in red after a divider (Q-A 43.2)", () => {
    for (const state of ["active", "hidden", "archived", "deleted"] as const) {
      const last = menuItems("task", { state, focus: "Start focus" }).at(-1)
      expect(last).toMatchObject({ act: "m-erase", icon: "erase", tone: "bad", danger: true, divider: true, testid: "menu-erase" })
    }
    expect(menuItems("oneoff").at(-1)?.act).toBe("m-erase")
    expect(menuItems("tap", { taskKnown: true }).some((i) => i.act === "m-erase")).toBe(false)
  })
  it("gives a Daily block Edit time, Edit task and Delete tap", () => {
    expect(labels("tap", { taskKnown: true })).toEqual(["Edit time", "Edit task", "Delete tap"])
    expect(labels("tap", { taskKnown: false })).toEqual(["Edit time", "Delete tap"])
  })
  it("gives every item an icon and a color, and marks only the delete and erase items as danger", () => {
    for (const kind of ["task", "oneoff", "tap"] as const) {
      for (const item of menuItems(kind, { state: "active", focus: "Start focus", taskKnown: true })) {
        expect(item.icon).toBeTruthy()
        expect(item.tone).toBeTruthy()
        expect(Boolean(item.danger)).toBe(/^(Delete|Erase)/.test(item.label))
      }
    }
  })
})

describe("card menu html", () => {
  const ui = (menu: UiState["menu"]): UiState => ({ menu } as UiState)
  it("escapes the task name and lists every item as a menu item with its icon", () => {
    const store = new Store(newDoc(), { id: "d", name: "Mac" })
    store.ensureFirstRound()
    const task = store.addTask(null)
    store.editTask(task.id, { name: "<b>x</b>", value: 10 })
    const s = snapshot(store.doc)
    const v: ViewData = { s, d: derive(s, Date.now()), ui: ui({ kind: "task", id: task.id, x: 10, y: 10 }), canUndo: false, canRedo: false }
    const html = cardMenu(v)
    expect(html).not.toContain("<b>x</b>")
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
    expect(html.match(/role="menuitem"/g)?.length).toBe(7)
    expect(html.match(/<svg/g)?.length).toBe(7)
    expect(html).toContain('data-act="m-sub"')
    expect(html).toMatch(/class="dz sep t-bad" data-act="m-erase" data-testid="menu-erase"/)
  })
  it("gives a one-off card four items and a block three items", () => {
    const store = new Store(newDoc(), { id: "d", name: "Mac" })
    store.ensureFirstRound()
    const one = store.addOneOff("Call bank +10")!
    const task = store.addTask(null)
    const tap = store.tap(task.id)!
    const s = snapshot(store.doc)
    const base = { s, d: derive(s, Date.now()), canUndo: false, canRedo: false }
    expect(cardMenu({ ...base, ui: ui({ kind: "oneoff", id: one.id, x: 0, y: 0 }) }).match(/role="menuitem"/g)?.length).toBe(4)
    expect(cardMenu({ ...base, ui: ui({ kind: "tap", id: tap.id, x: 0, y: 0 }) }).match(/role="menuitem"/g)?.length).toBe(3)
    expect(cardMenu({ ...base, ui: ui({ kind: "tap", id: "missing", x: 0, y: 0 }) })).toBe("")
  })
})
