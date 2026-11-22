import { afterEach, describe, expect, it } from "vitest"
import { Store } from "./actions"
import { baselineFired, cleanAlerts, daysText, dueAlerts, focusAlert, GRACE_MS, KEEP_MS, runAlerts } from "./alerts"
import { logEntries, map, newDoc, readSettings, snapshot } from "./doc"
import { DEFAULT_ALERTS, type TaskReminder } from "./types"

// Unit P10.1 (Q-A 5.3): the alert rules. Sunday 15 Nov 2026 is the day under test.
const TZ = process.env.TZ
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ })

const at = (back: number, h: number, m = 0): number => new Date(2026, 10, 15 - back, h, m, 0).getTime()
function setup(startBack = 5) {
  const clock = { t: at(startBack, 6) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const read = store.addTask(null)
  store.editTask(read.id, { name: "Read", value: 20 })
  const walk = store.addTask(null)
  store.editTask(walk.id, { name: "Walk", value: 10 })
  clock.t = at(0, 12)
  return { clock, store, read, walk, snap: () => snapshot(store.doc) }
}
const keys = (store: Store, now: number): string[] => dueAlerts(snapshot(store.doc), now).map((a) => a.key)
const tapAt = (ctx: ReturnType<typeof setup>, task: string, back: number, h: number, m = 0): void => {
  const was = ctx.clock.t
  ctx.clock.t = at(back, h, m)
  ctx.store.tap(task)
  ctx.clock.t = was
}

describe("the saved rules", () => {
  it("reads the defaults from an old document", () => {
    expect(readSettings(newDoc()).alerts).toEqual(DEFAULT_ALERTS)
    expect(DEFAULT_ALERTS).toEqual({ streak: { on: true, time: "20:00" }, focus: true, goal: true, record: false, tasks: [] })
  })
  it("reads a broken value as the defaults and drops a bad reminder", () => {
    expect(cleanAlerts("x")).toEqual(DEFAULT_ALERTS)
    expect(cleanAlerts({ streak: { on: "yes", time: "25:00" }, record: 1 })).toEqual(DEFAULT_ALERTS)
    const good = { id: "a", taskId: "t", time: "07:30", days: [1, 1, 9, "x", 3], skip: false }
    const rows = cleanAlerts({ tasks: [good, { ...good, id: "b", time: "7:30" }, { ...good, id: "a" }, { ...good, id: "c", taskId: "" }, "x", { ...good, id: "d", days: [] }] }).tasks
    expect(rows).toEqual([{ id: "a", taskId: "t", time: "07:30", days: [1, 3], skip: false }, { id: "d", taskId: "t", time: "07:30", days: [0, 1, 2, 3, 4, 5, 6], skip: false }])
  })
  it("writes one log row for a change, no Undo step and no points", () => {
    const { store } = setup()
    const rows = logEntries(store.doc).length
    const total = readSettings(store.doc).goal
    const lastStep = store.history.takeUndo()
    if (lastStep) store.history.push(lastStep)
    expect(store.setAlertSwitch("record", true)).toBe(true)
    expect(logEntries(store.doc).at(-1)).toMatchObject({ kind: "setting", text: "New record alert on" })
    expect(store.setAlertSwitch("record", true)).toBe(false)
    expect(store.setStreakTime("20:30")).toBe(true)
    expect(logEntries(store.doc).at(-1)?.text).toBe("Streak reminder time 20:30")
    expect(store.setStreakTime("8pm")).toBe(false)
    expect(logEntries(store.doc)).toHaveLength(rows + 2)
    expect(store.history.takeUndo()?.label).toBe(lastStep?.label)
    expect(readSettings(store.doc).goal).toBe(total)
    expect(readSettings(store.doc).alerts).toMatchObject({ record: true, streak: { time: "20:30" } })
  })
  it("adds, changes and removes a task reminder with a log row each", () => {
    const { store, read, walk } = setup()
    const saved = store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [1, 2, 3, 4, 5], skip: true }) as TaskReminder
    expect(saved.id).toBeTruthy()
    expect(logEntries(store.doc).at(-1)?.text).toBe("Task reminder added: Read 21:00 Mon to Fri, skip if done")
    const changed = store.saveTaskReminder({ id: saved.id, taskId: walk.id, time: "07:30", days: [0, 1, 2, 3, 4, 5, 6], skip: false }) as TaskReminder
    expect(changed.id).toBe(saved.id)
    expect(readSettings(store.doc).alerts.tasks).toEqual([changed])
    expect(logEntries(store.doc).at(-1)?.text).toBe("Task reminder changed: Walk 07:30 every day")
    expect(store.saveTaskReminder({ taskId: read.id, time: "7pm", days: [1], skip: true })).toBe("Type a time like 21:00")
    expect(store.saveTaskReminder({ taskId: read.id, time: "07:00", days: [], skip: true })).toBe("Pick at least one day")
    expect(store.saveTaskReminder({ taskId: "nope", time: "07:00", days: [1], skip: true })).toBe("Pick a task")
    expect(store.saveTaskReminder({ id: "gone", taskId: read.id, time: "07:00", days: [1], skip: true })).toBe("This reminder is gone")
    expect(store.removeTaskReminder(saved.id)).toBe(true)
    expect(logEntries(store.doc).at(-1)?.text).toBe("Task reminder removed: Walk 07:30")
    expect(store.removeTaskReminder(saved.id)).toBe(false)
    expect(readSettings(store.doc).alerts.tasks).toEqual([])
  })
  it("shows days in plain words", () => {
    expect(daysText([0, 1, 2, 3, 4, 5, 6])).toBe("every day")
    expect(daysText([1, 2, 3, 4, 5])).toBe("Mon to Fri")
    expect(daysText([6, 0])).toBe("Sat, Sun")
    expect(daysText([1, 3])).toBe("Mon, Wed")
    expect(daysText([2, 3, 4])).toBe("Tue to Thu")
  })
})

