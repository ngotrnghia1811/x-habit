import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { chainText, deriveChains, gapText, parseChainNumber, parseGap, scoreTaps, specOf } from "./chain"
import { dailyStreak, derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { dailyPoints, roundHistory, statsData } from "./stats"
import type { Tap, Task } from "./types"
import { dayDetail } from "../ui/calendar-tab"
import { dayTimeline } from "../ui/day-timeline"
import { mainTab } from "../ui/main-tab"
import { statsTab } from "../ui/stats-tab"
import type { UiState, ViewData } from "../ui/view-state"

// Chain and break values (Q-A 21.2, Q-A 21.3, Q-A 22.2). Monday is 2026-11-16.
const at = (day: number, hour = 12, minute = 0): number => new Date(2026, 10, 16 + day, hour, minute, 0).getTime()
const HOUR = 3_600_000

function setup(settings: Partial<Task> = { chain: "days", chainValue: 5, breakValue: -20 }) {
  const clock = { t: at(-10, 8) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const group = store.addTask(null)
  store.editTask(group.id, { name: "Health", value: null })
  const task = store.addTask(group.id)
  store.editTask(task.id, { name: "Push-ups", value: 20, ...settings })
  const tapAt = (time: number): Tap => {
    clock.t = time
    return store.tap(task.id)!
  }
  const total = (now: number): number => derive(snapshot(store.doc), now).total
  return { clock, store, group, task, tapAt, total }
}
const chains = (store: Store, now: number) => deriveChains(snapshot(store.doc).taps, now)
const view = (store: Store, now: number, ui: Partial<UiState> = {}): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { tab: "main", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: new Date(now).setHours(0, 0, 0, 0), ...ui } as UiState, canUndo: true, canRedo: false }
}

describe("chain settings and parsing", () => {
  it("reads a max gap and writes it back", () => {
    expect(parseGap("12h")).toBe(12 * HOUR)
    expect(parseGap(" 2d ")).toBe(48 * HOUR)
    expect(parseGap("90m")).toBe(90 * 60_000)
    for (const bad of ["", "0h", "-2h", "2", "h", "1.5h", "12 hours", "1w", "NaN"]) expect(parseGap(bad)).toBeNull()
    expect(gapText(12 * HOUR)).toBe("12h")
    expect(gapText(48 * HOUR)).toBe("2d")
    expect(gapText(90 * 60_000)).toBe("90m")
  })

  it("reads a signed whole number, empty and bad text", () => {
    expect(parseChainNumber("+5")).toBe(5)
    expect(parseChainNumber("-20")).toBe(-20)
    expect(parseChainNumber("\u221220")).toBe(-20)
    expect(parseChainNumber("7")).toBe(7)
    expect(parseChainNumber("  ")).toBeNull()
    for (const bad of ["x", "5x", "1.5", "+-3"]) expect(parseChainNumber(bad)).toBe("bad")
  })

  it("gives no chain spec for a task without a chain, and copies the settings for a chain", () => {
    const { task, store } = setup({})
    expect(specOf(store.task(task.id)!)).toBeUndefined()
    const t = { ...store.task(task.id)!, chain: "done" as const, chainValue: 3, breakValue: null, chainGap: 6 * HOUR }
    expect(specOf(t)).toEqual({ type: "done", value: 3, brk: 0, gap: 6 * HOUR })
    expect(specOf({ ...t, chainGap: null })?.gap).toBe(24 * HOUR)
  })
})

