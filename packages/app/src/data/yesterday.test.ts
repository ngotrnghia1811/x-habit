import { describe, expect, it } from "vitest"
import { Store } from "./actions"
import { addDays, dayStart, derive } from "./derive"
import { DEFAULT_TAP_MIN, dayEndOf, editableDay, EDIT_DAYS_TEXT, tapEnd, TAP_LEN_RANGE } from "./day"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { dropCheck } from "./pending"
import { dateKey } from "./stats"
import type { Tap } from "./types"
import { dayHeadText, dayTimeline } from "../ui/day-timeline"
import { settingsContent, matchesSetting } from "../ui/settings-window"
import type { UiState, ViewData } from "../ui/view-state"

// Unit P31 (Q-A 30.3, Q-A 30.7, Q-A 32.4): yesterday on Daily and the default tap length.
// The clock is 14:30 on Sunday 15 Nov 2026. The round starts two days earlier at 06:00, so yesterday is inside the round.
const MIN = 60_000
const NOW = new Date(2026, 10, 15, 14, 30, 0).getTime()
const day = (back: number, h = 0, m = 0): number => new Date(2026, 10, 15 - back, h, m, 0).getTime()
function setup() {
  const clock = { t: day(2, 6) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  clock.t = NOW
  const task = store.addTask(null)
  store.editTask(task.id, { name: "Read", value: 20 })
  return { clock, store, task }
}
const tapOf = (store: Store, id: string): Tap => map<Tap>(store.doc, "taps").get(id)!
const minuteOf = (time: number): number => new Date(time).getHours() * 60 + new Date(time).getMinutes()
const view = (store: Store, ui: Partial<UiState> = {}): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, NOW), ui: { tab: "day", calendarDay: dayStart(NOW), calendarView: "month", ...ui } as UiState, canUndo: false, canRedo: false }
}

describe("the window of yesterday and today (Q-A 30.7)", () => {
  it("accepts a time of today or yesterday and refuses two days back", () => {
    expect(editableDay(day(0, 9), NOW)).toBe(true)
    expect(editableDay(day(1, 0), NOW)).toBe(true)
    expect(editableDay(day(1, 23, 59), NOW)).toBe(true)
    expect(editableDay(day(2, 23, 59), NOW)).toBe(false)
    expect(editableDay(day(-1, 0), NOW)).toBe(false)
  })
  it("drops on yesterday, and refuses after Now, before the round start and two days back", () => {
    const { store, clock } = setup()
    const s = snapshot(store.doc)
    expect(dropCheck(s, dateKey(day(1)), 9 * 60, NOW)).toMatchObject({ ok: true })
    expect(dropCheck(s, dateKey(day(0)), 9 * 60, NOW)).toMatchObject({ ok: true })
    expect(dropCheck(s, dateKey(day(0)), 15 * 60, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/^After now/) })
    expect(dropCheck(s, dateKey(day(2)), 5 * 60, NOW)).toEqual({ ok: false, reason: EDIT_DAYS_TEXT })
    expect(dropCheck(s, dateKey(day(2)), 9 * 60, NOW)).toEqual({ ok: false, reason: "Yesterday and today only" })
    expect(dropCheck(s, dateKey(day(-1)), 9 * 60, NOW)).toEqual({ ok: false, reason: EDIT_DAYS_TEXT })
    // A round that starts today: yesterday is before the round start.
    clock.t = day(0, 8)
    store.newRound()
    clock.t = NOW
    expect(dropCheck(snapshot(store.doc), dateKey(day(1)), 9 * 60, NOW)).toEqual({ ok: false, reason: "Before this round started" })
  })
  it("logs a drop on yesterday as a tap on that day and the row says yesterday", () => {
    const { store, task } = setup()
    const tap = store.dropTap(task.id, dateKey(day(1)), 22 * 60 + 15) as Tap
    expect(typeof tap).toBe("object")
    expect(tap.time).toBe(day(1, 22, 15))
    expect(tap.end).toBe(day(1, 22, 35))
    expect(logEntries(store.doc).find((e) => e.tapId === tap.id)?.text).toBe("+20 Read at 22:15 yesterday")
  })
  it("moves a tap from today to yesterday and back, across midnight, and keeps its length", () => {
    const { store, task } = setup()
    const tap = store.tap(task.id)!
    store.setTapEnd(tap.id, day(0, 15, 0))
    const length = (id: string): number => tapOf(store, id).end! - tapOf(store, id).time
    const before = length(tap.id)
    expect(typeof store.moveTap(tap.id, dateKey(day(1)), 23 * 60 + 45)).toBe("object")
    expect(tapOf(store, tap.id).time).toBe(day(1, 23, 45))
    // The end never passes 24:00 of the new day. The length may shrink there (P28 rule).
    expect(tapOf(store, tap.id).end).toBe(dayEndOf(day(1, 23, 45)))
    expect(logEntries(store.doc).find((e) => e.kind === "tap-move")?.text).toMatch(/yesterday/)
    store.undo()
    expect(tapOf(store, tap.id).time).toBe(NOW)
    expect(length(tap.id)).toBe(before)
    expect(typeof store.moveTap(tap.id, dateKey(day(1)), 9 * 60)).toBe("object")
    expect(length(tap.id)).toBe(before)
    expect(typeof store.moveTap(tap.id, dateKey(day(0)), 10 * 60)).toBe("object")
    expect(tapOf(store, tap.id).time).toBe(day(0, 10))
  })
  it("sets the end and deletes a tap of yesterday, one Undo step each, and refuses two days back", () => {
    const { store, task, clock } = setup()
    clock.t = day(1, 9)
    const y = store.tap(task.id)!
    clock.t = NOW
    expect(typeof store.setTapEnd(y.id, day(1, 10))).toBe("object")
    expect(tapOf(store, y.id).end).toBe(day(1, 10))
    expect(store.deleteTap(y.id)).toBe(true)
    clock.t = day(2, 9)
    const old = store.tap(task.id)!
    clock.t = NOW
    expect(store.setTapEnd(old.id, day(2, 10))).toBe(EDIT_DAYS_TEXT)
    expect(store.moveTap(old.id, dateKey(day(0)), 9 * 60)).toBe(EDIT_DAYS_TEXT)
  })
})

