import { describe, expect, it } from "vitest"
import { barDate, opensKeyboard, topBar } from "./top-bar"
import { settingsContent } from "./settings-window"
import { Store } from "../data/actions"
import { derive } from "../data/derive"
import { newDoc, snapshot } from "../data/doc"
import type { UiState, ViewData } from "./view-state"

// Unit P34 (Q-A 40.4, Q-A 40.6): the top bar, the zoom number field and the phone keyboard rule.
const NOW = new Date(2026, 10, 21, 10, 30, 0).getTime()
const bar = (o: Partial<Parameters<typeof topBar>[0]> = {}): string => topBar({ label: "Daily", now: NOW, sync: { state: "synced", address: "192.0.2.237:17038" }, canUndo: true, canRedo: false, ...o })

describe("the top bar", () => {
  it("shows the tab name, the date, the sync word, Undo, Redo and the Settings cog", () => {
    const html = bar()
    expect(html).toContain('data-testid="top-title">Daily<')
    expect(html).toContain('data-testid="top-date">Sat 21 Nov<')
    expect(html).toContain('data-testid="top-sync" data-state="synced"')
    expect(html).toContain("Synced</span>")
    expect(html.match(/data-act="undo"/g)).toHaveLength(1)
    expect(html.match(/data-act="redo"/g)).toHaveLength(1)
    expect(html.match(/data-act="settings"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Undo (Cmd+Z)"')
    expect(html).toContain('aria-label="Redo (Shift+Cmd+Z)"')
    expect(html).toContain('aria-label="Settings (Cmd+,)"')
  })
  it("uses icon buttons only, with no text inside", () => {
    const buttons = [...bar().matchAll(/<button[^>]*class="ib[^"]*"[^>]*>(.*?)<\/button>/g)].map((m) => m[1] ?? "")
    expect(buttons).toHaveLength(3)
    for (const inner of buttons) expect(inner.replace(/<[^>]*>/g, "")).toBe("")
  })
  it("keeps the disabled state of Undo and Redo", () => {
    const html = bar({ canUndo: false, canRedo: true })
    expect(html).toMatch(/data-act="undo"[^>]*disabled/)
    expect(html).not.toMatch(/data-act="redo"[^>]*disabled/)
  })
  it("shows every sync state with its word and a dot", () => {
    for (const [state, word] of [["synced", "Synced"], ["syncing", "Syncing"], ["offline", "Offline"], ["off", "Off"]] as const) {
      const html = bar({ sync: { state, address: null } })
      expect(html).toContain(`data-state="${state}"`)
      expect(html).toContain(`<span class="dot ${state}"`)
      expect(html).toContain(`${word}</span>`)
    }
  })
  it("escapes the hub address in the tip", () => {
    const html = bar({ sync: { state: "offline", address: '<img src=x onerror="bad">' } })
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
  })
  it("writes the date with the weekday, the day and the month", () => {
    expect(barDate(new Date(2026, 0, 1).getTime())).toBe("Thu 1 Jan")
    expect(barDate(new Date(2026, 11, 31).getTime())).toBe("Thu 31 Dec")
  })
})

describe("the phone keyboard rule", () => {
  it("scrolls fields that open a keyboard and no others", () => {
    const field = (tagName: string, type?: string, extra: { readOnly?: boolean; disabled?: boolean } = {}) => ({ tagName: tagName.toUpperCase(), ...(type === undefined ? {} : { type }), ...extra })
    expect(opensKeyboard(field("input", "text"))).toBe(true)
    expect(opensKeyboard(field("input", "search"))).toBe(true)
    expect(opensKeyboard(field("input", "time"))).toBe(true)
    expect(opensKeyboard(field("input", ""))).toBe(true)
    expect(opensKeyboard(field("textarea"))).toBe(true)
    expect(opensKeyboard(field("input", "range"))).toBe(false)
    expect(opensKeyboard(field("input", "checkbox"))).toBe(false)
    expect(opensKeyboard(field("input", "text", { readOnly: true }))).toBe(false)
    expect(opensKeyboard(field("input", "text", { disabled: true }))).toBe(false)
    expect(opensKeyboard(field("button"))).toBe(false)
    expect(opensKeyboard(null)).toBe(false)
  })
})

describe("the zoom number field in Settings, Display", () => {
  const look = { theme: "light", displaySizes: { text: "normal", rows: "normal", zoom: 1.2 } } as never
  const sync = { state: "off", address: null, onChange: () => () => undefined } as never
  const view = (): ViewData => {
    const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => NOW)
    const s = snapshot(store.doc)
    return { s, d: derive(s, NOW), ui: { tab: "main", calendarDay: NOW, calendarView: "month" } as UiState, canUndo: false, canRedo: false }
  }
  it("has a slider and a number field with the same value, then a percent sign", () => {
    const html = settingsContent(view(), look, sync, "display", "")
    expect(html).toContain('type="range" min="80" max="150" step="5" value="120" data-f="ui-zoom"')
    expect(html).toContain('data-f="ui-zoom-num" data-testid="zoom-field"')
    expect(html).toMatch(/type="text" inputmode="numeric"[^>]*value="120"[^>]*data-f="ui-zoom-num"/)
    expect(html).toContain('<span class="zoom-pct" aria-hidden="true">%</span>')
  })
  it("is found by the Settings search for zoom", () => {
    expect(settingsContent(view(), look, sync, "goal", "overall zoom")).toContain('data-f="ui-zoom-num"')
  })
})