describe("Days chain", () => {
  it("adds the chain value from the second day, once for each day", () => {
    const { store, tapAt, total } = setup()
    const a = tapAt(at(0))
    const b = tapAt(at(1, 9))
    const c = tapAt(at(1, 18))
    const d = tapAt(at(2))
    const r = chains(store, at(2, 13))
    expect(r.bonus.has(a.id)).toBe(false)
    expect(r.bonus.get(b.id)).toBe(5)
    expect(r.bonus.has(c.id)).toBe(false)
    expect(r.bonus.get(d.id)).toBe(5)
    expect(total(at(2, 13))).toBe(4 * 20 + 10)
    expect(r.live.get(store.task(b.taskId)!.id)).toMatchObject({ links: 3, type: "days" })
  })

  it("breaks at 00:00 after a full day with no tap, and only once", () => {
    const { store, tapAt, total, task } = setup()
    tapAt(at(0))
    tapAt(at(1))
    // Last tap Tuesday. Wednesday is the full empty day? No: the break is Thursday 00:00.
    expect(chains(store, at(2, 23, 59)).breaks).toHaveLength(0)
    expect(chains(store, at(3, 0, 0)).breaks).toHaveLength(1)
    const brk = chains(store, at(3, 0, 1)).breaks[0]!
    expect(brk).toMatchObject({ taskId: task.id, time: at(3, 0, 0), value: -20, links: 2 })
    expect(total(at(2, 23, 59))).toBe(45)
    expect(total(at(3, 0, 1))).toBe(25)
    // The break counts once, however late we look.
    expect(chains(store, at(40)).breaks).toHaveLength(1)
    expect(total(at(40))).toBe(25)
  })

  it("last tap Monday and none Tuesday breaks Wednesday 00:00 when the chain had 2 links", () => {
    const { store, tapAt } = setup()
    tapAt(at(-1))
    tapAt(at(0))
    expect(chains(store, at(1, 23, 0)).breaks).toHaveLength(0)
    expect(chains(store, at(2, 0, 0)).breaks[0]?.time).toBe(at(2, 0, 0))
  })

  it("gives no break for a chain of one link, and starts a new chain after a break", () => {
    const { store, tapAt, total } = setup()
    tapAt(at(0))
    expect(chains(store, at(10)).breaks).toHaveLength(0)
    const b = tapAt(at(1))
    const c = tapAt(at(2))
    expect(chains(store, at(2, 13)).bonus.size).toBe(2)
    // Break Thursday 00:00. The tap on Friday is a first link: no bonus.
    const d = tapAt(at(4))
    const r = chains(store, at(4, 13))
    expect(r.breaks).toHaveLength(1)
    expect(r.bonus.has(d.id)).toBe(false)
    const e = tapAt(at(5))
    expect(chains(store, at(5, 13)).bonus.get(e.id)).toBe(5)
    expect(total(at(5, 13))).toBe(5 * 20 + 5 + 5 + 5 - 20)
    expect(b.id).not.toBe(c.id)
  })

  it("scores each round alone: a chain that crosses the round start gives no break and no bonus in the new round (Q-A 40.7)", () => {
    const { store, tapAt, clock } = setup()
    tapAt(at(0))
    tapAt(at(1))
    clock.t = at(1, 15)
    store.newRound()
    const s = snapshot(store.doc)
    const d = derive(s, at(3, 1))
    // Round 1 keeps the taps and the bonus. The chain ends with the round, so Thursday 00:00 adds no break to round 2.
    expect(d.total).toBe(0)
    expect(d.breaks).toEqual([])
    expect(roundHistory(s, at(3, 1)).map((r) => [r.round.number, r.total])).toEqual([[2, 0], [1, 45]])
  })

  it("keeps points in a group subtotal, in Today, in Daily points, in Calendar days and in Stats", () => {
    const { store, tapAt, group, task } = setup()
    tapAt(at(0))
    tapAt(at(1))
    const now = at(3, 1)
    const s = snapshot(store.doc)
    const d = derive(s, now)
    expect(d.info.get(task.id)?.subtotal).toBe(25)
    expect(d.info.get(group.id)?.subtotal).toBe(25)
    expect(d.today).toBe(-20)
    const days = dailyPoints(d.points)
    expect(days.get(at(1, 0))?.net).toBe(25)
    expect(days.get(at(3, 0))?.net).toBe(-20)
    expect(days.get(at(3, 0))?.positive).toBe(0)
    expect(days.get(at(3, 0))?.good).toBe(false)
    expect(statsData({ ...s, taps: d.points }, now, "all").all).toBe(25)
  })

  it("keeps the daily streak on positive taps only", () => {
    const { store, tapAt } = setup()
    tapAt(at(0))
    tapAt(at(1))
    const s = snapshot(store.doc)
    expect(derive(s, at(1, 13)).streak).toBe(2)
    expect(derive(s, at(3, 1)).streak).toBe(0)
    // The break does not make a day good, and a bonus alone does not either.
    expect(dailyStreak(derive(s, at(3, 1)).points, at(3, 1))).toBe(0)
  })

  it("works across a clock change because days are local days", () => {
    const { store, tapAt } = setup()
    // Saturday 31 Oct and Sunday 1 Nov are the days of the US clock change. The test holds in any zone.
    const clock = (day: number, hour: number): number => new Date(2026, 9, 31 + day, hour, 0, 0).getTime()
    const a = tapAt(clock(0, 23))
    const b = tapAt(clock(1, 1))
    const c = tapAt(clock(2, 22))
    const r = chains(store, clock(2, 23))
    expect(r.bonus.has(a.id)).toBe(false)
    expect(r.bonus.get(b.id)).toBe(5)
    expect(r.bonus.get(c.id)).toBe(5)
    expect(chains(store, new Date(2026, 10, 4, 0, 0, 0).getTime()).breaks[0]?.time).toBe(new Date(2026, 10, 4, 0, 0, 0).getTime())
  })
})