describe("the default tap length (Q-A 30.3, Q-A 32.4)", () => {
  it("is 20 minutes at first, and a new tap saves its end at tap time", () => {
    const { store, task } = setup()
    expect(snapshot(store.doc).settings.tapMin).toBe(20)
    const tap = store.tap(task.id)!
    expect(tapOf(store, tap.id).end).toBe(NOW + 20 * MIN)
  })
  it("gives a new tap the new length, and never changes an old tap", () => {
    const { store, task, clock } = setup()
    const first = store.tap(task.id)!
    expect(store.setTapMin(45)).toBe(true)
    clock.t = NOW + 5 * MIN
    const second = store.tap(task.id)!
    expect(tapEnd(tapOf(store, first.id))).toBe(NOW + 20 * MIN)
    expect(tapOf(store, second.id).end).toBe(NOW + 5 * MIN + 45 * MIN)
    store.setTapMin(10)
    expect(tapOf(store, second.id).end).toBe(NOW + 50 * MIN)
  })
  it("caps the saved end at 24:00 of the day of the tap", () => {
    const { store, task, clock } = setup()
    store.setTapMin(60)
    clock.t = day(0, 23, 30)
    const tap = store.tap(task.id)!
    expect(tapOf(store, tap.id).end).toBe(dayEndOf(clock.t))
  })
  it("saves an end on every path: Main, a drop, a one-off Done", () => {
    const { store, task, clock } = setup()
    store.setTapMin(30)
    const main = store.tap(task.id)!
    clock.t = NOW + MIN
    const drop = store.dropTap(task.id, dateKey(day(1)), 9 * 60) as Tap
    const one = store.addOneOff("Call bank +10")!
    clock.t = NOW + 2 * MIN
    const done = store.tap(one.id)!
    expect(tapOf(store, main.id).end).toBe(NOW + 30 * MIN)
    expect(drop.end).toBe(day(1, 9, 30))
    expect(tapOf(store, done.id).end).toBe(NOW + 2 * MIN + 30 * MIN)
  })
  it("keeps an old tap with no end at 20 minutes, with no migration", () => {
    const { store } = setup()
    const old: Tap = { id: "old", taskId: "t", value: 20, time: day(1, 12), deviceId: "mac", device: "Mac", mark: "none" }
    map<Tap>(store.doc, "taps").set(old.id, old)
    store.setTapMin(90)
    expect("end" in tapOf(store, "old")).toBe(false)
    expect(tapEnd(tapOf(store, "old"))).toBe(day(1, 12, 20))
    expect(DEFAULT_TAP_MIN).toBe(20)
  })
  it("is a shared setting with a log row and no Undo step, inside 5 to 240 in steps of 5", () => {
    const { store } = setup()
    expect(TAP_LEN_RANGE).toEqual([5, 240, 5])
    const rows = logEntries(store.doc).length
    const lastStep = store.history.takeUndo()
    if (lastStep) store.history.push(lastStep)
    expect(store.setTapMin(30)).toBe(true)
    expect(logEntries(store.doc)).toHaveLength(rows + 1)
    expect(logEntries(store.doc).at(-1)).toMatchObject({ kind: "setting", text: "Default tap length 30 min" })
    // The newest Undo step is still the one from before the setting change.
    expect(store.history.takeUndo()?.label).toBe(lastStep?.label)
    expect(store.setTapMin(30)).toBe(false)
    expect(store.setTapMin(4)).toBe(false)
    expect(store.setTapMin(245)).toBe(false)
    expect(store.setTapMin(12.5)).toBe(false)
    expect(snapshot(store.doc).settings.tapMin).toBe(30)
    expect(map(store.doc, "settings").get("tapMin")).toBe(30)
  })
  it("reads a broken saved length as 20", () => {
    const { store } = setup()
    map<unknown>(store.doc, "settings").set("tapMin", "x")
    expect(snapshot(store.doc).settings.tapMin).toBe(20)
  })
  it("shows as a stepper in Settings, Daily, and the search finds it", () => {
    const { store } = setup()
    const v = view(store)
    const look = { theme: "light", displaySizes: { text: "normal", rows: "normal", zoom: 1 } } as never
    const sync = { state: "off", address: "" } as never
    const html = settingsContent(v, look, sync, "daily", "")
    expect(html).toContain("Default tap length")
    expect(html).toContain('data-testid="tap-len">20 min<')
    expect(html).toContain('data-act="tap-len-step"')
    expect(settingsContent(v, look, sync, "display", "tap length")).toContain("Default tap length")
    expect(matchesSetting("tap length", "Daily Default tap length")).toBe(true)
    store.setTapMin(5)
    expect(settingsContent(view(store), look, sync, "daily", "")).toMatch(/aria-label="Default tap length: less" disabled/)
  })
})

