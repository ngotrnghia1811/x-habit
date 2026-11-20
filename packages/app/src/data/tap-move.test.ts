import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { addDays, dayStart, derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { openOneOffs } from "./pending"
import { dateKey } from "./stats"
import type { Tap } from "./types"
import { calendarTab, savedTexts, tapName } from "../ui/calendar-tab"
import { dayTimeline } from "../ui/day-timeline"
import { ibtn } from "../ui/icons"
import { statsTab } from "../ui/stats-tab"
import { tasksTab } from "../ui/tasks-tab"
import type { UiState, ViewData } from "../ui/view-state"

// Unit E (Q-A 26.4, Q-A 26.5): move a tap of today, edit a one-off, the One-off group in Tasks, icon buttons.
function setup(hour = 14, minute = 30) {
  const clock = { t: new Date(2026, 10, 15, hour, minute, 0).getTime() }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  // The round starts at 06:00 so that earlier hours of the day are still inside it.
  clock.t = new Date(2026, 10, 15, 6, 0, 0).getTime()
  store.ensureFirstRound()
  clock.t = new Date(2026, 10, 15, hour, minute, 0).getTime()
  const task = store.addTask(null)
  store.editTask(task.id, { name: "Read <b>", value: 20 })
  return { clock, store, task, date: dateKey(clock.t) }
}
const view = (store: Store, now: number, ui: Partial<UiState> = {}): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { tab: "tasks", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: dayStart(now), ...ui } as UiState, canUndo: true, canRedo: false }
}
const minuteOf = (time: number): number => new Date(time).getHours() * 60 + new Date(time).getMinutes()
const tapOf = (store: Store, id: string): Tap => map<Tap>(store.doc, "taps").get(id)!

describe("move a tap of today", () => {
  it("moves a counted tap to an earlier minute and keeps the value and the task", () => {
    const { store, task, date } = setup()
    const tap = store.tap(task.id)!
    const moved = store.moveTap(tap.id, date, 9 * 60 + 15)
    expect(typeof moved).toBe("object")
    expect(minuteOf(tapOf(store, tap.id).time)).toBe(9 * 60 + 15)
    expect(tapOf(store, tap.id).value).toBe(20)
    expect(tapOf(store, tap.id).taskId).toBe(task.id)
  })

  it("refuses a time after now, another date, a time before the round and a same-time move", () => {
    const { store, task, date, clock } = setup()
    const tap = store.tap(task.id)!
    expect(store.moveTap(tap.id, date, 15 * 60)).toMatch(/^After now/)
    // Yesterday is in the window but before this round. Two days back is outside the window (Q-A 30.7).
    expect(store.moveTap(tap.id, dateKey(addDays(dayStart(clock.t), -1)), 9 * 60)).toBe("Before this round started")
    expect(store.moveTap(tap.id, dateKey(addDays(dayStart(clock.t), -2)), 9 * 60)).toBe("Yesterday and today only")
    expect(store.moveTap(tap.id, date, 5 * 60 + 45)).toBe("Before this round started")
    expect(store.moveTap(tap.id, date, minuteOf(tap.time))).toBe("Same time")
    expect(minuteOf(tapOf(store, tap.id).time)).toBe(minuteOf(tap.time))
  })

  it("refuses an old tap, an undone tap and a deleted tap", () => {
    const { store, task, date, clock } = setup()
    const now = clock.t
    clock.t = now - 48 * 3600_000
    const old = store.tap(task.id)!
    clock.t = now
    expect(store.moveTap(old.id, date, 9 * 60)).toBe("Yesterday and today only")
    const gone = store.tap(task.id)!
    expect(store.deleteTap(gone.id)).toBe(true)
    expect(store.moveTap(gone.id, date, 9 * 60)).toBe("Not a counted tap")
    const again = store.tap(task.id)!
    store.undo()
    expect(tapOf(store, again.id).mark).toBe("undone")
    expect(store.moveTap(again.id, date, 9 * 60)).toBe("Not a counted tap")
    expect(store.moveTap("missing", date, 9 * 60)).toBe("Not a counted tap")
  })

  it("is one Undo step and Redo moves it again, with a new log row and the old rows unchanged", () => {
    const { store, task, date } = setup()
    const tap = store.tap(task.id)!
    const before = logEntries(store.doc).map((e) => e.id)
    store.moveTap(tap.id, date, 10 * 60 + 30)
    const rows = logEntries(store.doc)
    const row = rows.find((e) => e.kind === "tap-move")!
    expect(row.text).toBe("Moved +20 Read <b> 14:30 \u2192 10:30")
    expect(row.tapId).toBe(tap.id)
    expect(rows.filter((e) => before.includes(e.id)).length).toBe(before.length)
    expect(rows.find((e) => e.kind === "tap")?.text).toBe("+20 Read <b>")
    store.undo()
    expect(minuteOf(tapOf(store, tap.id).time)).toBe(14 * 60 + 30)
    store.redo()
    expect(minuteOf(tapOf(store, tap.id).time)).toBe(10 * 60 + 30)
    expect(logEntries(store.doc).filter((e) => e.kind === "tap-move").length).toBe(1)
  })

  it("syncs like any tap change", () => {
    const { store, task, date } = setup()
    const tap = store.tap(task.id)!
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    store.moveTap(tap.id, date, 11 * 60)
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(store.doc))
    expect(minuteOf(peer.getMap<Tap>("taps").get(tap.id)!.time)).toBe(11 * 60)
  })

  it("shows a moved tap without the old time suffix in the Daily list and names it in the Stats filter", () => {
    const { store, task, date, clock } = setup()
    const tap = store.dropTap(task.id, date, 9 * 60 + 15) as Tap
    expect(typeof tap).toBe("object")
    const v = view(store, clock.t)
    expect(tapName(tap, v, savedTexts(logEntries(store.doc)))).toBe("Read <b>")
    store.moveTap(tap.id, date, 10 * 60)
    const v2 = view(store, clock.t)
    expect(tapName(tapOf(store, tap.id), v2, savedTexts(logEntries(store.doc)))).toBe("Read <b>")
    expect(statsTab(v2, logEntries(store.doc), clock.t)).toContain('<option value="tap-move"')
    expect(statsTab(v2, logEntries(store.doc), clock.t)).toContain("Moved +20 Read &lt;b&gt; 09:15 \u2192 10:00")
  })
})

