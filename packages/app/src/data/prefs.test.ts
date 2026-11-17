import { afterEach, describe, expect, it, vi } from "vitest"
import { clampUiScale, DEFAULT_SIZES, loadSizes, parseSizes, saveSizes } from "./prefs"

afterEach(() => vi.unstubAllGlobals())

describe("device display sizes", () => {
  it("uses defaults for malformed records and unknown choices", () => {
    for (const input of [null, undefined, false, "large", [], { text: 3, rows: "tiny", zoom: "1.2" }]) {
      expect(parseSizes(input)).toEqual(DEFAULT_SIZES)
    }
    expect(parseSizes({ text: "small", rows: "compact", zoom: 1.15 })).toEqual({ text: "small", rows: "compact", zoom: 1.15 })
    expect(parseSizes({ text: "large", rows: "large", zoom: 1.5 })).toEqual({ text: "large", rows: "large", zoom: 1.5 })
  })

  it("clamps finite zoom and rounds to the nearest 5%", () => {
    for (const input of [NaN, Infinity, -Infinity, null, "1.2"]) expect(clampUiScale(input)).toBe(1)
    expect(clampUiScale(-20)).toBe(.8)
    expect(clampUiScale(80)).toBe(1.5)
    expect(clampUiScale(1.024)).toBe(1)
    expect(clampUiScale(1.026)).toBe(1.05)
    expect(clampUiScale(.824)).toBe(.8)
    expect(clampUiScale(.826)).toBe(.85)
    for (let percent = 80; percent <= 150; percent += 5) expect(clampUiScale(percent / 100)).toBe(percent / 100)
  })

  it("migrates every old 10% scale without changing it", () => {
    for (let percent = 80; percent <= 150; percent += 10) {
      expect(parseSizes(null, percent / 100)).toEqual({ ...DEFAULT_SIZES, zoom: percent / 100 })
    }
    expect(parseSizes({ text: "large" }, 1.3)).toEqual({ ...DEFAULT_SIZES, text: "large", zoom: 1.3 })
    expect(parseSizes({ zoom: 1.05 }, 1.3).zoom).toBe(1.05)
  })

  it("saves migrated choices and retains the legacy scale key", () => {
    const data = new Map<string, string>([["x-habit.ui-scale", "1.4"]])
    vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) })
    expect(loadSizes()).toEqual({ ...DEFAULT_SIZES, zoom: 1.4 })
    expect(JSON.parse(data.get("x-habit.display-sizes")!)).toEqual({ ...DEFAULT_SIZES, zoom: 1.4 })
    saveSizes({ text: "large", rows: "compact", zoom: 1.05 })
    expect(loadSizes()).toEqual({ text: "large", rows: "compact", zoom: 1.05 })
    expect(data.get("x-habit.ui-scale")).toBe("1.05")
    saveSizes({ ...DEFAULT_SIZES })
    expect(loadSizes()).toEqual(DEFAULT_SIZES)
  })

  it("survives corrupt or blocked localStorage", () => {
    vi.stubGlobal("localStorage", { getItem: () => "{bad json", setItem: () => { throw new Error("blocked") } })
    expect(loadSizes()).toEqual(DEFAULT_SIZES)
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") } })
    expect(loadSizes()).toEqual(DEFAULT_SIZES)
  })
})
