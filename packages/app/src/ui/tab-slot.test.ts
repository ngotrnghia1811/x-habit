import { describe, expect, it } from "vitest"
import { Store } from "../data/actions"
import { derive } from "../data/derive"
import { newDoc, snapshot } from "../data/doc"
import { tabSlot, viewSwitch } from "./tab-slot"
import { topBar } from "./top-bar"
import type { UiState, ViewData } from "./view-state"

// Unit P40 (Q-A 42.6, Q-A 43.3): each tab puts its buttons in the slot at the left of the top bar.
const NOW = new Date(2026, 10, 21, 10, 30, 0).getTime()
const MAC = { desktop: true, pendingOpen: false }
const PHONE = { desktop: false, pendingOpen: false }

function view(ui: Partial<UiState>, taps: readonly number[] = []): ViewData {
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => NOW)
  store.ensureFirstRound()
  taps.forEach((value, i) => {
    const task = store.addTask(null)
    store.editTask(task.id, { name: `Task ${i}`, value })
    store.tap(task.id)
  })
  const s = snapshot(store.doc)
  return { s, d: derive(s, NOW), ui: { tab: "main", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), calendarView: "month", calendarDay: NOW, ...ui } as unknown as UiState, canUndo: false, canRedo: false }
}
const acts = (html: string): string[] => [...html.matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]!)
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*class="ib[^"]*"[^>]*>(.*?)<\/button>/g)].map((m) => m[1] ?? "")