describe("Daily tap tools", () => {
  it("shows move, edit and delete on the taps of today and nothing on other days", () => {
    const { store, task, clock } = setup()
    store.tap(task.id)
    const v = view(store, clock.t, { tab: "day" })
    const taps = snapshot(store.doc).taps
    const today = dayTimeline(v, taps, () => "Read", null, clock.t)
    expect(today).toContain("data-move-tap")
    expect(today).toContain('data-act="tap-edit"')
    expect(today).toContain('data-act="tap-del"')
    const past = dayTimeline(view(store, clock.t, { tab: "day", calendarDay: addDays(dayStart(clock.t), -2) }), taps, () => "Read", null, clock.t)
    expect(past).not.toContain("data-move-tap")
    expect(past).not.toContain('data-act="tap-del"')
  })

  it("opens a time field with the current time and escapes the name", () => {
    const { store, task, clock } = setup()
    const tap = store.tap(task.id)!
    const v = view(store, clock.t, { tab: "day" })
    const html = dayTimeline(v, snapshot(store.doc).taps, () => "<i>Read</i>", null, clock.t, 6, { edit: { id: tap.id, value: "14:30", to: "14:50" }, sel: tap.id })
    expect(html).toContain('data-f="tap-time"')
    expect(html).toContain('value="14:30"')
    expect(html).not.toContain("<i>Read</i>")
    expect(html).toContain("&lt;i&gt;Read&lt;/i&gt;")
  })
})

describe("edit a one-off", () => {
  it("changes the name and the value of an open one-off in one Undo step with an edit row", () => {
    const { store } = setup()
    const one = store.addOneOff("Call bank +10")!
    const rows = logEntries(store.doc).length
    const edits = logEntries(store.doc).filter((e) => e.kind === "edit").length
    expect(store.editOneOff(one.id, "  Phone bank ", -3)).toBe(true)
    expect(store.task(one.id)).toMatchObject({ name: "Phone bank", value: -3, oneOff: true })
    expect(logEntries(store.doc).filter((e) => e.kind === "edit").length).toBe(edits + 1)
    expect(logEntries(store.doc).length).toBe(rows + 1)
    store.undo()
    expect(store.task(one.id)).toMatchObject({ name: "Call bank", value: 10 })
    store.redo()
    expect(store.task(one.id)?.name).toBe("Phone bank")
  })

  it("refuses an empty name, a decimal, a repeated task and an unchanged edit", () => {
    const { store, task } = setup()
    const one = store.addOneOff("Call bank +10")!
    expect(store.editOneOff(one.id, "   ", 5)).toBe(false)
    expect(store.editOneOff(one.id, "Call bank", 1.5)).toBe(false)
    expect(store.editOneOff(task.id, "Other", 5)).toBe(false)
    expect(store.editOneOff(one.id, "Call bank", 10)).toBe(false)
    expect(store.task(task.id)?.name).toBe("Read <b>")
  })

  it("keeps the edited value for the next tap only", () => {
    const { store } = setup()
    const one = store.addOneOff("Call bank +10")!
    store.editOneOff(one.id, "Call bank", 4)
    expect(store.tap(one.id)?.value).toBe(4)
  })
})

