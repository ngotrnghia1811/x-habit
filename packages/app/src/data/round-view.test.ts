import { describe, expect, it } from "vitest"
import { Store } from "./actions"
import { dueAlerts, runAlerts } from "./alerts"
import { addDays, dayStart, derive, roundFloor, sinceRound } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { doneToday, leftCount, openOneOffs } from "./pending"
import { dailyPoints, roundHistory } from "./stats"
import type { FocusBlock, LogEntry, Round, Tap } from "./types"
import { calendarTab, dayDetail } from "../ui/calendar-tab"
import { dayTimeline } from "../ui/day-timeline"
import { mainTab } from "../ui/main-tab"
import { statsTab } from "../ui/stats-tab"
import type { UiState, ViewData } from "../ui/view-state"

// Unit P37.1 (Q-A 40.7): a new round hides the data of earlier rounds on every screen. Nothing is deleted.
// Monday is 2026-11-16. Round 1 starts ten days earlier. Round 2 starts on Monday at 14:00.
const at = (day: number, hour = 12, minute = 0): number => new Date(2026, 10, 16 + day, hour, minute, 0).getTime()
const START2 = at(0, 14)

function setup() {
  const clock = { t: at(-10, 8) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const group = store.addTask(null)
  store.editTask(group.id, { name: "Health", value: null })
  const task = store.addTask(group.id)
  store.editTask(task.id, { name: "Push-ups", value: 20, chain: "days", chainValue: 5, breakValue: -20 })
  const bad = store.addTask(null)
  store.editTask(bad.id, { name: "Sugar", value: -30 })
  const tapAt = (id: string, time: number): Tap => {
    clock.t = time
    return store.tap(id)!
  }
  // Four push-up days in a row, the last one on Monday morning, and one bad tap five days ago.
  const oldTaps = [at(-3), at(-2), at(-1), at(0, 9)].map((t) => tapAt(task.id, t))
  tapAt(bad.id, at(-5))
  const startRound = (): Round => { clock.t = START2; return store.newRound() }
  return { clock, store, group, task, bad, tapAt, oldTaps, startRound, snap: () => snapshot(store.doc) }
}
const view = (store: Store, now: number, ui: Partial<UiState> = {}): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { tab: "main", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: dayStart(now), ...ui } as UiState, canUndo: true, canRedo: false }
}

describe("the one filter", () => {
  const rounds: Round[] = [{ id: "a", number: 1, start: 100, goal: 1 }, { id: "b", number: 2, start: 200, goal: 1 }]
  it("keeps what is at or after the start of the current round", () => {
    expect(roundFloor(rounds)).toBe(200)
    expect(sinceRound(rounds, [{ time: 199 }, { time: 200 }, { time: 201 }], (x) => x.time)).toEqual([{ time: 200 }, { time: 201 }])
  })
  it("reads any time field, so log rows and focus blocks use the same rule", () => {
    const log = [{ time: 150 }, { time: 250 }] as LogEntry[]
    const blocks = [{ end: 150 }, { end: 200 }] as FocusBlock[]
    expect(sinceRound(rounds, log, (e) => e.time)).toHaveLength(1)
    expect(sinceRound(rounds, blocks, (b) => b.end)).toHaveLength(1)
  })
  it("hides nothing before the first round exists", () => {
    expect(roundFloor([])).toBe(0)
    expect(sinceRound([], [{ time: 1 }, { time: 2 }], (x) => x.time)).toHaveLength(2)
  })
})

