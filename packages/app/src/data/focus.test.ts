import { afterEach, describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { derive } from "./derive"
import { logEntries, map, newDoc, readSettings, snapshot } from "./doc"
import { clockText, currentTimer, focusStats, focusText, MINUTE, timeLeft } from "./focus"
import type { FocusBlock, Timer } from "./types"

const TZ = process.env.TZ
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ })

function setup(id = "mac", doc = newDoc()) {
  const clock = { t: new Date(2026, 10, 17, 9, 0, 0).getTime() }
  const store = new Store(doc, { id, name: id === "mac" ? "Mac" : "Phone" }, () => clock.t)
  store.ensureFirstRound()
  return { clock, store }
}
function withTask(name = "Write report") {
  const s = setup()
  const task = s.store.addTask(null)
  s.store.editTask(task.id, { name, value: 20 })
  return { ...s, task }
}
const blocks = (store: Store): FocusBlock[] => [...map<FocusBlock>(store.doc, "focus").values()]
const focusRows = (store: Store) => logEntries(store.doc).filter((e) => e.kind === "focus")
const sync = (a: Y.Doc, b: Y.Doc): void => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
}

describe("Pomodoro timer", () => {
  it("starts a focus block with the Settings length and computes the time left from the clock", () => {
    const { store, task, clock } = withTask()
    const t = store.startFocus(task.id)!
    expect(t).toMatchObject({ taskId: task.id, phase: "focus", block: 1, seq: 1, length: 25 * MINUTE, status: "running" })
    clock.t += 61_000
    expect(clockText(timeLeft(store.focusTimer()!, clock.t))).toBe("23:59")
    expect(store.startFocus(store.addTask(null).id)).not.toBeNull()
    const group = store.addTask(null)
    store.editTask(group.id, { value: null })
    expect(store.startFocus(group.id)).toBeNull()
  })

  it("pause keeps the time left, also in a reloaded document, and resume continues", () => {
    const { store, task, clock } = withTask()
    store.startFocus(task.id)
    clock.t += 10 * MINUTE
    expect(store.pauseFocus()).toBe(true)
    clock.t += 60 * MINUTE
    expect(timeLeft(store.focusTimer()!, clock.t)).toBe(15 * MINUTE)
    const reloaded = newDoc()
    Y.applyUpdate(reloaded, Y.encodeStateAsUpdate(store.doc))
    const copy = new Store(reloaded, { id: "mac", name: "Mac" }, () => clock.t)
    expect(copy.focusTimer()?.status).toBe("paused")
    expect(copy.tickFocus()).toEqual([])
    expect(copy.resumeFocus()).toBe(true)
    clock.t += 5 * MINUTE
    expect(timeLeft(copy.focusTimer()!, clock.t)).toBe(10 * MINUTE)
  })

  it("ends a block once, starts the break by itself, and waits for a tap after the break", () => {
    const { store, task, clock } = withTask()
    store.startFocus(task.id)
    clock.t += 25 * MINUTE
    expect(store.tickFocus().map((e) => e.phase)).toEqual(["focus"])
    expect(store.tickFocus()).toEqual([])
    expect(blocks(store)).toMatchObject([{ minutes: 25, how: "done", taskId: task.id }])
    expect(focusRows(store).map((e) => e.text)).toEqual(["Focus 25 min, Write report"])
    expect(store.focusTimer()).toMatchObject({ phase: "short", status: "running", length: 5 * MINUTE })
    clock.t += 30 * MINUTE
    store.tickFocus()
    expect(store.focusTimer()).toMatchObject({ phase: "focus", block: 2, status: "waiting" })
    clock.t += 60 * MINUTE
    expect(store.tickFocus()).toEqual([])
    expect(store.resumeFocus()).toBe(true)
    expect(timeLeft(store.focusTimer()!, clock.t)).toBe(25 * MINUTE)
  })

  it("with Start break by itself off, the break waits for a tap too", () => {
    const { store, task, clock } = withTask()
    store.setPomodoro("autoBreak", false)
    store.startFocus(task.id)
    clock.t += 25 * MINUTE
    store.tickFocus()
    expect(store.focusTimer()).toMatchObject({ phase: "short", status: "waiting" })
  })

  it("takes a long break after N focus blocks from Settings", () => {
    const { store, task, clock } = withTask()
    store.setPomodoro("longEvery", 2)
    store.setPomodoro("longMin", 20)
    store.startFocus(task.id)
    const phases: string[] = []
    for (let i = 0; i < 3; i++) {
      clock.t += store.focusTimer()!.length
      store.tickFocus()
      phases.push(store.focusTimer()!.phase)
      clock.t += store.focusTimer()!.length
      store.tickFocus()
      store.resumeFocus()
    }
    expect(phases).toEqual(["short", "long", "short"])
    expect(blocks(store)).toHaveLength(3)
    expect(store.focusTimer()).toMatchObject({ phase: "focus", block: 2 })
  })

  it("uses the own lengths of a task, else Settings", () => {
    const { store, task, clock } = withTask()
    store.editTask(task.id, { focusMin: 50, shortMin: 10 })
    expect(store.startFocus(task.id)?.length).toBe(50 * MINUTE)
    clock.t += 50 * MINUTE
    store.tickFocus()
    expect(store.focusTimer()?.length).toBe(10 * MINUTE)
    store.editTask(task.id, { focusMin: null })
    store.setPomodoro("focusMin", 30)
    expect(store.startFocus(task.id)?.length).toBe(30 * MINUTE)
    expect(readSettings(store.doc).focusMin).toBe(30)
  })

  it("Stop early counts whole minutes from 1 minute, and Skip ends focus or a break", () => {
    const { store, task, clock } = withTask()
    store.startFocus(task.id)
    clock.t += 59_000
    store.stopFocus()
    expect(store.focusTimer()).toBeNull()
    expect(blocks(store)).toEqual([])
    store.startFocus(task.id)
    clock.t += 12 * MINUTE + 40_000
    store.stopFocus()
    expect(blocks(store).map((b) => [b.minutes, b.how])).toEqual([[12, "stopped"]])
    store.startFocus(task.id)
    clock.t += 3 * MINUTE
    expect(store.skipFocus()).toBe(true)
    expect(store.focusTimer()).toMatchObject({ phase: "short", status: "running" })
    expect(store.skipFocus()).toBe(true)
    expect(store.focusTimer()).toMatchObject({ phase: "focus", block: 2, status: "waiting" })
    expect(store.skipFocus()).toBe(false)
    expect(blocks(store).map((b) => b.how).sort()).toEqual(["skipped", "stopped"])
    expect(focusRows(store).map((e) => e.text)).toContain("Focus 3 min, Write report (skipped)")
  })

  it("starting another task stops the current block and keeps its minutes", () => {
    const { store, task, clock } = withTask()
    const other = store.addTask(null)
    const first = store.startFocus(task.id)!
    clock.t += 7 * MINUTE
    const second = store.startFocus(other.id)!
    expect(store.focusTimer()?.id).toBe(second.id)
    expect(map<Timer>(store.doc, "timers").get(first.id)?.status).toBe("stopped")
    expect(blocks(store)).toMatchObject([{ taskId: task.id, minutes: 7, how: "stopped" }])
  })

  it("the later start wins after two offline devices sync, in any merge order", () => {
    const a = withTask()
    const phoneDoc = newDoc()
    Y.applyUpdate(phoneDoc, Y.encodeStateAsUpdate(a.store.doc))
    const b = setup("phone", phoneDoc)
    b.clock.t = a.clock.t + 30_000
    const early = a.store.startFocus(a.task.id)!
    const late = b.store.startFocus(a.task.id)!
    const x = newDoc(), y = newDoc()
    Y.applyUpdate(x, Y.encodeStateAsUpdate(a.store.doc)); Y.applyUpdate(x, Y.encodeStateAsUpdate(b.store.doc))
    Y.applyUpdate(y, Y.encodeStateAsUpdate(b.store.doc)); Y.applyUpdate(y, Y.encodeStateAsUpdate(a.store.doc))
    for (const doc of [x, y]) expect(currentTimer([...map<Timer>(doc, "timers").values()])?.id).toBe(late.id)
    expect(late.id).not.toBe(early.id)
    // Stopping the winner does not bring back the older timer.
    sync(a.store.doc, b.store.doc)
    b.store.stopFocus()
    sync(a.store.doc, b.store.doc)
    expect(a.store.focusTimer()).toBeNull()
  })

  it("a start after a seen stop wins, also in the same millisecond or with a slow clock", () => {
    const { store, task, clock } = withTask()
    store.startFocus(task.id)
    store.stopFocus()
    expect(store.startFocus(task.id)?.id).toBe(store.focusTimer()?.id)
    store.stopFocus()
    clock.t -= 5 * MINUTE
    const late = store.startFocus(task.id)!
    expect(store.focusTimer()?.id).toBe(late.id)
    expect(timeLeft(late, clock.t)).toBe(25 * MINUTE)
  })

  it("two devices that both see the end write one block and one log row", () => {
    const a = withTask()
    const b = setup("phone", newDoc())
    const c = setup("tablet", newDoc())
    a.store.startFocus(a.task.id)
    sync(a.store.doc, b.store.doc)
    sync(a.store.doc, c.store.doc)
    a.clock.t += 25 * MINUTE + 2_000
    b.clock.t = a.clock.t + 1_000
    c.clock.t = a.clock.t + 9_000
    a.store.tickFocus()
    b.store.tickFocus()
    // A late Stop on a device that missed the end writes the same block key.
    c.store.stopFocus()
    sync(a.store.doc, b.store.doc)
    sync(a.store.doc, c.store.doc)
    sync(a.store.doc, b.store.doc)
    for (const s of [a.store, b.store, c.store]) {
      expect(blocks(s)).toHaveLength(1)
      expect(focusRows(s)).toHaveLength(1)
    }
    expect(snapshot(a.store.doc).timers).toEqual(snapshot(b.store.doc).timers)
  })

  it("pause on one device pauses the other", () => {
    const a = withTask()
    const b = setup("phone", newDoc())
    a.store.startFocus(a.task.id)
    sync(a.store.doc, b.store.doc)
    b.clock.t = a.clock.t + 5 * MINUTE
    b.store.pauseFocus()
    sync(a.store.doc, b.store.doc)
    a.clock.t += 50 * MINUTE
    expect(a.store.focusTimer()?.status).toBe("paused")
    expect(timeLeft(a.store.focusTimer()!, a.clock.t)).toBe(20 * MINUTE)
  })

  it("never changes totals, streaks or the Undo history, and Undo leaves focus minutes", () => {
    const { store, task, clock } = withTask()
    store.tap(task.id)
    const before = derive(snapshot(store.doc), clock.t)
    const canUndo = store.history.canUndo
    store.startFocus(task.id)
    clock.t += 25 * MINUTE
    store.tickFocus()
    store.pauseFocus(); store.resumeFocus(); store.stopFocus()
    const after = derive(snapshot(store.doc), clock.t)
    expect([after.total, after.today, after.streak, after.info.get(task.id)?.subtotal]).toEqual([before.total, before.today, before.streak, before.info.get(task.id)?.subtotal])
    expect(store.history.canUndo).toBe(canUndo)
    expect(store.undo()?.label).toBe("+20 Write report")
    expect(blocks(store)).toHaveLength(1)
    store.redo()
    expect(focusStats(blocks(store), snapshot(store.doc).tasks, clock.t).today).toBe(25)
  })

  it("keeps the minutes of a deleted task in Stats", () => {
    const { store, task, clock } = withTask()
    store.startFocus(task.id)
    clock.t += 30 * MINUTE
    store.tickFocus()
    store.setState(task.id, "deleted")
    const stats = focusStats(blocks(store), snapshot(store.doc).tasks, clock.t)
    expect([stats.today, stats.week, stats.blocksToday, stats.weekByTask.get(task.id)]).toEqual([25, 25, 1, 25])
  })

  it("counts a block on the local day and Monday week of its end, across midnight and DST", () => {
    process.env.TZ = "America/New_York"
    const block = (end: Date, minutes = 25): FocusBlock => ({ id: String(end.getTime()), taskId: "t", minutes, end: end.getTime(), how: "done", deviceId: "mac", device: "Mac" })
    // Starts at 23:50 Saturday, ends 00:15 Sunday: it counts on Sunday.
    const list = [block(new Date(2026, 10, 15, 0, 15)), block(new Date(2026, 10, 14, 23, 40)), block(new Date(2026, 10, 9, 0, 1), 10)]
    const sunday = focusStats(list, [], new Date(2026, 10, 15, 12).getTime())
    expect([sunday.today, sunday.week, sunday.blocksToday]).toEqual([25, 60, 1])
    const monday = focusStats(list, [], new Date(2026, 10, 16, 0, 30).getTime())
    expect([monday.today, monday.week]).toEqual([0, 0])
    // 1 November 2026 has 25 hours in New York. A block at 23:30 still counts on that day.
    const dst = [block(new Date(2026, 10, 1, 23, 30)), block(new Date(2026, 10, 1, 1, 30))]
    expect(focusStats(dst, [], new Date(2026, 10, 1, 23, 59).getTime()).today).toBe(50)
    expect(focusStats(dst, [], new Date(2026, 10, 2, 0, 1).getTime()).today).toBe(0)
  })

  it("filters the minutes by task with the Stats tag, but not today, week and blocks", () => {
    const { store, task, clock } = withTask()
    const other = store.addTask(null)
    store.addTag(task.id, "work")
    for (const id of [task.id, other.id]) {
      store.startFocus(id)
      clock.t += 25 * MINUTE
      store.tickFocus()
      store.stopFocus()
    }
    const all = focusStats(blocks(store), snapshot(store.doc).tasks, clock.t)
    const work = focusStats(blocks(store), snapshot(store.doc).tasks, clock.t, "work")
    expect([work.today, work.week, work.blocksToday]).toEqual([all.today, all.week, all.blocksToday])
    expect([...work.weekByTask.keys()]).toEqual([task.id])
    expect(all.weekByTask.size).toBe(2)
  })

  it("formats minutes and the clock", () => {
    expect([0, 25, 100, 120, 65].map(focusText)).toEqual(["\u2014", "25 min", "1 h 40", "2 h", "1 h 05"])
    expect([25 * MINUTE, 1, 0, 59_001].map(clockText)).toEqual(["25:00", "00:01", "00:00", "01:00"])
  })

  it("logs Pomodoro settings without an Undo step", () => {
    const { store } = withTask()
    const canUndo = store.history.canUndo
    expect(store.setPomodoro("focusMin", 0)).toBe(false)
    expect(store.setPomodoro("sound", false)).toBe(true)
    expect(store.setPomodoro("sound", false)).toBe(false)
    expect(logEntries(store.doc).at(-1)).toMatchObject({ kind: "setting", text: "Sound at the end off" })
    expect(store.history.canUndo).toBe(canUndo)
  })
})
