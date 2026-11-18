import { readJson, writeJson } from "./prefs"

// Panel sizes of the Mac layout. Each device keeps its own values in
// localStorage, never in the Yjs document (Q-A 11.5, Q-A 17.6).

export const SIDE_RANGE = { min: 160, max: 320 } as const
export const PENDING_RANGE = { min: 200, max: 480 } as const
export const FLOAT_MIN = { w: 200, h: 160 } as const
export const EDGE_STEP = 16

export interface FloatBox { x: number; y: number; w: number; h: number }
export interface Win { w: number; h: number }
export interface PanelPrefs { side: number | null; pending: number | null; float: boolean; box: FloatBox | null }

const KEY = "x-habit.panels"

// A saved width must be a finite number. Anything else gives null: use the default width.
export function clampWidth(value: unknown, range: { min: number; max: number }): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  return Math.min(range.max, Math.max(range.min, Math.round(value)))
}

export function parseBox(value: unknown): FloatBox | null {
  if (!value || typeof value !== "object") return null
  const v = value as Record<string, unknown>
  const [x, y, w, h] = [v["x"], v["y"], v["w"], v["h"]]
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) return null
  return { x: x as number, y: y as number, w: w as number, h: h as number }
}

// Keep the whole floating panel inside the window. No saved box gives the default place at the top right.
export function fitFloat(box: FloatBox | null, win: Win): FloatBox {
  const base = box ?? { w: 300, h: 460, x: win.w - 324, y: 72 }
  const w = Math.min(Math.max(FLOAT_MIN.w, Math.min(PENDING_RANGE.max, Math.round(base.w))), Math.max(FLOAT_MIN.w, win.w))
  const h = Math.min(Math.max(FLOAT_MIN.h, Math.round(base.h)), Math.max(FLOAT_MIN.h, win.h))
  return { w, h, x: Math.min(Math.max(0, Math.round(base.x)), Math.max(0, win.w - w)), y: Math.min(Math.max(0, Math.round(base.y)), Math.max(0, win.h - h)) }
}

export function parsePanelPrefs(value: unknown): PanelPrefs {
  const v = value && typeof value === "object" ? value as Record<string, unknown> : {}
  return { side: clampWidth(v["side"], SIDE_RANGE), pending: clampWidth(v["pending"], PENDING_RANGE), float: v["float"] === true, box: parseBox(v["box"]) }
}

export const loadPanelPrefs = (): PanelPrefs => parsePanelPrefs(readJson(KEY))
export const savePanelPrefs = (prefs: PanelPrefs): void => writeJson(KEY, prefs)
