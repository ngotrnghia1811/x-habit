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

// Dots keep their true elapsed-time position. Nodes move down only to avoid overlap.
export function timelineItems(day: number, taps: readonly Tap[], now: number, hourRem = HOUR_REM): { id: string; time: number; anchor: number; top: number; height: number; tap?: Tap }[] {
  const start = dayStart(day)
  const end = addDays(start, 1)
  const items: { id: string; time: number; tap?: Tap }[] = taps.filter((t) => counts(t) && t.time >= start && t.time < end).map((tap) => ({ id: tap.id, time: tap.time, tap }))
  if (dayStart(now) === start) items.push({ id: "now", time: now })
  items.sort((a, b) => a.time - b.time || compareIds(a.id, b.id))
  let bottom = -1
  return items.map((item) => {
    const anchor = timelinePosition(day, item.time, hourRem)
    const top = Math.max(anchor, bottom + 0.125)
    const height = item.tap ? NODE_REM : NOW_REM
    bottom = top + height
    return { ...item, anchor, top, height }
  })
}
