import { addDays, counts, dayStart } from "./derive"
import { readJson, writeJson } from "./prefs"
import { compareIds } from "./stats"
import type { Tap, Task } from "./types"

export interface TaskChoice { task: Task; path: string }
export interface DayEntry { day: number; query: string; selectedId: string | null; value: number | null; active: number }

// Match Main: hidden branches are not normal tap choices. Closed groups still are.
export function taskChoices(tasks: readonly Task[], query: string): TaskChoice[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return tasks.flatMap((task): TaskChoice[] => {
    if (task.value === null || task.state !== "active" || task.oneOff) return []
    const names: string[] = []
    const seen = new Set<string>()
    let node: Task | undefined = task
    while (node) {
      if (seen.has(node.id) || node.state !== "active") return []
      seen.add(node.id)
      names.push(node.name)
      if (node.parentId && !byId.has(node.parentId)) return []
      node = node.parentId ? byId.get(node.parentId) : undefined
    }
    const path = names.reverse().join(" / ")
    return words.every((word) => path.toLocaleLowerCase().includes(word)) ? [{ task, path }] : []
  }).sort((a, b) => a.path.localeCompare(b.path) || compareIds(a.task.id, b.task.id))
}

// Recheck at Submit, including remote edits and a suspended tab crossing midnight.
export function entryTask(tasks: readonly Task[], entry: DayEntry | null, selectedDay: number, now: number): Task | undefined {
  if (!entry || entry.day !== dayStart(now) || dayStart(selectedDay) !== entry.day) return undefined
  return taskChoices(tasks, "").find(({ task }) => task.id === entry.selectedId && task.value === entry.value)?.task
}

// Hour height in rem. The spacing control moves it in steps. Fit day derives it from the box height (Q-A 20.7).
export const HOUR_REM = 6
export const HOUR_RANGE = { min: 2, max: 10 } as const
// One timeline node is one line. The Now button is a touch target, so it is taller.
export const NODE_REM = 1.75
export const NOW_REM = 2.75
// Free room above (0.75) and below (1.75) the 24 hours of the ruler, in rem. The 24:00 label hangs below its line, so the
// bottom room must be larger than the label. Keep the sum equal to the margins of .day-ruler in style.css.
export const RULER_PAD_REM = 2.5

export interface DayView { fit: boolean; hour: number }
const DAY_VIEW_KEY = "x-habit.day-view"

export const clampHour = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? Math.min(HOUR_RANGE.max, Math.max(HOUR_RANGE.min, Math.round(value))) : HOUR_REM
export function parseDayView(value: unknown): DayView {
  const v = value && typeof value === "object" ? value as Record<string, unknown> : {}
  return { fit: v["fit"] === true, hour: clampHour(v["hour"]) }
}
export const loadDayView = (): DayView => parseDayView(readJson(DAY_VIEW_KEY))
export const saveDayView = (view: DayView): void => writeJson(DAY_VIEW_KEY, view)

// Fit day: 24 hours fill the box, so the box height gives the hour height. A box of unknown height keeps the spacing.
export function fitHourRem(boxPx: number, remPx: number): number {
  if (!(boxPx > 0) || !(remPx > 0)) return 0
  return Math.max(1, Math.floor(((boxPx / remPx - RULER_PAD_REM) / 24) * 100) / 100)
}
export const hourRemFor = (view: DayView, fitRem: number): number => view.fit && fitRem > 0 ? fitRem : view.hour

export const timelinePosition = (day: number, time: number, hourRem = HOUR_REM): number => (time - dayStart(day)) / 3_600_000 * hourRem

export function dayHours(day: number): number[] {
  const start = dayStart(day)
  const end = addDays(start, 1)
  const hours: number[] = []
  for (let time = start; time < end; time += 3_600_000) hours.push(time)
  return [...hours, end]
}

