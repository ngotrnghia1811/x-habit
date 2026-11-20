import * as Y from "yjs"
import { cleanGroups, cleanIds } from "./pending-order"
import { DEFAULT_SETTINGS, type FocusBlock, type LogEntry, type MapName, type PendingOrder, type Round, type Settings, type Snapshot, type Tap, type Task, type Timer } from "./types"

// The one Yjs document of x-habit and its top-level maps (README.md, Data).
// Each map value is a plain JSON object. A change writes the whole object.

export const DOC_NAME = "x-habit"

export function newDoc(): Y.Doc {
  return new Y.Doc()
}

export function map<T>(doc: Y.Doc, name: MapName): Y.Map<T> {
  return doc.getMap<T>(name)
}

export function randomId(): string {
  const bytes = new Uint8Array(9)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 14)
}

export function readSettings(doc: Y.Doc): Settings {
  const m = map<unknown>(doc, "settings")
  const goal = m.get("goal")
  const zoom = m.get("barZoom")
  const minutes = (key: "focusMin" | "shortMin" | "longMin" | "longEvery" | "tapMin"): number => {
    const value = m.get(key)
    return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : DEFAULT_SETTINGS[key]
  }
  const on = (key: "autoBreak" | "sound"): boolean => {
    const value = m.get(key)
    return typeof value === "boolean" ? value : DEFAULT_SETTINGS[key]
  }
  return {
    goal: typeof goal === "number" && goal > 0 ? goal : DEFAULT_SETTINGS.goal,
    barZoom: typeof zoom === "boolean" ? zoom : DEFAULT_SETTINGS.barZoom,
    focusMin: minutes("focusMin"),
    shortMin: minutes("shortMin"),
    longMin: minutes("longMin"),
    longEvery: minutes("longEvery"),
    tapMin: minutes("tapMin"),
    autoBreak: on("autoBreak"),
    sound: on("sound"),
  }
}

// The Pending order (Q-A 30.5). An old document has no "pending" map, so it reads as the default order.
export function readPendingOrder(doc: Y.Doc): PendingOrder {
  const m = map<unknown>(doc, "pending")
  const rows: Record<string, string[]> = {}
  for (const [key, value] of m) if (key.startsWith("rows:")) rows[key.slice(5)] = cleanIds(value)
  return { groups: cleanGroups(m.get("groups")), rows }
}

export function snapshot(doc: Y.Doc): Snapshot {
  const tags: Record<string, string> = {}
  for (const [k, v] of map<string>(doc, "tags")) tags[k] = v
  return {
    pending: readPendingOrder(doc),
    tasks: [...map<Task>(doc, "tasks").values()],
    taps: [...map<Tap>(doc, "taps").values()],
    timers: [...map<Timer>(doc, "timers").values()],
    focus: [...map<FocusBlock>(doc, "focus").values()],
    rounds: [...map<Round>(doc, "rounds").values()],
    tags,
    settings: readSettings(doc),
  }
}

export function logEntries(doc: Y.Doc): LogEntry[] {
  return [...map<LogEntry>(doc, "log").values()].sort((a, b) => a.time - b.time)
}