describe("derive after New round", () => {
  it("shows the old round at first: a chain of four, a streak of four, 65 points (4 x 20, +15 chain, -30 bad)", () => {
    const { snap } = setup()
    const d = derive(snap(), at(0, 13))
    expect(d.total).toBe(65)
    expect(d.streak).toBe(4)
    expect(d.chains.get(snap().tasks.find((t) => t.name === "Push-ups")!.id)?.links).toBe(4)
  })
  it("gives zero for the new round and keeps the taps in the document", () => {
    const { startRound, snap, store } = setup()
    const taps = snap().taps.length
    startRound()
    const d = derive(snap(), at(0, 15))
    expect(d.round?.number).toBe(2)
    expect(d.total).toBe(0)
    expect(d.today).toBe(0)
    expect(d.streak).toBe(0)
    expect(d.points).toEqual([])
    expect(d.chains.size).toBe(0)
    expect(d.breaks).toEqual([])
    expect([...d.info.values()].every((i) => i.subtotal === 0 && i.todayCount === 0 && i.streak === 0)).toBe(true)
    expect(snap().taps).toHaveLength(taps)
    expect(map<Tap>(store.doc, "taps").size).toBe(taps)
  })
  it("restarts the streak and the chain with the first tap of the new round", () => {
    const { startRound, snap, tapAt, task } = setup()
    startRound()
    tapAt(task.id, at(0, 16))
    const d = derive(snap(), at(0, 17))
    expect(d.total).toBe(20)
    expect(d.streak).toBe(1)
    expect(d.info.get(task.id)).toMatchObject({ subtotal: 20, todayCount: 1, streak: 1 })
    expect(d.chains.get(task.id)?.links).toBe(1)
    tapAt(task.id, at(1, 10))
    const next = derive(snap(), at(1, 11))
    expect(next.streak).toBe(2)
    expect(next.total).toBe(45)
  })
  it("gives no break value for a chain that crosses the round start", () => {
    const { startRound, snap } = setup()
    startRound()
    // The old chain would break on Wednesday 00:00. That is after the round start, but the chain is not part of the new round.
    const d = derive(snap(), at(3, 1))
    expect(d.breaks).toEqual([])
    expect(d.total).toBe(0)
  })
  it("still breaks a chain that starts inside the new round", () => {
    const { startRound, snap, tapAt, task } = setup()
    startRound()
    tapAt(task.id, at(1, 9))
    tapAt(task.id, at(2, 9))
    const d = derive(snap(), at(5, 1))
    expect(d.breaks).toHaveLength(1)
    expect(d.total).toBe(20 + 25 - 20)
  })
  it("restarts the days clean of a bad task at the round start", () => {
    const { startRound, snap, bad } = setup()
    expect(derive(snap(), at(0, 13)).info.get(bad.id)?.clean).toBe(5)
    startRound()
    expect(derive(snap(), at(0, 15)).info.get(bad.id)?.clean).toBe(1)
    expect(derive(snap(), at(2, 15)).info.get(bad.id)?.clean).toBe(3)
  })
  it("brings the old data back with Undo of New round", () => {
    const { startRound, snap, store } = setup()
    startRound()
    expect(derive(snap(), at(0, 15)).total).toBe(0)
    store.undo()
    const d = derive(snap(), at(0, 15))
    expect(d.total).toBe(65)
    expect(d.streak).toBe(4)
  })
})

describe("Stats round list and New round text", () => {
  it("keeps every round with its own total", () => {
    const { startRound, snap, tapAt, task } = setup()
    startRound()
    tapAt(task.id, at(0, 16))
    expect(roundHistory(snap(), at(0, 17)).map((r) => [r.round.number, r.total])).toEqual([[2, 20], [1, 65]])
  })
  it("says the same total of the ended round in the log row", () => {
    const { startRound, store } = setup()
    startRound()
    expect(logEntries(store.doc).find((e) => e.kind === "round" && e.text.includes("Round 2"))?.text).toBe("Round 1 ended at 65. Round 2 started")
  })
  it("does not move a chain break of the old round into the new one", () => {
    const { startRound, snap } = setup()
    startRound()
    // Round 1 ended with a live chain. The end of the round cuts it, so round 1 keeps 65 and gets no break later.
    expect(roundHistory(snap(), at(9)).map((r) => r.total)).toEqual([0, 65])
  })
})

describe("Daily, Calendar, Main and Pending", () => {
  it("shows no old tap on Daily, on yesterday or in the Calendar day list", () => {
    const { startRound, store, tapAt, task } = setup()
    startRound()
    tapAt(task.id, at(0, 16))
    const now = at(0, 17)
    const v = view(store, now)
    const days = dailyPoints(v.d.points)
    expect([...days.keys()]).toEqual([dayStart(now)])
    expect(days.get(dayStart(now))?.taps).toHaveLength(1)
    const taps = [...(days.get(addDays(dayStart(now), -1))?.taps ?? []), ...(days.get(dayStart(now))?.taps ?? [])]
    const html = dayTimeline(v, taps, () => "Push-ups", null, now)
    expect(html.match(/data-testid="day-event"/g)).toHaveLength(1)
    const yesterday = view(store, now, { tab: "calendar", calendarDay: at(-1, 0) })
    expect(dayDetail(yesterday, [], true)).toContain("No taps on this day")
    expect(dayDetail(yesterday, [], true)).toContain("0 effective taps")
    expect(calendarTab(view(store, now, { tab: "calendar" }), [])).toContain("This round")
  })
  it("shows zero on Main for the new round", () => {
    const { startRound, store } = setup()
    startRound()
    const html = mainTab(view(store, at(0, 15)), at(0, 15)).html
    expect(html).toContain("0 this round")
    expect(html).toContain('data-testid="total">0</b>')
  })
  it("resets the done counts of Pending, but a done one-off stays done", () => {
    const { startRound, snap, store, tapAt, task, clock } = setup()
    clock.t = at(0, 10)
    const one = store.addOneOff("Call bank +10")!
    tapAt(one.id, at(0, 11))
    expect(doneToday(snap(), at(0, 13)).get(task.id)).toBe(1)
    expect(openOneOffs(snap())).toHaveLength(0)
    startRound()
    expect(doneToday(snap(), at(0, 15)).size).toBe(0)
    // The one-off is a fact about the task. It stays done in the new round.
    expect(openOneOffs(snap())).toHaveLength(0)
    expect(leftCount(snap(), at(0, 15))).toBe(2)
    tapAt(task.id, at(0, 16))
    expect(doneToday(snap(), at(0, 17)).get(task.id)).toBe(1)
  })
})

