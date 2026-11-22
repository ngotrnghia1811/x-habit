import { describe, expect, it } from "vitest"
import { Store } from "../data/actions"
import { dueAlerts } from "../data/alerts"
import { derive } from "../data/derive"
import { logEntries, map, newDoc, snapshot } from "../data/doc"
import type { Task, TaskReminder } from "../data/types"
import { editSheet } from "./edit-sheet"
import { newReminderDraft, reminderDraft } from "./reminder-field"
import type { UiState, ViewData } from "./view-state"

// Unit P35.1 (Q-A 39.3, Q-A 40.5): the reminders of a task live in its Edit panel.
const at = (h: number, m = 0): number => new Date(2026, 10, 15, h, m, 0).getTime() // Sunday
function setup() {
  const clock = { t: at(6) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const read = store.addTask(null)
  store.editTask(read.id, { name: "Read", value: 20 })
  const walk = store.addTask(null)
  store.editTask(walk.id, { name: "Walk", value: 10 })
  clock.t = at(12)
  return { clock, store, read, walk }
}
const view = (store: Store, editId: string | null, now = at(12)): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { tab: "tasks", calendarDay: now, calendarView: "month", editId } as UiState, canUndo: false, canRedo: false }
}
// Only the Reminders group of the sheet.
const group = (html: string): string => {
  const a = html.indexOf('data-testid="task-reminders"')
  if (a < 0) return ""
  const b = html.indexOf('<div class="fld"', a + 10)
  return html.slice(a, b < 0 ? undefined : b)
}
const sheetOf = (store: Store, task: Task, draft = null as ReturnType<typeof newReminderDraft> | null): string => editSheet(view(store, task.id), draft)

describe("the Reminders group of the Edit panel", () => {
  it("shows the reminders of this task only, one line each, with a pencil, a trash can and a plus", () => {
    const { store, read, walk } = setup()
    const a = store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [1, 2, 3, 4, 5], skip: true }) as TaskReminder
    store.saveTaskReminder({ taskId: read.id, time: "07:30", days: [0, 1, 2, 3, 4, 5, 6], skip: false })
    store.saveTaskReminder({ taskId: walk.id, time: "18:00", days: [6, 0], skip: true })
    const g = group(sheetOf(store, read))
    expect(g).toContain("Reminders")
    expect(g.match(/data-testid="reminder-line"/g)).toHaveLength(2)
    expect(g).toContain(">21:00<")
    expect(g).toContain("Mon to Fri")
    expect(g).toContain("skip if done today")
    expect(g).toContain(">07:30<")
    expect(g).toContain("every day")
    expect(g).toContain("always")
    expect(g).not.toContain("18:00")
    expect(g.match(/data-testid="reminder-edit"/g)).toHaveLength(2)
    expect(g.match(/data-testid="reminder-del"/g)).toHaveLength(2)
    expect(g.match(/data-testid="reminder-add"/g)).toHaveLength(1)
    expect(g).toContain(`data-id="${a.id}"`)
    // Icon buttons only (Q-A 25.1): no button in the group starts with a letter.
    expect(g).not.toMatch(/<button[^>]*>[A-Za-z]/)
    expect(group(sheetOf(store, walk)).match(/data-testid="reminder-line"/g)).toHaveLength(1)
  })
  it("shows an empty group with a plus for a task with no reminder", () => {
    const { store, read } = setup()
    const g = group(sheetOf(store, read))
    expect(g).not.toContain("reminder-line")
    expect(g).toContain('data-testid="reminder-add"')
    expect(g).not.toContain("reminder-form")
  })
  it("opens a form for a new reminder with no task field, and keeps the typed values and the refusal line", () => {
    const { store, read } = setup()
    const draft = { ...newReminderDraft(read.id), time: "10:05", days: [1, 3], skip: false, note: "Pick at least one day" }
    const g = group(sheetOf(store, read, draft))
    expect(g.match(/data-testid="reminder-form"/g)).toHaveLength(1)
    expect(g).not.toContain("rem-task")
    expect(g).not.toContain("<select")
    expect(g).toContain('data-testid="rem-time" aria-label="Reminder time" value="10:05"')
    expect(g.match(/data-act="rem-day"/g)).toHaveLength(7)
    expect(g.match(/data-act="rem-day"[^>]*aria-pressed="true"/g)).toHaveLength(2)
    expect(g).toContain('data-testid="rem-skip" aria-pressed="false"')
    expect(g).toContain('data-testid="rem-save"')
    expect(g).toContain('data-testid="rem-cancel"')
    expect(g).toContain("Pick at least one day")
    // The plus hides while a form is open.
    expect(g).not.toContain("reminder-add")
  })
  it("swaps the line of the reminder that is open for its form", () => {
    const { store, read } = setup()
    const a = store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [1, 2], skip: true }) as TaskReminder
    store.saveTaskReminder({ taskId: read.id, time: "07:30", days: [0, 1, 2, 3, 4, 5, 6], skip: false })
    const g = group(sheetOf(store, read, reminderDraft(a)))
    expect(g.match(/data-testid="reminder-line"/g)).toHaveLength(1)
    expect(g.match(/data-testid="reminder-form"/g)).toHaveLength(1)
    expect(g).toContain('value="21:00"')
    expect(g).toContain(">07:30<")
  })
  it("ignores a draft that belongs to another task", () => {
    const { store, read, walk } = setup()
    expect(group(sheetOf(store, read, newReminderDraft(walk.id)))).not.toContain("reminder-form")
  })
  it("shows the Reminders group for a one-off too (builder choice)", () => {
    const { store } = setup()
    const one = store.addOneOff("Call bank +10")!
    store.saveTaskReminder({ taskId: one.id, time: "17:00", days: [0, 1, 2, 3, 4, 5, 6], skip: true })
    const g = group(sheetOf(store, snapshot(store.doc).tasks.find((t) => t.id === one.id)!))
    expect(g).toContain(">17:00<")
    expect(g).toContain('data-testid="reminder-add"')
  })
  it("keeps the lines of a task that is not active, turns the plus and the pencil off and says why", () => {
    const { store, read } = setup()
    store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [1], skip: true })
    store.setState(read.id, "archived")
    const g = group(sheetOf(store, snapshot(store.doc).tasks.find((t) => t.id === read.id)!))
    expect(g).toContain(">21:00<")
    expect(g).not.toContain('data-testid="reminder-add"')
    expect(g).not.toContain('data-testid="reminder-edit"')
    expect(g).toContain('data-testid="reminder-del"')
    expect(g).toContain('data-testid="reminder-off"')
    expect(store.saveTaskReminder({ taskId: read.id, time: "22:00", days: [1], skip: true })).toBe("Restore the task first")
  })
})

