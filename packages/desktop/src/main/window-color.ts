import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

// Adapted from x-pdf. Keep the last page color to avoid a white flash at startup.
export const DEFAULT_WINDOW_COLOR = "#eceef4"

export function isWindowColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
}

export function parseWindowColor(text: string | null): string {
  if (text === null) return DEFAULT_WINDOW_COLOR
  try {
    const raw = JSON.parse(text) as { color?: unknown } | null
    return isWindowColor(raw?.color) ? raw.color : DEFAULT_WINDOW_COLOR
  } catch {
    return DEFAULT_WINDOW_COLOR
  }
}

export function loadWindowColor(file: string): string {
  try {
    return parseWindowColor(readFileSync(file, "utf8"))
  } catch {
    return DEFAULT_WINDOW_COLOR
  }
}

export function saveWindowColor(file: string, color: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  writeFileSync(temp, `${JSON.stringify({ color })}\n`)
  renameSync(temp, file)
}
