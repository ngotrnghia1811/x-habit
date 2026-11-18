import { randomId } from "./doc"

// The small values that stay on this device only, in localStorage:
// the device id, the theme, display sizes and the open groups.

export type ThemeChoice = "light" | "dark" | "system"
export type TextSize = "small" | "normal" | "large"
export type RowSize = "compact" | "normal" | "large"
export interface DisplaySizes { text: TextSize; rows: RowSize; zoom: number }
export const DEFAULT_SIZES: DisplaySizes = { text: "normal", rows: "normal", zoom: 1 }

const DEVICE_KEY = "x-habit.device"
const THEME_KEY = "x-habit.theme"
const UI_SCALE_KEY = "x-habit.ui-scale"
const SIZES_KEY = "x-habit.display-sizes"
const CLOSED_GROUPS_KEY = "x-habit.closed-groups"

export const UI_SCALE_MIN = 0.8
export const UI_SCALE_MAX = 1.5

export function readJson(key: string): unknown {
  try {
    const text = localStorage.getItem(key)
    return text === null ? null : (JSON.parse(text) as unknown)
  } catch {
    return null
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // A full or blocked localStorage loses only a preference.
  }
}

// "Phone" for an Android or other mobile browser, else "Mac".
export function deviceName(userAgent: string): string {
  return /Android|iPhone|Mobile/i.test(userAgent) ? "Phone" : "Mac"
}

// WHY random and kept: the taps and the click log tell the devices apart by it.
export function deviceId(): string {
  const saved = readJson(DEVICE_KEY)
  if (typeof saved === "string" && saved) return saved
  const id = randomId()
  writeJson(DEVICE_KEY, id)
  return id
}

export function parseTheme(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system"
}

export function loadTheme(): ThemeChoice {
  return parseTheme(readJson(THEME_KEY))
}

export function saveTheme(choice: ThemeChoice): void {
  writeJson(THEME_KEY, choice)
}

// Keep the old scale key readable. Zoom now uses 5% steps (Q-A 11.5).
export function clampUiScale(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Math.round(value * 20) / 20))
}

export function loadUiScale(): number {
  return clampUiScale(readJson(UI_SCALE_KEY))
}

export function saveUiScale(scale: number): void {
  writeJson(UI_SCALE_KEY, clampUiScale(scale))
}

export function parseSizes(value: unknown, oldScale?: unknown): DisplaySizes {
  const v = value && typeof value === "object" ? value as Record<string, unknown> : {}
  return {
    text: v["text"] === "small" || v["text"] === "large" ? v["text"] : "normal",
    rows: v["rows"] === "compact" || v["rows"] === "large" ? v["rows"] : "normal",
    zoom: clampUiScale(v["zoom"] ?? oldScale),
  }
}

export function loadSizes(): DisplaySizes {
  const sizes = parseSizes(readJson(SIZES_KEY), readJson(UI_SCALE_KEY))
  saveSizes(sizes)
  return sizes
}

export function saveSizes(sizes: DisplaySizes): void {
  writeJson(SIZES_KEY, parseSizes(sizes))
  saveUiScale(sizes.zoom)
}

// WHY the closed groups: a new group shows open, as in the mockup.
export function loadClosedGroups(): Set<string> {
  const v = readJson(CLOSED_GROUPS_KEY)
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
}

export function saveClosedGroups(ids: ReadonlySet<string>): void {
  writeJson(CLOSED_GROUPS_KEY, [...ids])
}

export function loadPendingOpen(): boolean { return readJson("x-habit.pending-open") === true }
export function savePendingOpen(open: boolean): void { writeJson("x-habit.pending-open", open) }

// The folded groups of the Pending panel, per device (Q-A 21.4). "repeated", "oneoff" and "r:<path>".
export function loadPendingFolds(): Set<string> {
  const v = readJson("x-habit.pending-folds")
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
}
export function savePendingFolds(ids: ReadonlySet<string>): void { writeJson("x-habit.pending-folds", [...ids]) }
