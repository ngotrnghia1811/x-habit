import { afterEach, describe, expect, it, vi } from "vitest"
import { clampWidth, fitFloat, fitSquare, FLOAT_MIN, loadPanelPrefs, parseBox, parseSpot, parsePanelPrefs, PENDING_RANGE, PHONE_GAP, phoneFloat, savePanelPrefs, SIDE_RANGE, SQUARE_PX } from "./panels"

describe("panel widths", () => {
  it("clamps the sidebar to 160 to 320 px", () => {
    expect(clampWidth(100, SIDE_RANGE)).toBe(160)
    expect(clampWidth(160, SIDE_RANGE)).toBe(160)
    expect(clampWidth(250.6, SIDE_RANGE)).toBe(251)
    expect(clampWidth(999, SIDE_RANGE)).toBe(320)
  })
  it("clamps the pending panel to 200 to 480 px", () => {
    expect(clampWidth(0, PENDING_RANGE)).toBe(200)
    expect(clampWidth(480, PENDING_RANGE)).toBe(480)
    expect(clampWidth(481, PENDING_RANGE)).toBe(480)
  })
  it("uses the default (null) for a value that is not a finite number", () => {
    for (const bad of ["300", NaN, Infinity, -Infinity, null, undefined, {}, [], true]) expect(clampWidth(bad, SIDE_RANGE)).toBeNull()
  })
})

describe("saved panel preferences", () => {
  it("falls back to the defaults for bad values", () => {
    const empty = { side: null, pending: null, float: false, box: null, collapsed: false, square: null, phoneBox: null, phoneSquare: null }
    for (const bad of [null, undefined, "x", 5, [], { side: "wide", pending: NaN, float: "yes", box: { x: 1 }, collapsed: "yes", square: { x: "1", y: 2 }, phoneBox: { x: 1, y: 2, w: 3 }, phoneSquare: "x" }]) expect(parsePanelPrefs(bad)).toEqual(empty)
  })
  it("keeps good values and clamps widths that are out of range", () => {
    expect(parsePanelPrefs({ side: 50, pending: 900, float: true, box: { x: 10, y: 20, w: 300, h: 400 }, collapsed: true, square: { x: 7, y: 9 }, phoneBox: { x: 8, y: 400, w: 344, h: 300 }, phoneSquare: { x: 300, y: 600 } })).toEqual({ side: 160, pending: 480, float: true, box: { x: 10, y: 20, w: 300, h: 400 }, collapsed: true, square: { x: 7, y: 9 }, phoneBox: { x: 8, y: 400, w: 344, h: 300 }, phoneSquare: { x: 300, y: 600 } })
  })
  it("rejects a box with a missing or non-number field", () => {
    expect(parseBox({ x: 1, y: 2, w: 3 })).toBeNull()
    expect(parseBox({ x: 1, y: 2, w: 3, h: "4" })).toBeNull()
    expect(parseBox({ x: 1, y: 2, w: Infinity, h: 4 })).toBeNull()
  })
  describe("localStorage", () => {
    afterEach(() => vi.unstubAllGlobals())
    it("reads broken JSON as the defaults and round-trips a good value", () => {
      const store = new Map<string, string>()
      vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
      store.set("x-habit.panels", "{not json")
      expect(loadPanelPrefs()).toEqual({ side: null, pending: null, float: false, box: null, collapsed: false, square: null, phoneBox: null, phoneSquare: null })
      savePanelPrefs({ side: 240, pending: 320, float: true, box: { x: 5, y: 6, w: 260, h: 300 }, collapsed: true, square: { x: 30, y: 40 }, phoneBox: { x: 8, y: 420, w: 344, h: 300 }, phoneSquare: { x: 290, y: 600 } })
      expect(loadPanelPrefs()).toEqual({ side: 240, pending: 320, float: true, box: { x: 5, y: 6, w: 260, h: 300 }, collapsed: true, square: { x: 30, y: 40 }, phoneBox: { x: 8, y: 420, w: 344, h: 300 }, phoneSquare: { x: 290, y: 600 } })
    })
    it("reads an old save without the phone places as empty phone places", () => {
      const store = new Map<string, string>()
      vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
      store.set("x-habit.panels", JSON.stringify({ side: 240, pending: 320, float: true, box: { x: 5, y: 6, w: 260, h: 300 }, collapsed: false, square: { x: 30, y: 40 } }))
      expect(loadPanelPrefs()).toMatchObject({ side: 240, float: true, phoneBox: null, phoneSquare: null })
    })
  })
})

describe("floating panel position", () => {
  const win = { w: 1280, h: 800 }
  it("starts at the top right when nothing is saved", () => {
    const box = fitFloat(null, win)
    expect(box.x + box.w).toBeLessThanOrEqual(win.w)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.h).toBeLessThanOrEqual(win.h)
  })
  it("keeps a box that already fits", () => {
    expect(fitFloat({ x: 100, y: 120, w: 300, h: 400 }, win)).toEqual({ x: 100, y: 120, w: 300, h: 400 })
  })
  it("pulls a box back into the window on every side", () => {
    expect(fitFloat({ x: -50, y: -9, w: 300, h: 400 }, win)).toEqual({ x: 0, y: 0, w: 300, h: 400 })
    expect(fitFloat({ x: 2000, y: 2000, w: 300, h: 400 }, win)).toEqual({ x: 980, y: 400, w: 300, h: 400 })
  })
  it("limits the size to the minimum, the maximum width and the window", () => {
    expect(fitFloat({ x: 0, y: 0, w: 10, h: 10 }, win)).toMatchObject({ w: 200, h: 160 })
    expect(fitFloat({ x: 0, y: 0, w: 900, h: 5000 }, win)).toMatchObject({ w: 480, h: 800 })
  })
  it("fits again after the window shrinks", () => {
    const small = { w: 1060, h: 640 }
    const box = fitFloat({ x: 980, y: 400, w: 300, h: 400 }, small)
    expect(box).toEqual({ x: 760, y: 240, w: 300, h: 400 })
  })
})