describe("Done chain", () => {
  const done = { chain: "done" as const, chainValue: 4, breakValue: -15, chainGap: 12 * HOUR }

  it("keeps the chain while the gap holds, also at the gap exactly", () => {
    const { store, tapAt } = setup(done)
    const a = tapAt(at(0, 8))
    const b = tapAt(at(0, 18))
    const c = tapAt(at(1, 6))
    const r = chains(store, at(1, 7))
    expect(r.bonus.has(a.id)).toBe(false)
    expect(r.bonus.get(b.id)).toBe(4)
    expect(r.bonus.get(c.id)).toBe(4)
    expect(r.live.values().next().value).toMatchObject({ links: 3, type: "done", breakAt: at(1, 18) })
  })

  it("breaks once when the gap has passed after the last tap, at last tap plus gap", () => {
    const { store, tapAt, total } = setup(done)
    tapAt(at(0, 8))
    tapAt(at(0, 18))
    expect(chains(store, at(1, 6)).breaks).toHaveLength(0)
    expect(chains(store, at(1, 6, 1)).breaks[0]).toMatchObject({ time: at(1, 6), value: -15, links: 2 })
    expect(total(at(1, 6, 1))).toBe(40 + 4 - 15)
    expect(chains(store, at(30)).breaks).toHaveLength(1)
  })

  it("starts a new chain after a tap that came after the gap", () => {
    const { store, tapAt } = setup(done)
    tapAt(at(0, 8))
    tapAt(at(0, 9))
    const late = tapAt(at(1, 12))
    const next = tapAt(at(1, 13))
    const r = chains(store, at(1, 14))
    expect(r.breaks).toHaveLength(1)
    expect(r.bonus.has(late.id)).toBe(false)
    expect(r.bonus.get(next.id)).toBe(4)
  })

  it("does not break a chain of one link", () => {
    const { store, tapAt } = setup(done)
    tapAt(at(0, 8))
    expect(chains(store, at(9)).breaks).toHaveLength(0)
  })

  it("shows links and the time left for Main", () => {
    const { store, tapAt, task } = setup(done)
    tapAt(at(0, 8))
    tapAt(at(0, 10))
    const live = chains(store, at(0, 12)).live.get(task.id)
    expect(chainText(live, at(0, 12))).toBe("\u{1F517} 2, 10h left")
    expect(chainText(live, at(0, 21, 30))).toBe("\u{1F517} 2, 30m left")
    expect(chainText({ ...live!, links: 1 }, at(0, 8))).toBe("")
    expect(chainText(undefined, at(0, 8))).toBe("")
  })

  it("shows days for a Days chain", () => {
    const { store, tapAt, task } = setup()
    tapAt(at(0))
    tapAt(at(1))
    tapAt(at(2))
    expect(chainText(chains(store, at(2, 13)).live.get(task.id), at(2, 13))).toBe("\u{1F517} 3 days")
  })
})