describe("Daily shows yesterday above today (Q-A 30.7)", () => {
  it("makes two sections with a header each, and both take edits", () => {
    const { store, task, clock } = setup()
    clock.t = day(1, 22, 20)
    store.tap(task.id)
    clock.t = day(0, 1, 10)
    store.tap(task.id)
    const taps = snapshot(store.doc).taps
    const html = dayTimeline(view(store), taps, () => "Read", null, NOW)
    expect(html.match(/<section class="day-sec"/g)).toHaveLength(2)
    expect(html.match(/data-testid="day-head"/g)).toHaveLength(2)
    expect(html).toContain("Yesterday, Sat 14 Nov")
    expect(html).toContain("Today, Sun 15 Nov")
    expect(html.indexOf("Yesterday, Sat 14 Nov")).toBeLessThan(html.indexOf("Today, Sun 15 Nov"))
    expect(html.match(/data-act="tap-del"/g)).toHaveLength(2)
    expect(html.match(/class="day-ruler main"/g)).toHaveLength(1)
    expect(dayHeadText(day(1), NOW)).toBe("Yesterday, Sat 14 Nov")
  })
  it("shows one day alone with no header, editable for yesterday and read-only before", () => {
    const { store, task, clock } = setup()
    clock.t = day(1, 9)
    store.tap(task.id)
    clock.t = day(2, 9)
    store.tap(task.id)
    clock.t = NOW
    const taps = snapshot(store.doc).taps
    const one = dayTimeline(view(store, { calendarDay: dayStart(day(1)) }), taps, () => "Read", null, NOW)
    expect(one).not.toContain('data-testid="day-head"')
    expect(one.match(/<section class="day-sec"/g)).toHaveLength(1)
    expect(one).toContain("data-move-tap")
    const older = dayTimeline(view(store, { calendarDay: dayStart(day(2)) }), taps, () => "Read", null, NOW)
    expect(older).not.toContain("data-move-tap")
    expect(older).not.toContain('data-act="tap-del"')
    expect(older).toContain('data-testid="day-event"')
  })
  it("keeps the tap of the other day out of a single-day view", () => {
    const { store, task, clock } = setup()
    clock.t = day(1, 9)
    store.tap(task.id)
    clock.t = NOW
    const html = dayTimeline(view(store, { calendarDay: dayStart(day(0)) }), [], () => "Read", null, NOW)
    expect(html).not.toContain('data-testid="day-event"')
    expect(addDays(dayStart(NOW), -1)).toBe(dayStart(day(1)))
    expect(minuteOf(day(1, 9))).toBe(540)
  })
})
