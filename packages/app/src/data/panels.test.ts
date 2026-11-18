import { afterEach, describe, expect, it, vi } from "vitest"
import { clampWidth, fitFloat, loadPanelPrefs, parseBox, parsePanelPrefs, PENDING_RANGE, savePanelPrefs, SIDE_RANGE } from "./panels"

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
    const empty = { side: null, pending: null, float: false, box: null }
    for (const bad of [null, undefined, "x", 5, [], { side: "wide", pending: NaN, float: "yes", box: { x: 1 } }]) expect(parsePanelPrefs(bad)).toEqual(empty)
  })
  it("keeps good values and clamps widths that are out of range", () => {
    expect(parsePanelPrefs({ side: 50, pending: 900, float: true, box: { x: 10, y: 20, w: 300, h: 400 } })).toEqual({ side: 160, pending: 480, float: true, box: { x: 10, y: 20, w: 300, h: 400 } })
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
      expect(loadPanelPrefs()).toEqual({ side: null, pending: null, float: false, box: null })
      savePanelPrefs({ side: 240, pending: 320, float: true, box: { x: 5, y: 6, w: 260, h: 300 } })
      expect(loadPanelPrefs()).toEqual({ side: 240, pending: 320, float: true, box: { x: 5, y: 6, w: 260, h: 300 } })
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