// A tap has an end (Q-A 29.2). It is stored only when the user sets it. Without it the end is the start plus 20 minutes.
// WHY computed: old taps and old app versions need no migration. The end never passes 24:00 of the tap's local day.
// WHY a constant: a tap made before P31 has no saved end. It keeps this length for good (Q-A 32.4).
export const DEFAULT_TAP_MIN = 20
// The Settings field "Default tap length": min, max and step in minutes (Q-A 30.3). A new tap saves its end with it.
export const TAP_LEN_RANGE = [5, 240, 5] as const
export const dayEndOf = (time: number): number => addDays(dayStart(time), 1)
// Drops, moves, end edits and deletes work on yesterday and today (Q-A 30.7). Any other day is read-only.
export const EDIT_DAYS_TEXT = "Yesterday and today only"
export const editableDay = (time: number, now: number): boolean => dayStart(time) === dayStart(now) || dayStart(time) === addDays(dayStart(now), -1)
// The height of a day header in the Daily scroll, in rem. Fit day makes room for it (Q-A 30.7).
export const HEAD_REM = 1.75
export function tapEnd(tap: Tap): number {
  const end = typeof tap.end === "number" && Number.isFinite(tap.end) && tap.end > tap.time ? tap.end : tap.time + DEFAULT_TAP_MIN * 60_000
  return Math.min(end, dayEndOf(tap.time))
}
// The rule for a new end. The end must come after the start and stay on the day of the tap. After Now is allowed.
export type EndCheck = { ok: true } | { ok: false; reason: string }
export function endCheck(tap: Tap, start: number, end: number): EndCheck {
  if (!(end > start)) return { ok: false, reason: "The end must be after the start" }
  if (end > dayEndOf(start)) return { ok: false, reason: "The end must be before 24:00" }
  if (start === tap.time && end === tapEnd(tap)) return { ok: false, reason: "Same end" }
  return { ok: true }
}
// "13:00" for a time of day. The end of the day reads "24:00".
export function endClock(time: number, day: number): string {
  if (time >= addDays(dayStart(day), 1)) return "24:00"
  const d = new Date(time)
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}
// The end time of a typed HH:MM on the day of the tap. "24:00" is the end of the day. Null when the text is not a time.
export function endFromText(text: string, day: number): number | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(text)
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (min > 59 || h > 24 || (h === 24 && min > 0)) return null
  if (h === 24) return dayEndOf(day)
  const d = new Date(dayStart(day))
  d.setHours(h, min, 0, 0)
  return d.getTime()
}

// Blocks that overlap sit side by side, one column to the right each, like a staircase (Q-A 29.3).
// The columns of a cluster share the width. A block that touches nothing uses the full width.
// WHY MAX_COLS: with more taps at once, the narrowest block would be unreadable, so the next one steps down.
export const MAX_COLS = 6
export interface TimelineItem { id: string; time: number; anchor: number; top: number; height: number; col: number; cols: number; tap?: Tap }

// A tap block starts at its true time. Its height is its length, at least one line. The Now button is the last item.
export function timelineItems(day: number, taps: readonly Tap[], now: number, hourRem = HOUR_REM): TimelineItem[] {
  const start = dayStart(day)
  const end = addDays(start, 1)
  const items: { id: string; time: number; tap?: Tap }[] = taps.filter((t) => counts(t) && t.time >= start && t.time < end).map((tap) => ({ id: tap.id, time: tap.time, tap }))
  if (dayStart(now) === start) items.push({ id: "now", time: now })
  items.sort((a, b) => a.time - b.time || (a.id === "now" ? 1 : b.id === "now" ? -1 : compareIds(a.id, b.id)))
  const out: TimelineItem[] = []
  let bottoms: number[] = []
  let cluster: TimelineItem[] = []
  const close = (): void => {
    for (const item of cluster) item.cols = bottoms.length
    out.push(...cluster)
    cluster = []
    bottoms = []
  }
  for (const item of items) {
    const anchor = timelinePosition(day, item.time, hourRem)
    const height = !item.tap ? NOW_REM : item.tap.chainBreak ? NODE_REM : Math.max(NODE_REM, (tapEnd(item.tap) - item.tap.time) / 3_600_000 * hourRem)
    // The cluster ends when every column is free again.
    if (bottoms.length && anchor >= Math.max(...bottoms)) close()
    let col = bottoms.findIndex((b) => anchor >= b)
    let top = anchor
    if (col < 0 && bottoms.length < MAX_COLS) col = bottoms.length
    if (col < 0) {
      col = bottoms.indexOf(Math.min(...bottoms))
      top = bottoms[col]!
    }
    bottoms[col] = top + height
    cluster.push({ ...item, anchor, top, height, col, cols: 1 })
  }
  close()
  return out
}
