import { readJson, writeJson } from "./prefs"

// Panel sizes of the Mac layout and the floating Pending of the phone. Each device keeps its own
// values in localStorage, never in the Yjs document (Q-A 11.5, Q-A 17.6, Q-A 40.3).

export const SIDE_RANGE = { min: 160, max: 320 } as const
export const PENDING_RANGE = { min: 200, max: 480 } as const
export const FLOAT_MIN = { w: 200, h: 160 } as const
export const EDGE_STEP = 16

export interface FloatBox { x: number; y: number; w: number; h: number }
export interface Win { w: number; h: number }
export interface Spot { x: number; y: number }
// collapsed: the sidebar is a thin icon bar. square: where the folded Pending square sits (Q-A 20.7).
// phoneBox and phoneSquare: the same two places on the phone layout. The phone has its own, so a window
// that is both a phone and a Mac layout (a narrow Mac window) keeps two places (Q-A 40.3).
export interface PanelPrefs { side: number | null; pending: number | null; float: boolean; box: FloatBox | null; collapsed: boolean; square: Spot | null; phoneBox: FloatBox | null; phoneSquare: Spot | null }
// The gap between the phone panel and the screen edge, in px.
export const PHONE_GAP = 8
export const COLLAPSED_PX = 52
export const SQUARE_PX = 52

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

// The first place of the phone panel: the lower half of the screen, full width minus a small gap, above the tab bar.
// bottom is the height of the tab bar in px. The panel never covers the tab bar, so the tabs stay reachable (Q-A 40.3).
// A saved box is only pulled back inside the room above the tab bar, so a rotation or a keyboard that shrinks the window
// moves the panel, and the saved place comes back when the window grows again.
export function phoneFloat(box: FloatBox | null, win: Win, bottom: number): FloatBox {
  const y = Math.round(win.h / 2)
  const room = { w: win.w, h: Math.max(FLOAT_MIN.h, win.h - Math.max(0, bottom)) }
  return fitFloat(box ?? { x: PHONE_GAP, y, w: win.w - 2 * PHONE_GAP, h: room.h - PHONE_GAP - y }, room)
}

export function parseSpot(value: unknown): Spot | null {
  if (!value || typeof value !== "object") return null
  const v = value as Record<string, unknown>
  const [x, y] = [v["x"], v["y"]]
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
}

// Keep the whole square inside the window, above the tab bar of the phone (bottom, in px). No saved spot gives the bottom right corner.
export function fitSquare(spot: Spot | null, win: Win, bottom = 0): Spot {
  const room = win.h - Math.max(0, bottom)
  const base = spot ?? { x: win.w - SQUARE_PX - 16, y: room - SQUARE_PX - 16 }
  return { x: Math.min(Math.max(0, Math.round(base.x)), Math.max(0, win.w - SQUARE_PX)), y: Math.min(Math.max(0, Math.round(base.y)), Math.max(0, room - SQUARE_PX)) }
}

export function parsePanelPrefs(value: unknown): PanelPrefs {
  const v = value && typeof value === "object" ? value as Record<string, unknown> : {}
  return { side: clampWidth(v["side"], SIDE_RANGE), pending: clampWidth(v["pending"], PENDING_RANGE), float: v["float"] === true, box: parseBox(v["box"]), collapsed: v["collapsed"] === true, square: parseSpot(v["square"]), phoneBox: parseBox(v["phoneBox"]), phoneSquare: parseSpot(v["phoneSquare"]) }
}

export const loadPanelPrefs = (): PanelPrefs => parsePanelPrefs(readJson(KEY))
export const savePanelPrefs = (prefs: PanelPrefs): void => writeJson(KEY, prefs)