describe("the streak reminder", () => {
  it("is due from 20:00 for 2 hours when today has no good tap", () => {
    const ctx = setup()
    tapAt(ctx, ctx.read.id, 2, 9)
    tapAt(ctx, ctx.read.id, 1, 9)
    expect(keys(ctx.store, at(0, 19, 59))).toEqual([])
    expect(keys(ctx.store, at(0, 20, 0))).toEqual(["streak:2026-11-15"])
    expect(keys(ctx.store, at(0, 21, 59))).toEqual(["streak:2026-11-15"])
    expect(keys(ctx.store, at(0, 20, 0) + GRACE_MS)).toEqual([])
    const item = dueAlerts(ctx.snap(), at(0, 20, 5))[0]!
    expect(item.title).toBe("Keep your streak")
    expect(item.body).toBe("No good tap yet today. Your streak is 2 days.")
  })
  it("says 1 day, and says to start a streak when there is none", () => {
    const ctx = setup()
    expect(dueAlerts(ctx.snap(), at(0, 20, 5))[0]?.body).toBe("No good tap yet today. Start a streak today.")
    tapAt(ctx, ctx.read.id, 1, 9)
    expect(dueAlerts(ctx.snap(), at(0, 20, 5))[0]?.body).toBe("No good tap yet today. Your streak is 1 day.")
  })
  it("is silent after a good tap today, but a bad tap or an undone tap does not count", () => {
    const ctx = setup()
    const bad = ctx.store.addTask(null)
    ctx.store.editTask(bad.id, { name: "Snack", value: -10 })
    tapAt(ctx, bad.id, 0, 10)
    expect(keys(ctx.store, at(0, 20, 5))).toEqual(["streak:2026-11-15"])
    tapAt(ctx, ctx.read.id, 0, 11)
    expect(keys(ctx.store, at(0, 20, 5))).toEqual([])
  })
  it("follows the saved time and the switch", () => {
    const ctx = setup()
    ctx.store.setStreakTime("07:15")
    expect(keys(ctx.store, at(0, 7, 14))).toEqual([])
    expect(keys(ctx.store, at(0, 7, 15))).toEqual(["streak:2026-11-15"])
    ctx.store.setAlertSwitch("streak", false)
    expect(keys(ctx.store, at(0, 7, 15))).toEqual([])
  })
})

