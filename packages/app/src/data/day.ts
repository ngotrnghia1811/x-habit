import { addDays, counts, dayStart } from "./derive"
import { compareIds } from "./stats"
import type { Plan, Tap, Task } from "./types"
import { planTime } from "./plans"

export interface TaskChoice { task: Task; path: string }
export interface DayEntry { day: number; query: string; selectedId: string | null; value: number | null; active: number }

// Match Main: hidden branches are not normal tap choices. Closed groups still are.
export function taskChoices(tasks: readonly Task[], query: string): TaskChoice[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return tasks.flatMap((task): TaskChoice[] => {
    if (task.value === null || task.state !== "active") return []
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

export const HOUR_REM = 6
export const CARD_REM = 4.5
export const PLAN_REM = 6
export const timelinePosition = (day: number, time: number): number => (time - dayStart(day)) / 3_600_000 * HOUR_REM

export function dayHours(day: number): number[] {
  const start = dayStart(day)
  const end = addDays(start, 1)
  const hours: number[] = []
  for (let time = start; time < end; time += 3_600_000) hours.push(time)
  return [...hours, end]
}

// Dots keep their true elapsed-time position. Cards move down only to avoid overlap.
export function timelineItems(day: number, taps: readonly Tap[], now: number, plans: readonly Plan[] = []): { id: string; time: number; anchor: number; top: number; tap?: Tap; plan?: Plan }[] {
  const start = dayStart(day)
  const end = addDays(start, 1)
  const items: { id: string; time: number; tap?: Tap; plan?: Plan }[] = taps.filter((t) => counts(t) && t.time >= start && t.time < end).map((tap) => ({ id: tap.id, time: tap.time, tap }))
  for (const plan of plans) items.push({ id: plan.id, time: planTime(plan), plan })
  if (dayStart(now) === start) items.push({ id: "now", time: now })
  items.sort((a, b) => a.time - b.time || compareIds(a.id, b.id))
  let bottom = -1
  return items.map((item) => {
    const anchor = timelinePosition(day, item.time)
    const top = Math.max(anchor, bottom + 0.375)
    bottom = top + (item.plan ? PLAN_REM : CARD_REM)
    return { ...item, anchor, top }
  })
}