describe("Stats screen", () => {
  const rows = (html: string): number => (html.match(/class="log-row"/g) ?? []).length
  it("shows the old round only in the list and the log starts at New round", () => {
    const { startRound, store, task, tapAt, clock } = setup()
    // A focus block of the old round, ended this morning.
    map<FocusBlock>(store.doc, "focus").set("f1", { id: "f1", taskId: task.id, minutes: 25, end: at(0, 10), how: "done", deviceId: "mac", device: "Mac" })
    const before = statsTab(view(store, at(0, 13)), logEntries(store.doc), at(0, 13))
    expect(before).toContain('data-testid="focus-today">25 min<')
    startRound()
    tapAt(task.id, at(0, 16))
    clock.t = at(0, 17)
    const now = at(0, 17)
    const v = view(store, now)
    const html = statsTab(v, logEntries(store.doc), now)
    expect(html).not.toContain("All time")
    expect(html).toContain("This round")
    expect(html).not.toContain('data-testid="stats-all"')
    expect(html).toContain('data-testid="stats-round">20<')
    expect(html).toContain('data-testid="stats-streak">1 day<')
    expect(html).toContain('data-testid="stats-today">+20<')
    expect(html).not.toContain('data-testid="focus-today">25 min<')
    expect(html.match(/data-round-id=/g)).toHaveLength(2)
    expect(html).toContain("Round 1</b>")
    expect(html).toContain("+65")
    // The log keeps the row of the New round and the new tap. The rows before the round start are not shown.
    expect(rows(html)).toBe(2)
    expect(html).toContain("Round 1 ended at 65. Round 2 started")
    expect(html).not.toContain("Round 1 started")
    expect(logEntries(store.doc).length).toBeGreaterThan(rows(html))
  })
  it("leaves the by-task and by-tag breakdown with this round only", () => {
    const { startRound, store, task, tapAt, bad } = setup()
    startRound()
    tapAt(task.id, at(0, 16))
    const html = statsTab(view(store, at(0, 17)), logEntries(store.doc), at(0, 17))
    expect(html).toContain(`data-testid="task-points" data-key="${task.id}"`)
    expect(html).not.toContain(`data-testid="task-points" data-key="${bad.id}"`)
  })
})

describe("alerts follow the round start (the hub uses the same rules)", () => {
  const streakAt = (store: Store, now: number) => dueAlerts(snapshot(store.doc), now).find((a) => a.key.startsWith("streak:"))
  it("sees the old streak before the new round", () => {
    const { store, clock } = setup()
    clock.t = at(1, 12)
    // Monday has a good tap, so Tuesday 20:05 is the first day with none and the streak is 4.
    expect(streakAt(store, at(1, 20, 5))?.body).toBe("No good tap yet today. Your streak is 4 days.")
  })
  it("starts again after New round: a good tap of today before the start does not count", () => {
    const { startRound, store } = setup()
    expect(streakAt(store, at(0, 20, 5))).toBeUndefined()
    startRound()
    expect(streakAt(store, at(0, 20, 5))?.body).toBe("No good tap yet today. Start a streak today.")
  })
  it("fires once for the new round and stops after a good tap in it", () => {
    const { startRound, store, tapAt, task } = setup()
    startRound()
    const first = runAlerts(snapshot(store.doc), at(0, 20, 5), {})
    expect(first.items.map((a) => a.title)).toEqual(["Keep your streak"])
    expect(runAlerts(snapshot(store.doc), at(0, 20, 10), first.fired).items).toEqual([])
    tapAt(task.id, at(0, 18))
    expect(streakAt(store, at(0, 20, 5))).toBeUndefined()
  })
  it("a goal reached in the old round does not alert again in the new one", () => {
    const { startRound, store } = setup()
    store.setGoal(50)
    expect(dueAlerts(snapshot(store.doc), at(0, 13)).some((a) => a.key.startsWith("goal:"))).toBe(true)
    startRound()
    expect(dueAlerts(snapshot(store.doc), at(0, 15)).some((a) => a.key.startsWith("goal:"))).toBe(false)
  })
})