describe("task reminders", () => {
  const remind = (ctx: ReturnType<typeof setup>, over: Partial<TaskReminder> = {}): TaskReminder => ctx.store.saveTaskReminder({ taskId: ctx.read.id, time: "21:00", days: [0, 1, 2, 3, 4, 5, 6], skip: true, ...over }) as TaskReminder
  it("is due at its time on its weekdays only", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    const r = remind(ctx, { days: [1, 2, 3, 4, 5] })
    expect(keys(ctx.store, at(0, 21, 5))).toEqual([])
    const monday = new Date(2026, 10, 16, 21, 5, 0).getTime()
    expect(keys(ctx.store, monday)).toEqual([`task:${r.id}:2026-11-16`])
    expect(dueAlerts(ctx.snap(), monday)[0]).toMatchObject({ title: "Read", body: "Time for this task." })
  })
  it("skips when the task is done today, but only with the skip switch", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    const r = remind(ctx)
    expect(keys(ctx.store, at(0, 21, 5))).toEqual([`task:${r.id}:2026-11-15`])
    tapAt(ctx, ctx.read.id, 0, 9)
    expect(keys(ctx.store, at(0, 21, 5))).toEqual([])
    const again = remind(ctx, { id: r.id, skip: false })
    expect(keys(ctx.store, at(0, 21, 5))).toEqual([`task:${again.id}:2026-11-15`])
  })
  it("counts a tap inside a group as done for the group", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    const group = ctx.store.addTask(null)
    ctx.store.editTask(group.id, { name: "Study", value: null })
    const child = ctx.store.addTask(group.id)
    ctx.store.editTask(child.id, { name: "Maths", value: 5 })
    remind(ctx, { taskId: group.id })
    expect(keys(ctx.store, at(0, 21, 5))).toHaveLength(1)
    tapAt(ctx, child.id, 0, 9)
    expect(keys(ctx.store, at(0, 21, 5))).toEqual([])
  })
  it("stops for a hidden, archived or deleted task, and starts again when it is back", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    remind(ctx)
    for (const state of ["hidden", "archived", "deleted"] as const) {
      ctx.store.setState(ctx.read.id, state)
      expect(keys(ctx.store, at(0, 21, 5))).toEqual([])
      expect(readSettings(ctx.store.doc).alerts.tasks).toHaveLength(1)
    }
    ctx.store.setState(ctx.read.id, "active")
    expect(keys(ctx.store, at(0, 21, 5))).toHaveLength(1)
  })
  it("does not cross midnight: 23:30 is not due at 00:10 of the next day", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    remind(ctx, { time: "23:30" })
    expect(keys(ctx.store, at(0, 23, 30))).toHaveLength(1)
    expect(keys(ctx.store, new Date(2026, 10, 16, 0, 10, 0).getTime())).toEqual([])
  })
  it("holds the clock time on a day with a clock change", () => {
    process.env.TZ = "America/New_York"
    // 1 Nov 2026: the clocks go back and the day has 25 hours. 8 Mar 2026: 02:30 does not exist.
    const ctx = setup(30)
    ctx.store.setAlertSwitch("streak", false)
    remind(ctx, { time: "07:30" })
    expect(keys(ctx.store, new Date(2026, 10, 1, 7, 29).getTime())).toEqual([])
    expect(keys(ctx.store, new Date(2026, 10, 1, 7, 30).getTime())).toHaveLength(1)
    // The clock reads 03:30 for the missing 02:30. The reminder is due from there and fires once.
    ctx.store.saveTaskReminder({ id: readSettings(ctx.store.doc).alerts.tasks[0]!.id, taskId: ctx.read.id, time: "02:30", days: [0, 1, 2, 3, 4, 5, 6], skip: false })
    expect(keys(ctx.store, new Date(2026, 2, 8, 3, 30).getTime())).toHaveLength(1)
    expect(keys(ctx.store, new Date(2026, 2, 8, 3, 29).getTime())).toEqual([])
  })
})