describe("the One-off group in Tasks", () => {
  it("lists the open one-offs at the bottom, with a count, and escapes names", () => {
    const { store, clock } = setup()
    store.addOneOff("<b>Call</b> bank +10")
    store.addOneOff("Think")
    const html = tasksTab(view(store, clock.t), false)
    expect(html).toContain("One-off tasks (2)")
    expect(html).toContain('data-testid="oneoff-row"')
    expect(html).toContain("&lt;b&gt;Call&lt;/b&gt; bank")
    expect(html).not.toContain("<b>Call</b>")
    expect(html.indexOf("Read &lt;b&gt;")).toBeLessThan(html.indexOf("One-off tasks (2)"))
  })

  it("drops a done one-off from the group and brings it back with Undo", () => {
    const { store, clock } = setup()
    const one = store.addOneOff("Call bank +10")!
    expect(openOneOffs(snapshot(store.doc)).length).toBe(1)
    store.tap(one.id)
    // The header stays, with a plus, so the user can add one-offs here (Q-A 30.4).
    expect(tasksTab(view(store, clock.t), false)).toContain("One-off tasks (0)")
    expect(tasksTab(view(store, clock.t), false)).not.toContain('data-testid="oneoff-row"')
    store.undo()
    expect(tasksTab(view(store, clock.t), false)).toContain("One-off tasks (1)")
  })

  it("shows an empty group with a plus, and never moves a one-off into the tree", () => {
    const { store, task, clock } = setup()
    const html = tasksTab(view(store, clock.t), false)
    expect(html).toContain("One-off tasks (0)")
    expect(html).toContain('data-act="addoneoff"')
    expect(html).toContain('aria-label="Add a one-off task"')
    const one = store.addOneOff("Call bank +10")!
    expect(store.moveTask(one.id, task.id, "inside")).toBe(false)
    expect(store.moveTask(task.id, one.id, "inside")).toBe(false)
  })
})

describe("icon buttons", () => {
  it("make a labelled button with a tip and escape the label", () => {
    const html = ibtn("tap-del", "trash", 'Delete "<x>"', { id: "a&b", tone: "bad", testid: "t", pressed: true, disabled: true })
    expect(html).toContain('aria-label="Delete &quot;&lt;x&gt;&quot;"')
    expect(html).toContain('title="Delete &quot;&lt;x&gt;&quot;"')
    expect(html).toContain('data-id="a&amp;b"')
    expect(html).toContain("ib t-bad")
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain("disabled")
    expect(html).not.toMatch(/>\s*[A-Za-z]{3,}\s*<\/button>/)
  })

  it("leave no text-label button in the Calendar, Stats and Tasks views", () => {
    const { store, task, clock } = setup()
    store.tap(task.id)
    store.addOneOff("Think")
    const v = view(store, clock.t, { tab: "calendar" })
    const log = logEntries(store.doc)
    // The value choices stay text: the segments (Month, Week, ranges, filters) and the tag chips.
    const plain = (html: string): string => html.replace(/<(span|div) [^>]*class="seg[^"]*"[\s\S]*?<\/\1>/g, "").replace(/<button\b[^>]*class="[^"]*\bchip\b[^"]*"[^>]*>[^<]*<\/button>/g, "")
    for (const html of [plain(calendarTab(v, log)), plain(statsTab(v, log, clock.t)), plain(tasksTab(v, true))]) {
      const labels = [...html.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]!.trim()).filter((t) => /[A-Za-z]{3,}/.test(t))
      expect(labels).toEqual([])
    }
  })
})