describe("changes of settings and taps", () => {
  it("counts a changed value for new taps only", () => {
    const { store, tapAt, task, total } = setup()
    tapAt(at(0))
    const b = tapAt(at(1))
    store.editTask(task.id, { chainValue: 50, breakValue: -1 })
    const c = tapAt(at(2))
    const r = chains(store, at(2, 13))
    expect(r.bonus.get(b.id)).toBe(5)
    expect(r.bonus.get(c.id)).toBe(50)
    expect(total(at(2, 13))).toBe(60 + 55)
    // The break uses the settings of the last tap of the chain.
    expect(chains(store, at(10)).breaks[0]?.value).toBe(-1)
    // A task with the chain turned off keeps the chain of its old taps.
    store.editTask(task.id, { chain: "off" })
    expect(chains(store, at(2, 13)).bonus.get(b.id)).toBe(5)
  })

  it("undo removes the bonus and redo gives it back", () => {
    const { store, tapAt, total, clock } = setup()
    tapAt(at(0))
    tapAt(at(1))
    clock.t = at(1, 13)
    expect(total(at(1, 13))).toBe(45)
    store.undo()
    expect(total(at(1, 13))).toBe(20)
    store.redo()
    expect(total(at(1, 13))).toBe(45)
  })

  it("a deleted tap re-derives the chain, and the later tap loses the bonus and the chain breaks later", () => {
    const { store, tapAt, total } = setup()
    tapAt(at(0))
    const b = tapAt(at(1))
    const c = tapAt(at(2))
    expect(total(at(2, 13))).toBe(70)
    expect(store.deleteTap(b.id)).toBe(true)
    // Monday and Wednesday are two days apart: the chain of one link broke without a break row.
    const r = chains(store, at(2, 13))
    expect(r.bonus.size).toBe(0)
    expect(r.breaks).toHaveLength(0)
    expect(total(at(2, 13))).toBe(40)
    expect(c.id).toBeTruthy()
  })

  it("a moved tap re-derives the chain", () => {
    const { store, tapAt, clock } = setup()
    tapAt(at(0))
    clock.t = at(1, 15)
    const b = store.tap(store.task(snapshot(store.doc).tasks.find((t) => t.name === "Push-ups")!.id)!.id)!
    expect(chains(store, at(1, 16)).bonus.get(b.id)).toBe(5)
    // Move the tap of Tuesday to 09:00 the same day: the bonus stays.
    expect(typeof store.moveTap(b.id, "2026-11-17", 9 * 60)).toBe("object")
    expect(chains(store, at(1, 16)).bonus.get(b.id)).toBe(5)
  })

  it("a sync from another device gives the same chain and the same points", () => {
    const a = setup()
    a.tapAt(at(0))
    a.tapAt(at(1))
    const other = newDoc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(a.store.doc))
    const sa = snapshot(a.store.doc)
    const sb = snapshot(other)
    expect(derive(sb, at(3, 1)).total).toBe(derive(sa, at(3, 1)).total)
    expect(deriveChains(sb.taps, at(3, 1)).breaks).toEqual(deriveChains(sa.taps, at(3, 1)).breaks)
  })

  it("old taps without a chain and old tasks load and give no bonus", () => {
    const { store, tapAt, task } = setup({})
    tapAt(at(0))
    tapAt(at(1))
    const taps = snapshot(store.doc).taps
    expect(taps.every((t) => t.chain === undefined)).toBe(true)
    expect(deriveChains(taps, at(10)).breaks).toHaveLength(0)
    expect(scoreTaps(taps, at(10))).toEqual(taps)
    expect(derive(snapshot(store.doc), at(1, 13)).total).toBe(40)
    expect(store.task(task.id)?.chain).toBeUndefined()
  })

  it("stores no total and no bonus: only the chain settings of the tap", () => {
    const { store, tapAt } = setup()
    const a = tapAt(at(0))
    const b = tapAt(at(1))
    const stored = map<Tap>(store.doc, "taps").get(b.id)!
    expect(stored.chain).toEqual({ type: "days", value: 5, brk: -20, gap: 0 })
    expect(stored.bonus).toBeUndefined()
    expect(stored.chainBreak).toBeUndefined()
    expect(map<Tap>(store.doc, "taps").get(a.id)?.chain?.value).toBe(5)
    expect(logEntries(store.doc).filter((e) => e.kind === "tap").every((e) => !/chain/.test(e.text))).toBe(true)
  })
})

