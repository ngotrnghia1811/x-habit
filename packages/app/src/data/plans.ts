import { taskChoices, type TaskChoice } from "./day"
import { addDays, counts, dayStart } from "./derive"
import { dateKey, parseDateKey } from "./stats"
import type { Plan, PlanBand, PlanTarget, Snapshot } from "./types"

export const BANDS: { id: PlanBand; label: string; start: number; end: number }[] = [
  { id: "morning", label: "Morning", start: 300, end: 720 },
  { id: "afternoon", label: "Afternoon", start: 720, end: 1020 },
  { id: "evening", label: "Evening", start: 1020, end: 1440 },
]
export const minuteText = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
export const snapMinute = (minute: number): number => Math.max(0, Math.min(1425, Math.round(minute / 15) * 15))
export function validTarget(target: PlanTarget): boolean {
  return target.band !== undefined ? target.minute === undefined && BANDS.some((b) => b.id === target.band)
    : Number.isInteger(target.minute) && target.minute >= 0 && target.minute < 1440 && target.minute % 15 === 0
}
export function planLabel(target: PlanTarget): string {
  return target.band ? BANDS.find((b) => b.id === target.band)?.label ?? "Unknown band" : minuteText(target.minute)
}
// Local wall time. JS advances skipped spring hours and chooses the first repeated hour.
export function planTime(plan: Pick<Plan, "date" | "minute" | "band">): number {
  const day = new Date(parseDateKey(plan.date))
  const minute = plan.band ? BANDS.find((b) => b.id === plan.band)!.start : plan.minute ?? 0
  day.setHours(0, minute, 0, 0)
  return day.getTime()
}
export function pendingChoices(s: Snapshot, now: number): TaskChoice[] {
  const start = dayStart(now)
  const end = addDays(start, 1)
  const tapped = new Set(s.taps.filter((t) => counts(t) && t.time >= start && t.time < end).map((t) => t.taskId))
  return taskChoices(s.tasks, "").filter(({ task }) => !tapped.has(task.id))
}
export function todayPlans(s: Snapshot, now: number): Plan[] {
  const eligible = new Set(pendingChoices(s, now).map((c) => c.task.id))
  return (s.plans ?? []).filter((p) => p.date === dateKey(now) && p.mark === "none" && validTarget(p) && eligible.has(p.taskId))
    .sort((a, b) => planTime(a) - planTime(b) || a.id.localeCompare(b.id))
}