describe("goal and record alerts", () => {
  it("alerts once per round when the total first reaches the goal", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    ctx.store.setGoal(100)
    for (let i = 0; i < 4; i++) tapAt(ctx, ctx.read.id, 0, 9 + i)
    expect(keys(ctx.store, at(0, 13))).toEqual([])
    tapAt(ctx, ctx.read.id, 0, 11, 30)
    const round = ctx.snap().rounds[0]!
    expect(keys(ctx.store, at(0, 13))).toEqual([`goal:${round.id}`])
    expect(dueAlerts(ctx.snap(), at(0, 13))[0]?.title).toBe("Round goal reached")
    const first = runAlerts(ctx.snap(), at(0, 13), {})
    expect(first.items).toHaveLength(1)
    expect(runAlerts(ctx.snap(), at(0, 14), first.fired).items).toEqual([])
    ctx.store.setAlertSwitch("goal", false)
    expect(keys(ctx.store, at(0, 13))).toEqual([])
  })
  it("a new round has its own goal alert", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    ctx.store.setGoal(20)
    tapAt(ctx, ctx.read.id, 0, 9)
    const fired = runAlerts(ctx.snap(), at(0, 13), {}).fired
    ctx.clock.t = at(0, 14)
    ctx.store.newRound()
    expect(runAlerts(ctx.snap(), at(0, 14, 5), fired).items).toEqual([])
    ctx.clock.t = at(0, 15)
    ctx.store.setGoal(20)
    tapAt(ctx, ctx.read.id, 0, 15, 30)
    expect(runAlerts(ctx.snap(), at(0, 16), fired).items.map((a) => a.title)).toEqual(["Round goal reached"])
  })
  it("record alerts are off at first, and fire for a best day once", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    tapAt(ctx, ctx.read.id, 1, 9)
    tapAt(ctx, ctx.read.id, 0, 9)
    tapAt(ctx, ctx.read.id, 0, 10)
    expect(keys(ctx.store, at(0, 13)).filter((k) => k.startsWith("record"))).toEqual([])
    ctx.store.setAlertSwitch("record", true)
    const found = keys(ctx.store, at(0, 13)).filter((k) => k.startsWith("record"))
    expect(found).toEqual(["record:2026-11-15:day", "record:2026-11-15:streak"])
    const first = runAlerts(ctx.snap(), at(0, 13), {})
    expect(first.items.map((a) => a.title)).toEqual(["New record", "New record"])
    expect(runAlerts(ctx.snap(), at(0, 13, 5), first.fired).items).toEqual([])
  })
  it("a best day needs an earlier good day in the round, and a tie is no record", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    ctx.store.setAlertSwitch("record", true)
    tapAt(ctx, ctx.read.id, 0, 9)
    expect(keys(ctx.store, at(0, 13))).toEqual([])
    const tied = setup()
    tied.store.setAlertSwitch("streak", false)
    tied.store.setAlertSwitch("record", true)
    tapAt(tied, tied.read.id, 3, 9)
    tapAt(tied, tied.read.id, 0, 9)
    expect(keys(tied.store, at(0, 13))).toEqual([])
  })
  it("a record streak needs 2 days and more than the best before today", () => {
    const run = (backs: number[], startBack = 12): string[] => {
      const ctx = setup(startBack)
      ctx.store.setAlertSwitch("streak", false)
      ctx.store.setAlertSwitch("record", true)
      for (const back of backs) tapAt(ctx, ctx.read.id, back, 9)
      return keys(ctx.store, at(0, 13)).filter((k) => k.endsWith(":streak"))
    }
    expect(run([4, 3, 2, 1, 0])).toEqual(["record:2026-11-15:streak"])
    // A gap yesterday: today is a streak of 1.
    expect(run([4, 3, 2, 0])).toEqual([])
    // An earlier run of 4 is the best. A run of 2 is no record.
    expect(run([9, 8, 7, 6, 1, 0])).toEqual([])
    // The round starts 5 days back. The earlier run of 4 is not part of it, so a run of 2 is a record (Q-A 40.7).
    expect(run([9, 8, 7, 6, 1, 0], 5)).toEqual(["record:2026-11-15:streak"])
  })
  it("news that is already true counts as fired on the first switch-on", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("record", true)
    ctx.store.setGoal(20)
    tapAt(ctx, ctx.read.id, 1, 9)
    tapAt(ctx, ctx.read.id, 0, 9)
    tapAt(ctx, ctx.read.id, 0, 10)
    const base = baselineFired(ctx.snap(), at(0, 13), {})
    expect(Object.keys(base).sort()).toEqual([`goal:${ctx.snap().rounds[0]!.id}`, "record:2026-11-15:day", "record:2026-11-15:streak"].sort())
    expect(runAlerts(ctx.snap(), at(0, 13), base).items).toEqual([])
    expect(runAlerts(ctx.snap(), at(0, 13), {}).items.length).toBe(3)
  })
})