describe("reminders made in P10 and the way the rules fire (Q-A 40.5)", () => {
  it("shows an old saved reminder under its task, with no change to the saved data", () => {
    const { store, read, walk } = setup()
    // The shape that P10 saved: one object `alerts` in the shared settings.
    const old = { streak: { on: true, time: "20:00" }, focus: true, goal: true, record: false, tasks: [{ id: "old1", taskId: walk.id, time: "06:45", days: [1, 2, 3, 4, 5], skip: true }] }
    map<unknown>(store.doc, "settings").set("alerts", old)
    const before = JSON.stringify(map<unknown>(store.doc, "settings").get("alerts"))
    expect(group(sheetOf(store, walk))).toContain(">06:45<")
    expect(group(sheetOf(store, walk))).toContain('data-id="old1"')
    expect(group(sheetOf(store, read))).not.toContain("06:45")
    expect(JSON.stringify(map<unknown>(store.doc, "settings").get("alerts"))).toBe(before)
  })
  it("saves, changes and deletes from the Edit panel with one log row each and no Undo step", () => {
    const { store, read } = setup()
    const rows = (): string[] => logEntries(store.doc).map((l) => l.text)
    const lastStep = store.history.takeUndo()
    if (lastStep) store.history.push(lastStep)
    const a = store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [1, 2, 3, 4, 5], skip: true }) as TaskReminder
    expect(rows().at(-1)).toBe("Task reminder added: Read 21:00 Mon to Fri, skip if done")
    store.saveTaskReminder({ id: a.id, taskId: read.id, time: "21:30", days: [1, 2, 3, 4, 5], skip: false })
    expect(rows().at(-1)).toBe("Task reminder changed: Read 21:30 Mon to Fri")
    expect(store.removeTaskReminder(a.id)).toBe(true)
    expect(rows().at(-1)).toContain("Task reminder removed")
    expect(snapshot(store.doc).settings.alerts.tasks).toHaveLength(0)
    // The newest Undo step is still the one from before the reminders: a reminder is no Undo step.
    expect(store.history.takeUndo()?.label).toBe(lastStep?.label)
  })
  it("stops the alert of an archived or deleted task, and of a one-off that is done, but keeps the rule", () => {
    const { store, read } = setup()
    const one = store.addOneOff("Call bank +10")!
    store.saveTaskReminder({ taskId: read.id, time: "11:00", days: [0, 1, 2, 3, 4, 5, 6], skip: false })
    store.saveTaskReminder({ taskId: one.id, time: "11:00", days: [0, 1, 2, 3, 4, 5, 6], skip: false })
    const titles = (): string[] => dueAlerts(snapshot(store.doc), at(11, 5)).map((i) => i.title)
    expect(titles().sort()).toEqual(["Call bank", "Read"])
    // The one-off is done: it left Pending, so its reminder stops.
    store.tap(one.id)
    expect(titles()).toEqual(["Read"])
    store.setState(read.id, "archived")
    expect(titles()).toEqual([])
    store.setState(read.id, "active")
    expect(titles()).toEqual(["Read"])
    store.setState(read.id, "deleted")
    expect(titles()).toEqual([])
    expect(snapshot(store.doc).settings.alerts.tasks).toHaveLength(2)
  })
})