describe("folded Pending square", () => {
  const win = { w: 1280, h: 800 }
  it("rejects a spot with a missing or non-number field", () => {
    expect(parseSpot({ x: 1 })).toBeNull()
    expect(parseSpot({ x: "1", y: 2 })).toBeNull()
    expect(parseSpot({ x: NaN, y: 2 })).toBeNull()
    expect(parseSpot(null)).toBeNull()
    expect(parseSpot({ x: 3, y: 4 })).toEqual({ x: 3, y: 4 })
  })
  it("starts at the bottom right corner when nothing is saved", () => {
    const spot = fitSquare(null, win)
    expect(spot.x + SQUARE_PX).toBeLessThanOrEqual(win.w)
    expect(spot.y + SQUARE_PX).toBeLessThanOrEqual(win.h)
    expect(spot.x).toBeGreaterThan(win.w / 2)
    expect(spot.y).toBeGreaterThan(win.h / 2)
  })
  it("keeps the square inside the window on every side", () => {
    expect(fitSquare({ x: 100, y: 200 }, win)).toEqual({ x: 100, y: 200 })
    expect(fitSquare({ x: -30, y: -5 }, win)).toEqual({ x: 0, y: 0 })
    expect(fitSquare({ x: 5000, y: 5000 }, win)).toEqual({ x: win.w - SQUARE_PX, y: win.h - SQUARE_PX })
    expect(fitSquare({ x: 900, y: 700 }, { w: 600, h: 400 })).toEqual({ x: 600 - SQUARE_PX, y: 400 - SQUARE_PX })
  })
})

// Unit P36 (Q-A 40.3): the floating Pending of the phone.
describe("floating panel of the phone", () => {
  const portrait = { w: 412, h: 840 }
  const bar = 56
  it("starts in the lower half, full width minus a small gap, above the tab bar", () => {
    const box = phoneFloat(null, portrait, bar)
    expect(box.x).toBe(PHONE_GAP)
    expect(box.w).toBe(portrait.w - 2 * PHONE_GAP)
    expect(box.y).toBe(portrait.h / 2)
    expect(box.y + box.h).toBe(portrait.h - bar - PHONE_GAP)
  })
  it("keeps the first box inside a small phone at 360 px wide", () => {
    const box = phoneFloat(null, { w: 360, h: 640 }, bar)
    expect(box.x).toBe(8)
    expect(box.x + box.w).toBe(352)
    expect(box.y + box.h).toBeLessThanOrEqual(640 - bar)
    expect(box.h).toBeGreaterThanOrEqual(FLOAT_MIN.h)
  })
  it("keeps a saved box as it is when it fits", () => {
    const saved = { x: 20, y: 300, w: 300, h: 260 }
    expect(phoneFloat(saved, portrait, bar)).toEqual(saved)
  })
  it("pulls a saved box back inside after a rotation to landscape", () => {
    const saved = { x: 8, y: 420, w: 396, h: 356 }
    const landscape = { w: 840, h: 360 }
    const box = phoneFloat(saved, landscape, bar)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.h).toBeLessThanOrEqual(landscape.h - bar)
    expect(box.x + box.w).toBeLessThanOrEqual(landscape.w)
    // The saved place is not changed: turning the phone back gives the same box again.
    expect(phoneFloat(saved, portrait, bar)).toEqual(saved)
  })
  it("moves a saved box up above a keyboard and keeps the saved place for later", () => {
    const saved = { x: 8, y: 420, w: 396, h: 356 }
    const keyboard = { w: 412, h: 520 }
    const box = phoneFloat(saved, keyboard, bar)
    expect(box.y + box.h).toBeLessThanOrEqual(keyboard.h - bar)
    expect(box.h).toBe(356)
    expect(box.y).toBe(keyboard.h - bar - 356)
    expect(phoneFloat(saved, portrait, bar)).toEqual(saved)
  })
  it("never covers the tab bar, so the tabs stay reachable", () => {
    const low = phoneFloat({ x: 8, y: 700, w: 396, h: 300 }, portrait, bar)
    expect(low.y + low.h).toBe(portrait.h - bar)
    expect(low.h).toBe(300)
    // A phone with no tab bar to measure keeps the whole window.
    expect(phoneFloat({ x: 8, y: 700, w: 396, h: 300 }, portrait, 0).y + 300).toBe(portrait.h)
  })
  it("never gets smaller than the minimum and never wider than the window", () => {
    expect(phoneFloat({ x: 0, y: 0, w: 20, h: 20 }, portrait, bar)).toMatchObject({ w: 200, h: 160 })
    expect(phoneFloat({ x: 0, y: 0, w: 900, h: 400 }, { w: 300, h: 700 }, bar).w).toBe(300)
  })
  it("places the square above the tab bar when nothing is saved", () => {
    const spot = fitSquare(null, portrait, bar)
    expect(spot.x).toBe(portrait.w - SQUARE_PX - 16)
    expect(spot.y + SQUARE_PX).toBe(portrait.h - bar - 16)
    expect(fitSquare(null, portrait)).toEqual({ x: portrait.w - SQUARE_PX - 16, y: portrait.h - SQUARE_PX - 16 })
  })
  it("keeps a saved square inside the window after the window shrinks", () => {
    expect(fitSquare({ x: 350, y: 760 }, { w: 412, h: 520 }, bar)).toEqual({ x: 350, y: 520 - bar - SQUARE_PX })
  })
})