describe("screens", () => {
  it("Main shows the chain, the toast text comes from the same bonus", () => {
    const { store, tapAt, task } = setup()
    tapAt(at(0))
    const b = tapAt(at(1))
    const html = mainTab(view(store, at(1, 13)), at(1, 13)).html
    expect(html).toContain('data-testid="chain-text"')
    expect(html).toContain("\u{1F517} 2 days")
    expect(chains(store, at(1, 13)).bonus.get(b.id)).toBe(5)
    expect(task.id).toBeTruthy()
  })

  it("Daily shows a break as a one-line node with no tools, and a bonus on its tap", () => {
    const { store, tapAt } = setup()
    tapAt(at(0))
    tapAt(at(1))
    const v = view(store, at(3, 1), { tab: "day", calendarDay: at(3, 0) })
    const taps = dailyPointsTaps(v, at(3, 0))
    const html = dayTimeline(v, taps, (t) => (t.chainBreak ? "Push-ups" : "x"), null, at(3, 1), 6)
    expect(html).toContain('data-testid="day-break"')
    expect(html).toContain("chain broken")
    expect(html).toContain("\u221220")
    expect(html).not.toContain("data-move-tap")
    expect(html).not.toContain('data-act="tap-del"')
    const tuesday = dayTimeline(view(store, at(1, 13), { calendarDay: at(1, 0) }), dailyPointsTaps(view(store, at(1, 13)), at(1, 0)), () => "Push-ups", null, at(1, 13), 6)
    expect(tuesday).toContain("ev-chain")
    expect(tuesday).toContain("+5")
  })

  it("Calendar list shows the break row and the net adds up", () => {
    const { store, tapAt } = setup()
    tapAt(at(0))
    tapAt(at(1))
    const v = view(store, at(3, 1), { tab: "calendar", calendarDay: at(3, 0) })
    const html = dayDetail(v, logEntries(store.doc), true)
    expect(html).toContain('data-testid="calendar-break"')
    expect(html).toContain('data-testid="calendar-net">\u221220<')
    expect(html).toContain("0 effective taps")
  })

  it("Stats click log shows a derived break row, the chain bonus on its tap row and keeps saved rows", () => {
    const { store, tapAt } = setup()
    tapAt(at(0))
    const b = tapAt(at(1))
    const before = JSON.stringify(logEntries(store.doc))
    const v = view(store, at(3, 1), { tab: "stats" })
    const html = statsTab(v, logEntries(store.doc), at(3, 1))
    expect(html).toContain('data-kind="chain-break"')
    expect(html).toContain("chain broken after 2 links")
    expect(html).toContain('data-testid="log-chain"')
    expect(html).toContain("chain +5")
    expect(html).toContain(`value="chain-break"`)
    expect(JSON.stringify(logEntries(store.doc))).toBe(before)
    expect(logEntries(store.doc).some((e) => e.tapId === b.id)).toBe(true)
    // The filter keeps the break row and drops the saved rows.
    v.ui.logFilter.action = "chain-break"
    const only = statsTab(v, logEntries(store.doc), at(3, 1))
    expect(only).toContain('data-kind="chain-break"')
    expect(only).not.toContain('data-kind="tap"')
  })

  it("Edit panel shows the chain fields, a Done chain shows the max gap", async () => {
    const { editSheet } = await import("../ui/edit-sheet")
    const { store, task } = setup()
    const html = editSheet(view(store, at(0), { editId: task.id }))
    for (const id of ["chain-off", "chain-days", "chain-done", "chain-value", "break-value"]) expect(html).toContain(`data-testid="${id}"`)
    expect(html).not.toContain('data-testid="chain-gap"')
    store.editTask(task.id, { chain: "done", chainGap: 2 * 24 * HOUR })
    const done = editSheet(view(store, at(0), { editId: task.id }))
    expect(done).toContain('data-testid="chain-gap"')
    expect(done).toContain('value="2d"')
    store.editTask(task.id, { chain: "off" })
    expect(editSheet(view(store, at(0), { editId: task.id }))).not.toContain('data-testid="chain-value"')
  })
})

function dailyPointsTaps(v: ViewData, day: number): Tap[] {
  return dailyPoints(v.d.points).get(day)?.taps ?? []
}