describe("pomodoro alerts", () => {
  it("makes a focus alert and a break alert with the phase key", () => {
    const t = { id: "tm", seq: 3, phase: "focus" as const, length: 25 * 60_000 }
    expect(focusAlert(t, "Read")).toEqual({ key: "focus:tm:3", title: "Focus done", body: "25 min, Read. Time for a break." })
    expect(focusAlert({ ...t, phase: "short" }, "Read")).toEqual({ key: "focus:tm:3", title: "Break done", body: "Start focus when you are ready." })
    expect(focusAlert(t, undefined).body).toContain("Deleted task")
  })
  it("is due from a running timer whose end passed, and not after the 2 hours", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    ctx.clock.t = at(0, 12)
    ctx.store.startFocus(ctx.read.id)
    const end = at(0, 12) + 25 * 60_000
    expect(keys(ctx.store, end - 1)).toEqual([])
    expect(keys(ctx.store, end)).toHaveLength(1)
    expect(keys(ctx.store, end)[0]).toMatch(/^focus:/)
    expect(keys(ctx.store, end + GRACE_MS)).toEqual([])
    ctx.store.setAlertSwitch("focus", false)
    expect(keys(ctx.store, end)).toEqual([])
  })
  it("is not due from a paused timer or after the timer moved on", () => {
    const ctx = setup()
    ctx.store.setAlertSwitch("streak", false)
    ctx.store.startFocus(ctx.read.id)
    ctx.clock.t = at(0, 12, 10)
    ctx.store.pauseFocus()
    expect(keys(ctx.store, at(0, 13))).toEqual([])
    ctx.store.resumeFocus()
    ctx.clock.t = at(0, 12) + 60 * 60_000
    ctx.store.tickFocus()
    expect(keys(ctx.store, ctx.clock.t).filter((k) => k.startsWith("focus"))).toEqual([])
  })
})

describe("the fired keys", () => {
  it("fires a key once and forgets it after 3 days", () => {
    const ctx = setup()
    const a = runAlerts(ctx.snap(), at(0, 20, 5), {})
    expect(a.items).toHaveLength(1)
    expect(runAlerts(ctx.snap(), at(0, 20, 30), a.fired).items).toEqual([])
    expect(Object.keys(runAlerts(ctx.snap(), at(0, 20, 5) + KEEP_MS, a.fired).fired)).not.toContain("streak:2026-11-15")
  })
  it("gives each day its own streak alert", () => {
    const ctx = setup()
    const a = runAlerts(ctx.snap(), at(0, 20, 5), {})
    const next = runAlerts(ctx.snap(), new Date(2026, 10, 16, 20, 5).getTime(), a.fired)
    expect(next.items.map((i) => i.key)).toEqual(["streak:2026-11-16"])
  })
  it("is a plain function of the snapshot: the same input gives the same alerts", () => {
    const ctx = setup()
    tapAt(ctx, ctx.read.id, 1, 9)
    const snap = ctx.snap()
    expect(dueAlerts(snap, at(0, 20, 5))).toEqual(dueAlerts(snap, at(0, 20, 5)))
    expect(map(ctx.store.doc, "settings").get("alerts")).toBeUndefined()
  })
})