describe("the tab slot of the top bar (Q-A 43.3)", () => {
  it("shows Pending on Main for the phone only", () => {
    expect(acts(tabSlot(view({ tab: "main" }), PHONE))).toEqual(["pending-toggle"])
    expect(tabSlot(view({ tab: "main" }), MAC)).toBe("")
  })

  it("shows the Pending state with aria-expanded", () => {
    const open = tabSlot(view({ tab: "main" }), { desktop: false, pendingOpen: true })
    expect(open).toContain('aria-expanded="true"')
    expect(open).toContain('data-testid="pending-toolbar-btn"')
    expect(open).toContain('aria-controls="pending-float"')
    expect(tabSlot(view({ tab: "main" }), PHONE)).toContain('aria-expanded="false"')
  })

  it("shows the points pill on Daily, then Pending on the phone only", () => {
    const phone = tabSlot(view({ tab: "day" }, [20, 5]), PHONE)
    expect(phone).toContain('data-testid="day-points"')
    expect(phone).toContain('title="Net points of this day"')
    expect(phone.indexOf("day-points")).toBeLessThan(phone.indexOf("pending-toggle"))
    const mac = tabSlot(view({ tab: "day" }, [20, 5]), MAC)
    expect(mac).toContain('data-testid="day-points"')
    expect(mac).not.toContain("pending-toggle")
  })

  it("writes the net of the open day with its sign, and a negative day in red", () => {
    expect(tabSlot(view({ tab: "day" }, [20, 5]), MAC)).toMatch(/class="pill pos"[^>]*>\+25</)
    expect(tabSlot(view({ tab: "day" }, [20, -30]), MAC)).toMatch(/class="pill neg"[^>]*>\u221210</)
    expect(tabSlot(view({ tab: "day" }), MAC)).toMatch(/class="pill pos"[^>]*>\+0</)
  })

  it("counts the day that Daily shows, not today", () => {
    const yesterday = NOW - 86_400_000
    expect(tabSlot(view({ tab: "day", calendarDay: yesterday }, [20]), MAC)).toMatch(/>\+0</)
  })

  it("keeps the word points for a screen reader only", () => {
    expect(tabSlot(view({ tab: "day" }, [20]), MAC)).toContain('<span class="sr-only"> points</span>')
  })

  it("shows Month and Week as two icons on Calendar, with the open one pressed", () => {
    const month = tabSlot(view({ tab: "calendar", calendarView: "month" }), MAC)
    expect(acts(month)).toEqual(["calendar-view", "calendar-view"])
    expect(month).toMatch(/data-v="month"[^>]*aria-pressed="true"/)
    expect(month).toMatch(/data-v="week"[^>]*aria-pressed="false"/)
    expect(month).toContain('title="Month"')
    expect(month).toContain('title="Week"')
    const week = tabSlot(view({ tab: "calendar", calendarView: "week" }), PHONE)
    expect(week).toMatch(/data-v="week"[^>]*aria-pressed="true"/)
    expect(week).toMatch(/data-v="month"[^>]*aria-pressed="false"/)
    expect(tabSlot(view({ tab: "calendar", calendarView: "week" }), MAC)).toBe(week)
  })

  it("shows New task on Tasks, and List and Table on the Mac only", () => {
    const phone = tabSlot(view({ tab: "tasks" }), PHONE)
    expect(acts(phone)).toEqual(["addtask"])
    expect(phone).not.toContain("tasks-view")
    const mac = tabSlot(view({ tab: "tasks" }), MAC)
    expect(acts(mac)).toEqual(["addtask", "tasks-view", "tasks-view"])
    expect(mac).toMatch(/data-v="list"[^>]*aria-pressed="true"/)
    expect(mac).toMatch(/data-v="table"[^>]*aria-pressed="false"/)
  })

  it("makes New task add a table row in the Table view of the Mac", () => {
    const table = tabSlot(view({ tab: "tasks", tasksView: "table" }), MAC)
    expect(acts(table)).toEqual(["tt-add-top", "tasks-view", "tasks-view"])
    expect(table).toContain('data-testid="tt-add-top"')
    expect(table).toMatch(/data-v="table"[^>]*aria-pressed="true"/)
    // The phone has no Table, so it keeps the Edit panel even when the saved choice is Table.
    expect(acts(tabSlot(view({ tab: "tasks", tasksView: "table" }), PHONE))).toEqual(["addtask"])
  })

  it("leaves Stats without a button", () => {
    expect(tabSlot(view({ tab: "stats" }), MAC)).toBe("")
    expect(tabSlot(view({ tab: "stats" }), PHONE)).toBe("")
  })

  it("uses icon buttons only, each with a title and a label, and no text inside", () => {
    for (const tab of ["main", "day", "calendar", "tasks", "stats"] as const) {
      for (const look of [MAC, PHONE]) {
        const html = tabSlot(view({ tab }), look)
        for (const inner of buttons(html)) expect(inner.replace(/<[^>]*>/g, "")).toBe("")
        for (const open of html.match(/<button[^>]*>/g) ?? []) {
          expect(open).toMatch(/ title="[^"]+"/)
          expect(open).toMatch(/ aria-label="[^"]+"/)
        }
      }
    }
  })

  it("draws the List and Table switch alone for the Mac", () => {
    expect(viewSwitch("table")).toMatch(/data-v="table"[^>]*aria-pressed="true"/)
    expect(viewSwitch("list")).toMatch(/data-v="list"[^>]*aria-pressed="true"/)
  })
})

describe("the slot in the top bar", () => {
  const bar = (slot?: string): string => topBar({ label: "Tasks", now: NOW, sync: { state: "synced", address: null }, canUndo: false, canRedo: false, ...(slot === undefined ? {} : { slot }) })
  it("puts the slot after the name and the date, before the spacer and the sync dot", () => {
    const html = bar(tabSlot(view({ tab: "tasks" }), MAC))
    const at = (s: string): number => html.indexOf(s)
    expect(at("top-title")).toBeLessThan(at("top-date"))
    expect(at("top-date")).toBeLessThan(at('data-testid="top-slot"'))
    expect(at('data-testid="top-slot"')).toBeLessThan(at('class="sp"'))
    expect(at('class="sp"')).toBeLessThan(at("top-sync"))
    expect(html).toContain('data-act="addtask"')
  })
  it("keeps an empty slot when a tab has no button", () => {
    expect(bar()).toMatch(/data-testid="top-slot"><\/span>/)
  })
  it("keeps the name in the page for a screen reader", () => {
    expect(bar()).toContain('data-testid="top-title">Tasks<')
  })
})
